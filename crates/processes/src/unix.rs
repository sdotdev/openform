use std::io::{BufRead, BufReader, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use command_fds::{CommandFdExt, FdMapping};

use crate::supervisor::{Message, STOP};
use crate::sweep::{self, MARK};
use crate::{Ended, LIMIT, Launcher, Program, Running, StartError, State};

/// More than enough, also on a computer that is very busy.
const START: Duration = Duration::from_secs(30);

pub struct Handle {
    line: UnixStream,
    supervisor: rustix::process::Pid,
    note: PathBuf,
}

pub fn start(launcher: &Launcher, program: &Program) -> Result<Running, StartError> {
    let unwatched = |why| StartError::NotWatched {
        program: program.path.clone(),
        why,
    };
    std::fs::create_dir_all(&launcher.notes).map_err(unwatched)?;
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
        .map_err(|e| unwatched(std::io::Error::other(e)))?;
    let mut child = command.spawn().map_err(unwatched)?;
    // It holds their end of the line, which must close when the supervisor ends.
    drop(command);

    let mut reader = BufReader::new(line.try_clone().map_err(unwatched)?);
    line.set_read_timeout(Some(START)).map_err(unwatched)?;
    let first = next(&mut reader);
    let pid = match first {
        Ok(Message::Started { pid }) => pid,
        other => {
            // Closing the line also ends a program that did start.
            let _ = line.shutdown(Shutdown::Both);
            let _ = child.wait();
            return Err(match other {
                Ok(Message::NotStarted { why }) => StartError::NotStarted {
                    program: program.path.clone(),
                    why,
                },
                Ok(_) => unwatched(std::io::Error::other("it answered out of turn")),
                Err(why) => unwatched(why),
            });
        }
    };
    line.set_read_timeout(None).map_err(unwatched)?;

    let supervisor = rustix::process::Pid::from_child(&child);
    let (stdin, stdout, stderr) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let state = Arc::new(State::default());
    let (theirs, notes) = (state.clone(), note.clone());
    std::thread::spawn(move || {
        let ended = match next(&mut reader) {
            Ok(Message::Ended(ended)) => ended,
            // Someone killed the supervisor. Its note says what it looked after.
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = sweep::one(&notes);
                Ended::default()
            }
        };
        let _ = child.wait();
        theirs.set(ended);
    });
    Ok(Running {
        stdin,
        stdout,
        stderr,
        pid,
        state,
        system: Handle {
            line,
            supervisor,
            note,
        },
    })
}

fn next(reader: &mut impl BufRead) -> std::io::Result<Message> {
    let mut text = String::new();
    if reader.read_line(&mut text)? == 0 {
        return Err(std::io::Error::other(
            "openform-supervisor ended without a word",
        ));
    }
    Ok(serde_json::from_str(&text)?)
}

impl Handle {
    pub fn stop(&mut self, state: &State) -> Ended {
        let _ = self.line.write_all(&[STOP]);
        state.wait(Some(LIMIT)).unwrap_or_else(|| {
            // The supervisor is stuck. Do its work from here.
            let _ = rustix::process::kill_process(self.supervisor, rustix::process::Signal::KILL);
            let _ = sweep::one(&self.note);
            state.wait(Some(LIMIT)).unwrap_or_default()
        })
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        let _ = self.line.shutdown(Shutdown::Write);
    }
}
