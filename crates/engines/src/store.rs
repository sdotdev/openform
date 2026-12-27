//! The engines folder: one copy of each engine, shared by every project.
//!
//! `<root>/<id>/<version>/` holds an installed engine. Downloads and unpacking
//! happen in `<root>/.work`, on the same disk, so the final move is one step.

use std::fs::{self, File, TryLockError};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::unpack::{Room, permit, safe, unpack};
use crate::{Engine, Error, Progress, download};

const MARK: &str = "openform-engine.json";
const WORK: &str = ".work";

/// Windows refuses to move or delete a folder while anything holds a file in it
/// open, as a virus scanner does right after a program is written.
const HELD: Duration = Duration::from_secs(5);

/// What the person is asked before anything is fetched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Offer {
    pub id: String,
    pub name: String,
    pub version: String,
    pub download_bytes: u64,
    pub licence: String,
    pub source: String,
}

impl Offer {
    /// Call only when the person has said yes to exactly this offer.
    pub fn approve(&self) -> Consent {
        Consent(self.clone())
    }
}

/// Proof of a yes. It fits one version at one size under one licence.
#[derive(Clone, Debug)]
pub struct Consent(Offer);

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
    silence: Option<Duration>,
}

impl Engines {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            silence: None,
        }
    }

    /// How long a server may send nothing before the download gives up.
    #[must_use]
    pub fn with_silence_limit(mut self, limit: Duration) -> Self {
        self.silence = Some(limit);
        self
    }

    pub fn offer(engine: &Engine) -> Offer {
        Offer {
            id: engine.id.clone(),
            name: engine.name.clone(),
            version: engine.version.clone(),
            download_bytes: engine.parts.iter().map(|p| p.bytes).sum(),
            licence: engine.licence.clone(),
            source: engine.source.clone(),
        }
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
        consent: &Consent,
        cancel: &AtomicBool,
        mut progress: impl FnMut(Progress),
    ) -> Result<Installed, Error> {
        safe(&engine.id)?;
        safe(&engine.version)?;
        if let Some(installed) = self.find(engine) {
            return Ok(installed);
        }
        if consent.0 != Self::offer(engine) {
            return Err(Error::NotApproved(engine.name.clone()));
        }
        let _lock = self.lock(&engine.id)?;
        if let Some(installed) = self.find(engine) {
            return Ok(installed);
        }
        let work = self.root.join(WORK);
        let total = consent.0.download_bytes;
        let mut before = 0;
        let mut archives = Vec::new();
        for part in &engine.parts {
            safe(&part.sha256)?;
            let archive = work.join(&part.sha256);
            download::fetch(part, &archive, cancel, self.silence, |done| {
                progress(Progress {
                    done: before + done,
                    total,
                });
            })?;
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

    /// Removes every version of an engine, and any unfinished download.
    pub fn remove(&self, engine: &Engine) -> Result<(), Error> {
        safe(&engine.id)?;
        let _lock = self.lock(&engine.id)?;
        let work = self.root.join(WORK);
        let folder = self.root.join(&engine.id);
        if folder.exists() {
            // Moved away first, so that a removal that stops half way never
            // leaves something that still looks installed.
            let away = work.join(format!("{}-old", engine.id));
            clear(&away)?;
            patiently(HELD, || fs::rename(&folder, &away)).map_err(|e| Error::disk(&folder, e))?;
            clear(&away)?;
        }
        clear(&work.join(format!("{}-new", engine.id)))?;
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

    /// Held while one engine changes, also against another openform process.
    fn lock(&self, id: &str) -> Result<File, Error> {
        let work = self.root.join(WORK);
        fs::create_dir_all(&work).map_err(|e| Error::disk(&work, e))?;
        let path = work.join(format!("{id}.lock"));
        let file = File::create(&path).map_err(|e| Error::disk(&path, e))?;
        match file.try_lock() {
            Ok(()) => Ok(file),
            Err(TryLockError::WouldBlock) => Err(Error::Busy(id.to_owned())),
            Err(TryLockError::Error(e)) => Err(Error::disk(&path, e)),
        }
    }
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
        .and_then(|()| permit(&file, program))
        .and_then(|()| file.sync_all())
        .map_err(|e| Error::disk(path, e))
}

fn read(folder: &Path) -> Option<Installed> {
    let text = fs::read(folder.join(MARK)).ok()?;
    let mut installed: Installed = serde_json::from_slice(&text).ok()?;
    installed.folder = folder.to_owned();
    Some(installed)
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
