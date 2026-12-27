//! Starts other programs, such as an AI agent or an engine, and makes sure that
//! nothing they start is left behind.
//!
//! - **Windows:** a job object holds the program before it runs, and everything
//!   it starts. Windows closes the job when openform ends, however that happens.
//! - **macOS and Linux:** a small separate program, `openform-supervisor`, starts
//!   the program and stays beside it. It notices when openform is gone. It has to
//!   be a program of its own, because openform cannot tidy up after its own crash.
//!
//! What can still escape is listed in `docs/decisions/0008-processes.md`.

mod environment;
mod silence;

#[cfg(unix)]
pub mod supervisor;
#[cfg(unix)]
mod sweep;
#[cfg(unix)]
#[path = "unix.rs"]
mod system;
#[cfg(windows)]
#[path = "windows.rs"]
mod system;
#[cfg(unix)]
mod tree;

use std::ffi::OsString;
use std::io;
use std::path::PathBuf;
use std::process::{ChildStderr, ChildStdin, ChildStdout};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

pub use environment::Environment;
pub use silence::Silence;

/// The longest that a program and everything it started may take to end.
pub const LIMIT: Duration = Duration::from_secs(5);
/// How long a program may take to end by itself once it is asked.
const POLITE: Duration = Duration::from_secs(2);
/// How long to go on ending programs by force.
const FORCE: Duration = Duration::from_millis(2500);

#[derive(Debug, Clone)]
pub struct Program {
    /// A full path. openform never searches `PATH`, where a project's own folder
    /// could come first.
    pub path: PathBuf,
    pub args: Vec<OsString>,
    pub folder: PathBuf,
    pub environment: Environment,
}

/// What every start needs, and what stays the same while openform runs.
#[derive(Debug, Clone)]
pub struct Launcher {
    /// Where `openform-supervisor` is. Not used on Windows.
    pub supervisor: PathBuf,
    /// A folder for notes on what is running, in openform's own data. After a
    /// crash, [`Launcher::sweep`] reads them.
    pub notes: PathBuf,
}

#[derive(Debug, thiserror::Error)]
pub enum StartError {
    #[error("{0} is not a full path, so openform will not run it")]
    NotAFullPath(PathBuf),
    #[error("{0} is not a folder")]
    NoFolder(PathBuf),
    #[error("{program} could not be started: {why}")]
    NotStarted { program: PathBuf, why: String },
    #[error("openform could not watch over {program}, so it did not start it: {why}")]
    NotWatched { program: PathBuf, why: io::Error },
}

/// How a program ended.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ended {
    /// Absent when a signal ended it.
    pub code: Option<i32>,
    /// Process ids that were still there when time ran out. Tell the user.
    pub left: Vec<u32>,
}

/// A program that openform started. Dropping it ends the program, and everything
/// that it started, without asking first.
pub struct Running {
    pub stdin: Option<ChildStdin>,
    pub stdout: Option<ChildStdout>,
    pub stderr: Option<ChildStderr>,
    pid: u32,
    state: Arc<State>,
    system: system::Handle,
}

#[derive(Default)]
struct State {
    ended: Mutex<Option<Ended>>,
    changed: Condvar,
}

impl State {
    fn hold(&self) -> MutexGuard<'_, Option<Ended>> {
        self.ended.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn set(&self, ended: Ended) {
        *self.hold() = Some(ended);
        self.changed.notify_all();
    }

    fn wait(&self, longest: Option<Duration>) -> Option<Ended> {
        let end = longest.map(|l| Instant::now() + l);
        let mut now = self.hold();
        while now.is_none() {
            now = match end {
                None => self
                    .changed
                    .wait(now)
                    .unwrap_or_else(PoisonError::into_inner),
                Some(end) => {
                    let left = end.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        return None;
                    }
                    let (now, _) = self
                        .changed
                        .wait_timeout(now, left)
                        .unwrap_or_else(PoisonError::into_inner);
                    now
                }
            };
        }
        now.clone()
    }
}

impl Launcher {
    pub fn start(&self, program: &Program) -> Result<Running, StartError> {
        if !program.path.is_absolute() {
            return Err(StartError::NotAFullPath(program.path.clone()));
        }
        if !program.folder.is_dir() {
            return Err(StartError::NoFolder(program.folder.clone()));
        }
        system::start(self, program)
    }

    /// Ends what an earlier openform left running, and gives how many programs
    /// that were. Call it once, when openform starts.
    ///
    /// It goes by process id and start time together, so it never touches a
    /// program that happens to have the same id by now.
    pub fn sweep(&self) -> io::Result<usize> {
        #[cfg(unix)]
        return sweep::all(&self.notes);
        // Windows has ended them already.
        #[cfg(windows)]
        Ok(0)
    }
}

impl Running {
    /// The program's own process id.
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Waits until the program and everything it started has ended.
    pub fn wait(&self) -> Ended {
        self.state.wait(None).unwrap_or_default()
    }

    /// How it ended, if it has.
    pub fn ended(&self) -> Option<Ended> {
        self.state.hold().clone()
    }

    /// Asks the program to end, and ends it and everything it started by force if
    /// it does not. Takes at most [`LIMIT`].
    ///
    /// On Windows a program can only be asked by closing its `stdin`.
    pub fn stop(&mut self) -> Ended {
        self.stdin = None;
        self.system.stop(&self.state)
    }
}
