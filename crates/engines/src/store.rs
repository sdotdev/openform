//! The engines folder: one copy of each engine, shared by every project.
//!
//! `<root>/<id>/<version>/` holds an installed engine. Downloads and unpacking
//! happen in `<root>/.work`, on the same disk, so the final move is one step.

use std::collections::BTreeSet;
use std::fs::{self, DirEntry, File, OpenOptions, TryLockError};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::kinds::ExactProgram;
use openform_gate::{Permit, Wanted};
use serde::{Deserialize, Serialize};

use crate::download::Limits;
use crate::unpack::{Room, safe, set_mode, unpack};
use crate::{Engine, Error, Progress, download};

const MARK: &str = "openform-engine.json";
const WORK: &str = ".work";

/// Windows refuses to move or delete a folder while anything holds a file in it
/// open, as a virus scanner does right after a program is written.
const HELD: Duration = Duration::from_secs(5);

/// An engine that is ready, as written in its folder.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Installed {
    pub id: String,
    pub name: String,
    pub version: String,
    pub licence: String,
    pub source: String,
    #[serde(skip)]
    pub folder: PathBuf,
}

pub struct Engines {
    root: PathBuf,
    limits: Limits,
}

impl Engines {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            limits: Limits::default(),
        }
    }

    /// How long a server may send nothing before the download gives up.
    #[must_use]
    pub fn with_silence_limit(mut self, limit: Duration) -> Self {
        self.limits.silence = limit;
        self
    }

    /// How long one request may carry a file before it is asked for again, from
    /// where it stopped. It bounds how long an abandoned request can linger.
    #[must_use]
    pub fn with_request_limit(mut self, limit: Duration) -> Self {
        self.limits.request = limit;
        self
    }

    /// The question for the gate: every program with its version and checksum,
    /// and every host. Only a yes to it lets [`Engines::install`] fetch.
    pub fn wanted(engine: &Engine) -> Wanted {
        let title = format!(
            "Download {} {}: {} to fetch, {} on disk, licence {}",
            engine.name,
            engine.version,
            megabytes(download_bytes(engine)),
            megabytes(engine.installed_bytes),
            engine.licence
        );
        let hosts = hosts(engine);
        let hosts: Vec<_> = hosts.iter().map(|(h, p)| (h.as_str(), *p)).collect();
        Wanted::install(&title, &programs(engine), &hosts)
    }

    /// The installed copy of exactly this version. Reads the disk only, so it
    /// works without a network.
    pub fn find(&self, engine: &Engine) -> Option<Installed> {
        read(&self.root.join(&engine.id).join(&engine.version))
    }

    /// Downloads, checks, unpacks and puts an engine in place.
    pub fn install(
        &self,
        engine: &Engine,
        permit: &Permit,
        cancel: &AtomicBool,
        mut progress: impl FnMut(Progress),
    ) -> Result<Installed, Error> {
        safe(&engine.id)?;
        safe(&engine.version)?;
        if let Some(installed) = self.find(engine) {
            return Ok(installed);
        }
        // Before anything is fetched: a yes to another version covers nothing.
        for program in programs(engine) {
            permit
                .program(&program)
                .map_err(|_| Error::NotApproved(engine.name.clone()))?;
        }
        let _lock = self.lock(&engine.id)?;
        if let Some(installed) = self.find(engine) {
            return Ok(installed);
        }
        let work = self.root.join(WORK);
        let total = download_bytes(engine);
        let mut before = 0;
        let mut archives = Vec::new();
        for part in &engine.parts {
            safe(&part.sha256)?;
            let archive = work.join(&part.sha256);
            download::fetch(
                part,
                &archive,
                cancel,
                &self.limits,
                |host, port| permit.host(host, port).is_ok(),
                |done| {
                    progress(Progress {
                        done: before + done,
                        total,
                    });
                },
            )?;
            before += part.bytes;
            archives.push(archive);
        }

        let staging = work.join(format!("{}-new", engine.id));
        clear(&staging)?;
        let built = build(engine, &archives, &staging, cancel);
        let target = self.root.join(&engine.id).join(&engine.version);
        let placed = built.and_then(|()| {
            clear(&target)?;
            let parent = self.root.join(&engine.id);
            fs::create_dir_all(&parent).map_err(|e| Error::disk(&parent, e))?;
            patiently(HELD, || fs::rename(&staging, &target)).map_err(|e| Error::disk(&target, e))
        });
        if let Err(failed) = placed {
            clear(&staging)?;
            return Err(failed);
        }
        for archive in archives {
            fs::remove_file(&archive).map_err(|e| Error::disk(&archive, e))?;
        }
        read(&target).ok_or_else(|| Error::Unsafe("its own record cannot be read back".into()))
    }

    /// Every installed engine, in order of name and version.
    pub fn list(&self) -> Result<Vec<Installed>, Error> {
        let mut found = Vec::new();
        for id in folders(&self.root)? {
            if id.file_name().is_some_and(|n| n == WORK) {
                continue;
            }
            found.extend(folders(&id)?.iter().filter_map(|v| read(v)));
        }
        found.sort_by(|a, b| (&a.id, &a.version).cmp(&(&b.id, &b.version)));
        Ok(found)
    }

    /// Bytes an engine takes up: every version, and anything half downloaded.
    pub fn usage(&self, id: &str) -> Result<u64, Error> {
        safe(id)?;
        size(&self.root.join(id))
    }

    /// Bytes held by downloads that have not finished.
    pub fn unfinished(&self) -> Result<u64, Error> {
        size(&self.root.join(WORK))
    }

    /// Bytes of this exact engine's files that have arrived and not been used.
    pub fn received(&self, engine: &Engine) -> u64 {
        let work = self.root.join(WORK);
        engine
            .parts
            .iter()
            .map(|part| {
                let whole = work.join(&part.sha256);
                fs::metadata(&whole)
                    .or_else(|_| fs::metadata(work.join(format!("{}.part", part.sha256))))
                    .map_or(0, |m| m.len())
            })
            .sum()
    }

    /// Bytes of this engine that are no part of the listed version: older versions,
    /// and what an install or a removal that was cut off left behind.
    pub fn leftovers(&self, engine: &Engine) -> Result<u64, Error> {
        let mut total = 0;
        for folder in self.left_over(engine)? {
            total += size(&folder)?;
        }
        Ok(total)
    }

    /// Removes those, and leaves the listed version.
    pub fn remove_leftovers(&self, engine: &Engine) -> Result<(), Error> {
        let _lock = self.lock(&engine.id)?;
        for folder in self.left_over(engine)? {
            clear(&folder)?;
        }
        Ok(())
    }

    fn left_over(&self, engine: &Engine) -> Result<Vec<PathBuf>, Error> {
        safe(&engine.id)?;
        safe(&engine.version)?;
        let work = self.root.join(WORK);
        let listed = self.root.join(&engine.id).join(&engine.version);
        let mut found = folders(&self.root.join(&engine.id))?;
        found.retain(|folder| *folder != listed);
        for name in ["old", "new"] {
            let folder = work.join(format!("{}-{name}", engine.id));
            if fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir()) {
                found.push(folder);
            }
        }
        Ok(found)
    }

    /// Removes every version of an engine, and any unfinished download.
    pub fn remove(&self, engine: &Engine) -> Result<(), Error> {
        safe(&engine.id)?;
        let _lock = self.lock(&engine.id)?;
        self.discard(&engine.id)?;
        let work = self.root.join(WORK);
        for part in &engine.parts {
            safe(&part.sha256)?;
            for name in [part.sha256.clone(), format!("{}.part", part.sha256)] {
                let path = work.join(name);
                if path.exists() {
                    fs::remove_file(&path).map_err(|e| Error::disk(&path, e))?;
                }
            }
        }
        Ok(())
    }

    /// Empties the engines folder: every engine, also ones an older openform
    /// installed, and every unfinished download. Refused while one is changing.
    pub fn remove_all(&self) -> Result<(), Error> {
        // A first install has no folder of its own yet, only its lock.
        let work = self.root.join(WORK);
        not_a_link(&self.root)?;
        not_a_link(&work)?;
        let mut installed = BTreeSet::new();
        for folder in folders(&self.root)? {
            installed.extend(
                folder
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(str::to_owned),
            );
        }
        installed.remove(WORK);
        let mut ids = installed.clone();
        for entry in entries(&work)? {
            let name = entry.file_name();
            ids.extend(
                name.to_str()
                    .and_then(|n| n.strip_suffix(".lock"))
                    .map(str::to_owned),
            );
        }
        // All of them before anything is removed, and until it all is.
        let locks = ids.iter().map(|id| self.lock(id));
        let _locks = locks.collect::<Result<Vec<_>, _>>()?;
        for id in &installed {
            self.discard(id)?;
        }
        // The lock files stay: one removed while held would lock nobody out.
        for entry in entries(&work)? {
            let path = entry.path();
            if path.extension().is_some_and(|e| e == "lock") {
                continue;
            }
            if path.is_dir() {
                clear(&path)?;
            } else {
                patiently(HELD, || fs::remove_file(&path)).map_err(|e| Error::disk(&path, e))?;
            }
        }
        Ok(())
    }

    /// The installed and half unpacked folders of one engine. Call with its lock.
    fn discard(&self, id: &str) -> Result<(), Error> {
        let work = self.root.join(WORK);
        let folder = self.root.join(id);
        let away = work.join(format!("{id}-old"));
        // Also what an earlier removal that was cut off left there.
        clear(&away)?;
        if folder.exists() {
            // Moved away first, so that a removal that stops half way never
            // leaves something that still looks installed.
            patiently(HELD, || fs::rename(&folder, &away)).map_err(|e| Error::disk(&folder, e))?;
            clear(&away)?;
        }
        clear(&work.join(format!("{id}-new")))
    }

    /// Held while one engine changes, also against another openform process.
    fn lock(&self, id: &str) -> Result<Lock, Error> {
        let work = self.root.join(WORK);
        let path = work.join(format!("{id}.lock"));
        for each in [&self.root, &work, &self.root.join(id), &path] {
            not_a_link(each)?;
        }
        fs::create_dir_all(&work).map_err(|e| Error::disk(&work, e))?;
        let file = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|e| Error::disk(&path, e))?;
        match file.try_lock() {
            Ok(()) => Ok(Lock(file)),
            Err(TryLockError::WouldBlock) => Err(Error::Busy(id.to_owned())),
            Err(TryLockError::Error(e)) => Err(Error::disk(&path, e)),
        }
    }
}

