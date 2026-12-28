//! What a project held before its files changed while an agent was at work.
//!
//! It is one file in openform's own folder, so that a crash loses nothing and an
//! agent has no reason to go there. Each line starts with the fingerprint of the
//! rest. A save adds what it is about to write and waits for the disk once, then
//! notes that it is in place.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use base64::prelude::*;
use openform_contracts::id::{ProjectId, SessionId};
use serde::{Deserialize, Serialize};

use crate::files::{self, fingerprint};
use crate::folder::{Files, MANIFEST};

/// The file is written anew when it has grown by this much and is then smaller.
const ENOUGH: u64 = 64 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(tag = "says", rename_all = "snake_case")]
enum Line {
    Start {
        /// Where the project was.
        root: PathBuf,
        during: Vec<SessionId>,
        files: BTreeMap<String, String>,
        /// `buying.json`, which is no record.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        list: Option<String>,
    },
    Joined {
        session: SessionId,
    },
    /// What is about to be written. Absent contents are a file that goes.
    Next {
        files: BTreeMap<String, Option<String>>,
    },
    Placed,
    /// The same two for `buying.json`.
    NextList {
        list: Option<String>,
    },
    PlacedList,
}

impl Line {
    fn text(&self) -> io::Result<Vec<u8>> {
        let line = serde_json::to_string(self).map_err(io::Error::other)?;
        Ok(format!("{} {line}\n", fingerprint(line.as_bytes())).into_bytes())
    }

    fn read(text: &[u8]) -> Option<Self> {
        let (sum, line) = std::str::from_utf8(text).ok()?.split_once(' ')?;
        (fingerprint(line.as_bytes()) == sum)
            .then(|| serde_json::from_str(line).ok())
            .flatten()
    }
}

pub struct Watch {
    file: PathBuf,
    root: PathBuf,
    /// How long the file is. Whatever is behind that was cut short.
    size: u64,
    first_size: u64,
    /// The fingerprint of each file that is known to be in place.
    placed: BTreeMap<String, String>,
    /// What the last save was about to write.
    next: BTreeMap<String, Option<String>>,
    /// `buying.json` as it is known to be in place.
    list: Option<Vec<u8>>,
    next_list: Option<Option<Vec<u8>>>,
    during: Vec<SessionId>,
    /// While one window holds this file, agents of its own may work in the project.
    held: Option<File>,
}

/// What was in place, and perhaps what a save was about to write.
pub struct Before {
    placed: Files,
    next: Files,
    is_next: bool,
}

/// The name of the project's folder that stays the same however it is written.
pub fn real(root: &Path) -> PathBuf {
    fs::canonicalize(root).unwrap_or_else(|_| root.to_owned())
}

/// What openform keeps of a project is named after it and after its folder. Two copies
/// of one project have the same id, and an agent can write another one into it.
pub fn name(root: &Path, project: &ProjectId) -> String {
    format!("{}{}", project.as_str(), mark(root))
}

fn mark(root: &Path) -> String {
    let print = fingerprint(real(root).as_os_str().as_encoded_bytes());
    format!(".{}", &print[..16])
}

/// Whether the project that was at `before` is the one at `now`. While there is still
/// one at `before`, this is a copy of it.
pub fn is_same(before: &Path, now: &Path) -> bool {
    real(before) == real(now) || !before.join(MANIFEST).exists()
}

/// The one of this folder, or else those that have the id of this project. With neither,
/// the folder may have been moved and the id changed, with a link left in its place.
fn found(folder: &Path, root: &Path, project: &ProjectId) -> io::Result<Vec<PathBuf>> {
    // Also when openform's own folder is no folder. Then no agent started.
    let entries = match fs::read_dir(folder) {
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            return Ok(vec![]);
        }
        entries => entries?,
    };
    let (ends, starts) = (
        format!("{}.log", mark(root)),
        format!("{}.", project.as_str()),
    );
    let (mut same_id, mut others) = (Vec::new(), Vec::new());
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.ends_with(&ends) {
            return Ok(vec![entry.path()]);
        }
        if name.starts_with(&starts) && name.ends_with(".log") {
            same_id.push(entry.path());
        } else if name.ends_with(".log") {
            others.push(entry.path());
        }
    }
    if same_id.is_empty() {
        let is_here = |file: &PathBuf| {
            Watch::read(file.clone()).is_ok_and(|(watch, _)| real(&watch.root) == real(root))
        };
        same_id = others.into_iter().filter(is_here).collect();
    }
    same_id.sort();
    Ok(same_id)
}

