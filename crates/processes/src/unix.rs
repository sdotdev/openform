use std::io::{self, BufRead, BufReader, Write};
use std::net::Shutdown;
use std::os::unix::fs::DirBuilderExt;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use command_fds::{CommandFdExt, FdMapping};
use rustix::process::Signal;

use crate::supervisor::{Message, STOP};
use crate::sweep::{self, MARK};
use crate::tree;
use crate::{Ended, LIMIT, Launcher, Program, Rest, Running, StartError, State, WORD};

/// More than enough, also on a computer that is very busy.
const START: Duration = Duration::from_secs(30);

/// How many times to wake the supervisor while waiting for its word.
const WAKES: u32 = 6;

pub struct Handle {
    line: UnixStream,
    supervisor: Arc<Supervisor>,
}

/// The supervisor of one program, seen from openform.
struct Supervisor {
    /// Everyone who signals it or waits for it holds this, so nobody signals a
    /// process that got its id afterwards.
    child: Mutex<Child>,
    note: PathBuf,
}

impl Supervisor {
    fn child(&self) -> MutexGuard<'_, Child> {
        self.child.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Something may have frozen it.
    fn wake(&self) {
        let mut child = self.child();
        if let Ok(None) = child.try_wait() {
            let pid = rustix::process::Pid::from_child(&child);
            let _ = rustix::process::kill_process(pid, Signal::CONT);
        }
    }

    /// Whether it is still frozen, or gone.
    fn is_stuck(&self) -> bool {
        let mut child = self.child();
        !matches!(child.try_wait(), Ok(None))
            || tree::one(child.id().cast_signed()).is_none_or(|p| p.stopped)
    }

    /// Ends it, and does its work from here. Without it nothing is certain.
    fn replace(&self, until: Instant) -> Ended {
        {
            let mut child = self.child();
            let _ = child.kill();
            let _ = child.wait();
        }
        let rest = match sweep::one(&self.note, until) {
            Ok(swept) if swept.left.is_empty() => Rest::NotFound,
            Ok(swept) => Rest::Left(swept.left),
            Err(_) => Rest::Left(vec![]),
        };
        Ended { code: None, rest }
    }
}

pub fn start(launcher: &Launcher, program: &Program) -> Result<Running, StartError> {
    let unwatched = |why| StartError::NotWatched {
        program: program.path.clone(),
        why,
    };
    // The notes say what to end, so only this user may write them.
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&launcher.notes)
        .map_err(unwatched)?;
    let mark = uuid::Uuid::new_v4().to_string();
    let note = launcher.notes.join(format!("{mark}.run"));
    let (line, theirs) = UnixStream::pair().map_err(unwatched)?;
    let mut command = Command::new(&launcher.supervisor);
    command
        .arg("watch")
        .arg(&note)
        .arg(&program.path)
        .args(&program.args)
        .current_dir(&program.folder)
        .env_clear()
        .envs(program.environment.iter())
        .env(MARK, &mark)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
        .fd_mappings(vec![FdMapping {
            parent_fd: theirs.into(),
            child_fd: 3,
        }])
        .map_err(|e| unwatched(io::Error::other(e)))?;
    let mut child = command.spawn().map_err(unwatched)?;
    // It holds their end of the line, which must close when the supervisor ends.
    drop(command);
    let (stdin, stdout, stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let supervisor = Arc::new(Supervisor {
        child: Mutex::new(child),
        note,
    });

    let first = line
        .try_clone()
        .and_then(|line| line.set_read_timeout(Some(START)).map(|()| line))
        .map(BufReader::new)
        .and_then(|mut reader| Ok((next(&mut reader)?, reader)));
    let (pid, mut reader) = match first {
        Ok((Message::Started { pid }, reader)) => (pid, reader),
        other => {
            // Closing the line also ends a program that did start.
            let _ = line.shutdown(Shutdown::Write);
            let ends = match &other {
                Ok((_, reader)) => quiet(reader.get_ref(), LIMIT),
                Err(_) => false,
            };
            if !ends {
                supervisor.replace(Instant::now() + LIMIT);
            }
            let _ = supervisor.child().wait();
            return Err(match other {
                Ok((Message::NotStarted { why }, _)) => StartError::NotStarted {
                    program: program.path.clone(),
                    why,
                },
                Ok(_) => unwatched(io::Error::other("it answered out of turn")),
                Err(why) => unwatched(why),
            });
        }
    };

    let state = Arc::new(State::default());
    let (theirs, its) = (state.clone(), supervisor.clone());
    std::thread::spawn(move || {
        let _ = reader.get_ref().set_read_timeout(None);
        match next(&mut reader) {
            Ok(Message::Ended(ended)) => {
                theirs.set(ended);
                // It may go on for a while with what would not end.
                while next(&mut reader).is_ok() {}
                let _ = its.child().wait();
            }
            // Someone killed the supervisor. Its note says what it looked after.
            _ => theirs.set(its.replace(Instant::now() + LIMIT)),
        }
    });
    Ok(Running {
        stdin: Mutex::new(stdin),
        stdout,
        stderr,
        pid,
        state,
        system: Handle { line, supervisor },
    })
}

/// Waits until the other side of a line is closed. False when time runs out.
fn quiet(mut line: &UnixStream, longest: Duration) -> bool {
    let _ = line.set_read_timeout(Some(longest));
    loop {
        match io::Read::read(&mut line, &mut [0; 64]) {
            Ok(0) => return true,
            Ok(_) => {}
            Err(_) => return false,
        }
    }
}

fn next(reader: &mut impl BufRead) -> io::Result<Message> {
    let mut text = String::new();
    if reader.read_line(&mut text)? == 0 {
        return Err(io::Error::other("openform-supervisor ended without a word"));
    }
    Ok(serde_json::from_str(&text)?)
}

impl Handle {
    pub fn stop(&self, state: &State) -> Ended {
        let until = Instant::now() + LIMIT;
        let _ = (&self.line).write_all(&[STOP]);
        // Woken more than once, because something may freeze it again.
        for _ in 0..WAKES {
            self.supervisor.wake();
            if let Some(ended) = state.wait(Some(WORD / WAKES)) {
                return ended;
            }
        }
        let ended = if self.supervisor.is_stuck() {
            self.supervisor.replace(until)
        } else {
            // The computer is very busy. The supervisor goes on, and it is better at
            // this than anyone who takes its place.
            let left = sweep::look(&self.supervisor.note).unwrap_or_default();
            let left = left.iter().map(|p| p.pid.unsigned_abs()).collect();
            Ended {
                code: None,
                rest: Rest::Left(left),
            }
        };
        // The other thread may know more by now.
        state.get().unwrap_or(ended)
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        let _ = self.line.shutdown(Shutdown::Write);
        self.supervisor.wake();
    }
}
