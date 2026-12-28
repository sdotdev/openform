//! Adds a commit to the Git repository that a folder is in, or makes one for it.
//!
//! openform writes it itself, so the user need not have Git installed, and nothing in
//! the folder can start a program: no hook runs and no setting is followed. It takes
//! the same lock files as Git, so both can work on one repository.

mod index;
mod objects;
mod place;
#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests;

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use index::{Entries, Entry, FILE, INNER, PROGRAM};
use objects::{Objects, Pack};
use place::Place;

use crate::files;
use crate::folder::locate;

type Id = [u8; 20];

/// Why nothing was added. The repository is as it was.
#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("Another program is working on this Git repository.")]
    Busy,
    #[error("Something is ready for the next commit already, and openform did not put it there.")]
    Staged,
    #[error("{0} has begun in this Git repository and is not finished.")]
    Unfinished(&'static str),
    #[error("openform cannot add to this Git repository, because {0}.")]
    NotThis(&'static str),
    #[error("{0} is a link, and openform does not follow links there.")]
    Link(String),
    #[error("{0} changed while it was added.")]
    Changed(String),
    #[error("{0} is damaged.")]
    Damaged(String),
    #[error("{file} could not be used: {why}")]
    Disk { file: String, why: io::Error },
}

impl GitError {
    fn damaged(path: &Path) -> Self {
        Self::Damaged(path.display().to_string())
    }

    pub fn next_step(&self) -> &'static str {
        match self {
            Self::Busy => "Wait until it is done, then try again.",
            Self::Staged => "Commit it with the program that you use for Git, then try again.",
            Self::Unfinished(_) => {
                "Finish it with the program that you use for Git, then try again."
            }
            Self::NotThis(_) => "Commit with the program that you use for Git.",
            Self::Link(_) => {
                "Put the file or folder itself there, or commit with the program that you use for Git."
            }
            Self::Changed(_) => "Try again.",
            Self::Damaged(_) => "Look at the repository with the program that you use for Git.",
            Self::Disk { .. } => {
                "Check that the disk is connected and has space, and that you may change this folder. Then try again."
            }
        }
    }
}

trait At<T> {
    fn at(self, path: &Path) -> Result<T, GitError>;
}

impl<T> At<T> for io::Result<T> {
    fn at(self, path: &Path) -> Result<T, GitError> {
        self.map_err(|why| GitError::Disk {
            file: path.display().to_string(),
            why,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Commit,
    Tree,
    Blob,
    Tag,
}

impl Kind {
    const ALL: [Self; 4] = [Self::Commit, Self::Tree, Self::Blob, Self::Tag];

    fn name(self) -> &'static str {
        match self {
            Self::Commit => "commit",
            Self::Tree => "tree",
            Self::Blob => "blob",
            Self::Tag => "tag",
        }
    }

    fn number(self) -> u8 {
        self as u8 + 1
    }

    fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.name() == name)
    }

    fn numbered(number: u8) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.number() == number)
    }
}

fn hex(id: &Id) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Id> {
    let mut id = Id::default();
    if text.len() != 40 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    for (n, byte) in id.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * n..2 * n + 2], 16).ok()?;
    }
    Some(id)
}

/// Who made a commit, what they say of it, and when.
pub struct Words<'a> {
    pub name: &'a str,
    pub message: &'a str,
    pub at: jiff::Timestamp,
}

/// openform knows no address of the user, and Git wants one.
const ADDRESS: &str = "openform@openform.invalid";
/// The rest of openform writes files as they are, so Git must not change them.
const CONFIG: &str = "[core]
\trepositoryformatversion = 0
\tbare = false
\tlogallrefupdates = true
\tautocrlf = false
[openform]
\tmade = true
";
const HEAD: &str = "HEAD";
const INDEX: &str = "index";
/// The next list, before the commit counts. See [`Repository::finish_last`].
const NEXT: &str = "openform-index";
const DRAFT: &str = "openform-draft";

/// Far more than any list of files or of branches takes.
const MOST_READ: u64 = 512 << 20;
/// A text that is larger is kept as it is, whatever the ends of its lines.
const MOST_LINES: u64 = 8 << 20;

