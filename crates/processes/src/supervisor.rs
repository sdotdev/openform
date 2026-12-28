//! The program that stays beside another and ends everything it started.
//!
//! `openform-supervisor watch NOTE PROGRAM ARGS…` starts itself again as
//! `launch PROGRAM ARGS…`. The launcher waits, stopped, until the watcher has
//! written down who it is and can follow it. Only then does it turn into the
//! program, so nothing the program does comes too early to be seen.
//!
//! Handle 3 leads back to openform. When it closes, openform is gone.

#[cfg(target_os = "macos")]
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ffi::OsString;
use std::io::{self, Read, Write};
#[cfg(target_os = "macos")]
use std::os::fd::AsFd;
use std::os::fd::{BorrowedFd, FromRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, ExitCode};
use std::time::{Duration, Instant};

use command_fds::{CommandFdExt, FdMapping};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::{FdFlags, fcntl_getfd, fcntl_setfd};
use rustix::process::{
    Pid, Resource, Rlimit, Signal, WaitOptions, WaitStatus, getrlimit, setrlimit,
};
use serde::{Deserialize, Serialize};
use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM};

use crate::sweep::{MARK, Note, Who};
use crate::tree::{self, Process};
use crate::{Ended, FORCE, POLITE, Rest};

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
        (Some("watch"), [note, memory, file, program, args @ ..]) => {
            watch(Path::new(note), [memory, file], program, args)
        }
        (Some("launch"), [memory, file, program, args @ ..]) => {
            launch([memory, file], program, args)
        }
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

/// Caps this process, which is about to become the program. What it starts has
/// the same caps. A lower cap that is there already stays.
fn cap([memory, file]: [&OsString; 2]) {
    let number = |text: &OsString| text.to_str().and_then(|t| t.parse::<u64>().ok());
    let set = |what, most: u64| {
        let most = getrlimit(what).maximum.map_or(most, |held| held.min(most));
        let cap = Rlimit {
            current: Some(most),
            maximum: Some(most),
        };
        // Without it the program still runs, only without a cap.
        let _ = setrlimit(what, cap);
    };
    if let Some(most) = number(file).filter(|most| *most > 0) {
        set(Resource::Fsize, most);
    }
    // macOS holds no cap on memory.
    if let Some(most) = number(memory).filter(|most| *most > 0 && cfg!(target_os = "linux")) {
        set(Resource::As, most);
    }
}

fn launch(caps: [&OsString; 2], program: &OsString, args: &[OsString]) -> ExitCode {
    let Ok(line) = line() else {
        return ExitCode::from(2);
    };
    // If the watcher is killed, the program goes with it.
    #[cfg(target_os = "linux")]
    let _ = rustix::process::set_parent_process_death_signal(Some(Signal::KILL));
    let _ = rustix::process::kill_process(rustix::process::getpid(), Signal::STOP);
    cap(caps);
    let error = Command::new(program).args(args).exec();
    let _ = std::fs::File::from(line).write_all(error.to_string().as_bytes());
    ExitCode::from(127)
}

/// Closes whatever openform left open by mistake. Nothing here needs it, and the
/// program must not get it.
#[allow(unsafe_code)]
fn close_the_rest() -> io::Result<()> {
    let open: Vec<i32> = std::fs::read_dir("/dev/fd")?
        .filter_map(|e| e.ok()?.file_name().to_str()?.parse().ok())
        .filter(|fd| *fd > LINE)
        .collect();
    for fd in open {
        // SAFETY: this program has opened nothing yet, so nobody else owns it. One
        // of them was the list itself, and is closed already.
        unsafe {
            if fcntl_getfd(BorrowedFd::borrow_raw(fd)).is_ok() {
                rustix::io::close(fd);
            }
        }
    }
    Ok(())
}

