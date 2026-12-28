//! Every change to a disk goes through here, so that a test can stop at each one.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::error::CrewError;

/// Outside of tests, this is nothing.
#[cfg(not(test))]
#[inline(always)]
pub fn step() {}

#[cfg(test)]
pub use fault::step;

/// Opens an ordinary file to read, and nothing else. What looked like one a moment
/// ago can be a pipe by now, and opening a pipe would wait for ever.
pub fn open(path: &Path) -> io::Result<File> {
    open_as(path, true)
}

/// The same, and a link is no ordinary file either, whatever it leads to.
pub fn open_no_link(path: &Path) -> io::Result<File> {
    open_as(path, false)
}

fn open_as(path: &Path, follows: bool) -> io::Result<File> {
    let mut how = File::options();
    how.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        let link = if follows { 0 } else { libc::O_NOFOLLOW };
        how.custom_flags(libc::O_NONBLOCK | link);
    }
    #[cfg(windows)]
    if !follows {
        use std::os::windows::fs::OpenOptionsExt as _;
        // FILE_FLAG_OPEN_REPARSE_POINT: opens the link itself, which is no file.
        how.custom_flags(0x0020_0000);
    }
    let file = how.open(path)?;
    if file.metadata()?.is_file() {
        Ok(file)
    } else {
        Err(io::Error::other("it is not an ordinary file"))
    }
}

pub fn read_text(path: &Path) -> io::Result<String> {
    let mut text = String::new();
    open(path)?.read_to_string(&mut text)?;
    Ok(text)
}

/// Whether to wait until what is written has reached the disk itself. The crate's own
/// tests do not, as none of them can cut the power, and waiting is most of their time
/// on Windows. What a program has written outlives its end in any case.
pub const TO_THE_DISK: bool = cfg!(not(test));

pub fn flush(file: &File) -> io::Result<()> {
    if TO_THE_DISK {
        file.sync_all()?;
    }
    Ok(())
}

/// Writes a file and waits until it is on the disk, not only in memory.
pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    step();
    let mut file = File::create(path)?;
    file.write_all(bytes)?;
    step();
    flush(&file)
}

/// Moves a file over another in one step. Nobody ever sees half of it.
pub fn replace(from: &Path, to: &Path) -> io::Result<()> {
    step();
    #[cfg(test)]
    fault::full()?;
    patiently(|| fs::rename(from, to))
}

pub fn remove(path: &Path) -> io::Result<()> {
    step();
    gone(patiently(|| fs::remove_file(path)))
}

/// Git keeps its objects read-only, and Windows will not delete such a file.
pub fn remove_folder(path: &Path) -> io::Result<()> {
    step();
    let removed = gone(patiently(|| fs::remove_dir_all(path)));
    if cfg!(windows) && removed.is_err() {
        allow_removal(path)?;
        return gone(patiently(|| fs::remove_dir_all(path)));
    }
    removed
}

fn allow_removal(path: &Path) -> io::Result<()> {
    let found = fs::symlink_metadata(path)?;
    if found.is_dir() {
        for entry in fs::read_dir(path)? {
            allow_removal(&entry?.path())?;
        }
    } else if !found.is_symlink() {
        let mut rights = found.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        rights.set_readonly(false);
        fs::set_permissions(path, rights)?;
    }
    Ok(())
}