struct Lock(File);

impl Drop for Lock {
    /// Closing the file is not enough. A program that openform starts at this moment
    /// has it open too, for as long as its start takes, and would hold the lock.
    fn drop(&mut self) {
        drop(self.0.unlock());
    }
}

pub fn download_bytes(engine: &Engine) -> u64 {
    engine.parts.iter().map(|p| p.bytes).sum()
}

/// What a yes has to name.
pub fn programs(engine: &Engine) -> Vec<ExactProgram> {
    engine
        .parts
        .iter()
        .map(|part| ExactProgram {
            name: part.name.clone(),
            version: part.version.clone(),
            sha256: part.sha256.clone(),
        })
        .collect()
}

/// Every host a download of this engine may reach, each once.
pub fn hosts(engine: &Engine) -> Vec<(String, u16)> {
    let listed = engine
        .parts
        .iter()
        .filter_map(|p| download::host_of(&p.url));
    let onward = engine.redirects.iter().filter_map(|redirect| {
        // A bare name means https.
        download::host_of(redirect).or_else(|| download::host_of(&format!("https://{redirect}/")))
    });
    let mut all: Vec<_> = listed.chain(onward).collect();
    all.sort();
    all.dedup();
    all
}

fn megabytes(bytes: u64) -> String {
    format!("{} MB", (bytes + 500_000) / 1_000_000)
}

