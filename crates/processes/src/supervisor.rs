//! The program that stays beside another and ends everything it started.
//!
//! `openform-supervisor watch NOTE PROGRAM ARGS…` starts itself again as
//! `launch PROGRAM ARGS…`. The launcher waits, stopped, until the watcher has
//! written down who it is and can follow it. Only then does it turn into the
//! program, so nothing the program does comes too early to be seen.
//!
//! Handle 3 leads back to openform. When it closes, openform is gone.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{self, Read, Write};
#[cfg(target_os = "macos")]
use std::os::fd::AsFd;
use std::os::fd::{FromRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, ExitCode};
use std::time::{Duration, Instant};

use command_fds::{CommandFdExt, FdMapping};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::{FdFlags, fcntl_setfd};
use rustix::process::{Pid, Signal, WaitOptions, WaitStatus};
use serde::{Deserialize, Serialize};
use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM};

use crate::sweep::Note;
use crate::tree::{self, Process};
use crate::{Ended, FORCE, POLITE};

/// What openform sends to have the program stopped.
pub(crate) const STOP: u8 = b's';
const LINE: i32 = 3;

/// What the supervisor tells openform, one on each line.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Message {
    Started { pid: u32 },
    NotStarted { why: String },
    Ended(Ended),
}

/// All that the `openform-supervisor` program does.
pub fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let first = args.next();
    let rest: Vec<OsString> = args.collect();
    match (first.as_deref().and_then(|a| a.to_str()), &rest[..]) {
        (Some("watch"), [note, program, args @ ..]) => watch(Path::new(note), program, args),
        (Some("launch"), [program, args @ ..]) => launch(program, args),
        _ => {
            eprintln!("openform starts this program by itself. It does nothing on its own.");
            ExitCode::from(2)
        }
    }
}

/// Handle 3, kept from every program that is started from here.
#[allow(unsafe_code)]
fn line() -> io::Result<OwnedFd> {
    // SAFETY: whoever started this program put a handle there for it, and this is
    // called once.
    let line = unsafe { OwnedFd::from_raw_fd(LINE) };
    fcntl_setfd(&line, FdFlags::CLOEXEC)?;
    Ok(line)
}

fn launch(program: &OsString, args: &[OsString]) -> ExitCode {
    let Ok(line) = line() else {
        return ExitCode::from(2);
    };
    // If the watcher is killed, the program goes with it.
    #[cfg(target_os = "linux")]
    let _ = rustix::process::set_parent_process_death_signal(Some(Signal::KILL));
    let _ = rustix::process::kill_process(rustix::process::getpid(), Signal::STOP);
    let error = Command::new(program).args(args).exec();
    let _ = std::fs::File::from(line).write_all(error.to_string().as_bytes());
    ExitCode::from(127)
}

fn watch(note: &Path, program: &OsString, args: &[OsString]) -> ExitCode {
    let Ok(line) = line() else {
        return ExitCode::from(2);
    };
    let mut line = UnixStream::from(line);
    let tell = |line: &mut UnixStream, message: &Message| {
        // openform may be gone. That is noticed elsewhere.
        if let Ok(mut text) = serde_json::to_vec(message) {
            text.push(b'\n');
            let _ = line.write_all(&text);
        }
    };
    let last = match Watch::begin(&line, note, program, args) {
        Ok(mut watch) => {
            let pid = watch.program.pid.unsigned_abs();
            tell(&mut line, &Message::Started { pid });
            Message::Ended(watch.run())
        }
        Err(error) => Message::NotStarted {
            why: error.to_string(),
        },
    };
    if !matches!(&last, Message::Ended(ended) if !ended.left.is_empty()) {
        let _ = std::fs::remove_file(note);
    }
    tell(&mut line, &last);
    ExitCode::SUCCESS
}

struct Watch {
    line: UnixStream,
    note: Note,
    program: Process,
    /// How the program ended.
    code: Option<Option<i32>>,
    children: UnixStream,
    asked: UnixStream,
    /// openform wants it stopped, or something told this program to end.
    stop: bool,
    /// openform is gone.
    alone: bool,
    family: family::Family,
}

