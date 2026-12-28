//! One folder, and no way out of it.

use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf, Prefix};

use cap_fs_ext::DirExt as _;
use cap_std::ambient_authority;
use cap_std::fs::{Dir, OpenOptions};
use openform_contracts::obeyed;
use openform_contracts::path::{ProjectPath, is_openforms};

use crate::gate::Live;

/// A folder that is held open, so that nobody can put a link in its place.
///
/// Every step below it is taken from the one before. A link that stays inside is
/// followed, and one that leads out is refused, also when it appears halfway.
/// [`ProjectPath`] refuses `..`, alternate streams and names that Windows keeps.
#[derive(Debug)]
pub struct Folder {
    dir: Dir,
    path: PathBuf,
    /// Over until a yes sets it.
    pub(crate) live: Live,
}

#[derive(Debug, thiserror::Error)]
pub enum FolderError {
    #[error("{0} is not a full path to a folder: {1}")]
    NoFolder(PathBuf, io::Error),
    #[error("nobody may write anywhere on the whole disk. Choose a folder")]
    WholeDisk,
    /// Git or an agent program would obey what is written there.
    #[error("nobody may write in {0}. {1}")]
    Obeyed(PathBuf, &'static str),
    /// It would only be opened by asking the other computer, before anyone said yes.
    #[error("{0} is on another computer. Choose a folder on this one")]
    Elsewhere(PathBuf),
    #[error("the yes to write in {0} is over, because the work it was for has ended")]
    Over(PathBuf),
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
        if elsewhere(path) {
            return Err(FolderError::Elsewhere(path.into()));
        }
        // The user is shown where it really is, not a link or a short name. The open
        // folder says so itself, because its name can lead elsewhere a moment later.
        let dir = Dir::open_ambient_dir(path, ambient_authority()).map_err(failed)?;
        let open = dir.try_clone().map_err(failed)?.into_std_file();
        let path = place(&open).map_err(failed)?;
        if elsewhere(&path) {
            return Err(FolderError::Elsewhere(path));
        }
        // Nobody needs that much. Linux has also been seen to open it for a link that
        // was replaced at that moment.
        if path == Path::new("/") {
            return Err(FolderError::WholeDisk);
        }
        if let Some(why) = forbidden(&path) {
            return Err(FolderError::Obeyed(path, why));
        }
        let live = Live::default();
        Ok(Self { dir, path, live })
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
        self.during(read)?.map_err(self.failed(path, "read"))
    }

    /// Writes a whole file, and the folders it needs, or changes nothing.
    ///
    /// The file is new each time. Writing into an old one would also change a
    /// file outside that is hard-linked to it. Who may use it stays the same.
    pub fn write(&self, path: &ProjectPath, bytes: &[u8]) -> Result<(), FolderError> {
        let write = || {
            let (dir, name) = self.beside(path, true)?;
            let new = format!(".{}.openform-new", openform_contracts::id::EventId::new());
            let saved = (|| {
                let mut options = OpenOptions::new();
                options.write(true).create_new(true);
                #[cfg(unix)]
                let rights = rights(&dir, name, &mut options);
                let mut file = dir.open_with(&new, &options)?;
                #[cfg(unix)]
                if let Some(rights) = rights {
                    // The system may have taken some away when it made the file.
                    file.set_permissions(rights)?;
                }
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
        self.during(write)?.map_err(self.failed(path, "written"))
    }

    pub fn remove(&self, path: &ProjectPath) -> Result<(), FolderError> {
        let remove = || {
            let (dir, name) = self.beside(path, false)?;
            dir.remove_file(name)
        };
        self.during(remove)?.map_err(self.failed(path, "removed"))
    }

    fn during<T>(&self, act: impl FnOnce() -> T) -> Result<T, FolderError> {
        self.live
            .during(act)
            .ok_or_else(|| FolderError::Over(self.path.clone()))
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
        // Someone may also have given it another name since the yes.
        let now = place(&self.dir.try_clone()?.into_std_file())?;
        if let Some(why) = forbidden(&now) {
            return refused(why);
        }
        let whole = now.join(&real).join(name);
        if let Some(why) = obeyed::why(&whole.to_string_lossy()) {
            return refused(why);
        }
        let parts = real.iter().map(|part| part.to_string_lossy());
        let inside: Vec<_> = parts.chain([name.into()]).collect();
        let there = |path: &str| {
            let found = self.dir.symlink_metadata(path);
            found.is_ok_and(|m| !m.is_dir() || !path.ends_with("HEAD"))
        };
        if obeyed::in_a_repository(&inside.join("/"), there) {
            return refused(obeyed::GIT);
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

/// Why nobody may write in this folder, wherever in it.
fn forbidden(path: &Path) -> Option<&'static str> {
    if let Some(why) = obeyed::why(&path.to_string_lossy()) {
        return Some(why);
    }
    let mut parts = path.components();
    if parts.any(|p| is_openforms(&p.as_os_str().to_string_lossy())) {
        return Some("Openform keeps its own files there.");
    }
    let repository = path.ancestors().any(|above| {
        let has = |name: &str| std::fs::symlink_metadata(above.join(name));
        let head = has("HEAD").is_ok_and(|m| !m.is_dir());
        head && (has("commondir").is_ok() || (has("objects").is_ok() && has("refs").is_ok()))
    });
    repository.then_some(obeyed::GIT)
}

/// Where an open folder or file is, as the system itself says: with links, short
/// names and other spellings resolved.
pub fn place(open: &std::fs::File) -> io::Result<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd as _;
        std::fs::read_link(format!("/proc/self/fd/{}", open.as_raw_fd()))
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStringExt as _;
        let path = rustix::fs::getpath(open)?;
        Ok(std::ffi::OsString::from_vec(path.into_bytes()).into())
    }
    #[cfg(windows)]
    {
        use std::os::windows::{ffi::OsStringExt as _, io::AsRawHandle as _};
        use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
        // No path is longer than this.
        let mut path = vec![0u16; 32 * 1024];
        // SAFETY: the handle is open for as long as `open` lives, and the system
        // writes no more than the length it is given.
        #[allow(unsafe_code)]
        let length = unsafe {
            let handle = open.as_raw_handle();
            GetFinalPathNameByHandleW(handle, path.as_mut_ptr(), path.len() as u32, 0)
        } as usize;
        if length == 0 || length >= path.len() {
            return Err(io::Error::last_os_error());
        }
        Ok(std::ffi::OsString::from_wide(&path[..length]).into())
    }
}

/// Whether a path names a shared folder on another computer. Windows calls that
/// computer, and may sign in there, as soon as anyone looks at such a path.
pub(crate) fn elsewhere(path: &Path) -> bool {
    matches!(path.components().next(), Some(Component::Prefix(prefix))
        if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
}

/// What the file that is there now allows, for the one that takes its place. The new
/// one never allows more, not even before the rest is set.
#[cfg(unix)]
fn rights(dir: &Dir, name: &str, options: &mut OpenOptions) -> Option<cap_std::fs::Permissions> {
    use cap_std::fs::{OpenOptionsExt as _, PermissionsExt as _};
    let old = dir.symlink_metadata(name).ok().filter(|m| m.is_file())?;
    // Without the bits that let a program act as someone else.
    let mode = old.permissions().mode() & 0o777;
    options.mode(mode);
    Some(cap_std::fs::Permissions::from_mode(mode))
}