fn build(
    engine: &Engine,
    archives: &[PathBuf],
    staging: &Path,
    cancel: &AtomicBool,
) -> Result<(), Error> {
    let mut room = Room {
        bytes: engine.most_bytes,
    };
    for (part, archive) in engine.parts.iter().zip(archives) {
        unpack(archive, part.format, &part.keep, staging, &mut room, cancel)?;
    }
    for (name, contents, program) in &engine.added {
        safe(name)?;
        add(&staging.join(name), contents.as_bytes(), *program)?;
    }
    if engine.licence_files.is_empty() {
        return Err(Error::NoLicence("none is named".into()));
    }
    for name in &engine.licence_files {
        safe(name)?;
        if fs::metadata(staging.join(name)).map_or(true, |m| !m.is_file() || m.len() == 0) {
            return Err(Error::NoLicence(name.clone()));
        }
    }
    let record = Installed {
        id: engine.id.clone(),
        name: engine.name.clone(),
        version: engine.version.clone(),
        licence: engine.licence.clone(),
        source: engine.source.clone(),
        folder: PathBuf::new(),
    };
    let text = serde_json::to_vec_pretty(&record).map_err(|e| Error::Unsafe(e.to_string()))?;
    add(&staging.join(MARK), &text, false)
}

fn add(path: &Path, contents: &[u8], program: bool) -> Result<(), Error> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(|e| Error::disk(folder, e))?;
    }
    let mut file = File::create_new(path).map_err(|e| Error::disk(path, e))?;
    file.write_all(contents)
        .and_then(|()| set_mode(&file, program))
        .and_then(|()| file.sync_all())
        .map_err(|e| Error::disk(path, e))
}

fn read(folder: &Path) -> Option<Installed> {
    let text = fs::read(folder.join(MARK)).ok()?;
    let mut installed: Installed = serde_json::from_slice(&text).ok()?;
    installed.folder = folder.to_owned();
    Some(installed)
}

/// openform makes no link in the engines folder. One that someone else put there
/// could lead anywhere, so nothing behind it is written or removed.
fn not_a_link(path: &Path) -> Result<(), Error> {
    match fs::symlink_metadata(path) {
        Ok(found) if found.is_symlink() => Err(Error::Link(path.to_owned())),
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(Error::disk(path, e)),
        _ => Ok(()),
    }
}