pub struct Repository {
    /// The folder that the repository is about.
    top: Place,
    git: Place,
    /// The folder that is committed, with `/` at its end. Empty when it is the whole.
    prefix: String,
    settings: Settings,
}

#[derive(Default)]
struct Settings {
    is_ours: bool,
    /// Whether the system says which files are programs.
    knows_programs: bool,
}

impl Repository {
    /// The repository that a folder is in, if there is one.
    pub fn find(folder: &Path) -> Result<Option<Self>, GitError> {
        for top in folder.ancestors() {
            let git = top.join(".git");
            match fs::symlink_metadata(&git) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e).at(&git),
                Ok(found) if !found.is_dir() => {
                    return Err(GitError::NotThis(
                        "its history is kept in another folder, as in a second work folder or a submodule",
                    ));
                }
                Ok(_) => {}
            }
            let git = Place::new(git);
            // Without this Git does not take it for one either.
            if !git.has(HEAD)? {
                continue;
            }
            let Ok(inside) = folder.strip_prefix(top) else {
                continue;
            };
            let mut prefix = String::new();
            for part in inside {
                let part = part.to_str().ok_or(GitError::NotThis(
                    "a folder above the project has a name that openform cannot write",
                ))?;
                prefix.push_str(part);
                prefix.push('/');
            }
            let settings = Settings::read(&git)?;
            return Ok(Some(Self {
                top: Place::new(top.to_owned()),
                git,
                prefix,
                settings,
            }));
        }
        Ok(None)
    }

    /// Makes one in a folder that is in none.
    pub fn make(folder: &Path) -> Result<Self, GitError> {
        let git = Place::new(Place::new(folder.to_owned()).make_folder(".git")?);
        for name in ["objects/pack", "objects/info", "refs/heads", "refs/tags"] {
            git.make_folder(name)?;
        }
        let programs = format!("[core]\n\tfilemode = {}\n", cfg!(unix));
        git.write("config", DRAFT, format!("{CONFIG}{programs}").as_bytes())?;
        // It is a repository from the moment that this one is there.
        git.write(HEAD, DRAFT, b"ref: refs/heads/main\n")?;
        files::flush_folder(git.folder()).at(git.folder())?;
        Ok(Self {
            top: Place::new(folder.to_owned()),
            settings: Settings::read(&git)?,
            git,
            prefix: String::new(),
        })
    }

    /// Whether openform made it for this folder. To any other it adds nothing without
    /// being asked.
    pub fn is_ours(&self) -> bool {
        self.settings.is_ours && self.prefix.is_empty()
    }

    /// Adds one commit with these files, on the branch that is chosen. A file that the
    /// repository has and that is not among them stays in it as it was, as long as it
    /// is in the folder. Gives nothing when nothing is different. The paths are from the
    /// folder that was given to [`Self::find`], with `/` between the parts.
    pub fn commit(&self, paths: &[String], words: &Words) -> Result<Option<String>, GitError> {
        let _lock = Lock::take(&self.git, INDEX)?;
        self.is_at_rest()?;
        self.changes_nothing(paths)?;
        let branch = self.branch()?;
        let last = self.resolve(&branch)?;
        let objects = Objects::new(&self.git);
        let said = last.map(|id| objects.commit(&id)).transpose()?;
        self.finish_last(&objects, said.as_ref())?;

        let (old, looked) = self.list()?;
        let is_committed = match &said {
            Some(said) => tree_of(&old)? == said.tree,
            None => old.is_empty(),
        };
        if !is_committed {
            return Err(GitError::Staged);
        }
        let mut pack = Pack::new(&objects);
        let entries = self.entries(&old, looked, paths, &objects, &mut pack)?;
        let tree = index::trees(&entries, &mut |kind, bytes| pack.add(kind, bytes))?;
        if said.is_some_and(|said| said.tree == tree) {
            return Ok(None);
        }
        let name = plain(words.name);
        let name = if name.is_empty() { "openform" } else { &name };
        let who = format!("{name} <{ADDRESS}> {} +0000", words.at.as_second());
        let parent = last.map_or(String::new(), |id| format!("parent {}\n", hex(&id)));
        let message = words.message.replace('\0', "");
        let message = message.trim();
        let text = format!(
            "tree {}\n{parent}author {who}\ncommitter {who}\n\n{message}\n",
            hex(&tree)
        );
        let id = pack.add(Kind::Commit, text.as_bytes())?;
        pack.finish()?;

        self.git.write_draft(NEXT, &index::write(&entries))?;
        self.move_branch(&branch, last, &id)?;
        // The commit counts from here on. What is left is done by the next one as well.
        let subject = message.lines().next().unwrap_or_default();
        self.note(&branch, last, &id, &format!("{who}\tcommit: {subject}\n"));
        if self.git.put(NEXT, INDEX).is_ok() {
            let _ = files::flush_folder(self.git.folder());
        }
        Ok(Some(hex(&id)))
    }

    /// Git has begun something that a commit in between would spoil.
    fn is_at_rest(&self) -> Result<(), GitError> {
        for (name, what) in [
            ("MERGE_HEAD", "A merge"),
            ("CHERRY_PICK_HEAD", "A cherry-pick"),
            ("REVERT_HEAD", "A revert"),
            ("rebase-merge", "A rebase"),
            ("rebase-apply", "A rebase"),
            ("BISECT_LOG", "A bisect"),
        ] {
            if self.git.has(name)? {
                return Err(GitError::Unfinished(what));
            }
        }
        for (name, why) in [
            ("commondir", "its history is kept in another folder"),
            (
                "objects/info/alternates",
                "a part of its history is kept in another folder",
            ),
        ] {
            if self.git.has(name)? {
                return Err(GitError::NotThis(why));
            }
        }
        Ok(())
    }

    /// Git LFS and the like keep something else than the file. openform would put the
    /// file itself in, for all who use the repository.
    fn changes_nothing(&self, paths: &[String]) -> Result<(), GitError> {
        const NAME: &str = ".gitattributes";
        let above = self
            .prefix
            .match_indices('/')
            .map(|(n, _)| &self.prefix[..=n]);
        let above = std::iter::once("").chain(above);
        let mut all: Vec<String> = above.map(|folder| format!("{folder}{NAME}")).collect();
        let inside = paths.iter().filter(|p| p.rsplit('/').next() == Some(NAME));
        all.extend(inside.map(|p| format!("{}{p}", self.prefix)));
        let mut texts = vec![self.git.read("info/attributes", MOST_LINES)?];
        for path in &all {
            texts.push(self.top.read(path, MOST_LINES)?);
        }
        for text in texts.into_iter().flatten() {
            let text = String::from_utf8_lossy(&text);
            let mut words = text
                .lines()
                .filter(|line| !line.trim_start().starts_with('#'))
                .flat_map(str::split_whitespace);
            if words.any(|w| {
                w == "ident" || w.starts_with("filter=") || w.starts_with("working-tree-encoding=")
            }) {
                return Err(GitError::NotThis(
                    "it keeps some files in another form, as Git LFS does",
                ));
            }
        }
        Ok(())
    }

    fn branch(&self) -> Result<String, GitError> {
        let bad = || GitError::Damaged(".git/HEAD".into());
        let text = self.git.read(HEAD, 4096)?.ok_or_else(bad)?;
        let text = String::from_utf8(text).map_err(|_| bad())?;
        let text = text.trim_end();
        if unhex(text).is_some() {
            return Err(GitError::NotThis("no branch is chosen in it"));
        }
        let name = text.strip_prefix("ref:").map(str::trim);
        name.filter(|name| is_branch(name))
            .map(str::to_owned)
            .ok_or_else(bad)
    }

    fn resolve(&self, branch: &str) -> Result<Option<Id>, GitError> {
        if let Some(text) = self.git.read(branch, 4096)? {
            let id = unhex(String::from_utf8_lossy(&text).trim_end());
            let bad = || GitError::Damaged(format!(".git/{branch}"));
            return id.map(Some).ok_or_else(bad);
        }
        // Where Git puts them when it tidies up.
        let text = self.git.read("packed-refs", MOST_READ)?.unwrap_or_default();
        let text = String::from_utf8_lossy(&text);
        let mut lines = text.lines().filter_map(|line| line.split_once(' '));
        Ok(lines.find_map(|(id, name)| unhex(id).filter(|_| name == branch)))
    }

    /// The list of files, and when it was written.
    fn list(&self) -> Result<(Entries, u64), GitError> {
        let Some((_, found)) = self.git.open(INDEX)? else {
            return Ok(Default::default());
        };
        let bytes = self.git.read(INDEX, MOST_READ)?.unwrap_or_default();
        Ok((index::read(&bytes)?, date(&found).0.into()))
    }

    /// After a crash the commit can be there and the list still be the old one. Git
    /// would show all of it as undone.
    fn finish_last(&self, objects: &Objects, said: Option<&objects::Said>) -> Result<(), GitError> {
        let Some(bytes) = self.git.read(NEXT, MOST_READ)? else {
            return Ok(());
        };
        if let (Some(said), Ok(entries)) = (said, index::read(&bytes)) {
            let before = match &said.parent {
                Some(id) => Some(objects.commit(id)?.tree),
                None => None,
            };
            let (old, _) = self.list()?;
            let was_before = match before {
                Some(tree) => tree_of(&old)? == tree,
                None => old.is_empty(),
            };
            if was_before && tree_of(&entries)? == said.tree {
                return self.git.put(NEXT, INDEX);
            }
        }
        let next = self.git.at(NEXT)?;
        files::remove(&next).at(&next)
    }

    fn entries(
        &self,
        old: &Entries,
        looked: u64,
        paths: &[String],
        objects: &Objects,
        pack: &mut Pack,
    ) -> Result<Entries, GitError> {
        let mut entries = Entries::new();
        let mut inner = Vec::new();
        for (path, entry) in old {
            let stays = match path.strip_prefix(self.prefix.as_bytes()) {
                None => true,
                Some(_) if entry.mode == INNER => true,
                Some(_) => is_there(self.top.folder(), path),
            };
            if stays {
                entries.insert(path.clone(), entry.clone());
            }
            if entry.mode == INNER {
                inner.push([path, &b"/"[..]].concat());
            }
        }
        // On Windows and macOS one file can answer to two names. The new one counts.
        let mut folded: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        for path in entries.keys() {
            let text = String::from_utf8_lossy(path).to_lowercase();
            folded.insert(text, path.clone());
        }
        for path in paths {
            if path.split('/').any(is_git) {
                return Err(GitError::NotThis(
                    "a file has a name that belongs to Git itself",
                ));
            }
            let name = format!("{}{path}", self.prefix);
            let path = name.clone().into_bytes();
            if inner.iter().any(|inner| path.starts_with(inner)) {
                continue;
            }
            // It went just now, so the commit is made without it.
            let Some((file, found)) = self.top.open(&name)? else {
                entries.remove(&path);
                continue;
            };
            let place = locate(self.top.folder(), &name);
            if let Some(other) = folded.get(&name.to_lowercase())
                && *other != path
                && std::str::from_utf8(other).is_ok_and(|other| {
                    let other = locate(self.top.folder(), other);
                    fs::symlink_metadata(&other).is_ok_and(|found| found.is_file())
                        && same_file::is_same_file(other, &place).unwrap_or(false)
                })
            {
                entries.remove(other);
            }
            let before = old.get(&path).filter(|e| e.mode & 0o170_000 == 0o100_000);
            let entry = Entry {
                mode: self.mode(&found, before),
                size: found.len() as u32,
                changed: date(&found),
                ..before.cloned().unwrap_or(Entry {
                    mode: FILE,
                    id: Id::default(),
                    size: 0,
                    changed: (0, 0),
                    leave: false,
                })
            };
            // As Git does it. A file that changed right before the list was written can
            // have changed again within the same tick of the clock.
            let is_known = before.is_some_and(|b| {
                (b.size, b.changed) == (entry.size, entry.changed)
                    && u64::from(entry.changed.0) + 3 < looked
            });
            let id = match before {
                Some(before) if is_known => before.id,
                Some(before) => match self.as_before(&name, found.len(), before, objects)? {
                    Some(bytes) => pack.add(Kind::Blob, &bytes)?,
                    None => pack.add_file(file, &place)?,
                },
                None => pack.add_file(file, &place)?,
            };
            entries.insert(path, Entry { id, ..entry });
        }
        Ok(entries)
    }

    /// Git for Windows gives lines another end in the folder than in the repository. A
    /// text that has none of them there gets none from openform either, or each line of
    /// it would count as changed.
    fn as_before(
        &self,
        name: &str,
        size: u64,
        before: &Entry,
        objects: &Objects,
    ) -> Result<Option<Vec<u8>>, GitError> {
        if self.is_ours() || size > MOST_LINES {
            return Ok(None);
        }
        let bytes = self.top.read(name, MOST_LINES)?.unwrap_or_default();
        let has_ends = bytes.windows(2).any(|two| two == b"\r\n");
        if !has_ends || bytes.contains(&0) || objects.read(&before.id)?.1.contains(&b'\r') {
            return Ok(None);
        }
        let mut out = Vec::with_capacity(bytes.len());
        for (n, byte) in bytes.iter().enumerate() {
            if *byte != b'\r' || bytes.get(n + 1) != Some(&b'\n') {
                out.push(*byte);
            }
        }
        Ok(Some(out))
    }

    fn mode(&self, found: &fs::Metadata, before: Option<&Entry>) -> u32 {
        #[cfg(unix)]
        if self.settings.knows_programs {
            use std::os::unix::fs::PermissionsExt as _;
            let is_program = found.permissions().mode() & 0o100 != 0;
            return if is_program { PROGRAM } else { FILE };
        }
        let _ = found;
        before.map_or(FILE, |b| b.mode)
    }

    fn move_branch(&self, branch: &str, last: Option<Id>, id: &Id) -> Result<(), GitError> {
        let folder = branch.rsplit_once('/').map_or("refs", |(folder, _)| folder);
        let folder = self.git.make_folder(folder)?;
        let _lock = Lock::take(&self.git, branch)?;
        if self.resolve(branch)? != last {
            return Err(GitError::Busy);
        }
        let text = format!("{}\n", hex(id));
        self.git.write(branch, DRAFT, text.as_bytes())?;
        // It counts already, so a failure here must not say that it does not.
        let _ = files::flush_folder(&folder);
        Ok(())
    }

    /// Git's own record of where a branch was, from which it can be brought back. The
    /// commit does not depend on it.
    fn note(&self, branch: &str, last: Option<Id>, id: &Id, what: &str) {
        let line = format!("{} {} {what}", hex(&last.unwrap_or_default()), hex(id));
        for name in [HEAD, branch] {
            let add = || -> Result<(), GitError> {
                let name = format!("logs/{name}");
                let folder = name.rsplit_once('/').map_or("logs", |(folder, _)| folder);
                self.git.make_folder(folder)?;
                // Anything but an ordinary file is left alone.
                drop(self.git.open(&name)?);
                let path = self.git.at(&name)?;
                let mut file = File::options()
                    .create(true)
                    .append(true)
                    .open(&path)
                    .at(&path)?;
                file.write_all(line.as_bytes()).at(&path)
            };
            let _ = add();
        }
    }
}