fn packed(bytes: &[u8]) -> String {
    BASE64_STANDARD.encode(bytes)
}

fn print(files: &Files) -> BTreeMap<String, String> {
    let print = |(path, bytes): (&String, &Vec<u8>)| (path.clone(), fingerprint(bytes));
    files.iter().map(print).collect()
}

impl Watch {
    /// Notes what the project holds before an agent starts.
    pub fn start(
        folder: &Path,
        root: &Path,
        project: &ProjectId,
        now: &Files,
        list: Option<Vec<u8>>,
    ) -> io::Result<Self> {
        let mut watch = Self {
            file: folder.join(format!("{}.log", name(root, project))),
            root: real(root),
            size: 0,
            first_size: 0,
            placed: BTreeMap::new(),
            next: BTreeMap::new(),
            list,
            next_list: None,
            during: vec![],
            held: None,
        };
        files::make_folder(folder)?;
        watch.write_anew(now)?;
        watch.is_alone();
        Ok(watch)
    }

    /// Whether no other window has agents at work in this project. From then on this
    /// one is the one that may.
    pub fn is_alone(&mut self) -> bool {
        if self.held.is_none() {
            // Windows refuses to lock a file that is only open for adding to it.
            let file = File::options()
                .write(true)
                .create(true)
                .truncate(false)
                .open(self.held_at());
            self.held = file.ok().filter(|file| file.try_lock().is_ok());
        }
        self.held.is_some()
    }

    fn held_at(&self) -> PathBuf {
        self.file.with_extension("held")
    }

    /// Takes the place of `old`, which was of the same project.
    pub fn go_on_for(&mut self, old: Self) {
        if self.held.is_none() {
            self.held = old.held;
        }
    }

    /// Goes on being the one whose agents may work, though it does not watch any more.
    pub fn hold(self) -> Option<File> {
        self.held
    }

    /// Writes the whole of it, as it is known here.
    pub fn write_anew(&mut self, now: &Files) -> io::Result<()> {
        let files = now.iter().map(|(p, b)| (p.clone(), packed(b))).collect();
        let (root, during) = (self.root.clone(), self.during.clone());
        let text = Line::Start {
            root,
            during,
            files,
            list: self.list.as_deref().map(packed),
        }
        .text()?;
        let draft = self.file.with_extension("new");
        files::write(&draft, &text)?;
        files::replace(&draft, &self.file)?;
        if let Some(folder) = self.file.parent() {
            files::flush_folder(folder)?;
        }
        self.size = text.len() as u64;
        self.first_size = self.size;
        self.placed = print(now);
        self.next.clear();
        self.next_list = None;
        Ok(())
    }

    /// The one that a crash or another opening of the same project left, if any.
    pub fn left(
        folder: &Path,
        root: &Path,
        project: &ProjectId,
    ) -> io::Result<Option<(Self, Before)>> {
        for file in found(folder, root, project)? {
            let (mut watch, before) = match Self::read(file) {
                // Taken away since the folder was listed. That is as if it never was there.
                Err(why) if why.kind() == io::ErrorKind::NotFound => continue,
                read => read?,
            };
            if is_same(&watch.root, root) {
                watch.root = real(root);
                watch.is_alone();
                return Ok(Some((watch, before)));
            }
        }
        Ok(None)
    }