impl Watch {
    fn begin(
        line: &UnixStream,
        note: &Path,
        program: &OsString,
        args: &[OsString],
    ) -> io::Result<Self> {
        // Ctrl+C in a terminal goes to every program of its session.
        let _ = rustix::process::setsid();
        let mut family = family::Family::new()?;
        let signals = |which: &[i32]| -> io::Result<UnixStream> {
            let (read, write) = UnixStream::pair()?;
            read.set_nonblocking(true)?;
            for signal in which {
                signal_hook::low_level::pipe::register(*signal, write.try_clone()?)?;
            }
            Ok(read)
        };
        let children = signals(&[SIGCHLD])?;
        let asked = signals(&[SIGTERM, SIGINT, SIGHUP])?;
        let mut note = Note::create(note)?;

        let (mut failed, theirs) = UnixStream::pair()?;
        let mut command = Command::new(std::env::current_exe()?);
        command.arg("launch").arg(program).args(args);
        command.process_group(0);
        command
            .fd_mappings(vec![FdMapping {
                parent_fd: theirs.into(),
                child_fd: LINE,
            }])
            .map_err(io::Error::other)?;
        let child = command.spawn()?;
        // It holds the other end of `failed`.
        drop(command);
        let pid = Pid::from_child(&child);
        // Its own copies of the program's pipes would keep them open.
        let null = std::fs::File::options()
            .read(true)
            .write(true)
            .open("/dev/null")?;
        rustix::stdio::dup2_stdin(&null)?;
        rustix::stdio::dup2_stdout(&null)?;
        rustix::stdio::dup2_stderr(&null)?;

        let give_up = |why: io::Error| {
            let _ = rustix::process::kill_process(pid, Signal::KILL);
            why
        };
        rustix::process::waitpid(Some(pid), WaitOptions::UNTRACED)?;
        let process = tree::one(pid.as_raw_nonzero().get())
            .ok_or_else(|| give_up(io::Error::other("it ended at once")))?;
        note.add(&process).map_err(give_up)?;
        family.follow(process).map_err(give_up)?;
        rustix::process::kill_process(pid, Signal::CONT)?;
        // Closed without a word once the launcher has become the program.
        let mut why = String::new();
        failed.read_to_string(&mut why)?;
        if !why.is_empty() {
            rustix::process::waitpid(Some(pid), WaitOptions::empty())?;
            return Err(io::Error::other(why));
        }
        let line = line.try_clone()?;
        line.set_nonblocking(true)?;
        Ok(Self {
            line,
            note,
            program: process,
            code: None,
            children,
            asked,
            stop: false,
            alone: false,
            family,
        })
    }

    fn run(&mut self) -> Ended {
        while self.code.is_none() && !self.stop && !self.alone {
            self.look(self.family.next_look());
        }
        if self.stop {
            tree::signal(&self.program, Signal::TERM);
            let end = Instant::now() + POLITE;
            while self.code.is_none() && !self.alone && self.look(Some(end)) {}
        }
        self.end_everything()
    }

    /// Waits for something to happen, and takes note of it. False when time is up.
    fn look(&mut self, end: Option<Instant>) -> bool {
        let left = end.map(|e| e.saturating_duration_since(Instant::now()));
        let over = left.is_some_and(|l| l.is_zero());
        let left = left.and_then(|l| Timespec::try_from(l).ok());
        let mut on = vec![
            PollFd::new(&self.line, PollFlags::IN),
            PollFd::new(&self.children, PollFlags::IN),
            PollFd::new(&self.asked, PollFlags::IN),
        ];
        on.extend(
            self.family
                .events()
                .map(|e| PollFd::from_borrowed_fd(e, PollFlags::IN)),
        );
        // A signal cuts the wait short. The next round finds what it was about.
        let _ = poll(&mut on, left.as_ref());
        drop(on);

        let mut word = [0; 16];
        match (&self.line).read(&mut word) {
            Ok(0) => self.alone = true,
            Ok(n) => self.stop |= word[..n].contains(&STOP),
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) => {}
            Err(_) => self.alone = true,
        }
        while matches!((&self.children).read(&mut word), Ok(1..)) {}
        if matches!((&self.asked).read(&mut word), Ok(1..)) {
            self.stop = true;
        }
        for new in self.family.news() {
            let _ = self.note.add(&new);
        }
        self.reap();
        !over
    }

    /// Takes in how every ended child ended. Orphans become children on Linux.
    fn reap(&mut self) {
        while let Ok(Some((pid, status))) = rustix::process::wait(WaitOptions::NOHANG) {
            if pid.as_raw_nonzero().get() == self.program.pid
                && (status.exited() || status.signaled())
            {
                self.code = Some(code(status));
            }
        }
    }

    fn end_everything(&mut self) -> Ended {
        let end = Instant::now() + FORCE;
        let left = loop {
            // Stop them all first. A program that starts others as fast as they
            // are ended could otherwise go on for ever.
            let mut held: BTreeMap<(i32, u64), Process> = BTreeMap::new();
            loop {
                let new: Vec<Process> = self
                    .family
                    .members()
                    .into_iter()
                    .filter(|p| !held.contains_key(&(p.pid, p.start)))
                    .collect();
                for process in &new {
                    tree::signal(process, Signal::STOP);
                    held.insert((process.pid, process.start), *process);
                }
                if new.is_empty() || Instant::now() > end {
                    break;
                }
            }
            for process in held.values() {
                tree::signal(process, Signal::KILL);
            }
            self.reap();
            let left = self.family.members();
            if left.is_empty() || Instant::now() > end {
                break left;
            }
            self.look(Some(Instant::now() + Duration::from_millis(20)));
        };
        self.reap();
        Ended {
            code: self.code.flatten(),
            left: left.iter().map(|p| p.pid.unsigned_abs()).collect(),
        }
    }
}

fn code(status: WaitStatus) -> Option<i32> {
    status.exit_status()
}

