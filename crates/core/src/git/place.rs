//! Reads and writes below a folder that others write to as well, an agent among them.
//! No link is followed, nothing endless is read, and nothing is waited on.
//!
//! The folder is held open, and every name is looked up from there. So whatever takes
//! the place of a folder or a file in the middle of it, nothing outside is reached.

use std::fs::{File, Metadata};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};

use cap_fs_ext::{
    DirExt as _, FollowSymlinks, MetadataExt as _, OpenOptionsFollowExt as _,
    OpenOptionsSyncExt as _,
};
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};

use super::{At as _, GitError};
use crate::files::{self, fault};
use crate::folder::locate;
use crate::owner::{self, Owner};

pub struct Place {
    /// Only to say where something is.
    path: PathBuf,
    dir: Dir,
}

fn is_away(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
    )
}

impl Place {
    pub fn new(path: PathBuf) -> Result<Self, GitError> {
        let dir = Dir::open_ambient_dir(&path, ambient_authority()).at(&path)?;
        Ok(Self { path, dir })
    }

    /// A folder in this one, held open by itself.
    pub fn inside(&self, name: &str) -> Result<Self, GitError> {
        let path = locate(&self.path, name);
        fault::before("inside", &path);
        let dir = self.dir.open_dir_nofollow(name).at(&path)?;
        Ok(Self { path, dir })
    }

    pub fn folder(&self) -> &Path {
        &self.path
    }

    /// See [`owner::of`].
    pub fn owner(&self) -> Result<Owner, GitError> {
        #[cfg(test)]
        if let Some(owner) = tests::OWNER.with(|o| o.borrow().get(&self.path).copied()) {
            return Ok(owner);
        }
        let folder = self.dir.try_clone().at(&self.path)?.into_std_file();
        owner::of(&folder).at(&self.path)
    }

    /// Where a name is, for messages. Refuses a link anywhere along it.
    pub fn at(&self, name: &str) -> Result<PathBuf, GitError> {
        let ends = name.match_indices('/').map(|(n, _)| n);
        for end in ends.chain([name.len()]) {
            match self.dir.symlink_metadata(&name[..end]) {
                Ok(found) if found.is_symlink() => {
                    let at = locate(&self.path, &name[..end]);
                    return Err(GitError::Link(at.display().to_string()));
                }
                Ok(_) => {}
                Err(e) if is_away(&e) => break,
                Err(e) => return Err(e).at(&locate(&self.path, &name[..end])),
            }
        }
        Ok(locate(&self.path, name))
    }

    pub fn has(&self, name: &str) -> Result<bool, GitError> {
        self.at(name)?;
        Ok(self.dir.symlink_metadata(name).is_ok())
    }

    /// The names in a folder, and none when it is not there.
    pub fn names(&self, name: &str) -> Result<Vec<String>, GitError> {
        let path = self.at(name)?;
        let all = match self.dir.read_dir(name) {
            Err(e) if is_away(&e) => return Ok(vec![]),
            all => all.at(&path)?,
        };
        let mut names = Vec::new();
        for entry in all {
            let name = entry.at(&path)?.file_name();
            names.push(name.to_string_lossy().into_owned());
        }
        Ok(names)
    }

    /// An ordinary file, and what is known of it. A pipe would be waited on for ever.
    pub fn open(&self, name: &str) -> Result<Option<(File, Metadata)>, GitError> {
        let path = self.at(name)?;
        match self.dir.symlink_metadata(name) {
            Err(e) if is_away(&e) => return Ok(None),
            Ok(found) if found.is_file() => {}
            Ok(_) => return Err(GitError::damaged(&path)),
            Err(e) => return Err(e).at(&path),
        }
        fault::before("open", &path);
        let mut how = OpenOptions::new();
        how.read(true).follow(FollowSymlinks::No).nonblock(true);
        let file = match self.dir.open_with(name, &how) {
            Err(e) if is_away(&e) => return Ok(None),
            file => file.at(&path)?.into_std(),
        };
        // What is open is what counts. It can be another one than a moment ago.
        let found = file.metadata().at(&path)?;
        if !found.is_file() {
            return Err(GitError::damaged(&path));
        }
        Ok(Some((file, found)))
    }

    pub fn read(&self, name: &str, most: u64) -> Result<Option<Vec<u8>>, GitError> {
        let Some((file, _)) = self.open(name)? else {
            return Ok(None);
        };
        let path = locate(&self.path, name);
        let mut bytes = Vec::new();
        file.take(most + 1).read_to_end(&mut bytes).at(&path)?;
        if bytes.len() as u64 > most {
            return Err(GitError::damaged(&path));
        }
        Ok(Some(bytes))
    }