impl Settings {
    /// Refuses what openform would do wrong. All else is Git's own affair.
    fn read(git: &Place) -> Result<Self, GitError> {
        let text = git.read("config", MOST_LINES)?.unwrap_or_default();
        let text = String::from_utf8_lossy(&text);
        let mut settings = Self {
            knows_programs: true,
            is_ours: false,
        };
        let mut section = String::new();
        for line in text.lines() {
            let mut line = line.trim();
            if let Some(rest) = line.strip_prefix('[')
                && let Some((name, rest)) = rest.split_once(']')
            {
                section = name.trim().to_lowercase();
                line = rest.trim();
            }
            let line = line.split(['#', ';']).next().unwrap_or_default();
            let (key, value) = line.split_once('=').unwrap_or((line, "true"));
            let (key, value) = (key.trim().to_lowercase(), value.replace('"', ""));
            let value = value.trim().to_lowercase();
            let is_on = matches!(&*value, "true" | "yes" | "on" | "1");
            let why = match (&*section, &*key) {
                (_, "") => continue,
                ("extensions", _) => "it uses a newer way to keep its history",
                ("core", "bare") if is_on => "it has no files of its own",
                ("core", "worktree") => "its files are in another folder",
                ("core", "sparsecheckout") if is_on => "it holds only some of its files here",
                ("core", "filemode") => {
                    settings.knows_programs = is_on;
                    continue;
                }
                ("openform", "made") => {
                    settings.is_ours = is_on;
                    continue;
                }
                _ => continue,
            };
            return Err(GitError::NotThis(why));
        }
        Ok(settings)
    }
}

