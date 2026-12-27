//! One folder, and no way out of it.

use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use cap_fs_ext::DirExt as _;
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use openform_contracts::obeyed;
use openform_contracts::path::{ProjectPath, is_openforms};

/// A folder that is held open, so that nobody can put a link in its place.
///
/// Every step below it is taken from the one before. A link that stays inside is
/// followed, and one that leads out is refused, also when it appears halfway.
/// [`ProjectPath`] refuses `..`, alternate streams and names that Windows keeps.
#[derive(Debug)]
pub struct Folder {
    dir: Dir,
    path: PathBuf,
}

#[derive(Debug, thiserror::Error)]
pub enum FolderError {
    #[error("{0} is not a full path to a folder: {1}")]
    NoFolder(PathBuf, io::Error),
    /// Git or an agent program would obey what is written there.
    #[error("nobody may write in {0}. {1}")]
    Obeyed(PathBuf, &'static str),
    #[error("{path} in {folder} could not be {what}: {why}")]
    Failed {
        folder: PathBuf,
        path: ProjectPath,
        what: &'static str,
        why: io::Error,
    },
}

impl Folder {
    /// Only [`crate::Permit`] hands these out for writing.
    pub(crate) fn open(path: &Path) -> Result<Self, FolderError> {
        let failed = |why| FolderError::NoFolder(path.into(), why);
        if !path.is_absolute() {
            return Err(failed(io::ErrorKind::InvalidInput.into()));
        }
        // The user is shown where it really is, not a link or a short name.
        let path = std::fs::canonicalize(path).map_err(failed)?;
        if let Some(why) = obeyed::why(&path.to_string_lossy()) {
            return Err(FolderError::Obeyed(path, why));
        }
        let mut parts = path.components();
        if parts.any(|p| is_openforms(&p.as_os_str().to_string_lossy())) {
            return Err(FolderError::Obeyed(
                path,
                "Openform keeps its own files there.",
            ));
        }
        let dir = Dir::open_ambient_dir(&path, ambient_authority()).map_err(failed)?;
        Ok(Self { dir, path })
    }

    /// Where it really is.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Reads a file of at most `longest` bytes.
    pub fn read(&self, path: &ProjectPath, longest: u64) -> Result<Vec<u8>, FolderError> {
        let read = || {
            let mut options = OpenOptions::new();
            options.read(true);
            // Opening a named pipe would wait for ever.
            #[cfg(unix)]
            cap_std::fs::OpenOptionsExt::custom_flags(
                &mut options,
                rustix::fs::OFlags::NONBLOCK.bits().cast_signed(),
            );
            let file = self.dir.open_with(path.as_str(), &options)?;
            if !file.metadata()?.is_file() {
                return Err(io::Error::other("it is not a file"));
            }
            let mut bytes = Vec::new();
            file.take(longest + 1).read_to_end(&mut bytes)?;
            if bytes.len() as u64 > longest {
                return Err(io::ErrorKind::FileTooLarge.into());
            }
            Ok(bytes)
        };
        read().map_err(self.failed(path, "read"))
    }

    /// Writes a whole file, and the folders it needs, or changes nothing.
    ///
    /// The file is new each time. Writing into an old one would also change a
    /// file outside that is hard-linked to it.
    pub fn write(&self, path: &ProjectPath, bytes: &[u8]) -> Result<(), FolderError> {
        let write = || {
            let (dir, name) = self.beside(path, true)?;
            let new = format!(".{}.openform-new", openform_contracts::id::EventId::new());
            let saved = (|| {
                let mut options = OpenOptions::new();
                options.write(true).create_new(true);
                let mut file = dir.open_with(&new, &options)?;
                file.write_all(bytes)?;
                file.sync_all()?;
                drop(file);
                dir.rename(&new, &dir, name)
            })();
            if saved.is_err() {
                // It may not exist. The first problem is the one to report.
                let _ = dir.remove_file(&new);
            }
            saved
        };
        write().map_err(self.failed(path, "written"))
    }

    pub fn remove(&self, path: &ProjectPath) -> Result<(), FolderError> {
        self.beside(path, false)
            .and_then(|(dir, name)| dir.remove_file(name))
            .map_err(self.failed(path, "removed"))
    }

    /// The folder that this file is in, and the file's own name there.
    ///
    /// A link may lead to another place inside, but not to one that would be
    /// obeyed, so what counts is where the folder really is. From there on no step
    /// follows a link, in case one appears meanwhile.
    fn beside<'a>(&self, path: &'a ProjectPath, make: bool) -> io::Result<(Dir, &'a str)> {
        let (parent, name) = path
            .as_str()
            .rsplit_once('/')
            .unwrap_or(("", path.as_str()));
        let parts: Vec<&str> = parent.split('/').filter(|p| !p.is_empty()).collect();
        // The part that is already there can hold links. The rest is new.
        let mut there = parts.len();
        let mut real = loop {
            let known: PathBuf = parts[..there].iter().collect();
            if there == 0 {
                break known;
            }
            match self.dir.canonicalize(&known) {
                Err(e) if e.kind() == io::ErrorKind::NotFound && make => there -= 1,
                found => break found?,
            }
        };
        real.extend(&parts[there..]);
        let refused = |why| {
            let text = format!(
                "it is really in {}, where nobody may write. {why}",
                real.display()
            );
            Err(io::Error::new(io::ErrorKind::PermissionDenied, text))
        };
        // From the top, because a place can be two names, such as a folder of
        // workflows, and this folder can be the first of them.
        let whole = self.path.join(&real).join(name);
        if let Some(why) = obeyed::why(&whole.to_string_lossy()) {
            return refused(why);
        }
        let mut dir = self.dir.try_clone()?;
        for part in &real {
            let safe = part
                .to_str()
                .is_some_and(|p| p.parse::<ProjectPath>().is_ok());
            if !safe {
                return refused("The name of a folder on the way is not safe.");
            }
            if make {
                match dir.create_dir(part) {
                    Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
                    _ => {}
                }
            }
            dir = dir.open_dir_nofollow(part)?;
        }
        Ok((dir, name))
    }

    fn failed(
        &self,
        path: &ProjectPath,
        what: &'static str,
    ) -> impl FnOnce(io::Error) -> FolderError {
        let (folder, path) = (self.path.clone(), path.clone());
        move |why| FolderError::Failed {
            folder,
            path,
            what,
            why,
        }
    }
}
