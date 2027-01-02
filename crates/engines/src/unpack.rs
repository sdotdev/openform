//! Unpacks an engine's files and nothing else. Entries are read one at a time
//! and written by name; the archive never decides where anything goes.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

use bzip2::read::MultiBzDecoder;
use flate2::read::GzDecoder;
use liblzma::read::XzDecoder;

use crate::{Error, Format, Keep};

/// Entries in one archive. Node has about 6,000.
const MOST_ENTRIES: u64 = 100_000;

/// What unpacking may still use, shared by an engine's archives.
pub(crate) struct Room {
    pub bytes: u64,
}

struct Unpacking<'a> {
    keep: &'a Keep,
    into: &'a Path,
    room: &'a mut Room,
    cancel: &'a AtomicBool,
    entries: u64,
}

pub(crate) fn unpack(
    archive: &Path,
    format: Format,
    keep: &Keep,
    into: &Path,
    room: &mut Room,
    cancel: &AtomicBool,
) -> Result<(), Error> {
    let file = File::open(archive).map_err(|e| Error::disk(archive, e))?;
    // Skipped entries are decompressed too, so the whole stream has a limit.
    let most = room.bytes.saturating_mul(2);
    let mut unpacking = Unpacking {
        keep,
        into,
        room,
        cancel,
        entries: 0,
    };
    match format {
        Format::TarXz => {
            let stream = liblzma::stream::Stream::new_stream_decoder(256 << 20, 0)
                .map_err(|e| broken(&e))?;
            unpacking.tar(XzDecoder::new_stream(file, stream).take(most))
        }
        Format::TarGz => unpacking.tar(GzDecoder::new(file).take(most)),
        Format::TarBz2 => unpacking.tar(MultiBzDecoder::new(file).take(most)),
        Format::Zip => unpacking.zip(file),
    }
}

fn broken(error: &dyn std::fmt::Display) -> Error {
    Error::Unsafe(format!("it cannot be read: {error}"))
}

