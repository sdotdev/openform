//! Reads and writes below a folder that others write to as well, an agent among them.
//! No link is followed, nothing endless is read, and nothing is waited on.

use std::fs::{self, File};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};

use super::{At as _, GitError};
use crate::files::{self, fault};
use crate::folder::locate;

pub struct Place(PathBuf);

impl Place {
    pub fn new(folder: PathBuf) -> Self {
        Self(folder)
    }

    pub fn folder(&self) -> &Path {
        &self.0
    }

    /// Where a name is. Refuses a link anywhere along it.
    pub fn at(&self, name: &str) -> Result<PathBuf, GitError> {
        let mut at = self.0.clone();
        for part in name.split('/') {
            at.push(part);
            match fs::symlink_metadata(&at) {
                Ok(found) if found.is_symlink() => {
                    return Err(GitError::Link(at.display().to_string()));
                }
                Ok(_) => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
                    ) =>
                {
                    break;
                }
                Err(e) => return Err(e).at(&at),
            }
        }
        Ok(locate(&self.0, name))
    }

    pub fn has(&self, name: &str) -> Result<bool, GitError> {
        Ok(fs::symlink_metadata(self.at(name)?).is_ok())
    }

    /// An ordinary file, and what is known of it. A pipe would be waited on for ever.
    pub fn open(&self, name: &str) -> Result<Option<(File, fs::Metadata)>, GitError> {
        let path = self.at(name)?;
        let found = match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) if e.kind() == io::ErrorKind::NotADirectory => return Ok(None),
            found => found.at(&path)?,
        };
        if !found.is_file() {
            return Err(GitError::damaged(&path));
        }
        match files::open(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            file => Ok(Some((file.at(&path)?, found))),
        }
    }

    pub fn read(&self, name: &str, most: u64) -> Result<Option<Vec<u8>>, GitError> {
        let Some((file, _)) = self.open(name)? else {
            return Ok(None);
        };
        let path = locate(&self.0, name);
        let mut bytes = Vec::new();
        file.take(most + 1).read_to_end(&mut bytes).at(&path)?;
        if bytes.len() as u64 > most {
            return Err(GitError::damaged(&path));
        }
        Ok(Some(bytes))
    }

    /// A new file, in the place of one that a crash left behind.
    pub fn create(&self, name: &str) -> Result<(File, PathBuf), GitError> {
        let path = self.at(name)?;
        let create = || {
            files::remove(&path)?;
            fault::step("create", &path)?;
            let mut how = File::options();
            how.read(true).write(true).create_new(true).open(&path)
        };
        Ok((create().at(&path)?, path))
    }

    /// Writes a whole file, by way of a draft, so that it is never there by half.
    pub fn write(&self, name: &str, draft: &str, bytes: &[u8]) -> Result<(), GitError> {
        self.write_draft(draft, bytes)?;
        self.put(draft, name)
    }

    pub fn write_draft(&self, draft: &str, bytes: &[u8]) -> Result<(), GitError> {
        let (mut file, path) = self.create(draft)?;
        let mut write = || {
            file.write_all(bytes)?;
            fault::step("written, not flushed", &path)?;
            files::flush(&file, &path)
        };
        write().at(&path)
    }

    pub fn put(&self, draft: &str, name: &str) -> Result<(), GitError> {
        let (from, to) = (self.at(draft)?, self.at(name)?);
        files::replace(&from, &to).at(&to)
    }

    pub fn make_folder(&self, name: &str) -> Result<PathBuf, GitError> {
        let path = self.at(name)?;
        files::make_folder(&path).at(&path)?;
        Ok(path)
    }
}