fn watch(note: &Path, caps: [&OsString; 2], program: &OsString, args: &[OsString]) -> ExitCode {
    if close_the_rest().is_err() {
        return ExitCode::from(2);
    }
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
    match Watch::begin(&line, note, caps, program, args) {
        Ok(mut watch) => {
            let pid = watch.program.pid.unsigned_abs();
            tell(&mut line, &Message::Started { pid });
            watch.run();
            // When time runs out it says so, and goes on until all of it is gone.
            let mut said = false;
            watch.end_everything(|ended| {
                if !matches!(ended.rest, Rest::Left(_)) {
                    let _ = std::fs::remove_file(note);
                }
                if !said {
                    tell(&mut line, &Message::Ended(ended));
                    said = true;
                }
            });
        }
        Err(error) => {
            let _ = std::fs::remove_file(note);
            let why = error.to_string();
            tell(&mut line, &Message::NotStarted { why });
        }
    }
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
        caps: [&OsString; 2],
        program: &OsString,
        args: &[OsString],
    ) -> io::Result<Self> {
        // Ctrl+C in a terminal goes to every program of its session.
        let _ = rustix::process::setsid();
        let mark = note.file_stem().unwrap_or_default().to_string_lossy();
        let mut family = family::Family::new(&format!("{MARK}={mark}"))?;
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
        // Whoever finds the note later must know if these two are still there.
        let parent = rustix::process::getppid().and_then(|p| tree::one(p.as_raw_nonzero().get()));
        if let Some(openform) = parent {
            note.add(Who::Openform, &openform)?;
        }
        if let Some(me) = tree::one(std::process::id().cast_signed()) {
            note.add(Who::Supervisor, &me)?;
        }

        let (mut failed, theirs) = UnixStream::pair()?;
        let mut command = Command::new(std::env::current_exe()?);
        command.arg("launch").args(caps).arg(program).args(args);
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
        note.add(Who::Program, &process).map_err(give_up)?;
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

    /// Until the program has ended, or has had its time to.
    fn run(&mut self) {
        while self.code.is_none() && !self.stop && !self.alone {
            self.look(self.family.next_look());
        }
        if self.stop {
            tree::signal(&self.program, Signal::TERM);
            let end = Instant::now() + POLITE;
            while self.code.is_none() && !self.alone && self.look(Some(end)) {}
        }
    }

    /// Waits for something to happen, and takes note of it. False when time is up.
    fn look(&mut self, end: Option<Instant>) -> bool {
        let left = end.map(|e| e.saturating_duration_since(Instant::now()));
        let over = left.is_some_and(|l| l.is_zero());
        let left = left.and_then(|l| Timespec::try_from(l).ok());
        let mut on = vec![
            PollFd::new(&self.children, PollFlags::IN),
            PollFd::new(&self.asked, PollFlags::IN),
        ];
        // Once it is closed it would never let this wait again.
        if !self.alone {
            on.push(PollFd::new(&self.line, PollFlags::IN));
        }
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
            let _ = self.note.add(Who::Program, &new);
        }
        self.reap();
        !over
    }

    /// Takes in how every ended child ended. Orphans become children on Linux.
    /// True when there is no child any more, whether ended or running.
    fn reap(&mut self) -> bool {
        loop {
            match rustix::process::wait(WaitOptions::NOHANG) {
                Ok(Some((pid, status))) => {
                    if pid.as_raw_nonzero().get() == self.program.pid
                        && (status.exited() || status.signaled())
                    {
                        self.code = Some(code(status));
                    }
                }
                Err(rustix::io::Errno::INTR) => {}
                Err(rustix::io::Errno::CHILD) => return true,
                Ok(None) | Err(_) => return false,
            }
        }
    }

    /// Ends everything, and calls `say` when that is done. When time runs out first,
    /// it calls `say` with what is left, and then goes on for as long as it takes.
    fn end_everything(&mut self, mut say: impl FnMut(Ended)) {
        let end = Instant::now() + FORCE;
        // How long to wait before looking again, once time has run out.
        let mut late = None;
        loop {
            // Each step gives up in time to say what is left. Once that is said,
            // each does its work once, because it may never succeed.
            let now = Instant::now();
            let spare = if late.is_some() {
                Duration::ZERO
            } else {
                FORCE
            };
            tree::end_round(|| self.family.members(), now + spare / 4);
            let rest = self.end_children(now + spare / 2);
            let code = self.code.flatten();
            if let Some(rest) = rest {
                return say(Ended { code, rest });
            }
            if late.is_none() && Instant::now() > end {
                late = Some(LATE);
                let left = self.family.members();
                let left = left.iter().map(|p| p.pid.unsigned_abs()).collect();
                let rest = Rest::Left(left);
                say(Ended { code, rest });
            }
            // The end of a child cuts this short.
            self.look(Some(Instant::now() + late.unwrap_or(SOON)));
            late = late.map(|pause| LATEST.min(pause * 2));
        }
    }

    /// Ends direct children until there are none. On Linux every orphan becomes one,
    /// so no children means nothing at all, and the system itself says so.
    ///
    /// The list of all processes takes a while to read, and a program that starts
    /// another and ends can stay ahead of it. This list is short and quick.
    #[cfg(target_os = "linux")]
    fn end_children(&mut self, until: Instant) -> Option<Rest> {
        loop {
            if self.reap() {
                return Some(Rest::Gone);
            }
            for child in tree::children() {
                // Nobody else can get its id before `reap` takes it in.
                let _ = rustix::process::kill_process(child, Signal::KILL);
            }
            // It may be something that cannot be ended. Then look at all of it again.
            if Instant::now() > until {
                return None;
            }
        }
    }

    /// macOS gives orphans to the system, so nothing can be proven here.
    #[cfg(target_os = "macos")]
    fn end_children(&mut self, _: Instant) -> Option<Rest> {
        self.reap();
        for _ in 0..3 {
            if !self.family.members().is_empty() {
                return None;
            }
            self.look(Some(Instant::now() + SOON));
        }
        Some(Rest::NotFound)
    }
}