/// Holds what Git holds while it changes a file: one beside it that ends in `.lock`.
struct Lock {
    path: PathBuf,
    /// Held as long as openform runs, so that one of openform's that was left behind
    /// by a crash can be told from one that is used.
    file: Option<File>,
}

const OURS: &[u8] = b"openform\n";

impl Lock {
    fn take(git: &Place, name: &str) -> Result<Self, GitError> {
        let path = git.at(&format!("{name}.lock"))?;
        match Self::make(&path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            made => return made.at(&path),
        }
        if !Self::remove_left_behind(&path).at(&path)? {
            return Err(GitError::Busy);
        }
        match Self::make(&path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(GitError::Busy),
            made => made.at(&path),
        }
    }

    fn make(path: &Path) -> io::Result<Self> {
        files::fault::step("lock", path)?;
        let mut file = File::options().write(true).create_new(true).open(path)?;
        let lock = |file: &mut File| {
            file.write_all(OURS)?;
            file.try_lock().map_err(io::Error::from)
        };
        let locked = lock(&mut file);
        let made = Self {
            path: path.to_owned(),
            file: Some(file),
        };
        locked.map(|()| made)
    }

    fn remove_left_behind(path: &Path) -> io::Result<bool> {
        if !fs::symlink_metadata(path).is_ok_and(|found| found.is_file()) {
            return Ok(false);
        }
        let mut file = match File::open(path) {
            // It is gone by now.
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(true),
            file => file?,
        };
        // Held until it is removed, so that no other openform removes a newer one.
        if file.try_lock().is_err() {
            return Ok(false);
        }
        let mut bytes = Vec::new();
        io::Read::by_ref(&mut file)
            .take(100)
            .read_to_end(&mut bytes)?;
        if bytes != OURS {
            return Ok(false);
        }
        files::remove(path).map(|()| true)
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        // Windows does not remove a file that is open.
        drop(self.file.take());
        let _ = files::remove(&self.path);
    }
}