fn clear(folder: &Path) -> Result<(), Error> {
    match patiently(HELD, || fs::remove_dir_all(folder)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(Error::disk(folder, e)),
        _ => Ok(()),
    }
}

/// Tries again for a while when something else is holding the files.
fn patiently(limit: Duration, mut act: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let began = Instant::now();
    loop {
        match act() {
            Err(e) if held(&e) && began.elapsed() < limit => thread::sleep(limit / 50),
            done => return done,
        }
    }
}

fn held(e: &io::Error) -> bool {
    // 32 is Windows' "another process is using the file".
    e.kind() == io::ErrorKind::PermissionDenied || (cfg!(windows) && e.raw_os_error() == Some(32))
}

/// The folders directly inside one. A missing folder has none.
fn folders(of: &Path) -> Result<Vec<PathBuf>, Error> {
    let entries = match fs::read_dir(of) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(Error::disk(of, e)),
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| Error::disk(of, e))?;
        if entry.file_type().map_err(|e| Error::disk(of, e))?.is_dir() {
            found.push(entry.path());
        }
    }
    Ok(found)
}

/// What is directly inside a folder. A missing folder has nothing.
fn entries(of: &Path) -> Result<Vec<DirEntry>, Error> {
    match fs::read_dir(of) {
        Ok(found) => found
            .collect::<io::Result<_>>()
            .map_err(|e| Error::disk(of, e)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(Error::disk(of, e)),
    }
}

/// Sum of the files inside, not following links.
fn size(folder: &Path) -> Result<u64, Error> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(Error::disk(folder, e)),
    };
    let mut total = 0;
    for entry in entries {
        let entry = entry.map_err(|e| Error::disk(folder, e))?;
        let info = entry.metadata().map_err(|e| Error::disk(folder, e))?;
        total += if info.is_dir() {
            size(&entry.path())?
        } else {
            info.len()
        };
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn after(refusals: u32, kind: io::ErrorKind, limit: Duration) -> (io::Result<()>, u32) {
        let mut tries = 0;
        let done = patiently(limit, || {
            tries += 1;
            if tries > refusals {
                Ok(())
            } else {
                Err(kind.into())
            }
        });
        (done, tries)
    }

    #[test]
    fn a_program_that_starts_meanwhile_does_not_hold_the_lock() {
        let folder = tempfile::tempdir().unwrap();
        let engines = Engines::new(folder.path());
        let lock = engines.lock("tool").unwrap();
        let in_the_program = lock.0.try_clone().unwrap();
        assert!(matches!(engines.lock("tool"), Err(Error::Busy(_))));
        drop(lock);
        engines.lock("tool").unwrap();
        drop(in_the_program);
    }

    #[cfg(unix)]
    #[test]
    fn nothing_behind_a_link_is_removed_or_emptied() {
        use std::os::unix::fs::symlink;
        for linked in ["root", ".work", "lock"] {
            let folder = tempfile::tempdir().unwrap();
            let outside = folder.path().join("outside");
            fs::create_dir_all(outside.join("kept")).unwrap();
            fs::write(outside.join("kept/file"), "mine").unwrap();
            let root = folder.path().join("engines");
            match linked {
                "root" => symlink(&outside, &root).unwrap(),
                ".work" => {
                    fs::create_dir_all(&root).unwrap();
                    symlink(&outside, root.join(WORK)).unwrap();
                }
                _ => {
                    fs::create_dir_all(root.join("node")).unwrap();
                    fs::create_dir_all(root.join(WORK)).unwrap();
                    symlink(outside.join("kept/file"), root.join(WORK).join("node.lock")).unwrap();
                }
            }
            let refused = Engines::new(&root).remove_all();
            assert!(
                matches!(refused, Err(Error::Link(_))),
                "{linked}: {refused:?}"
            );
            let kept = fs::read_to_string(outside.join("kept/file")).unwrap();
            assert_eq!(kept, "mine", "{linked}");
        }
    }

    #[test]
    fn a_folder_that_is_held_for_a_moment_is_tried_again() {
        let (done, tries) = after(3, io::ErrorKind::PermissionDenied, HELD);
        assert!(done.is_ok() && tries == 4);
    }

    #[test]
    fn a_folder_that_stays_held_and_other_failures_are_reported() {
        let limit = Duration::from_millis(100);
        let (done, tries) = after(u32::MAX, io::ErrorKind::PermissionDenied, limit);
        assert!(done.is_err() && tries > 1);
        let (done, tries) = after(u32::MAX, io::ErrorKind::NotFound, HELD);
        assert!(done.is_err() && tries == 1);
    }
}
