//! Every change to a disk goes through here, so that a test can stop at each one.

use std::fs::{self, File};
use std::io::{self, Seek as _, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

/// Writes a file and waits until it is on the disk, not only in memory.
pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    fault::step("create", path)?;
    let mut file = File::create(path)?;
    let half = bytes.len() / 2;
    file.write_all(&bytes[..half])?;
    fault::step("half written", path)?;
    file.write_all(&bytes[half..])?;
    fault::step("written, not flushed", path)?;
    flush(&file, path)
}

/// Opens an ordinary file to read, and nothing else. What looked like one a moment
/// ago can be a pipe by now, and opening a pipe would wait for ever.
pub fn open(path: &Path) -> io::Result<File> {
    let mut how = File::options();
    how.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        how.custom_flags(libc::O_NONBLOCK);
    }
    let file = how.open(path)?;
    if file.metadata()?.is_file() {
        Ok(file)
    } else {
        Err(io::Error::other("it is not an ordinary file"))
    }
}

/// Reads a file that another program may take away at any moment.
pub fn read(path: &Path) -> io::Result<Vec<u8>> {
    fault::before("read", path);
    // While a file goes, Windows says for a moment that it may not be opened.
    patiently(|| fs::read(path))
}

/// Adds to a file, which counts up to `size` until now, and waits until it is on the
/// disk. What an earlier one left behind that, when it was cut short, goes.
pub fn append(path: &Path, size: u64, bytes: &[u8]) -> io::Result<()> {
    fault::step("append", path)?;
    let mut file = File::options().write(true).open(path)?;
    file.set_len(size)?;
    file.seek(io::SeekFrom::Start(size))?;
    let half = bytes.len() / 2;
    file.write_all(&bytes[..half])?;
    fault::step("half added", path)?;
    file.write_all(&bytes[half..])?;
    fault::step("added, not flushed", path)?;
    flush(&file, path)
}

/// The only place that waits for the disk. The tests count these calls, and on
/// Linux they check that the system saw as many.
pub fn flush(file: &File, path: &Path) -> io::Result<()> {
    file.sync_all()?;
    fault::flushed(path);
    Ok(())
}

/// Moves a file over another in one step. Nobody ever sees half of it.
pub fn replace(from: &Path, to: &Path) -> io::Result<()> {
    replace_by(from, to, || fs::rename(from, to))
}

/// The same, with another way to reach the two.
pub fn replace_by(
    from: &Path,
    to: &Path,
    rename: impl FnMut() -> io::Result<()>,
) -> io::Result<()> {
    fault::step("replace", to)?;
    patiently(rename)?;
    fault::renamed(from, to);
    Ok(())
}

/// Gives a file a name that is free, and never takes the place of another. When one
/// is there, also since a moment ago, it says so and leaves both alone.
pub fn put_in_free_place(from: &Path, to: &Path) -> io::Result<()> {
    fault::step("put in free place", to)?;
    patiently(|| {
        let mut file = tempfile::TempPath::try_from_path(for_system(from))?;
        // It would be removed after a failure.
        file.disable_cleanup(true);
        let Err(failed) = file.persist_noclobber(for_system(to)) else {
            return Ok(());
        };
        // Windows would go on calling it a temporary file.
        let _ = failed.path.keep();
        // Some disks cannot do this in one step, such as a few network drives. There
        // the last look comes a moment before.
        if held(&failed.error) || fs::symlink_metadata(to).is_ok() {
            return Err(failed.error);
        }
        fs::rename(from, to)
    })?;
    fault::renamed(from, to);
    Ok(())
}

/// The standard library lets Windows go past 260 letters by itself. `tempfile` does
/// not, so it gets the path in the form that has no such limit.
fn for_system(path: &Path) -> PathBuf {
    let whole = || {
        let folder = fs::canonicalize(path.parent()?).ok()?;
        Some(folder.join(path.file_name()?))
    };
    let whole = if cfg!(windows) { whole() } else { None };
    whole.unwrap_or_else(|| path.to_owned())
}

/// Moves a file of the user's to another folder, and waits until both what it holds
/// and its new name are on the disk. Its old place can be used after that.
pub fn move_away(from: &Path, to: &Path) -> io::Result<()> {
    fault::step("flush contents", from)?;
    // Windows flushes only what may be written. It keeps a read-only file, which
    // nobody has changed just now, as it is.
    match File::options().read(true).write(cfg!(windows)).open(from) {
        Err(e) if cfg!(windows) && e.kind() == io::ErrorKind::PermissionDenied => {}
        file => flush(&file?, from)?,
    }
    replace(from, to)?;
    to.parent().map_or(Ok(()), flush_folder)
}

