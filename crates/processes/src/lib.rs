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

// This is where programs are started, for the gate in `crates/gate`.
#![allow(clippy::disallowed_methods)]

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
use std::io::{self, Write as _};
use std::path::PathBuf;
use std::process::{ChildStderr, ChildStdin, ChildStdout};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

pub use environment::Environment;
pub use silence::Silence;

/// The same folder by a path that older Windows programs can read. They read
/// their own path in the system's code page, which holds few of the letters that
/// a user's name can have. Windows's short names hold only plain ones. The path
/// is given back as it is when it is plain already, on other systems, and where
/// short names are turned off.
pub fn plain_path(folder: &std::path::Path) -> std::path::PathBuf {
    #[cfg(windows)]
    if !folder.to_string_lossy().is_ascii()
        && let Some(short) = system::short(folder)
    {
        return short;
    }
    folder.to_owned()
}

/// The longest that a program and everything it started may take to end.
pub const LIMIT: Duration = Duration::from_secs(5);
/// How long a program may take to end by itself once it is asked.
const POLITE: Duration = Duration::from_millis(1500);
/// How long to go on ending programs by force before saying that it did not work.
const FORCE: Duration = Duration::from_secs(2);
/// How long to wait for word from the supervisor. What is left of [`LIMIT`] after
/// that is for doing its work without it.
#[cfg(unix)]
const WORD: Duration = Duration::from_millis(3900);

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
    /// crash, [`Launcher::sweep`] reads them. A full path.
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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ended {
    /// Absent when a signal ended it, or when nobody saw how it ended.
    pub code: Option<i32>,
    pub rest: Rest,
}

/// What became of everything that the program had started.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Rest {
    /// All of it has ended, and the system vouches for that.
    Gone,
    /// Nothing more was found, but the system could not vouch for it. That is
    /// always so on macOS, and on Linux when the supervisor was lost.
    NotFound,
    /// Something is still running. Tell the user. The process ids are those that
    /// could be seen, which may be none.
    Left(Vec<u32>),
}

/// What [`Launcher::sweep`] did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Swept {
    /// How many processes of an earlier openform it ended.
    pub ended: usize,
    /// Process ids that would not end. The next sweep tries again. Tell the user.
    pub left: Vec<u32>,
    /// Notes that could not be read. The others were still seen to.
    pub problems: Vec<String>,
}

/// A program that openform started. Dropping it ends the program, and everything
/// that it started, without asking first.
///
/// Take `stdout` and `stderr`, and then share the rest between threads: one can
/// wait while another sends input or stops it.
pub struct Running {
    stdin: Mutex<Option<ChildStdin>>,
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

    fn get(&self) -> Option<Ended> {
        self.hold().clone()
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
        if !self.notes.is_absolute() {
            return Err(StartError::NotAFullPath(self.notes.clone()));
        }
        if !program.folder.is_dir() {
            return Err(StartError::NoFolder(program.folder.clone()));
        }
        system::start(self, program)
    }

    /// Ends what an earlier openform left running. Call it once when openform
    /// starts, from a thread of its own, because it can take [`LIMIT`] for each
    /// program that was left. Other programs can start meanwhile.
    ///
    /// It goes by process id and start time together, so it never touches a
    /// program that happens to have the same id by now.
    pub fn sweep(&self) -> Swept {
        #[cfg(unix)]
        return sweep::all(&self.notes);
        // Windows has ended them already.
        #[cfg(windows)]
        Swept::default()
    }
}

/// Starts a program that is the user's own from then on: openform does not watch
/// it, does not read what it says, and does not end it. For opening a file of the
/// user's in a program of theirs.
pub fn leave_running(program: &Program) -> Result<(), StartError> {
    if !program.path.is_absolute() {
        return Err(StartError::NotAFullPath(program.path.clone()));
    }
    let mut command = std::process::Command::new(&program.path);
    command
        .args(&program.args)
        .current_dir(&program.folder)
        .env_clear()
        .envs(program.environment.iter())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    // Apart from openform, so that what ends openform's terminal does not end it.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS};
        std::os::windows::process::CommandExt::creation_flags(
            &mut command,
            CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS,
        );
    }
    let mut child = command.spawn().map_err(|why| StartError::NotStarted {
        program: program.path.clone(),
        why: why.to_string(),
    })?;
    // So that nothing of it stays behind here when it ends.
    std::thread::spawn(move || drop(child.wait()));
    Ok(())
}

impl Running {
    /// The program's own process id.
    pub fn pid(&self) -> u32 {
        self.pid
    }

    /// Waits until the program and everything it started has ended.
    pub fn wait(&self) -> Ended {
        self.state.wait(None).unwrap_or(Ended {
            code: None,
            rest: Rest::NotFound,
        })
    }

    /// How it ended, if it has.
    pub fn ended(&self) -> Option<Ended> {
        self.state.get()
    }

    /// Asks the program to end, and ends it and everything it started by force if
    /// it does not. Takes at most [`LIMIT`].
    ///
    /// On Windows a program can only be asked by closing its `stdin`.
    pub fn stop(&self) -> Ended {
        // Another thread may be stuck in `send`, when the program reads nothing.
        if let Ok(mut stdin) = self.stdin.try_lock() {
            *stdin = None;
        }
        self.system.stop(&self.state)
    }

    /// Writes to the program's input. It waits while the program does not read.
    pub fn send(&self, bytes: &[u8]) -> io::Result<()> {
        match &mut *self.input() {
            Some(stdin) => stdin.write_all(bytes).and_then(|()| stdin.flush()),
            None => Err(io::ErrorKind::BrokenPipe.into()),
        }
    }

    /// Caps the memory that the program may take, and the size of each file that
    /// it writes. Call it at once, so that what it starts has the caps too. Where
    /// the system cannot do it, nothing happens: macOS holds no cap on memory,
    /// and Windows none on a file.
    pub fn limit(&self, memory: u64, file: u64) {
        #[cfg(target_os = "linux")]
        {
            use rustix::process::{Pid, Resource, Rlimit, prlimit};
            let pid = i32::try_from(self.pid).ok().and_then(Pid::from_raw);
            for (what, most) in [(Resource::As, memory), (Resource::Fsize, file)] {
                let cap = Rlimit {
                    current: Some(most),
                    maximum: Some(most),
                };
                // It fails when the program is over already.
                let _ = prlimit(pid, what, cap);
            }
        }
        #[cfg(windows)]
        {
            let _ = file;
            self.system.limit_memory(memory);
        }
        #[cfg(not(any(target_os = "linux", windows)))]
        let _ = (memory, file);
    }

    /// Tells the program that no more input comes.
    pub fn close_input(&self) {
        *self.input() = None;
    }

    fn input(&self) -> MutexGuard<'_, Option<ChildStdin>> {
        self.stdin.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