fn tree_of(entries: &Entries) -> Result<Id, GitError> {
    index::trees(entries, &mut |kind, bytes| Ok(objects::id_of(kind, bytes)))
}

/// Whether a file or a link is still there. A folder in its place is not it.
fn is_there(top: &Path, path: &[u8]) -> bool {
    #[cfg(unix)]
    let path = {
        use std::os::unix::ffi::OsStrExt as _;
        top.join(std::ffi::OsStr::from_bytes(path))
    };
    #[cfg(not(unix))]
    let path = locate(top, &String::from_utf8_lossy(path));
    fs::symlink_metadata(path).is_ok_and(|found| !found.is_dir())
}

fn date(found: &fs::Metadata) -> (u32, u32) {
    let since = found.modified().ok();
    let since = since.and_then(|at| at.duration_since(UNIX_EPOCH).ok());
    since.map_or((0, 0), |s| (s.as_secs() as u32, s.subsec_nanos()))
}

/// Whether Git, or a system that forgets capitals, takes this name for `.git`.
fn is_git(part: &str) -> bool {
    let is_seen = |c: &char| !matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let part: String = part.to_lowercase().chars().filter(is_seen).collect();
    // Windows ends a name at a colon.
    let part = part.split(':').next().unwrap_or_default();
    let part = part.trim_end_matches(['.', ' ']);
    part.is_empty() || part == ".git" || part == "git~1" || part.contains('\\')
}

/// Whether a name can be a branch, and a file below `refs/heads`.
fn is_branch(name: &str) -> bool {
    let is_part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with('.')
            && !part.ends_with(".lock")
    };
    name.strip_prefix("refs/heads/")
        .is_some_and(|rest| rest.split('/').all(is_part))
        && !name.contains(['\\', ':', '?', '*', '[', '~', '^', ' ', '"', '<', '>', '|'])
        && !name.contains("..")
        && !name.chars().any(char::is_control)
}

/// A name as a commit can hold it.
fn plain(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>'))
        .collect();
    name.trim().to_owned()
}