fn gone(done: io::Result<()>) -> io::Result<()> {
    match done {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

pub fn make_folder(path: &Path) -> io::Result<()> {
    if !path.is_dir() {
        step();
        fs::create_dir_all(path)?;
    }
    Ok(())
}

/// Waits until the names in a folder are on the disk. Windows has no way to ask
/// for this, and NTFS journals names by itself.
pub fn flush_folder(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    flush(&File::open(path)?)?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

/// On Windows a virus scanner or a search index can hold a file for a moment.
fn patiently<T>(mut act: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut wait = Duration::from_millis(5);
    loop {
        match act() {
            // Access denied, sharing violation, lock violation.
            Err(e)
                if cfg!(windows)
                    && matches!(e.raw_os_error(), Some(5 | 32 | 33))
                    && wait.as_millis() < 1000 =>
            {
                std::thread::sleep(wait);
                wait *= 2;
            }
            done => return done,
        }
    }
}

pub fn locate(root: &Path, path: &str) -> PathBuf {
    path.split('/')
        .fold(root.to_owned(), |at, part| at.join(part))
}

/// Whether a path exists. Refuses a link anywhere along it, so that nothing is
/// read from or written to somewhere else.
pub fn no_link(root: &Path, path: &str) -> Result<bool, CrewError> {
    let mut at = root.to_owned();
    for part in path.split('/') {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(found) if found.is_symlink() => return Err(CrewError::Link(path.into())),
            Ok(_) => {}
            // A file where a folder should be reads as "not a directory".
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
                ) =>
            {
                return Ok(false);
            }
            Err(why) => {
                return Err(CrewError::Disk {
                    file: path.into(),
                    why,
                });
            }
        }
    }
    Ok(true)
}

pub fn hash(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Copies from one to the other, and gives the size and fingerprint of what went
/// through.
pub fn pour(from: &mut impl Read, to: &mut impl Write) -> io::Result<(u64, String)> {
    let mut sum = Sha256::new();
    let mut size = 0;
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let n = match from.read(&mut buffer) {
            Ok(0) => return Ok((size, hex(&sum.finalize()))),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            n => n?,
        };
        sum.update(&buffer[..n]);
        to.write_all(&buffer[..n])?;
        size += n as u64;
    }
}

/// Does the same for many files, several at a time, and gives the results in order. Most of the time goes into
/// waiting for the disk, above all on Windows, and a disk takes many at once.
pub fn each<T: Sync, R: Send>(
    all: &[T],
    act: impl Fn(&T) -> Result<R, CrewError> + Sync,
) -> Result<Vec<R>, CrewError> {
    const AT_ONCE: usize = 16;
    // A few are done sooner than threads are started.
    if all.len() < 4 * AT_ONCE {
        return all.iter().map(act).collect();
    }
    let next = AtomicUsize::new(0);
    let one_thread = || {
        let mut done = Vec::new();
        loop {
            let n = next.fetch_add(1, Ordering::Relaxed);
            let Some(one) = all.get(n) else { return done };
            let result = act(one);
            if result.is_err() {
                // The others stop as well.
                next.store(all.len(), Ordering::Relaxed);
            }
            done.push((n, result));
        }
    };
    let mut done: Vec<(usize, Result<R, CrewError>)> = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..AT_ONCE).map(|_| scope.spawn(one_thread)).collect();
        threads
            .into_iter()
            .flat_map(|thread| match thread.join() {
                Ok(done) => done,
                Err(panic) => std::panic::resume_unwind(panic),
            })
            .collect()
    });
    done.sort_by_key(|(n, _)| *n);
    done.into_iter().map(|(_, result)| result).collect()
}

#[cfg(unix)]
pub fn is_program(found: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt as _;
    found.permissions().mode() & 0o100 != 0
}

/// Windows goes by the name of a file instead.
#[cfg(not(unix))]
pub fn is_program(_: &fs::Metadata) -> bool {
    false
}

/// Sets the rights of a new file, whatever the file it was copied from had.
#[cfg(unix)]
pub fn set_program(path: &Path, program: bool) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt as _;
    let mode = fs::metadata(path)?.permissions().mode();
    let new = if program {
        // Whoever may read it may run it.
        mode | (mode & 0o444) >> 2
    } else {
        mode & !0o111
    };
    if new != mode {
        fs::set_permissions(path, fs::Permissions::from_mode(new & 0o777))?;
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn set_program(_: &Path, _: bool) -> io::Result<()> {
    Ok(())
}

/// Ends the program at the nth change, just as after `kill -9`.
#[cfg(test)]
pub mod fault {
    use std::cell::Cell;

    pub const DIED: i32 = 70;

    thread_local! {
        static LEFT: Cell<Option<u64>> = const { Cell::new(None) };
        static ROOM: Cell<Option<u64>> = const { Cell::new(None) };
    }

    /// After so many more files the disk is full, until this is called again.
    pub fn room_for(files: Option<u64>) {
        ROOM.set(files);
    }

    pub fn full() -> std::io::Result<()> {
        match ROOM.get() {
            Some(0) => Err(std::io::ErrorKind::StorageFull.into()),
            Some(left) => {
                ROOM.set(Some(left - 1));
                Ok(())
            }
            None => Ok(()),
        }
    }

    pub fn die_at(n: u64) {
        LEFT.set(Some(n));
    }

    pub fn step() {
        if let Some(left) = LEFT.get() {
            if left <= 1 {
                std::process::exit(DIED);
            }
            LEFT.set(Some(left - 1));
        }
    }
}