/// Everything the program started, and what those started in turn.
#[cfg(target_os = "linux")]
mod family {
    use super::*;
    use std::os::fd::BorrowedFd;

    /// Linux gives every orphan to the nearest supervisor above it, so whatever a
    /// program does to hide, it stays below this one. The notes are only for the
    /// case that this one is killed as well.
    pub struct Family {
        noted: Vec<(i32, u64)>,
        next: Instant,
    }

    /// How often to note what is new. Reading the whole list takes about a
    /// thousandth of a second, so this costs next to nothing.
    const OFTEN: Duration = Duration::from_secs(2);

    impl Family {
        pub fn new() -> io::Result<Self> {
            rustix::process::set_child_subreaper(Some(rustix::process::getpid()))?;
            Ok(Self {
                noted: vec![],
                next: Instant::now(),
            })
        }
        #[allow(clippy::unnecessary_wraps)]
        pub fn follow(&mut self, process: Process) -> io::Result<()> {
            self.noted.push((process.pid, process.start));
            Ok(())
        }
        pub fn events(&self) -> Option<BorrowedFd<'_>> {
            None
        }
        pub fn next_look(&self) -> Option<Instant> {
            Some(self.next)
        }
        pub fn news(&mut self) -> Vec<Process> {
            if Instant::now() < self.next {
                return vec![];
            }
            self.next = Instant::now() + OFTEN;
            let all = self.members();
            let new = all
                .iter()
                .filter(|p| !self.noted.contains(&(p.pid, p.start)))
                .copied()
                .collect();
            self.noted = all.iter().map(|p| (p.pid, p.start)).collect();
            new
        }
        pub fn members(&mut self) -> Vec<Process> {
            let me = std::process::id().cast_signed();
            let mut found = tree::below(&tree::all(), |p| p.parent == me);
            found.retain(|p| !p.over);
            found
        }
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod family {
    use super::*;
    use rustix::event::kqueue::{Event, EventFilter, EventFlags, ProcessEvents, kevent, kqueue};
    use std::os::fd::BorrowedFd;

    /// macOS gives orphans to the system, so each process is followed from the
    /// moment it appears. The system says when one of them starts another.
    pub struct Family {
        queue: OwnedFd,
        known: BTreeMap<i32, u64>,
    }

    impl Family {
        pub fn new() -> io::Result<Self> {
            Ok(Self {
                queue: kqueue()?,
                known: BTreeMap::new(),
            })
        }

        pub fn follow(&mut self, process: Process) -> io::Result<()> {
            let pid = Pid::from_raw(process.pid).ok_or(io::ErrorKind::InvalidInput)?;
            let flags = ProcessEvents::FORK | ProcessEvents::EXIT;
            let change = Event::new(
                EventFilter::Proc { pid, flags },
                EventFlags::ADD | EventFlags::CLEAR,
                std::ptr::null_mut(),
            );
            self.known.insert(process.pid, process.start);
            let none: &mut [Event] = &mut [];
            // SAFETY: the event names a process, and no handle.
            unsafe { kevent(&self.queue, &[change], none, None)? };
            Ok(())
        }

        pub fn events(&self) -> Option<BorrowedFd<'_>> {
            Some(self.queue.as_fd())
        }

        /// The queue wakes it up, so it need not look by itself.
        pub fn next_look(&self) -> Option<Instant> {
            None
        }

        /// Processes that were not known before.
        pub fn news(&mut self) -> Vec<Process> {
            let mut events = Vec::with_capacity(64);
            // SAFETY: as above. Nothing in the queue is a handle.
            let got = unsafe {
                kevent(
                    &self.queue,
                    &[],
                    rustix::buffer::spare_capacity(&mut events),
                    Some(Duration::ZERO),
                )
            };
            if matches!(got, Ok(1..)) {
                self.find()
            } else {
                vec![]
            }
        }

        fn find(&mut self) -> Vec<Process> {
            let mut new = Vec::new();
            let me = rustix::process::getpid();
            loop {
                let all = tree::all();
                // Ids that ended may be given out again, so forget them.
                self.known
                    .retain(|pid, start| all.iter().any(|p| p.pid == *pid && p.start == *start));
                let known = &self.known;
                let unknown: Vec<Process> = tree::below(&all, |p| {
                    // Orphans that stayed in this session are found by that.
                    known.contains_key(&p.pid)
                        || (p.pid != me.as_raw_nonzero().get()
                            && Pid::from_raw(p.pid)
                                .and_then(|pid| rustix::process::getsid(Some(pid)).ok())
                                == Some(me))
                })
                .into_iter()
                .filter(|p| !known.contains_key(&p.pid))
                .collect();
                if unknown.is_empty() {
                    return new;
                }
                for process in unknown {
                    // It may be over already. What it started is looked for again.
                    let _ = self.follow(process);
                    new.push(process);
                }
            }
        }

        pub fn members(&mut self) -> Vec<Process> {
            self.find();
            self.known
                .iter()
                .filter_map(|(pid, start)| tree::one(*pid).filter(|p| p.start == *start))
                .filter(|p| !p.over)
                .collect()
        }
    }
}