/// How long to wait before looking again.
const SOON: Duration = Duration::from_millis(5);
/// The same once time has run out, at first and at most.
const LATE: Duration = Duration::from_millis(250);
const LATEST: Duration = Duration::from_secs(30);

fn code(status: WaitStatus) -> Option<i32> {
    status.exit_status()
}

/// Everything the program started, and what those started in turn.
#[cfg(target_os = "linux")]
mod family {
    use super::*;

    /// Linux gives every orphan to the nearest supervisor above it, so whatever a
    /// program does to hide, it stays below this one. The notes are only for the
    /// case that this one is killed as well.
    pub struct Family {
        noted: Vec<(i32, Option<u64>)>,
        next: Instant,
    }

    /// How often to note what is new. Reading the whole list takes about a
    /// thousandth of a second, so this costs next to nothing.
    const OFTEN: Duration = Duration::from_secs(2);

    impl Family {
        pub fn new(_: &str) -> io::Result<Self> {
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

    /// macOS gives orphans to the system, so each process is followed from the
    /// moment it appears. The system says when one of them starts another.
    pub struct Family {
        queue: OwnedFd,
        known: BTreeMap<i32, u64>,
        /// Sessions that one of them began. Who is in one stays in it, also when
        /// whoever began it has ended.
        sessions: BTreeSet<i32>,
        mark: String,
    }

    impl Family {
        pub fn new(mark: &str) -> io::Result<Self> {
            Ok(Self {
                queue: kqueue()?,
                known: BTreeMap::new(),
                sessions: BTreeSet::new(),
                mark: mark.into(),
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
            // Without a start it could turn into another process later.
            let (_, start) = process.name().ok_or(io::ErrorKind::Unsupported)?;
            self.known.insert(process.pid, start);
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
            let me = std::process::id().cast_signed();
            loop {
                let all = tree::all();
                let session = |p: &Process| {
                    let sid = rustix::process::getsid(Some(Pid::from_raw(p.pid)?)).ok()?;
                    Some((p.pid, sid.as_raw_nonzero().get()))
                };
                let session: HashMap<i32, i32> = all.iter().filter_map(session).collect();
                let names: HashMap<i32, Option<(i32, u64)>> =
                    all.iter().map(|p| (p.pid, p.name())).collect();
                // The end of each of them leads here, so a session that is empty is
                // forgotten long before its id is given out again.
                let mut sessions: BTreeSet<i32> = session.values().copied().collect();
                sessions.retain(|s| self.sessions.contains(s) || self.known.contains_key(s));
                // Ids that ended may be given out again, so forget them.
                self.known
                    .retain(|pid, start| names.get(pid) == Some(&Some((*pid, *start))));
                sessions.retain(|s| !names.contains_key(s) || self.known.contains_key(s));
                sessions.insert(me);
                let known = &self.known;
                let unknown: Vec<Process> = tree::below(&all, |p| {
                    // Orphans are found by the session they are in.
                    known.contains_key(&p.pid)
                        || (p.pid != me
                            && session.get(&p.pid).is_some_and(|s| sessions.contains(s)))
                })
                .into_iter()
                .filter(|p| !known.contains_key(&p.pid) && p.start.is_some())
                .collect();
                self.sessions = sessions;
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

        /// Also those that got away earlier, but still have the mark.
        pub fn members(&mut self) -> Vec<Process> {
            self.find();
            let me = std::process::id().cast_signed();
            let mut marked = tree::all();
            marked.retain(|p| {
                p.pid != me && !self.known.contains_key(&p.pid) && tree::has(p.pid, &self.mark)
            });
            for process in marked {
                let _ = self.follow(process);
            }
            self.known
                .iter()
                .filter_map(|(pid, start)| {
                    tree::one(*pid).filter(|p| p.name() == Some((*pid, *start)))
                })
                .filter(|p| !p.over)
                .collect()
        }
    }
}