    fn read(file: PathBuf) -> io::Result<(Self, Before)> {
        let damaged = || io::Error::new(io::ErrorKind::InvalidData, "it is damaged");
        if file.is_dir() {
            return Err(damaged());
        }
        let text = files::read(&file)?;
        let bytes = |text: &String| BASE64_STANDARD.decode(text).map_err(|_| damaged());
        let mut lines = Vec::new();
        let mut all = text.split_inclusive(|b| *b == b'\n').peekable();
        while let Some(text) = all.next() {
            match text.strip_suffix(b"\n").and_then(Line::read) {
                Some(line) => lines.push((line, text.len() as u64)),
                // Only the last one can have been cut short.
                None if all.peek().is_none() => {}
                None => return Err(damaged()),
            }
        }
        let mut lines = lines.into_iter();
        let Some((first, first_size)) = lines.next() else {
            return Err(damaged());
        };
        let Line::Start {
            root,
            mut during,
            files,
            list,
        } = first
        else {
            return Err(damaged());
        };
        let mut placed = Files::new();
        for (path, text) in &files {
            placed.insert(path.clone(), bytes(text)?);
        }
        let list_of = |list: &Option<String>| list.as_ref().map(bytes).transpose();
        let mut list = list_of(&list)?;
        let mut next_list = None;
        let mut size = first_size;
        let mut next: Option<BTreeMap<String, Option<String>>> = None;
        let put = |to: &mut Files, next: &BTreeMap<String, Option<String>>| -> io::Result<()> {
            for (path, text) in next {
                match text {
                    Some(text) => to.insert(path.clone(), bytes(text)?),
                    None => to.remove(path),
                };
            }
            Ok(())
        };
        for (line, length) in lines {
            size += length;
            match line {
                Line::Start { .. } => return Err(damaged()),
                Line::Joined { session } => during.push(session),
                Line::Next { files } => next = Some(files),
                Line::Placed => put(&mut placed, &next.take().unwrap_or_default())?,
                Line::NextList { list } => next_list = Some(list_of(&list)?),
                Line::PlacedList => list = next_list.take().unwrap_or(list),
            }
        }
        let mut then = placed.clone();
        put(&mut then, next.as_ref().unwrap_or(&BTreeMap::new()))?;
        let watch = Self {
            file,
            root,
            size,
            first_size,
            placed: print(&placed),
            next: next
                .iter()
                .flatten()
                .map(|(path, _)| (path.clone(), then.get(path).map(|b| fingerprint(b))))
                .collect(),
            list,
            next_list,
            during,
            held: None,
        };
        let before = Before {
            is_next: next.is_some(),
            placed,
            next: then,
        };
        Ok((watch, before))
    }

    pub fn has(folder: &Path, root: &Path, project: &ProjectId) -> bool {
        found(folder, root, project).is_ok_and(|all| !all.is_empty())
    }

    /// Puts a damaged one where it is not read again. One of another folder stays,
    /// because this may be a copy of that project.
    pub fn set_aside(folder: &Path, root: &Path, project: &ProjectId) -> io::Result<()> {
        let ends = format!("{}.log", mark(root));
        for file in found(folder, root, project)? {
            if file.to_string_lossy().ends_with(&ends) {
                match files::replace(&file, &file.with_extension("damaged")) {
                    // It is gone already.
                    Err(why) if why.kind() == io::ErrorKind::NotFound => {}
                    done => done?,
                }
            }
        }
        Ok(())
    }

    /// Removes the one of a project that was in this folder before.
    pub fn forget(folder: &Path, root: &Path, project: &ProjectId) -> io::Result<()> {
        for file in found(folder, root, project)? {
            files::remove(&file)?;
        }
        Ok(())
    }

    pub fn during(&self) -> &[SessionId] {
        &self.during
    }

    pub fn join(&mut self, session: &SessionId) -> io::Result<()> {
        if !self.during.contains(session) {
            self.add(&Line::Joined {
                session: session.clone(),
            })?;
            self.during.push(session.clone());
        }
        Ok(())
    }

    fn add(&mut self, line: &Line) -> io::Result<()> {
        let text = line.text()?;
        files::append(&self.file, self.size, &text)?;
        self.size += text.len() as u64;
        Ok(())
    }

