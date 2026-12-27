//! Notes on what is running, so that the next start can end what is left when
//! both openform and its supervisor were killed.

use std::fs::{self, File, TryLockError};
use std::io::{self, BufRead, BufReader, Write};
use std::path::Path;
use std::time::{Duration, Instant};

use rustix::process::Signal;
use serde::{Deserialize, Serialize};

use crate::FORCE;
use crate::tree::{self, Process};

/// Everything a program starts gets this variable, with the name of its note.
pub const MARK: &str = "OPENFORM_RUN";

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Line {
    boot: String,
    pid: i32,
    start: u64,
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

    pub fn add(&mut self, process: &Process) -> io::Result<()> {
        let mut line = serde_json::to_vec(&Line {
            boot: tree::boot(),
            pid: process.pid,
            start: process.start,
        })?;
        line.push(b'\n');
        self.0.write_all(&line)
    }
}

pub fn all(notes: &Path) -> io::Result<usize> {
    let entries = match fs::read_dir(notes) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        found => found?,
    };
    let mut ended = 0;
    for entry in entries {
        let path = entry?.path();
        if path.extension().is_some_and(|e| e == "run") {
            ended += one(&path)?;
        }
    }
    Ok(ended)
}

/// Ends what one note names, unless a supervisor still looks after it.
pub fn one(path: &Path) -> io::Result<usize> {
    let file = match File::open(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        found => found?,
    };
    match file.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => return Ok(0),
        Err(TryLockError::Error(e)) => return Err(e),
    }
    let boot = tree::boot();
    let noted: Vec<Line> = BufReader::new(&file)
        .lines()
        // The last line may have been cut short.
        .filter_map(|line| serde_json::from_str(&line.ok()?).ok())
        .filter(|line: &Line| line.boot == boot)
        .collect();
    let mark = path.file_stem().unwrap_or_default().to_string_lossy();
    let find = || {
        let all = tree::all();
        let mut found = tree::below(&all, |p| {
            noted.iter().any(|l| (l.pid, l.start) == (p.pid, p.start)) || has_mark(p.pid, &mark)
        });
        found.retain(|p| !p.over);
        found
    };
    let mut ended = Vec::new();
    let end = Instant::now() + FORCE;
    loop {
        let found = find();
        if found.is_empty() {
            break;
        }
        if Instant::now() > end {
            // Keep the note, so that the next start tries again.
            return Ok(ended.len());
        }
        for process in &found {
            tree::signal(process, Signal::KILL);
            if !ended.contains(&process.pid) {
                ended.push(process.pid);
            }
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    fs::remove_file(path)?;
    Ok(ended.len())
}

/// Whether a process was started with this mark. A process that wiped its
/// environment is found only through its parents.
#[cfg(target_os = "linux")]
fn has_mark(pid: i32, mark: &str) -> bool {
    let wanted = format!("{MARK}={mark}");
    fs::read(format!("/proc/{pid}/environ"))
        .is_ok_and(|all| all.split(|b| *b == 0).any(|v| v == wanted.as_bytes()))
}

/// macOS hides the environment of its own programs, so there the supervisor notes
/// every process instead.
#[cfg(not(target_os = "linux"))]
fn has_mark(_: i32, _: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let line = |boot: String, start| Line {
            boot,
            pid: process.pid,
            start,
        };
        for (line, ends) in [
            (line("another".into(), process.start), 0),
            (line(tree::boot(), process.start - 1), 0),
            (line(tree::boot(), process.start), 1),
        ] {
            // A line that was cut short comes after it.
            let text = serde_json::to_string(&line).unwrap();
            fs::write(&path, format!("{text}\n{{\"boot\":")).unwrap();
            assert_eq!(one(&path).unwrap(), ends, "{line:?}");
            assert!(!path.exists());
        }
        assert!(!child.wait().unwrap().success());
    }
}