    /// A file that nobody else has. Fails when there is one.
    pub fn make(&self, name: &str) -> io::Result<File> {
        let mut how = OpenOptions::new();
        how.read(true).write(true).create_new(true);
        self.dir.open_with(name, &how).map(|file| file.into_std())
    }

    /// A new file, in the place of one that a crash left behind.
    pub fn create(&self, name: &str) -> Result<(File, PathBuf), GitError> {
        let path = self.at(name)?;
        self.remove(name)?;
        fault::step("create", &path).at(&path)?;
        Ok((self.make(name).at(&path)?, path))
    }

    /// Writes a whole file, by way of a draft, so that it is never there by half. It
    /// can be read by those who could read the old one.
    pub fn write(&self, name: &str, draft: &str, bytes: &[u8]) -> Result<(), GitError> {
        let old = self.open(name)?.map(|(_, found)| found);
        let (mut file, path) = self.create(draft)?;
        if let Some(old) = old.filter(|_| cfg!(unix)) {
            file.set_permissions(old.permissions()).at(&path)?;
        }
        fill(&mut file, &path, bytes)?;
        drop(file);
        self.put(draft, name)
    }

    pub fn write_draft(&self, draft: &str, bytes: &[u8]) -> Result<(), GitError> {
        let (mut file, path) = self.create(draft)?;
        fill(&mut file, &path, bytes)
    }

    /// Adds to the end of an ordinary file, or begins one.
    pub fn append(&self, name: &str, bytes: &[u8]) -> Result<(), GitError> {
        // Anything else is left alone.
        drop(self.open(name)?);
        let path = locate(&self.path, name);
        fault::before("append", &path);
        let mut how = OpenOptions::new();
        how.create(true).append(true);
        how.follow(FollowSymlinks::No).nonblock(true);
        let mut file = self.dir.open_with(name, &how).at(&path)?;
        // Under its other name it can be anywhere on the disk.
        if file.metadata().at(&path)?.nlink() > 1 {
            return Err(GitError::Link(path.display().to_string()));
        }
        file.write_all(bytes).at(&path)
    }

    pub fn put(&self, draft: &str, name: &str) -> Result<(), GitError> {
        let (from, to) = (self.at(draft)?, self.at(name)?);
        files::replace_by(&from, &to, || self.dir.rename(draft, &self.dir, name)).at(&to)
    }

    pub fn remove(&self, name: &str) -> Result<(), GitError> {
        let path = self.at(name)?;
        files::remove_by(&path, || self.dir.remove_file(name)).at(&path)
    }

    pub fn make_folder(&self, name: &str) -> Result<(), GitError> {
        let ends = name.match_indices('/').map(|(n, _)| n);
        for end in ends.chain([name.len()]) {
            let name = &name[..end];
            let path = self.at(name)?;
            let is_there = || self.dir.symlink_metadata(name).is_ok_and(|f| f.is_dir());
            if is_there() {
                continue;
            }
            fault::step("make folder", &path).at(&path)?;
            match self.dir.create_dir(name) {
                // Another program was first.
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists && is_there() => {}
                made => made.at(&path)?,
            }
            self.flush_folder(name.rsplit_once('/').map_or("", |(above, _)| above))?;
        }
        Ok(())
    }

    /// See [`files::flush_folder`]. An empty name stands for this folder itself.
    pub fn flush_folder(&self, name: &str) -> Result<(), GitError> {
        let path = match name {
            "" => self.path.clone(),
            _ => locate(&self.path, name),
        };
        fault::step("flush folder", &path).at(&path)?;
        #[cfg(unix)]
        {
            // A pipe that takes its place must not be waited on.
            let mut how = OpenOptions::new();
            how.read(true).follow(FollowSymlinks::No).nonblock(true);
            let name = if name.is_empty() { "." } else { name };
            let folder = self.dir.open_with(name, &how).at(&path)?.into_std();
            if !folder.metadata().at(&path)?.is_dir() {
                return Err(GitError::damaged(&path));
            }
            files::flush(&folder, &path).at(&path)
        }
        #[cfg(not(unix))]
        {
            fault::flushed(&path);
            Ok(())
        }
    }
}

fn fill(file: &mut File, path: &Path, bytes: &[u8]) -> Result<(), GitError> {
    let mut write = || {
        file.write_all(bytes)?;
        fault::step("written, not flushed", path)?;
        files::flush(file, path)
    };
    write().at(path)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    thread_local! {
        /// Who some folders belong to, because a test cannot give one away.
        pub static OWNER: RefCell<HashMap<PathBuf, Owner>> = RefCell::default();
    }
}
