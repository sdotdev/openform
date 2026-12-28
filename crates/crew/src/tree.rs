//! The files of a project at one moment, and where their contents are kept.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};

use ignore::gitignore::Gitignore;
use openform_contracts::path::{ProjectPath, RECORD_FOLDERS};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::disk;
use crate::error::{At as _, CrewError};
use openform_core::copies;
use openform_core::leave_out::{LeftOut, Rules, Why, looks_secret};

/// How often to read a file again when it changed while it was read.
const TRIES: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, PartialOrd, Ord)]
pub struct Entry {
    pub sha256: String,
    pub bytes: u64,
    /// Whether it can be run. Always false on Windows, which has no such mark.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub program: bool,
}

/// Every file by its path. Folders are not listed: an empty one is nothing.
pub type Tree = BTreeMap<ProjectPath, Entry>;

/// A file that holds one of the project's records, or its brief or manifest.
pub fn is_record_file(path: &str) -> bool {
    if path == "openform.json" || path == "brief.md" {
        return true;
    }
    path.split_once('/').is_some_and(|(list, file)| {
        RECORD_FOLDERS.contains(&list)
            && file
                .strip_suffix(".json")
                .is_some_and(|id| id.parse::<openform_contracts::id::PartId>().is_ok())
    })
}

/// Contents by their fingerprint, each kept once. Agents that start from the same
/// project share what they started from.
pub struct Store {
    folder: PathBuf,
}

/// Up to this many bytes, a file is read in one piece.
const SMALL: u64 = 1 << 20;

impl Store {
    pub fn new(folder: PathBuf) -> Result<Self, CrewError> {
        disk::make_folder(&folder).at(&folder)?;
        Ok(Self { folder })
    }

    pub fn path(&self, sha256: &str) -> PathBuf {
        self.folder.join(&sha256[..2]).join(sha256)
    }

    fn has(&self, entry: &Entry) -> bool {
        fs::metadata(self.path(&entry.sha256)).is_ok_and(|f| f.len() == entry.bytes)
    }

    /// Copies a file in and returns what it held. Nothing is half there: it gets
    /// its name once it is whole.
    pub fn take(&self, from: &Path) -> Result<Entry, CrewError> {
        let mut file = disk::open(from).at(from)?;
        let found = file.metadata().at(from)?;
        let program = disk::is_program(&found);
        if found.len() <= SMALL {
            let mut contents = Vec::new();
            file.read_to_end(&mut contents).at(from)?;
            // Nothing is written when it is kept already.
            let entry = self.put(&contents)?;
            return Ok(Entry { program, ..entry });
        }
        let draft = self.draft();
        disk::step();
        let mut to = File::create(&draft).at(&draft)?;
        let (bytes, sha256) = disk::pour(&mut file, &mut to).at(from)?;
        disk::flush(&to).at(&draft)?;
        drop(to);
        let entry = Entry {
            sha256,
            bytes,
            program,
        };
        self.name(&draft, &entry)?;
        Ok(entry)
    }

    pub fn put(&self, contents: &[u8]) -> Result<Entry, CrewError> {
        let entry = Entry {
            sha256: disk::hash(contents),
            bytes: contents.len() as u64,
            program: false,
        };
        if !self.has(&entry) {
            let draft = self.draft();
            disk::write(&draft, contents).at(&draft)?;
            self.name(&draft, &entry)?;
        }
        Ok(entry)
    }

