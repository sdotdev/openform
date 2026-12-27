//! Notes on what is running, so that it can be ended when both openform and its
//! supervisor were killed, or the supervisor alone.

use std::fs::{self, File, TryLockError};
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::time::{Duration, Instant};

use rustix::fs::OFlags;
use rustix::process::Signal;
use serde::{Deserialize, Serialize};

use crate::tree::{self, Process};
use crate::{LIMIT, Swept};

/// Everything a program starts gets this variable, with the name of its note.
pub const MARK: &str = "OPENFORM_RUN";
/// No real note is near this long.
const LONGEST: u64 = 16 * 1024 * 1024;
/// How often to look again, while the system ends something.
const AGAIN: Duration = Duration::from_millis(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Who {
    /// These two come first, and are never ended for being in a note.
    Openform,
    Supervisor,
    Program,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Line {
    who: Who,
    boot: String,
    pid: i32,
    start: u64,
}

impl Line {
    /// The process it names, if that is still running.
    fn alive(&self, boot: Option<&str>) -> Option<Process> {
        tree::one(self.pid).filter(|p| self.names(p, boot) && !p.over)
    }

    /// Without a name for this start of the computer, it names nothing.
    fn names(&self, process: &Process, boot: Option<&str>) -> bool {
        boot == Some(&self.boot) && process.name() == Some((self.pid, self.start))
    }
}

/// A note that is being kept. While its lock is held, nobody sweeps it.
pub struct Note(File);

impl Note {
    pub fn create(path: &Path) -> io::Result<Self> {
        loop {
            let file = File::options().append(true).create(true).open(path)?;
            file.lock()?;
            // Someone may have swept it between these two steps.
            if same_file::Handle::from_path(path).ok()
                == Some(same_file::Handle::from_file(file.try_clone()?)?)
            {
                return Ok(Self(file));
            }
        }
    }

    /// Leaves out what the system gives no lasting name to. A note that could name
    /// another process later would be worse than none.
    pub fn add(&mut self, who: Who, process: &Process) -> io::Result<()> {
        let (Some(boot), Some((pid, start))) = (tree::boot(), process.name()) else {
            return Ok(());
        };
        let mut line = serde_json::to_vec(&Line {
            who,
            boot,
            pid,
            start,
        })?;
        line.push(b'\n');
        self.0.write_all(&line)
    }
}

pub fn all(notes: &Path) -> Swept {
    let mut swept = Swept::default();
    let entries = match fs::read_dir(notes) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return swept,
        Err(e) => {
            swept.problems.push(format!("{}: {e}", notes.display()));
            return swept;
        }
        Ok(entries) => entries,
    };
    for entry in entries {
        let one = entry.and_then(|entry| {
            let path = entry.path();
            if path.extension().is_none_or(|e| e != "run") {
                return Ok(Swept::default());
            }
            one(&path, Instant::now() + LIMIT, false)
                .map_err(|e| io::Error::other(format!("{}: {e}", path.display())))
        });
        match one {
            Ok(one) => {
                swept.ended += one.ended;
                swept.left.extend(one.left);
            }
            Err(e) => swept.problems.push(e.to_string()),
        }
    }
    swept
}

/// Opens a note. A pipe, a folder or a link in its place is none.
fn open(path: &Path) -> io::Result<Option<File>> {
    let flags = OFlags::NONBLOCK | OFlags::NOFOLLOW;
    let file = match File::options()
        .read(true)
        .custom_flags(flags.bits().cast_signed())
        .open(path)
    {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        found => found?,
    };
    if !file.metadata()?.is_file() {
        return Err(io::Error::other("this is not a note"));
    }
    Ok(Some(file))
}

fn lines(file: &File) -> io::Result<Vec<Line>> {
    let mut text = Vec::new();
    file.take(LONGEST).read_to_end(&mut text)?;
    // The last line may have been cut short.
    let read = |line| serde_json::from_slice(line).ok();
    Ok(text.split(|b| *b == b'\n').filter_map(read).collect())
}

/// Ends what one note names, unless an openform that still runs looks after it.
///
/// With `mine`, that openform is this very one, and its supervisor is lost. Then
/// whoever holds the note is another one that sweeps, so wait for it.
pub fn one(path: &Path, until: Instant, mine: bool) -> io::Result<Swept> {
    let mut swept = Swept::default();
    let Some(file) = open(path)? else {
        return Ok(swept);
    };
    let boot = tree::boot();
    let boot = boot.as_deref();
    let mark = mark(path);
    let mut noted = lines(&file)?;
    match file.try_lock() {
        Ok(()) => {}
        Err(TryLockError::Error(e)) => return Err(e),
        Err(TryLockError::WouldBlock) => {
            let find = |who| noted.iter().find(|l| l.who == who);
            let gone = find(Who::Openform).is_some_and(|l| l.alive(boot).is_none());
            if !gone && !mine {
                return Ok(swept);
            }
            // Its openform is gone, and yet it has not finished. Something may have
            // frozen it. Let it finish, and if it cannot, do its work.
            swept.ended = found(&noted, boot, &mark).len();
            if let Some(supervisor) = find(Who::Supervisor).and_then(|l| l.alive(boot)) {
                tree::signal(&supervisor, Signal::CONT);
                if !locked(&file, until - LIMIT / 4)? {
                    tree::signal(&supervisor, Signal::KILL);
                }
            }
            if !locked(&file, until)? {
                return Err(io::Error::other("something else keeps hold of it"));
            }
            // It may have written more, or have finished and taken the note away.
            match open(path)? {
                None => return Ok(swept),
                Some(again) => noted = lines(&again)?,
            }
        }
    }

    let mut ended = Vec::new();
    let mut empty = 0;
    loop {
        let round = tree::end_round(|| found(&noted, boot, &mark), until);
        // The list of processes is read one by one, so something new can be missed
        // once. It is not proof, and nobody is told that it is.
        empty = if round.is_empty() { empty + 1 } else { 0 };
        for process in round {
            if !ended.contains(&(process.pid, process.start)) {
                ended.push((process.pid, process.start));
            }
        }
        if empty == 3 {
            break;
        }
        if Instant::now() > until {
            // Keep the note, so that the next start tries again.
            let left = found(&noted, boot, &mark);
            if left.is_empty() {
                break;
            }
            swept.left = left.iter().map(|p| p.pid.unsigned_abs()).collect();
            swept.ended = ended.len() - swept.left.len().min(ended.len());
            return Ok(swept);
        }
        std::thread::sleep(AGAIN);
    }
    fs::remove_file(path)?;
    swept.ended = swept.ended.max(ended.len());
    Ok(swept)
}

fn locked(file: &File, until: Instant) -> io::Result<bool> {
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(true),
            Err(TryLockError::Error(e)) => return Err(e),
            Err(TryLockError::WouldBlock) if Instant::now() > until => return Ok(false),
            Err(TryLockError::WouldBlock) => std::thread::sleep(AGAIN),
        }
    }
}

