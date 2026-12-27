//! The settings folders that openform keeps for programs, away from the user's own.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::{fs, io};

/// Removes everything but what `keep` names, by its path in the folder with `/`
/// between the parts, and by whether it is a folder. Whatever an agent or a typed
/// command left there could run, or trust a project, at the next start.
///
/// It lists what stays, because a later version can read files that nobody knows of
/// today. Another session of the same program may run meanwhile, so what stays is
/// not touched.
pub fn clear(folder: &Path, keep: &dyn Fn(&str, bool) -> Keep) -> io::Result<()> {
    // A link could lead to a folder of the user's.
    if fs::symlink_metadata(folder).is_ok_and(|about| !about.is_dir()) {
        remove(folder)?;
    }
    clear_in(folder, "", keep)
}

pub enum Keep {
    Yes,
    /// Look at each thing in it.
    Inside,
    No,
}

fn clear_in(folder: &Path, above: &str, keep: &dyn Fn(&str, bool) -> Keep) -> io::Result<()> {
    let all = match fs::read_dir(folder) {
        Err(why) if why.kind() == io::ErrorKind::NotFound => return Ok(()),
        all => all?,
    };
    for item in all {
        let item = item?;
        let name = format!("{above}{}", item.file_name().to_string_lossy());
        let is_folder = item.file_type()?.is_dir();
        match keep(&name, is_folder) {
            Keep::Yes => {}
            // Another start is just putting it in its place.
            Keep::Inside | Keep::No
                if !is_folder && item.file_name().to_string_lossy().starts_with(NEW) => {}
            Keep::Inside if is_folder => clear_in(&item.path(), &format!("{name}/"), keep)?,
            Keep::Inside | Keep::No => remove(&item.path())?,
        }
    }
    Ok(())
}

/// Another start may remove the same thing at the same moment.
fn remove(path: &Path) -> io::Result<()> {
    let done = fs::symlink_metadata(path).and_then(|about| {
        if about.is_dir() {
            fs::remove_dir_all(path)
        } else {
            // On Windows a link to a folder is removed like a folder.
            fs::remove_file(path).or_else(|why| fs::remove_dir(path).map_err(|_| why))
        }
    });
    match done {
        Err(why) if why.kind() == io::ErrorKind::NotFound => Ok(()),
        done => done,
    }
}

/// Puts a file there at once and whole, because another program may read it at this
/// moment, and would find no rules in half a file. A link in its place is replaced,
/// and not followed.
pub fn write(path: &Path, text: &str) -> io::Result<()> {
    let is_file = fs::symlink_metadata(path).is_ok_and(|about| about.is_file());
    if is_file && fs::read(path).is_ok_and(|now| now == text.as_bytes()) {
        return Ok(());
    }
    if !is_file {
        remove(path)?;
    }
    let folder = path.parent().unwrap_or(path);
    fs::create_dir_all(folder)?;
    static COUNT: AtomicU64 = AtomicU64::new(0);
    let number = COUNT.fetch_add(1, Ordering::Relaxed);
    let new = folder.join(format!("{NEW}{}-{number}", std::process::id()));
    let done = fs::write(&new, text).and_then(|()| fs::rename(&new, path));
    if done.is_err() {
        let _ = fs::remove_file(&new);
    }
    done
}

const NEW: &str = ".openform-new-";