    fn draft(&self) -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        self.folder.join(format!("{}-{n}.new", std::process::id()))
    }

    fn name(&self, draft: &Path, entry: &Entry) -> Result<(), CrewError> {
        let to = self.path(&entry.sha256);
        if self.has(entry) {
            return disk::remove(draft).at(draft);
        }
        if let Some(parent) = to.parent() {
            disk::make_folder(parent).at(parent)?;
            disk::replace(draft, &to).at(&to)?;
            disk::flush_folder(parent).at(parent)?;
        }
        Ok(())
    }

    /// The contents, after a check that they are still what they were.
    pub fn read(&self, entry: &Entry) -> Result<Vec<u8>, CrewError> {
        let path = self.path(&entry.sha256);
        let contents = fs::read(&path).at(&path)?;
        if disk::hash(&contents) == entry.sha256 {
            Ok(contents)
        } else {
            Err(CrewError::Damaged(entry.sha256.clone()))
        }
    }

    /// Writes a kept file somewhere, checked on the way, and waits for the disk
    /// only when asked to.
    pub fn give(&self, entry: &Entry, to: &Path, lasting: bool) -> Result<(), CrewError> {
        let from = self.path(&entry.sha256);
        let mut file = File::open(&from).at(&from)?;
        disk::step();
        // There must be nothing yet. It could be a pipe, or lead somewhere else.
        let mut out = File::create_new(to).at(to)?;
        let (_, sha256) = disk::pour(&mut file, &mut out).at(to)?;
        if sha256 != entry.sha256 {
            return Err(CrewError::Damaged(entry.sha256.clone()));
        }
        if lasting {
            disk::flush(&out).at(to)?;
        }
        drop(out);
        disk::set_program(to, entry.program).at(to)
    }

    pub fn put_json(&self, value: &impl Serialize) -> Result<String, CrewError> {
        let text = serde_json::to_vec(value).map_err(|e| CrewError::Damaged(e.to_string()))?;
        Ok(self.put(&text)?.sha256)
    }

    pub fn read_json<T: DeserializeOwned>(&self, sha256: &str) -> Result<T, CrewError> {
        let path = self.path(sha256);
        let contents = fs::read(&path).at(&path)?;
        if disk::hash(&contents) != sha256 {
            return Err(CrewError::Damaged(sha256.into()));
        }
        serde_json::from_slice(&contents).map_err(|_| CrewError::Damaged(sha256.into()))
    }

    /// Removes everything that `wanted` does not name.
    pub fn keep_only(&self, wanted: &dyn Fn(&str) -> bool) -> Result<(), CrewError> {
        for group in fs::read_dir(&self.folder).at(&self.folder)? {
            let group = group.at(&self.folder)?.path();
            if !group.is_dir() {
                // A draft that a crash left behind.
                disk::remove(&group).at(&group)?;
                continue;
            }
            for found in fs::read_dir(&group).at(&group)? {
                let found = found.at(&group)?;
                if !wanted(&found.file_name().to_string_lossy()) {
                    disk::remove(&found.path()).at(found.path())?;
                }
            }
        }
        Ok(())
    }
}

/// How a folder is read.
pub struct Look<'a> {
    pub rules: &'a Rules,
    /// Files that the user lets agents see although they look like secrets, or are
    /// ignored.
    pub allowed: &'a [ProjectPath],
    /// Files that are read whatever the rules say, because they were in the copy
    /// from the start.
    pub known: Option<&'a Tree>,
    /// What openform's copies of results' files are called, when an agent may get what
    /// is read here. Absent in a folder where the agent itself made them.
    pub names: Option<&'a copies::Names>,
    /// Which contents to keep.
    pub keep: Option<(&'a Store, Keep<'a>)>,
}

pub enum Keep<'a> {
    All,
    /// Those that differ from this one.
    ChangedFrom(&'a Tree),
}

/// Reads a project folder, or an agent's copy of one.
pub fn look(root: &Path, how: &Look) -> Result<(Tree, Vec<LeftOut>), CrewError> {
    let mut walk = Walk {
        root,
        how,
        inner: vec![],
        wanted: BTreeSet::new(),
        left_out: vec![],
        taking: false,
    };
    walk.folder("", false)?;
    walk.done()
}

/// Reads one folder of an agent's copy that is ignored there, because the user wants
/// what is in it. Only their own rules count in it.
pub fn look_in(root: &Path, folder: &str, how: &Look) -> Result<(Tree, Vec<LeftOut>), CrewError> {
    let mut walk = Walk {
        root,
        how,
        inner: vec![],
        wanted: BTreeSet::new(),
        left_out: vec![],
        taking: true,
    };
    walk.folder(folder, false)?;
    walk.done()
}

impl Walk<'_> {
    fn done(self) -> Result<(Tree, Vec<LeftOut>), CrewError> {
        let mut walk = self;
        let (root, how) = (walk.root, walk.how);
        // The rules can hide a file that the agent was given.
        if let Some(known) = how.known {
            for path in known.keys() {
                if !walk.wanted.contains(path) && !walk.named(path.as_str()) {
                    walk.known(path)?;
                }
            }
        }
        walk.left_out.sort_by(|a, b| a.path.cmp(&b.path));
        let wanted: Vec<ProjectPath> = walk.wanted.into_iter().collect();
        let read = disk::each(&wanted, |path| {
            let at = disk::locate(root, path.as_str());
            read_one(&at, path.as_str(), path, how)
        })?;
        let tree = wanted
            .into_iter()
            .zip(read)
            .filter_map(|(path, entry)| Some((path, entry?)))
            .collect();
        Ok((tree, walk.left_out))
    }
}

struct Walk<'a> {
    root: &'a Path,
    how: &'a Look<'a>,
    inner: Vec<Gitignore>,
    /// The files to read, once all are found.
    wanted: BTreeSet<ProjectPath>,
    left_out: Vec<LeftOut>,
    /// See [`look_in`].
    taking: bool,
}