/// What is left of what one note names. It ends nothing.
pub fn look(path: &Path) -> io::Result<Vec<Process>> {
    let noted = open(path)?.map_or(Ok(vec![]), |file| lines(&file))?;
    Ok(found(&noted, tree::boot().as_deref(), &mark(path)))
}

fn mark(path: &Path) -> String {
    let name = path.file_stem().unwrap_or_default().to_string_lossy();
    format!("{MARK}={name}")
}

fn found(noted: &[Line], boot: Option<&str>, mark: &str) -> Vec<Process> {
    let me = std::process::id().cast_signed();
    let named = |p: &Process| {
        let mut programs = noted.iter().filter(|l| l.who == Who::Program);
        programs.any(|l| l.names(p, boot))
    };
    let mut found = tree::below(&tree::all(), |p| named(p) || tree::has(p.pid, mark));
    found.retain(|p| !p.over && p.pid != me);
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn soon() -> Instant {
        Instant::now() + LIMIT
    }

    /// After a restart of the computer, an old note can name anything.
    #[test]
    fn only_the_very_process_that_was_noted_is_ended() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("none-has-this-mark.run");
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .spawn()
            .unwrap();
        let process = tree::one(child.id().cast_signed()).unwrap();
        let line = |who, boot: String, start| Line {
            who,
            boot,
            pid: process.pid,
            start,
        };
        let (now, start) = (tree::boot().unwrap(), process.start.unwrap());
        let lines = [
            (line(Who::Program, "another".into(), start), 0),
            (line(Who::Program, String::new(), start), 0),
            (line(Who::Program, now.clone(), start - 1), 0),
            (line(Who::Openform, now.clone(), start), 0),
            (line(Who::Supervisor, now.clone(), start), 0),
            (line(Who::Program, now, start), 1),
        ];
        for (line, ends) in lines {
            // A line that was cut short comes after it.
            let text = serde_json::to_string(&line).unwrap();
            fs::write(&path, format!("{text}\n{{\"boot\":")).unwrap();
            let swept = one(&path, soon(), false).unwrap();
            assert_eq!((swept.ended, swept.left), (ends, vec![]), "{line:?}");
            assert!(!path.exists());
        }
        assert!(!child.wait().unwrap().success());
    }

    /// None of these may hold up the start, nor the notes that come after them.
    #[test]
    fn what_is_no_note_stops_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        fs::create_dir(path("a.run")).unwrap();
        let made = std::process::Command::new("mkfifo")
            .arg(path("b.run"))
            .status();
        assert!(made.unwrap().success());
        fs::write(path("real"), "").unwrap();
        std::os::unix::fs::symlink(path("real"), path("c.run")).unwrap();
        fs::write(path("d.run"), b"\xFF\n\0\n{}").unwrap();
        let swept = all(dir.path());
        assert_eq!((swept.ended, swept.problems.len()), (0, 3), "{swept:?}");
        assert!(path("real").exists() && !path("d.run").exists());
        assert_eq!(all(&path("none")), Swept::default());
    }
}