pub fn remove(path: &Path) -> io::Result<()> {
    remove_by(path, || fs::remove_file(path))
}

/// The same, with another way to reach it.
pub fn remove_by(path: &Path, remove: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    fault::step("remove", path)?;
    match patiently(remove) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

pub fn remove_folder(path: &Path) -> io::Result<()> {
    fault::step("remove folder", path)?;
    match patiently(|| fs::remove_dir_all(path)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

/// Removes the folders from here upwards that hold nothing, but never `top`.
pub fn remove_empty<'a>(mut path: &'a Path, top: &'a Path) -> io::Result<()> {
    while path != top && path.starts_with(top) {
        fault::step("remove empty folder", path)?;
        // One that holds something is refused, and so are those above it.
        fs::remove_dir(path)?;
        path = path.parent().unwrap_or(top);
    }
    Ok(())
}

pub fn make_folder(path: &Path) -> io::Result<()> {
    if path.is_dir() {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        make_folder(parent)?;
    }
    fault::step("make folder", path)?;
    match fs::create_dir(path) {
        // Another window was first.
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists && path.is_dir() => {}
        made => made?,
    }
    path.parent().map_or(Ok(()), flush_folder)
}

/// Waits until the names in a folder are on the disk. A renamed file can
/// otherwise go back to its old name after a power cut.
pub fn flush_folder(path: &Path) -> io::Result<()> {
    fault::step("flush folder", path)?;
    // Windows has no way to ask for this. NTFS journals names by itself.
    #[cfg(unix)]
    return flush(&File::open(path)?, path);
    #[cfg(not(unix))]
    {
        fault::flushed(path);
        Ok(())
    }
}

/// On Windows a virus scanner or a search index can hold a file for a moment.
fn patiently<T>(mut act: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut wait = std::time::Duration::from_millis(5);
    loop {
        match act() {
            Err(e) if cfg!(windows) && held(&e) && wait.as_millis() < 1000 => {
                std::thread::sleep(wait);
                wait *= 2;
            }
            done => return done,
        }
    }
}

fn held(error: &io::Error) -> bool {
    // Access denied, sharing violation, lock violation.
    matches!(error.raw_os_error(), Some(5 | 32 | 33))
}

/// A short fingerprint of some contents: 128 bits of SHA-256.
pub fn fingerprint(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Outside of tests, all of this is nothing.
#[cfg(not(test))]
pub mod fault {
    use std::path::Path;

    #[inline(always)]
    pub fn step(_: &str, _: &Path) -> std::io::Result<()> {
        Ok(())
    }
    #[inline(always)]
    pub fn before(_: &str, _: &Path) {}
    #[inline(always)]
    pub fn flushed(_: &Path) {}
    #[inline(always)]
    pub fn renamed(_: &Path, _: &Path) {}
}

/// Stops, or fails, at the nth change to the disk.
#[cfg(test)]
pub mod fault {
    use std::cell::RefCell;
    use std::io;
    use std::path::{Path, PathBuf};

    #[derive(Debug, Clone, Copy, PartialEq)]
    pub enum Then {
        /// End the process on the spot. Nothing is tidied, closed or flushed by
        /// openform, just as after `kill -9`.
        Die,
        /// Report a full disk.
        Fail,
    }

    pub const DIED: i32 = 70;

    #[derive(Default)]
    pub struct Watch {
        pub count: usize,
        pub stop: Option<(usize, Then)>,
        /// Files whose contents are not on the disk yet.
        pub contents: Vec<PathBuf>,
        /// Files whose arrival or removal is not on the disk yet.
        pub names: Vec<PathBuf>,
        /// What it waited for.
        pub flushed: Vec<PathBuf>,
        /// How often it waited for the disk.
        pub flushes: usize,
        /// What was renamed while something it stands for was not on the disk.
        pub too_early: Vec<PathBuf>,
    }

    /// What someone else does just before a step, and at which one: its name and
    /// the end of its path.
    type Meanwhile = (&'static str, &'static str, Box<dyn FnOnce()>);

    thread_local!(static WATCH: RefCell<Watch> = RefCell::default());
    thread_local!(static MEANWHILE: RefCell<Vec<Meanwhile>> = RefCell::default());

    /// Does something just before the first step with this name on such a path, as
    /// another program could.
    pub fn meanwhile(what: &'static str, at: &'static str, act: impl FnOnce() + 'static) {
        MEANWHILE.with(|m| m.borrow_mut().push((what, at, Box::new(act))));
    }

    /// Starts counting again from zero.
    pub fn watch(stop: Option<(usize, Then)>) {
        WATCH.with(|w| {
            *w.borrow_mut() = Watch {
                stop,
                ..Watch::default()
            }
        });
    }

    /// Stops watching, and gives what was seen.
    pub fn seen() -> Watch {
        WATCH.with(|w| std::mem::take(&mut *w.borrow_mut()))
    }

    /// Lets another program act here. It is no change to the disk, so nothing stops at it.
    pub fn before(what: &str, path: &Path) {
        let act = MEANWHILE.with(|m| {
            let mut all = m.borrow_mut();
            let found = all.iter().position(|m| m.0 == what && path.ends_with(m.1));
            found.map(|n| all.remove(n).2)
        });
        if let Some(act) = act {
            act();
        }
    }

    pub fn step(what: &str, path: &Path) -> io::Result<()> {
        before(what, path);
        WATCH.with(|w| {
            let mut w = w.borrow_mut();
            w.count += 1;
            if what == "create" {
                w.contents.push(path.to_owned());
            }
            if what == "create"
                || what == "remove"
                || what == "replace"
                || what == "put in free place"
                || what == "make folder"
            {
                w.names.push(path.to_owned());
            }
            match w.stop {
                Some((n, Then::Die)) if n == w.count => std::process::exit(DIED),
                // From here on the disk stays full, so tidying up fails as well.
                Some((n, Then::Fail)) if n <= w.count => Err(io::ErrorKind::StorageFull.into()),
                _ => Ok(()),
            }
        })
    }

    pub fn flushed(path: &Path) {
        WATCH.with(|w| {
            let mut w = w.borrow_mut();
            w.contents.retain(|p| p != path);
            w.flushes += 1;
            w.flushed.push(path.to_owned());
            // A folder's own list of names says nothing about what is in them.
            w.names.retain(|p| p.parent() != Some(path));
        });
    }

    pub fn renamed(from: &Path, to: &Path) {
        WATCH.with(|w| {
            let mut w = w.borrow_mut();
            // The plan speaks for every file beside it, so their names count too.
            let speaks_for_all = to.ends_with("plan.json");
            let beside = |p: &PathBuf| p != to && p.parent() == from.parent();
            // What the user wrote is safe in its new place before its old one is used.
            let kept = |p: &Path| p.components().any(|c| c.as_os_str() == "kept");
            let theirs = match kept(to) {
                true => !w.flushed.iter().any(|p| p == from),
                false => w.names.iter().any(|p| kept(p)),
            };
            if theirs || !w.contents.is_empty() || (speaks_for_all && w.names.iter().any(beside)) {
                w.too_early.push(to.to_owned());
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_free_place_is_taken_and_another_is_left_alone() {
        let dir = tempfile::TempDir::new().unwrap();
        // Longer than Windows takes without being asked.
        let deep = dir.path().join("a".repeat(150)).join("b".repeat(150));
        make_folder(&deep).unwrap();
        let [new, place] = ["new", "place"].map(|name| deep.join(name));
        fs::write(&new, "new").unwrap();
        put_in_free_place(&new, &place).unwrap();
        assert!(!new.exists());
        assert_eq!(fs::read_to_string(&place).unwrap(), "new");

        fs::write(&new, "newer").unwrap();
        let folder = deep.join("folder");
        fs::create_dir(&folder).unwrap();
        for taken in [&place, &folder] {
            let error = put_in_free_place(&new, taken).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::AlreadyExists, "{error}");
            // Both are as they were.
            assert_eq!(fs::read_to_string(&new).unwrap(), "newer");
        }
        assert_eq!(fs::read_to_string(&place).unwrap(), "new");
        // Another reason is told as it is, and the file is still there.
        let nowhere = deep.join("not there/place");
        let error = put_in_free_place(&new, &nowhere).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound, "{error}");
        assert_eq!(fs::read_to_string(&new).unwrap(), "newer");
    }
}