impl Unpacking<'_> {
    fn tar(&mut self, stream: impl Read) -> Result<(), Error> {
        let mut archive = tar::Archive::new(stream);
        for entry in archive.entries().map_err(|e| broken(&e))? {
            let mut entry = entry.map_err(|e| broken(&e))?;
            let kind = entry.header().entry_type();
            let name = String::from_utf8(entry.path_bytes().into_owned())
                .map_err(|_| Error::Unsafe("a name is not text".into()))?;
            let mode = entry.header().mode().unwrap_or(0);
            if kind.is_pax_global_extensions() {
                continue;
            }
            let targets = self.targets(&name, kind.is_dir())?;
            if targets.is_empty() {
                continue;
            }
            if !kind.is_file() {
                return Err(Error::Unsafe(format!("{name} is a link or a special file")));
            }
            self.place(&targets, &mut entry, mode & 0o111 != 0)?;
        }
        Ok(())
    }

    fn zip(&mut self, file: File) -> Result<(), Error> {
        let mut archive = zip::ZipArchive::new(file).map_err(|e| broken(&e))?;
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).map_err(|e| broken(&e))?;
            let name = entry.name().map_err(|e| broken(&e))?.into_owned();
            let mode = entry.unix_mode().unwrap_or(0);
            let targets = self.targets(&name, entry.is_dir())?;
            if targets.is_empty() {
                continue;
            }
            if entry.is_symlink() {
                return Err(Error::Unsafe(format!("{name} is a link")));
            }
            self.place(&targets, &mut entry, mode & 0o111 != 0)?;
        }
        Ok(())
    }

    /// Writes an entry to its first place, and links the others to it.
    fn place(
        &mut self,
        targets: &[PathBuf],
        from: &mut impl Read,
        program: bool,
    ) -> Result<(), Error> {
        let Some((first, others)) = targets.split_first() else {
            return Ok(());
        };
        self.write(first, from, program)?;
        for other in others {
            if let Some(folder) = other.parent() {
                fs::create_dir_all(folder).map_err(|e| Error::disk(folder, e))?;
            }
            // Never over a file that is already there, as above. Where the disk
            // cannot link, a copy does.
            if other.symlink_metadata().is_ok() {
                return Err(Error::Unsafe("a file appears twice".into()));
            }
            if fs::hard_link(first, other).is_err() {
                let mut again = File::open(first).map_err(|e| Error::disk(first, e))?;
                self.write(other, &mut again, program)?;
            }
        }
        Ok(())
    }

    /// Where an entry goes, nowhere when the engine does not need it. Any entry
    /// with a name that could leave the folder spoils the whole archive.
    fn targets(&mut self, name: &str, folder: bool) -> Result<Vec<PathBuf>, Error> {
        if self.cancel.load(SeqCst) {
            return Err(Error::Cancelled);
        }
        self.entries += 1;
        if self.entries > MOST_ENTRIES {
            return Err(Error::Unsafe("it holds too many files".into()));
        }
        safe(name.trim_end_matches('/'))?;
        // Every archive openform uses has one folder around everything.
        let Some((_, rest)) = name.split_once('/') else {
            return Ok(Vec::new());
        };
        if folder || rest.is_empty() {
            return Ok(Vec::new());
        }
        let places = match self.keep {
            Keep::Only(files) => files
                .iter()
                .find(|(from, _)| from == rest)
                .map(|(_, to)| to.clone())
                .into_iter()
                .collect(),
            Keep::AllBut { into, skip } => (!skip.iter().any(|s| rest.starts_with(s.as_str())))
                .then(|| format!("{into}/{rest}"))
                .into_iter()
                .collect(),
            Keep::Places(places) => places(rest),
        };
        Ok(places.into_iter().map(|p| self.into.join(p)).collect())
    }

    fn write(&mut self, to: &Path, from: &mut impl Read, program: bool) -> Result<(), Error> {
        if let Some(folder) = to.parent() {
            fs::create_dir_all(folder).map_err(|e| Error::disk(folder, e))?;
        }
        // Never over a file that is already there: a name may appear only once.
        let mut file = match OpenOptions::new().write(true).create_new(true).open(to) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                return Err(Error::Unsafe("a file appears twice".into()));
            }
            Err(e) => return Err(Error::disk(to, e)),
        };
        let mut buffer = vec![0; 64 * 1024];
        loop {
            if self.cancel.load(SeqCst) {
                return Err(Error::Cancelled);
            }
            let n = from.read(&mut buffer).map_err(|e| broken(&e))?;
            if n == 0 {
                break;
            }
            // Counted as written, whatever the archive claims the size is.
            self.room.bytes = self
                .room
                .bytes
                .checked_sub(n as u64)
                .ok_or_else(|| Error::Unsafe("it unpacks to far more than expected".into()))?;
            file.write_all(&buffer[..n])
                .map_err(|e| Error::disk(to, e))?;
        }
        // On the disk before the engine counts as installed, or a power cut could
        // leave it marked as there with empty files in it.
        set_mode(&file, program)
            .and_then(|()| flush(&file))
            .map_err(|e| Error::disk(to, e))
    }
}

/// On a Mac the standard library empties the drive's own cache for every file, which
/// takes minutes for a compiler. The mark, written last, does that once for all.
#[cfg(target_os = "macos")]
#[allow(unsafe_code, reason = "fsync of a file that is open")]
fn flush(file: &File) -> io::Result<()> {
    use std::os::fd::AsRawFd as _;
    match unsafe { libc::fsync(file.as_raw_fd()) } {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}

#[cfg(not(target_os = "macos"))]
fn flush(file: &File) -> io::Result<()> {
    file.sync_data()
}

/// Only plain names, one folder below the next: no `..`, no drive or root, and
/// nothing Windows reads differently from other systems.
pub(crate) fn safe(name: &str) -> Result<(), Error> {
    let plain = !name.is_empty()
        && !name.contains(['\\', ':', '\0'])
        && name
            .split('/')
            .all(|part| !part.ends_with(['.', ' ']) && !part.is_empty())
        && Path::new(name)
            .components()
            .all(|c| matches!(c, Component::Normal(_)));
    if plain {
        Ok(())
    } else {
        Err(Error::Unsafe(format!("{name:?} is not a plain file name")))
    }
}

#[cfg(unix)]
pub(crate) fn set_mode(file: &File, program: bool) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    file.set_permissions(fs::Permissions::from_mode(if program {
        0o755
    } else {
        0o644
    }))
}

#[cfg(not(unix))]
pub(crate) fn set_mode(_: &File, _: bool) -> io::Result<()> {
    Ok(())
}