    /// Notes what a save is about to write. Must be done before it.
    pub fn next(&mut self, new: &Files) -> io::Result<()> {
        let mut changed = BTreeMap::new();
        let mut prints = BTreeMap::new();
        for (path, bytes) in new {
            let print = fingerprint(bytes);
            if self.placed.get(path) != Some(&print) {
                changed.insert(path.clone(), Some(packed(bytes)));
                prints.insert(path.clone(), Some(print));
            }
        }
        for path in self.placed.keys().filter(|p| !new.contains_key(*p)) {
            changed.insert(path.clone(), None);
            prints.insert(path.clone(), None);
        }
        // Also when nothing changed, because an earlier one may not have counted.
        if !changed.is_empty() || !self.next.is_empty() {
            self.add(&Line::Next { files: changed })?;
            self.next = prints;
        }
        Ok(())
    }

    /// Notes that what `next` said is in place, and is all of `now`.
    pub fn placed(&mut self, now: &Files) -> io::Result<()> {
        if self.next.is_empty() {
            return Ok(());
        }
        self.add(&Line::Placed)?;
        for (path, print) in std::mem::take(&mut self.next) {
            match print {
                Some(print) => self.placed.insert(path, print),
                None => self.placed.remove(&path),
            };
        }
        self.shorten(now)
    }

    fn shorten(&mut self, now: &Files) -> io::Result<()> {
        if self.size > ENOUGH + 2 * self.first_size {
            self.write_anew(now)?;
        }
        Ok(())
    }

    pub fn list(&self) -> Option<&[u8]> {
        self.list.as_deref()
    }

    /// `next` for `buying.json`.
    pub fn next_list(&mut self, list: Option<&[u8]>) -> io::Result<()> {
        self.add(&Line::NextList {
            list: list.map(packed),
        })?;
        self.next_list = Some(list.map(<[u8]>::to_vec));
        Ok(())
    }

    /// `placed` for `buying.json`.
    pub fn placed_list(&mut self, now: &Files) -> io::Result<()> {
        if let Some(list) = self.next_list.take() {
            self.list = list;
            self.add(&Line::PlacedList)?;
        }
        self.shorten(now)
    }

    /// Settles which list was the last that openform wrote, after a crash. When what is
    /// there is neither, it is the one that was about to be written.
    pub fn settle_list(&mut self, found: Option<&[u8]>) -> io::Result<()> {
        let Some(next) = self.next_list.take() else {
            return Ok(());
        };
        if found != self.list() {
            self.list = next;
        }
        // Or else the next crash would ask the same again, about another file.
        let list = self.list.clone();
        self.next_list(list.as_deref())?;
        self.next_list = None;
        self.add(&Line::PlacedList)
    }

    /// No agent works any more, and what they did was looked at.
    pub fn end(&self) -> io::Result<()> {
        files::remove(&self.file)?;
        // Without it, the next one makes it again.
        let _ = files::remove(&self.held_at());
        Ok(())
    }
}

impl Before {
    /// What the project held, now that every save is finished that had begun.
    pub fn when(self, now: &Files) -> Files {
        let there = |(path, bytes): (&String, &Vec<u8>)| {
            self.placed.get(path) != Some(bytes) && now.get(path) == Some(bytes)
        };
        let gone = |path: &String| !self.next.contains_key(path) && !now.contains_key(path);
        let is_old = |path: &&String| {
            self.placed.get(*path) != self.next.get(*path)
                && self.placed.get(*path) == now.get(*path)
        };
        let mut all = self.placed.keys().chain(self.next.keys());
        // All of a save is in place or none of it. When what it wrote has changed since
        // in every file, the save is what the user wanted last.
        let done = self.next.iter().any(there)
            || self.placed.keys().any(gone)
            || !all.any(|path| is_old(&path));
        if self.is_next && done {
            self.next
        } else {
            self.placed
        }
    }
}

#[cfg(test)]
mod tests;