impl Walk<'_> {
    /// `hidden` says that the rules ignore this folder. Then only records in it are
    /// looked for, and what the user allowed.
    fn folder(&mut self, path: &str, hidden: bool) -> Result<(), CrewError> {
        let here = if path.is_empty() {
            self.root.to_owned()
        } else {
            disk::locate(self.root, path)
        };
        let mut names = Vec::new();
        for entry in fs::read_dir(&here).at(&here)? {
            names.push(entry.at(&here)?.file_name());
        }
        names.sort();
        let rules = if hidden || self.taking {
            None
        } else {
            Rules::inside(self.root, path)
        };
        let deeper = rules.is_some();
        self.inner.extend(rules);
        for name in names {
            let Some(name) = name.to_str() else {
                self.leave(join(path, &name.to_string_lossy()), Why::BadName);
                continue;
            };
            let lower = name.to_ascii_lowercase();
            if lower == ".git" || (path.is_empty() && lower == ".openform") {
                continue;
            }
            self.one(&join(path, name), hidden)?;
        }
        if deeper {
            self.inner.pop();
        }
        Ok(())
    }

    fn one(&mut self, path: &str, hidden: bool) -> Result<(), CrewError> {
        let at = disk::locate(self.root, path);
        let found = match fs::symlink_metadata(&at) {
            // It went away since the folder was listed.
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            found => found.at(&at)?,
        };
        let allowed = self.how.allowed.iter().any(|a| a.as_str() == path);
        let on_the_way = || {
            let inside = format!("{path}/");
            let mut all = self.how.allowed.iter();
            all.any(|a| a.as_str().starts_with(&inside))
        };
        if hidden && !is_record_file(path) && !allowed {
            return if found.is_dir() && on_the_way() {
                self.folder(path, true)
            } else {
                Ok(())
            };
        }
        let rules = self.how.rules;
        let folder = found.is_dir();
        let known = self.knows(path);
        let ignored = if known {
            // It was shown, so a new rule hides nothing.
            None
        } else if self.taking {
            let by_the_user = rules.ignored_before(path, folder);
            by_the_user.then_some(Why::Ignored)
        } else if rules.ignores(self.root, &self.inner, path, folder) {
            let work = rules.by_the_agent(self.root, path, folder)
                && (!folder || self.holds_work(path)?);
            Some(if work {
                Why::IgnoredByAgent
            } else {
                Why::Ignored
            })
        } else if rules.ignored_before(path, found.is_dir()) {
            Some(Why::WasIgnored)
        } else {
            None
        };
        if found.is_symlink() {
            self.leave(path.into(), ignored.unwrap_or(Why::Link));
        } else if found.is_dir() {
            if let Some(why) = ignored {
                // A project without its records is no project.
                let look = RECORD_FOLDERS.contains(&path) || on_the_way();
                self.leave(format!("{path}/"), why);
                if look {
                    self.folder(path, true)?;
                }
            } else {
                self.folder(path, false)?;
            }
        } else if !found.is_file() {
            self.leave(path.into(), Why::NotAFile);
        } else {
            match path.parse::<ProjectPath>() {
                Err(_) => self.leave(path.into(), Why::BadName),
                Ok(name) if is_record_file(path) => {
                    self.wanted.insert(name);
                }
                Ok(name) => {
                    let copy = match (self.how.names, copies::is_copy(path)) {
                        (Some(names), Some(sha256)) if !known && !allowed => {
                            self.why_no_copy(names, sha256, &at)?
                        }
                        _ => None,
                    };
                    if let Some(why) = copy {
                        self.leave(path.into(), why);
                    } else if let Some(mut why) = ignored.filter(|_| !allowed) {
                        if why == Why::IgnoredByAgent && looks_secret(path, &at)? {
                            why = Why::LooksSecret;
                        }
                        self.leave(path.into(), why);
                    } else if !known && !allowed && looks_secret(path, &at)? {
                        self.leave(path.into(), Why::LooksSecret);
                    } else {
                        self.wanted.insert(name);
                    }
                }
            }
        }
        Ok(())
    }

    /// Why an agent may not have openform's copy of a file. By its names, because its
    /// path says nothing.
    fn why_no_copy(
        &self,
        names: &copies::Names,
        sha256: &str,
        at: &Path,
    ) -> Result<Option<Why>, CrewError> {
        let rules = self.how.rules;
        let ignored = |name: &str| {
            Rules::on_the_way(self.root, name, |inner, path, is_folder| {
                if rules.ignores(self.root, inner, path, is_folder) {
                    Some(Why::Ignored)
                } else {
                    let was = rules.ignored_before(path, is_folder);
                    was.then_some(Why::WasIgnored)
                }
            })
        };
        for name in names.get(sha256).into_iter().flatten() {
            if !self.how.allowed.iter().any(|a| a.as_str() == name)
                && let Some(why) = ignored(name)
            {
                return Ok(Some(why));
            }
        }
        why_secret_copy(names, sha256, self.how.allowed, at)
    }

    fn knows(&self, path: &str) -> bool {
        self.how.known.is_some_and(|known| {
            path.parse::<ProjectPath>()
                .is_ok_and(|name| known.contains_key(&name))
        })
    }

    /// Whether a folder has anything new in it that the user's own rules do not
    /// ignore. The first that is found is enough.
    fn holds_work(&self, path: &str) -> Result<bool, CrewError> {
        let here = disk::locate(self.root, path);
        for entry in fs::read_dir(&here).at(&here)? {
            let entry = entry.at(&here)?;
            let name = entry.file_name();
            let path = join(path, &name.to_string_lossy());
            let folder = entry.file_type().at(&here)?.is_dir();
            if self.knows(&path)
                || is_record_file(&path)
                || self.how.rules.ignored_before(&path, folder)
            {
                continue;
            }
            if !folder || self.holds_work(&path)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Reads a file that was in the copy from the start, or says why it cannot be.
    fn known(&mut self, path: &ProjectPath) -> Result<(), CrewError> {
        let at = disk::locate(self.root, path.as_str());
        match disk::no_link(self.root, path.as_str()) {
            Ok(false) => Ok(()),
            Ok(true) if at.is_file() => {
                self.wanted.insert(path.clone());
                Ok(())
            }
            Ok(true) if at.is_dir() => Ok(()),
            Ok(true) => {
                self.leave(path.to_string(), Why::NotAFile);
                Ok(())
            }
            Err(CrewError::Link(_)) => {
                self.leave(path.to_string(), Why::Link);
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    fn leave(&mut self, path: String, why: Why) {
        self.left_out.push(LeftOut { path, why });
    }

    fn named(&self, path: &str) -> bool {
        self.left_out.iter().any(|l| {
            l.path == path && !matches!(l.why, Why::Ignored | Why::IgnoredByAgent | Why::WasIgnored)
        })
    }
}

/// Whether openform's copy of a file, which is `at` here, holds a secret, by each name of
/// the file that the user has not allowed.
pub fn why_secret_copy(
    names: &copies::Names,
    sha256: &str,
    allowed: &[ProjectPath],
    at: &Path,
) -> Result<Option<Why>, CrewError> {
    let Some(all) = names.get(sha256) else {
        return Ok(Some(Why::Unnamed));
    };
    for name in all {
        if !allowed.iter().any(|a| a.as_str() == name) && looks_secret(name, at)? {
            return Ok(Some(Why::LooksSecret));
        }
    }
    Ok(None)
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.into()
    } else {
        format!("{folder}/{name}")
    }
}

/// Reads one file, and keeps its contents if that was asked. Nothing when the
/// file went away.
fn read_one(
    at: &Path,
    path: &str,
    name: &ProjectPath,
    how: &Look,
) -> Result<Option<Entry>, CrewError> {
    let missing = |e: &CrewError| matches!(e, CrewError::Disk { why, .. } if why.kind() == io::ErrorKind::NotFound);
    let taken = |store: &Store| match store.take(at) {
        Err(e) if missing(&e) && !at.exists() => Ok(None),
        done => done.map(Some),
    };
    for _ in 0..TRIES {
        let entry = match &how.keep {
            Some((store, Keep::All)) => return taken(store),
            _ => match fingerprint(at) {
                Err(e) if missing(&e) => return Ok(None),
                entry => entry?,
            },
        };
        let Some((store, Keep::ChangedFrom(old))) = &how.keep else {
            return Ok(Some(entry));
        };
        if old.get(name).is_some_and(|o| o.sha256 == entry.sha256) || store.has(&entry) {
            return Ok(Some(entry));
        }
        // It is new, so read it once more, into the store.
        match taken(store)? {
            Some(now) if now.sha256 != entry.sha256 => {}
            now => return Ok(now),
        }
    }
    Err(CrewError::KeepsChanging(path.into()))
}

pub fn fingerprint(at: &Path) -> Result<Entry, CrewError> {
    let mut file = disk::open(at).at(at)?;
    let program = disk::is_program(&file.metadata().at(at)?);
    let (bytes, sha256) = disk::pour(&mut file, &mut io::sink()).at(at)?;
    Ok(Entry {
        sha256,
        bytes,
        program,
    })
}

pub fn is_text(contents: &[u8]) -> bool {
    !contents.contains(&0) && std::str::from_utf8(contents).is_ok()
}
