//! Joins a program to its adapter. This is the only part that knows of processes
//! and time.
//!
//! One thread does all the work, so nothing here needs a lock. Others only read
//! from the program and write to it, because either can take for ever.

use std::collections::VecDeque;
use std::io::{self, BufRead as _, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::ChildStdout;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, SyncSender, channel, sync_channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Draft, ProviderKey, Source};
use openform_contracts::id::{ApprovalId, SessionId, TurnId};
use openform_contracts::kinds::{
    ApprovalDetails, Asker, Body, CloseReason, ConnectionClosed, Decision, Problem, ProblemKind,
    ProblemReported, SessionReady, TurnAdded, TurnEnded, TurnOutcome, TurnStarted,
};
use openform_contracts::stream::PreviewOf;
use openform_gate::{Agent, Asking, Gate, InCrew, NotAllowed, Refused, Sandbox, Secret};
use openform_processes::{Ended, Launcher, Program, Rest, Running, Silence};

use crate::hiding::{Hiding, clean};
use crate::provider::{Asks, Provider};
use crate::turn::error;
use crate::{Access, Adapter, Files, Open, Output, claude, limits, other, paths, setup};

/// What the user should know before an agent starts in their project.
pub const IN_PROJECT: &str = "It works in the project's own folder, so it can also change the project's files. openform puts your goals back and shows you what was changed, also when you change them by hand meanwhile";

/// Where events go. The history does this in openform.
pub trait Record: Send + Sync + 'static {
    /// Returns when the disk has them. Whatever must not happen unrecorded waits
    /// for this.
    fn add(&self, events: Vec<Draft>) -> Result<(), CommandError>;
    /// A piece of text on its way. It is shown at once and saved a little later.
    fn text(
        &self,
        source: Source,
        context: &Context,
        of: PreviewOf,
        block: &str,
        text: &str,
    ) -> Result<(), CommandError>;
    /// What was said in these sessions, as an agent is told it when its program does
    /// not have it. `None` when nothing was said.
    fn said(&self, _sessions: &[SessionId]) -> Option<String> {
        None
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// For the program to open its session, once it runs. The time that the user
    /// takes to allow the start does not count. The first start is by far the longest:
    /// Windows looks through a program of some hundred megabytes first, which took
    /// Grok Build more than 50 seconds on a slow computer.
    pub start: Duration,
    /// For the program to end its turn after Stop, before it is ended.
    pub stop: Duration,
    /// For a tool that says it works to ask first. Programs say so just before
    /// they ask.
    pub ask: Duration,
    /// How long a program may say nothing in a turn before the user is told.
    pub silence: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            start: Duration::from_secs(120),
            stop: Duration::from_secs(10),
            ask: Duration::from_secs(5),
            silence: Duration::from_secs(120),
        }
    }
}

/// What the small model is shown: the user's own words and what the agent wants
/// to do, and nothing that the agent says for itself.
pub struct ToJudge {
    pub request: String,
    pub title: String,
    pub details: ApprovalDetails,
}

/// Whether it may go without the user. False when in doubt.
pub type Judge = Arc<dyn Fn(&ToJudge) -> bool + Send + Sync>;

/// Everything a connection needs. It is kept, to start the program again after a
/// Stop that it did not obey.
#[derive(Clone)]
pub struct Start {
    pub provider: Provider,
    /// Every start goes through it, also one after a Stop.
    pub gate: Arc<Gate>,
    pub launcher: Launcher,
    pub program: Program,
    /// The user's own Claude Code, which `program` speaks for.
    pub speaks_for: Option<PathBuf>,
    /// See [`crate::installed::Installed::loads`].
    pub loads: Option<PathBuf>,
    /// Of `program`, when it may only start as the file that the user agreed to. That
    /// is looked at before every start, also of a session that goes on.
    pub sha256: Option<String>,
    /// openform's own settings folder for this provider, the same one that the
    /// program was made with.
    pub own: PathBuf,
    pub open: Open,
    /// Sessions that this one goes on from, oldest first, when a chat moved to
    /// another program. What was said in them goes with the first request.
    pub before: Vec<SessionId>,
    /// See [`Provider::sandbox`].
    pub sandbox: Sandbox,
    /// The project, the session, and whose session it is.
    pub context: Context,
    /// Set for an agent of a crew that works in a copy.
    pub in_crew: Option<InCrew>,
    pub source: Source,
    pub record: Arc<dyn Record>,
    /// How a question learns what a change replaces. It only reads.
    pub files: Arc<dyn Files>,
    pub limits: Limits,
    /// Without one, what the rules do not settle is the user's.
    pub judge: Option<Judge>,
}

type Done<T> = Sender<Result<T, CommandError>>;

enum Call {
    Judged {
        approval: ApprovalId,
        yes: bool,
    },
    Prompt {
        text: String,
        asked_by: Asker,
        done: Done<TurnId>,
    },
    /// Words for the turn that runs.
    Add {
        text: String,
        done: Done<()>,
    },
    Answer {
        approval: ApprovalId,
        decision: Decision,
        done: Done<()>,
    },
    Stop {
        done: Done<()>,
    },
    /// Says nothing when it is done: the thread ends then.
    Close,
}

fn not_added() -> CommandError {
    error(
        ErrorCode::NotSupported,
        "The agent cannot take more words now. They were not sent.",
        "They are sent when it has finished.",
    )
}

/// How long a program has to answer before it is ended all the same.
const LEAVING: Duration = Duration::from_secs(3);

enum Input {
    Call(Call),
    /// Look at what became of the start.
    Started,
    Line(Vec<u8>, Room),
    /// A line that is longer than any message can be.
    TooLong,
    /// The program closed its output.
    End,
    Quiet(Duration),
}

/// Which start of the program it came from. What an ended one still had to say
/// is passed over.
type Numbered = (u32, Input);

const LINE_LIMIT: u64 = 64 * 1024 * 1024;
/// Lines that wait to be read. A program that writes faster has to wait, also
/// when the ones that wait are longer together than one may be.
const LINES_WAITING: usize = 256;

/// The room that a line takes up until it was read.
struct Room {
    used: Arc<AtomicU64>,
    size: u64,
}

impl Room {
    /// Waits until there is room. A line that is alone always has it.
    fn wait(used: &Arc<AtomicU64>, line: &[u8]) -> Self {
        let size = line.len() as u64;
        // Only this thread adds to it.
        while used
            .load(Ordering::Acquire)
            .checked_add(size)
            .is_none_or(|all| all > LINE_LIMIT.max(size))
        {
            thread::sleep(Duration::from_millis(2));
        }
        used.fetch_add(size, Ordering::AcqRel);
        Self {
            used: used.clone(),
            size,
        }
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        self.used.fetch_sub(self.size, Ordering::AcqRel);
    }
}

type Opened = Result<String, CommandError>;

/// One agent program and its one session. Dropping it ends the program.
pub struct Connection {
    calls: SyncSender<Numbered>,
    worker: Mutex<Option<JoinHandle<()>>>,
    opening: Mutex<Receiver<Opened>>,
    opened: OnceLock<Opened>,
    ready: Arc<AtomicBool>,
    restarting: Arc<AtomicBool>,
    /// The program's name for the session.
    name: Arc<Mutex<Option<String>>>,
}

fn closed() -> CommandError {
    error(
        ErrorCode::NotFound,
        "The connection to this agent is closed.",
        "Open the session again to go on with it.",
    )
}

impl Connection {
    /// Begins to start the program and its session, and returns at once. The user
    /// may have to allow it first.
    pub fn open(start: Start) -> Result<Self, CommandError> {
        let (calls, input) = sync_channel(LINES_WAITING);
        let (tell, opening) = channel();
        let mut start = start;
        if start.open.tools.is_some() {
            start.program = start.provider.with_tools(start.program);
        }
        let mut worker = Worker::new(start, calls.clone(), input, tell);
        let (ready, name) = (worker.ready.clone(), worker.name.clone());
        let restarting = worker.restarting.clone();
        let worker = spawn("agent", move || worker.run())?;
        Ok(Self {
            calls,
            worker: Mutex::new(Some(worker)),
            opening: Mutex::new(opening),
            opened: OnceLock::new(),
            ready,
            restarting,
            name,
        })
    }

    /// The program's own name for the session, to go on with it later. Waits until
    /// the session is open, or says why it is not. That takes as long as the user
    /// takes to allow it, and then at most [`Limits::start`] and a little more to
    /// end a program that does not start. Another thread can close it meanwhile.
    pub fn session(&self) -> Result<&str, CommandError> {
        let opened = self.opened.get_or_init(|| {
            let opening = self.opening.lock();
            let opening = opening.unwrap_or_else(PoisonError::into_inner);
            opening.recv().unwrap_or_else(|_| Err(closed()))
        });
        opened.as_deref().map_err(Clone::clone)
    }

    /// The name that it has now. After a Stop the program may have had nothing to go on
    /// with, and then it is another one than [`Connection::session`] gave.
    pub fn name(&self) -> Option<String> {
        let name = self.name.lock();
        name.unwrap_or_else(PoisonError::into_inner).clone()
    }

    fn call<T>(&self, call: impl FnOnce(Done<T>) -> Call) -> Result<T, CommandError> {
        let (done, result) = channel();
        self.calls
            .send((0, Input::Call(call(done))))
            .map_err(|_| closed())?;
        result.recv().map_err(|_| closed())?
    }

    /// Sends a prompt. The turn is recorded before that, so that it can never be
    /// sent twice without anyone knowing.
    pub fn prompt(&self, text: &str, asked_by: Asker) -> Result<TurnId, CommandError> {
        let text = text.to_owned();
        self.call(|done| Call::Prompt {
            text,
            asked_by,
            done,
        })
    }

    /// Hands the program more of the user's words while it works. It fails with
    /// `NotSupported` when they did not reach it, and they are recorded only when
    /// it took them.
    pub fn add(&self, text: &str) -> Result<(), CommandError> {
        let text = text.to_owned();
        self.call(|done| Call::Add { text, done })
    }

    /// Answers a question from the agent. The answer is recorded before it is
    /// sent.
    pub fn answer(&self, approval: &ApprovalId, decision: Decision) -> Result<(), CommandError> {
        let approval = approval.clone();
        self.call(|done| Call::Answer {
            approval,
            decision,
            done,
        })
    }

    /// Stops the turn, and returns when it has ended. If a tool was at work or the
    /// program does not obey, the whole program is ended and its session opened
    /// again. Nothing is sent to it then.
    pub fn stop(&self) -> Result<(), CommandError> {
        self.call(|done| Call::Stop { done })
    }

    /// Whether its session is open now. A prompt waits until it is, which can take as
    /// long as the user takes to allow the start.
    pub fn is_ready(&self) -> bool {
        self.ready.load(Ordering::Acquire)
    }

    /// Whether openform is starting the program again by itself.
    pub fn is_restarting(&self) -> bool {
        self.restarting.load(Ordering::Acquire)
    }

    /// Whether the program has ended, or was ended.
    pub fn is_closed(&self) -> bool {
        self.worker().as_ref().is_none_or(JoinHandle::is_finished)
    }

    /// Stops what runs and ends the program. A question whether it may start is
    /// taken back.
    pub fn close(&self) {
        let _ = self.calls.send((0, Input::Call(Call::Close)));
        // Held until it has ended, so that a second caller waits for that too.
        if let Some(worker) = self.worker().take() {
            let _ = worker.join();
        }
    }

    fn worker(&self) -> MutexGuard<'_, Option<JoinHandle<()>>> {
        self.worker.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.close();
    }
}

fn spawn(name: &str, work: impl FnOnce() + Send + 'static) -> Result<JoinHandle<()>, CommandError> {
    thread::Builder::new()
        .name(name.into())
        .spawn(work)
        .map_err(|e| {
            let message = format!("openform could not begin the work with the agent: {e}.");
            error(
                ErrorCode::Internal,
                &message,
                "Close other programs, then try again.",
            )
        })
}

/// A program that runs, with the threads that read from it and write to it.
struct Live {
    program: Arc<Running>,
    /// What to write to it. Dropping it lets the writer end.
    lines: Sender<Vec<u8>>,
    log: Log,
}

/// The end of what a program wrote in its log, kept in memory alone.
#[derive(Clone, Default)]
struct Log(Arc<(Mutex<LogEnd>, Condvar)>);

#[derive(Default)]
struct LogEnd {
    text: VecDeque<u8>,
    is_over: bool,
}

impl Log {
    /// Enough for a reason, and far too little to fill the memory.
    const KEPT: usize = 4096;

    fn hold(&self) -> MutexGuard<'_, LogEnd> {
        self.0.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read(&self, mut from: impl Read) {
        let mut piece = [0; 1024];
        loop {
            match from.read(&mut piece) {
                Ok(0) => break,
                Ok(read) => {
                    let mut end = self.hold();
                    end.text.extend(&piece[..read]);
                    let over = end.text.len().saturating_sub(Self::KEPT);
                    end.text.drain(..over);
                }
                Err(why) if why.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
        self.hold().is_over = true;
        self.0.1.notify_all();
    }

    /// What it said last, once it has ended. In one line, and without what looks like a
    /// key.
    fn reason(&self) -> Option<String> {
        let wait = Duration::from_secs(1);
        let ended = self
            .0
            .1
            .wait_timeout_while(self.hold(), wait, |end| !end.is_over);
        let (end, _) = ended.unwrap_or_else(PoisonError::into_inner);
        reason_in(&String::from_utf8_lossy(&Vec::from(end.text.clone())))
    }
}

/// From the last line that begins with an error, or else the last lines.
fn reason_in(log: &str) -> Option<String> {
    const LINES: usize = 3;
    const LETTERS: usize = 300;
    // Colours: ESC, [, numbers, and one letter.
    let mut plain = String::new();
    let mut letters = log.chars();
    while let Some(letter) = letters.next() {
        if letter == '\u{1b}' {
            letters.find(char::is_ascii_alphabetic);
        } else {
            plain.push(letter);
        }
    }
    let plain = limits::clean(&plain);
    let lines: Vec<_> = plain
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let error = lines.iter().rposition(|line| {
        let line = line.to_lowercase();
        line.starts_with("error") || line.starts_with("fatal")
    });
    let from = error.unwrap_or(lines.len().saturating_sub(LINES));
    let said = lines[from..]
        .iter()
        .take(LINES)
        .copied()
        .collect::<Vec<_>>();
    let said = said.join(" ");
    let cut: String = said
        .chars()
        .filter(|c| !c.is_control())
        .take(LETTERS)
        .collect();
    (!cut.is_empty()).then_some(cut)
}

fn read_lines(from: ChildStdout, number: u32, to: &SyncSender<Numbered>) {
    let mut from = BufReader::new(from);
    let used = Arc::new(AtomicU64::new(0));
    loop {
        let mut line = vec![];
        let read = from.by_ref().take(LINE_LIMIT).read_until(b'\n', &mut line);
        let whole = line.last() == Some(&b'\n');
        let input = match read {
            Ok(n) if n as u64 == LINE_LIMIT && !whole => Input::TooLong,
            Ok(0) | Err(_) => Input::End,
            // A program that died in the middle may leave half a line. It is kept
            // like any other, and the end follows.
            Ok(_) if line.trim_ascii().is_empty() => continue,
            Ok(_) => {
                let room = Room::wait(&used, &line);
                Input::Line(line, room)
            }
        };
        let last = !matches!(input, Input::Line(..));
        if to.send((number, input)).is_err() || last {
            return;
        }
    }
}

/// Where a folder behind a link really is. The system tells a program that name of
/// the folder it is started in, and an agent that was given the other one takes its
/// own project for a place outside. Windows also has short names, such as `ANNEMA~1`,
/// and Claude asks before it even reads a file under one. A folder that is not there
/// is reported when the program starts.
fn real_folder(folder: &Path) -> Option<(PathBuf, String)> {
    let real = std::fs::canonicalize(folder).ok()?;
    real.to_str()?;
    let name = paths::known(&real);
    // On a network drive this is a name that few programs can work in. Then the
    // user's own name of it stays.
    if name.starts_with(r"\\?\") {
        return None;
    }
    Some((PathBuf::from(&name), name))
}

/// One start of the program, on a thread of its own, because the user may take
/// long to allow it.
struct Launch {
    provider: Provider,
    gate: Arc<Gate>,
    launcher: Launcher,
    context: Context,
    agent: Agent,
    own: PathBuf,
    access: Access,
    why: String,
    asking: Asking,
    sha256: Option<String>,
}

impl Launch {
    fn run(self) -> Result<Running, CommandError> {
        // Nobody is asked about a program that will not be started. And a file can
        // be put there while the user thinks, so it looks again after that.
        self.check()?;
        let environment = &self.agent.program.environment;
        if let Some(why) = self.provider.refuses(self.access, environment, &self.own) {
            let name = self.provider.title();
            let message = format!("{name} was not started. {}", why.message);
            return Err(error(ErrorCode::NotAllowed, &message, why.next));
        }
        let permit = self
            .gate
            .ask_agent(&self.context, &self.agent, &self.why, &self.asking);
        let mut permit = permit.map_err(|why| self.not_allowed(&why))?;
        self.check()?;
        if let Some(own) = &self.agent.speaks_for {
            let version = setup::version_of(&mut permit, &self.launcher, own);
            let version = version.map_err(|why| self.failed(why))?;
            if let Some((why, next)) = claude::refuses(&version, &own.path) {
                return Err(self.not_started(ErrorCode::NotSupported, &why, next));
            }
        }
        self.provider.prepare(&self.own, self.access).map_err(|why| {
            self.not_started(
                ErrorCode::Internal,
                &format!("because openform could not write its rules for it: {why}"),
                "Check that the disk has room and that openform may write to its own folder, then try again.",
            )
        })?;
        let started = permit.start(&self.launcher, &self.agent.program);
        started.map_err(|why| self.failed(why))
    }

    fn failed(&self, why: NotAllowed) -> CommandError {
        match why {
            NotAllowed::Refused(why) => self.not_allowed(&why),
            NotAllowed::Over(_) => self.not_allowed(&Refused::Withdrawn),
            NotAllowed::NotCovered(_) => self.not_started(
                ErrorCode::NotAllowed,
                "because its program changed after you allowed it",
                "Start it again if you changed it yourself, for example with an update.",
            ),
            NotAllowed::NotStarted(why) => {
                error(ErrorCode::NotFound, &format!("{why}."), &self.installed())
            }
        }
    }

    fn check_folder(&self) -> Result<(), CommandError> {
        let folder = self.agent.works_in.as_deref();
        let folder = folder.unwrap_or(&self.agent.program.folder);
        let crew = self.agent.in_crew.as_ref();
        if crew.is_some_and(|crew| !crew.is_at(folder)) {
            return Err(self.not_started(
                ErrorCode::NotAllowed,
                "because its folder is not the copy that openform made for it any more",
                "Start the task again, which gives it a new copy.",
            ));
        }
        check_folder(self.provider, folder)
    }

    fn check(&self) -> Result<(), CommandError> {
        self.check_folder()?;
        match &self.sha256 {
            Some(sum) => other::unchanged(self.provider, &self.agent.program.path, sum),
            None => Ok(()),
        }
    }

    fn installed(&self) -> String {
        let name = self.provider.title();
        format!("Check that {name} is installed, then try again.")
    }

    fn not_started(&self, code: ErrorCode, why: &str, next: &str) -> CommandError {
        let name = self.provider.title();
        error(code, &format!("{name} was not started, {why}."), next)
    }

    fn not_allowed(&self, why: &Refused) -> CommandError {
        let (code, why, next) = match why {
            Refused::ByTheUser => (
                ErrorCode::NotAllowed,
                "because you said no".into(),
                "Open the session again if you change your mind, or use another agent.".into(),
            ),
            Refused::Withdrawn => (
                ErrorCode::NotAllowed,
                "because the session or openform was closed first".into(),
                "Open the session again to go on with it.".into(),
            ),
            Refused::Unclear(why) => (
                ErrorCode::NotFound,
                format!("because openform could not show you exactly what would run: {why}"),
                self.installed(),
            ),
            Refused::NotRecorded(why) => (
                ErrorCode::Internal,
                format!("because openform could not record it: {why}"),
                "Check that the disk is not full, then try again.".into(),
            ),
        };
        self.not_started(code, &why, &next)
    }
}

fn check_folder(provider: Provider, folder: &Path) -> Result<(), CommandError> {
    let name = provider.title();
    let runs = provider.runs_at_start(folder);
    let runs = runs.map_err(|why| {
        let message = format!("{name} was not started, because openform could not check what is in this project's folder: {why}.");
        let next = "Check that the folder is still there and that you may open it, then try again.";
        error(ErrorCode::NotFound, &message, next)
    })?;
    if let Some(path) = runs {
        let message = format!(
            "{name} was not started, because it would run a program from this project's folder at once, before it can ask you: {}.",
            path.display()
        );
        let next = "Look at that file. Remove it if you do not need it, or use another agent for this project.";
        return Err(error(ErrorCode::NotAllowed, &message, next));
    }
    Ok(())
}

/// Begins to read from a program that was started, and to write to it.
fn attach(
    mut program: Running,
    number: u32,
    to: &SyncSender<Numbered>,
) -> Result<Live, CommandError> {
    let (Some(stdout), Some(stderr)) = (program.stdout.take(), program.stderr.take()) else {
        return Err(closed());
    };
    let program = Arc::new(program);
    let to = to.clone();
    spawn("agent-reads", move || read_lines(stdout, number, &to))?;
    // Its log can hold anything, keys as well, so only the end is kept, and only to say
    // why a start failed. It has to be read, or the program would wait for ever.
    let log = Log::default();
    let reads = log.clone();
    spawn("agent-log", move || reads.read(stderr))?;
    let (lines, waiting) = channel::<Vec<u8>>();
    let writes = program.clone();
    spawn("agent-writes", move || {
        for line in waiting {
            // A program that ended says so by closing its output.
            if writes.send(&line).is_err() {
                return;
            }
        }
    })?;
    Ok(Live {
        program,
        lines,
        log,
    })
}

/// A start that nobody has heard of yet.
struct Starting {
    asking: Asking,
    result: Receiver<Result<Running, CommandError>>,
}

struct Stopping {
    until: Instant,
    done: Vec<Done<()>>,
}

#[derive(PartialEq)]
enum State {
    /// The program is being started, which the user may have to allow first. That
    /// has no deadline.
    Starting,
    /// Until then the session must be ready.
    Opening(Instant),
    Ready,
    Closed,
}

struct Worker {
    start: Start,
    /// The user's keys that the program has.
    secrets: Vec<Secret>,
    calls: SyncSender<Numbered>,
    input: Receiver<Numbered>,
    /// Hears once whether the session opened.
    tell: Option<Sender<Opened>>,
    number: u32,
    /// While the state is `Starting`.
    starting: Option<Starting>,
    live: Option<Live>,
    adapter: Box<dyn Adapter>,
    state: State,
    /// Whether the state is `Ready`, for others to see.
    ready: Arc<AtomicBool>,
    restarting: Arc<AtomicBool>,
    /// The program's name for the session, for others to see.
    name: Arc<Mutex<Option<String>>>,
    turn: Option<TurnId>,
    stopping: Option<Stopping>,
    /// Until when the program must have stopped a turn that it began by itself.
    unwanted: Option<Instant>,
    /// A tool that may not have asked, and since when.
    suspect: Option<(String, Instant)>,
    /// Prompts that came while the session was being opened again.
    waiting: VecDeque<Call>,
    silence: Silence,
    /// Whether anything should be heard from the program now.
    expected: bool,
    /// Whether the user was told that the program is connected.
    connected: bool,
    /// Sessions whose words the program does not have, and is still to be given.
    owed: Vec<SessionId>,
    /// The turn that runs carries them.
    giving: bool,
    /// The last request, for the small model that judges a question.
    request_words: String,
    /// Words that the program was handed and has not yet said it took.
    adding: Option<(String, Done<()>)>,
}

/// An event before it has its context.
type Event = (Body, Option<ProviderKey>);

impl Worker {
    fn new(
        mut start: Start,
        calls: SyncSender<Numbered>,
        input: Receiver<Numbered>,
        tell: Sender<Opened>,
    ) -> Self {
        let starts_there = start.program.folder == Path::new(&start.open.folder);
        if let Some((folder, name)) = real_folder(Path::new(&start.open.folder)) {
            if starts_there {
                start.program.folder = folder;
            }
            start.open.folder = name;
        }
        let mut secrets = start.provider.secrets(&start.program.environment);
        // So that the key of its tool server is not kept when a program prints it.
        let key = start.open.asks.as_ref().map(|at| at.key.clone());
        secrets.extend(key.map(Secret::new));
        start.record = Hiding::before(start.record, secrets.clone());
        let quiet = calls.clone();
        // It must never wait: a full queue means that the program is not quiet.
        let silence = Silence::after(start.limits.silence, move |time| {
            let _ = quiet.try_send((0, Input::Quiet(time)));
        });
        // One that was opened before was given them then.
        let owed = match start.open.resume {
            None => start.before.clone(),
            Some(_) => Vec::new(),
        };
        Self {
            adapter: start
                .provider
                .adapter(start.open.clone(), start.files.clone()),
            owed,
            giving: false,
            request_words: String::new(),
            adding: None,
            start,
            secrets,
            calls,
            input,
            tell: Some(tell),
            number: 0,
            starting: None,
            live: None,
            state: State::Closed,
            ready: Arc::default(),
            restarting: Arc::default(),
            name: Arc::default(),
            turn: None,
            stopping: None,
            unwanted: None,
            suspect: None,
            waiting: VecDeque::new(),
            silence,
            expected: false,
            connected: false,
        }
    }

    fn run(&mut self) {
        self.launch("You chose to connect it.".into());
        while self.state != State::Closed {
            let next = self.next_deadline();
            let input = match next {
                None => self
                    .input
                    .recv()
                    .map_err(|_| RecvTimeoutError::Disconnected),
                Some(at) => {
                    let left = at.saturating_duration_since(Instant::now());
                    self.input.recv_timeout(left)
                }
            };
            match input {
                Ok((number, input)) if number == 0 || number == self.number => self.take(input),
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => self.finish(CloseReason::Closed, None),
            }
            self.check_deadlines();
        }
        // Nobody waits for ever.
        for call in self.waiting.drain(..) {
            refuse(call);
        }
        while let Ok((_, input)) = self.input.try_recv() {
            if let Input::Call(call) = input {
                refuse(call);
            }
        }
    }

    /// Begins to start the program, for the first time or again. `why` is for the
    /// user, who may be asked.
    fn launch(&mut self, why: String) {
        self.number += 1;
        self.state = State::Starting;
        self.ready.store(false, Ordering::Release);
        let provider = self.start.provider;
        let asking = Asking::default();
        let launch = Launch {
            provider,
            gate: self.start.gate.clone(),
            launcher: self.start.launcher.clone(),
            context: self.start.context.clone(),
            own: self.start.own.clone(),
            access: self.start.open.access,
            agent: Agent {
                name: provider.title().into(),
                program: self.start.program.clone(),
                speaks_for: self
                    .start
                    .speaks_for
                    .as_deref()
                    .map(|own| self.version(own)),
                loads: self.start.loads.clone(),
                works_in: self.works_in(),
                sandbox: self.start.sandbox,
                asks_first: provider.asks() == Asks::Confirmed,
                in_crew: self.start.in_crew.clone(),
                model: self.start.open.model.clone(),
                notes: self.notes(),
            },
            why,
            asking: asking.clone(),
            sha256: self.start.sha256.clone(),
        };
        let (done, result) = channel();
        let (calls, number) = (self.calls.clone(), self.number);
        let work = move || {
            let _ = done.send(launch.run());
            let _ = calls.send((number, Input::Started));
        };
        self.starting = Some(Starting { asking, result });
        if let Err(why) = spawn("agent-starts", work) {
            self.not_opened(&why, ProblemKind::Other);
        }
    }

    fn works_in(&self) -> Option<PathBuf> {
        let folder = PathBuf::from(&self.start.open.folder);
        (folder != self.start.program.folder).then_some(folder)
    }

    /// To ask it for its version. It needs neither the user's key for that nor the
    /// project.
    fn version(&self, own: &Path) -> Program {
        Program {
            path: own.into(),
            args: vec!["--version".into()],
            folder: own.parent().unwrap_or(own).into(),
            environment: self
                .start
                .provider
                .without_keys(self.start.program.environment.clone()),
        }
    }

    /// A test of the connection works in an empty folder and an agent of a crew in a
    /// copy, so there is nothing to say of those.
    fn notes(&self) -> Vec<String> {
        let of_project = self.start.context.project_id.is_some() && self.start.in_crew.is_none();
        of_project.then(|| IN_PROJECT.into()).into_iter().collect()
    }

    fn started(&mut self) {
        let Some(starting) = self.starting.take() else {
            return;
        };
        let result = starting.result.recv().unwrap_or_else(|_| Err(closed()));
        self.state = State::Opening(Instant::now() + self.start.limits.start);
        match result.and_then(|program| attach(program, self.number, &self.calls)) {
            Ok(live) => {
                self.live = Some(live);
                let outputs = self.adapter.connect();
                let _ = self.perform(outputs);
            }
            Err(why) => self.not_opened(&why, ProblemKind::Other),
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        let opening = match self.state {
            State::Opening(until) => Some(until),
            _ => None,
        };
        let stop = self.stopping.as_ref().map(|s| s.until);
        let suspect = self
            .suspect
            .as_ref()
            .map(|(_, since)| *since + self.start.limits.ask);
        [opening, stop, self.unwanted, suspect]
            .into_iter()
            .flatten()
            .min()
    }

    fn check_deadlines(&mut self) {
        let now = Instant::now();
        if matches!(self.state, State::Opening(until) if now >= until) {
            let name = self.start.provider.title();
            let message = format!("{name} did not open its session in time.");
            let next =
                "Try again. If it happens again, start the program by itself to see what it says.";
            self.not_opened(
                &error(ErrorCode::NoReply, &message, next),
                ProblemKind::Other,
            );
        }
        if self.stopping.as_ref().is_some_and(|s| now >= s.until) {
            self.cut_off();
        }
        if !self.adapter.turn().is_unwanted() {
            self.unwanted = None;
        } else if self.unwanted.is_none() {
            self.unwanted = Some(now + self.start.limits.stop);
        } else if self.unwanted.is_some_and(|until| now >= until) {
            self.cut_off();
        }
        let suspect = self.adapter.turn().suspect().map(str::to_owned);
        match (&self.suspect, suspect) {
            (Some((old, since)), Some(call)) if *old == call => {
                if now >= *since + self.start.limits.ask {
                    self.adapter.turn().unasked(&call);
                    let outputs = self.adapter.turn().take();
                    let _ = self.perform(outputs);
                    self.suspect = None;
                }
            }
            (_, call) => self.suspect = call.map(|call| (call, now)),
        }
        let turn = self.adapter.turn();
        let expected = turn.is_running() && !turn.is_asking() && !turn.is_stopping();
        if self.expected != expected {
            self.expected = expected;
            self.silence.expect(expected);
        }
    }

    fn take(&mut self, input: Input) {
        match input {
            Input::Line(line, _room) => {
                self.silence.heard();
                let outputs = self.adapter.receive(&line);
                let _ = self.perform(outputs);
            }
            Input::Started => self.started(),
            Input::End => self.ended_by_itself(),
            Input::TooLong => {
                let message = "The agent sent a message that is longer than 64 MB, so openform ended it. Open the session again to go on.";
                let kind = ProblemKind::Protocol;
                if matches!(self.state, State::Opening(_)) {
                    let next =
                        "Check that this program is an agent that speaks ACP or Codex's protocol.";
                    let message = "The agent sent a message that is longer than 64 MB before its session was open, so openform ended it.";
                    return self.not_opened(&error(ErrorCode::Internal, message, next), kind);
                }
                let message = message.into();
                self.finish(CloseReason::Ended, Some(Problem { kind, message }));
            }
            Input::Quiet(time) => self.quiet(time),
            Input::Call(call) => self.serve(call),
        }
    }

    fn quiet(&mut self, time: Duration) {
        if !self.expected {
            return;
        }
        let name = self.start.provider.title();
        let message = format!(
            "{name} has said nothing for {} seconds. It may still be thinking, or it may be waiting for its provider. You can stop it.",
            time.as_secs()
        );
        let problem = Problem {
            kind: ProblemKind::Other,
            message,
        };
        let retrying = false;
        let told = Body::ProblemReported(ProblemReported { problem, retrying });
        let _ = self.record(vec![(told, None)]);
    }

    fn serve(&mut self, call: Call) {
        match call {
            Call::Prompt { .. } if matches!(self.state, State::Starting | State::Opening(_)) => {
                self.waiting.push_back(call);
            }
            Call::Prompt {
                text,
                asked_by,
                done,
            } => {
                let _ = done.send(self.prompt(&text, asked_by));
            }
            Call::Judged { approval, yes } => {
                let outputs = self.adapter.turn().judged(&approval, yes);
                let _ = self.perform(outputs);
            }
            Call::Add { text, done } => self.add(text, done),
            Call::Answer {
                approval,
                decision,
                done,
            } => {
                let answered = self.adapter.turn().answer(&approval, decision);
                // Told only after it is recorded, and never when that failed.
                let _ = done.send(answered.and_then(|outputs| self.perform(outputs)));
            }
            Call::Stop { done } => self.stop(done),
            Call::Close => {
                if self.adapter.turn().is_running() {
                    let outputs = self.adapter.stop();
                    let _ = self.perform(outputs);
                }
                self.leave();
                self.finish(CloseReason::Closed, None);
            }
        }
    }

    /// Lets the adapter say its last words, and waits a short while for the answer.
    fn leave(&mut self) {
        if self.state == State::Closed {
            return;
        }
        let outputs = self.adapter.leave();
        if self.perform(outputs).is_err() {
            return;
        }
        let until = Instant::now() + LEAVING;
        while self.adapter.leaving() && self.state != State::Closed {
            let left = until.saturating_duration_since(Instant::now());
            match self.input.recv_timeout(left) {
                Ok((number, Input::Line(line, _room))) if number == self.number => {
                    self.adapter.hear(&line);
                }
                Ok((number, Input::End)) if number == self.number => break,
                Ok((_, Input::Call(call))) => refuse(call),
                Ok(_) => {}
                Err(_) => break,
            }
        }
    }

    fn prompt(&mut self, text: &str, asked_by: Asker) -> Result<TurnId, CommandError> {
        if self.adapter.turn().is_running() {
            return Err(error(
                ErrorCode::Invalid,
                "The agent is still working on the last prompt.",
                "Wait until it is done, or stop it first.",
            ));
        }
        self.adapter.can_prompt()?;
        let asked_by_user = matches!(asked_by, Asker::User);
        // Its end, because openform's own words about the project come first.
        let from = text.floor_char_boundary(text.len().saturating_sub(2000));
        self.request_words = text[from..].into();
        let mut sent = match asked_by_user {
            true => text.into(),
            false => limits::no_command(text),
        };
        // A command of the program has to stand first, so the record waits.
        let command = sent.trim_start().starts_with('/');
        let said = match command {
            true => None,
            // Read before this request is in it.
            false => self.said_before(),
        };
        self.giving = said.is_some();
        if let Some(said) = said {
            sent.insert_str(0, &said);
        }
        // Of an earlier turn, and never answered.
        self.adding = None;
        let turn = TurnId::new();
        self.turn = Some(turn.clone());
        let started = Body::TurnStarted(TurnStarted {
            prompt: limits::prompt(text),
            asked_by,
        });
        if let Err(why) = self.record(vec![(started, None)]) {
            self.turn = None;
            return Err(why);
        }
        // Only the user's own words put files into a message.
        if asked_by_user {
            let folder = &self.start.open.folder;
            self.adapter.attach(crate::attached::named(text, folder));
        }
        let outputs = self.adapter.prompt(&sent);
        self.perform(outputs)?;
        // From now on the program's name for the session is worth keeping.
        self.publish_name();
        Ok(turn)
    }

    fn add(&mut self, text: String, done: Done<()>) {
        let turn = self.adapter.turn();
        // Not while something waits for the user: nothing may look like their answer.
        let now = turn.is_running() && !turn.is_asking() && !turn.is_stopping();
        // A command of the program is obeyed only at the start of a request.
        let command = text.trim_start().starts_with('/');
        if !now || command || self.adding.is_some() || !self.adapter.can_add() {
            let _ = done.send(Err(not_added()));
            return;
        }
        let folder = &self.start.open.folder;
        self.adapter.attach(crate::attached::named(&text, folder));
        let outputs = self.adapter.add(&text);
        self.adding = Some((text, done));
        let _ = self.perform(outputs);
    }

    /// The program said whether it took the words.
    fn added(&mut self, taken: bool) -> Result<(), CommandError> {
        let Some((text, done)) = self.adding.take() else {
            return Ok(());
        };
        let answer = match (taken, self.adapter.turn().is_running()) {
            (false, _) => Err(not_added()),
            (true, true) => {
                let added = TurnAdded {
                    text: limits::prompt(&text),
                };
                self.record(vec![(Body::TurnAdded(added), None)])
            }
            (true, false) => Err(error(
                ErrorCode::Internal,
                "The request ended as your words were sent, so the agent may not have read them.",
                "Look at its answer, and send them again if they are still needed.",
            )),
        };
        let _ = done.send(answer);
        Ok(())
    }

    /// Nobody else answers for words the program never said it took.
    fn unanswered(&mut self) {
        if let Some((_, done)) = self.adding.take() {
            let _ = done.send(Err(error(
                ErrorCode::Internal,
                "The request ended as your words were sent, so the agent may not have read them.",
                "Look at its answer, and send them again if they are still needed.",
            )));
        }
    }

    fn said_before(&self) -> Option<String> {
        match self.owed.is_empty() {
            true => None,
            false => self.start.record.said(&self.owed),
        }
    }

    /// Lets others see the program's name for the session. Not before the program has
    /// been given what it does not have: after a restart it would be taken to have it.
    fn publish_name(&self) {
        if self.owed.is_empty() || self.giving {
            let name = self.start.open.resume.clone();
            *self.name.lock().unwrap_or_else(PoisonError::into_inner) = name;
        }
    }

    fn stop(&mut self, done: Done<()>) {
        // Nothing that was sent before a Stop may begin after it.
        for call in self.waiting.drain(..) {
            if let Call::Prompt { done, .. } = call {
                let _ = done.send(Err(error(
                    ErrorCode::Invalid,
                    "The prompt was not sent, because you pressed Stop first.",
                    "Send it again if you still want it.",
                )));
            }
        }
        if let Some(stopping) = &mut self.stopping {
            return stopping.done.push(done);
        }
        if !self.adapter.turn().is_running() {
            // The turn ended just before, which is as good, unless something that it
            // began goes on.
            if self.adapter.turn().has_left() {
                self.reopen();
            }
            let _ = done.send(Ok(()));
            return;
        }
        self.stopping = Some(Stopping {
            until: Instant::now() + self.start.limits.stop,
            done: vec![done],
        });
        let outputs = self.adapter.stop();
        let _ = self.perform(outputs);
    }

    /// Asks on a thread of its own, so that Stop and the program are still heard.
    fn judge(&self, approval: ApprovalId, title: String, details: ApprovalDetails) {
        let judge = self.start.judge.clone();
        let request = self.request_words.clone();
        let calls = self.calls.clone();
        let asked = ToJudge {
            request,
            title,
            details,
        };
        let (unjudged, id) = (self.calls.clone(), approval.clone());
        let started = thread::Builder::new().name("judge".into()).spawn(move || {
            // A judge that fails is a no, so the question is not held for ever.
            let yes = judge.is_some_and(|judge| {
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| judge(&asked)))
                    .unwrap_or(false)
            });
            let _ = calls.send((0, Input::Call(Call::Judged { approval, yes })));
        });
        // No thread is a no as well.
        if started.is_err() {
            let approval = id;
            let _ = unjudged.send((
                0,
                Input::Call(Call::Judged {
                    approval,
                    yes: false,
                }),
            ));
        }
    }

    /// Does what the adapter wants, in its order. When something cannot be
    /// recorded, the program is ended, because it must not work without a record.
    fn perform(&mut self, outputs: Vec<Output>) -> Result<(), CommandError> {
        let mut events = vec![];
        let mut reopen = false;
        let mut broke = None;
        for output in outputs {
            let send = match output {
                Output::Event(body, key) => {
                    if let Body::TurnEnded(ended) = &body
                        && std::mem::take(&mut self.giving)
                        && ended.outcome != TurnOutcome::Failed
                    {
                        // Until then it is sent again with the next request.
                        self.owed.clear();
                    }
                    let busy = self.adapter.turn().is_busy();
                    if busy && matches!(body, Body::TurnEnded(_)) {
                        // The program says that it stopped. That its tool stopped
                        // as well is only sure when all of it is gone.
                        reopen = true;
                        let left = self.end_program().and_then(|e| still_runs(&e));
                        events.push((with_problem(body, left), key));
                    } else {
                        self.connected |= matches!(body, Body::ConnectionOpened(_));
                        events.push((body, key));
                    }
                    continue;
                }
                other => other,
            };
            self.save(std::mem::take(&mut events))?;
            match send {
                Output::Added(taken) => self.added(taken)?,
                Output::Event(..) => {}
                Output::Judge {
                    approval,
                    title,
                    details,
                } => self.judge(approval, title, *details),
                Output::Send(message) => {
                    let mut line = message.to_string().into_bytes();
                    line.push(b'\n');
                    if let Some(live) = &self.live {
                        let _ = live.lines.send(line);
                    }
                }
                Output::Text { of, block, text } => {
                    let context = self.context();
                    let Start { record, source, .. } = &self.start;
                    let kept = record.text(*source, &context, of, &block, &text);
                    kept.map_err(|why| self.unrecorded(why))?;
                }
                Output::Ready {
                    session,
                    resumed,
                    model,
                } => self.session_opened(session, resumed, model)?,
                Output::Unusable(problem) => {
                    self.not_opened(&unusable(&problem), problem.kind);
                    return Ok(());
                }
                Output::EndProgram(problem) => {
                    let left = self.end_program().and_then(|e| still_runs(&e));
                    broke = Some(joined(problem, left));
                }
                Output::StillBusy => reopen = true,
            }
        }
        // Before the turn's end is read, after which the next request may come.
        if reopen {
            self.restarting.store(true, Ordering::Release);
            self.ready.store(false, Ordering::Release);
        }
        self.save(events)?;
        if self.adapter.turn().is_running() {
            return Ok(());
        }
        self.turn = None;
        self.unanswered();
        if let Some(problem) = broke {
            // It may have begun to work before its session was open.
            if self.tell.is_some() {
                self.not_opened(&unusable(&problem), problem.kind);
            }
            self.finish(CloseReason::Ended, Some(problem));
        } else if reopen {
            self.reopen();
        }
        self.tell_stopped();
        Ok(())
    }

    fn tell_stopped(&mut self) {
        for done in self.stopping.take().into_iter().flat_map(|s| s.done) {
            let _ = done.send(Ok(()));
        }
    }

    fn context(&self) -> Context {
        let mut context = self.start.context.clone();
        context.turn_id.clone_from(&self.turn);
        context
    }

    fn record(&self, events: Vec<Event>) -> Result<(), CommandError> {
        if events.is_empty() {
            return Ok(());
        }
        let drafts = events.into_iter().map(|(body, key)| {
            let mut context = if body.is_app_only() {
                Context::default()
            } else {
                self.context()
            };
            context.provider_key = key;
            Draft::new(self.start.source, jiff::Timestamp::now(), context, body)
        });
        self.start.record.add(drafts.collect())
    }

    fn save(&mut self, events: Vec<Event>) -> Result<(), CommandError> {
        self.record(events).map_err(|why| self.unrecorded(why))
    }

    fn unrecorded(&mut self, why: CommandError) -> CommandError {
        let message = format!(
            "openform ended the agent, because it could not record its work. {}",
            why.message
        );
        let kind = ProblemKind::Other;
        self.finish(CloseReason::Ended, Some(Problem { kind, message }));
        why
    }

    fn session_opened(
        &mut self,
        session: String,
        resumed: bool,
        model: Option<String>,
    ) -> Result<(), CommandError> {
        // The program was asked for a session that it no longer has, so it began anew.
        if !resumed
            && self.start.open.resume.is_some()
            && let Some(own) = self.start.context.session_id.clone()
        {
            self.owed.clone_from(&self.start.before);
            self.owed.push(own);
        }
        if !resumed && self.said_before().is_none() {
            self.owed.clear();
        }
        let ready = Body::SessionReady(SessionReady {
            provider: self.start.provider.name().into(),
            resumed,
            model,
            given_earlier: !resumed && !self.owed.is_empty(),
        });
        self.start.open.resume = Some(session.clone());
        self.publish_name();
        // First, because whoever reads that it is ready may send at once. What comes
        // before this has returned waits for it.
        self.ready.store(true, Ordering::Release);
        self.restarting.store(false, Ordering::Release);
        if let Err(why) = self.save(vec![(ready, None)]) {
            self.ready.store(false, Ordering::Release);
            return Err(why);
        }
        self.state = State::Ready;
        if let Some(tell) = self.tell.take() {
            let _ = tell.send(Ok(session));
        }
        for call in std::mem::take(&mut self.waiting) {
            self.serve(call);
        }
        Ok(())
    }

    fn not_opened(&mut self, why: &CommandError, kind: ProblemKind) {
        // This also goes to the screen by another way than the history.
        let message = clean(&why.message, &self.secrets);
        let why = &CommandError {
            message: message.clone(),
            ..why.clone()
        };
        let problem = Problem { kind, message };
        if let Some(tell) = self.tell.take() {
            let _ = tell.send(Err(why.clone()));
        } else if !self.connected {
            // It was open before, and nobody waits to hear that it is not again.
            let problem = problem.clone();
            let retrying = false;
            let told = Body::ProblemReported(ProblemReported { problem, retrying });
            let _ = self.record(vec![(told, None)]);
        }
        for call in self.waiting.drain(..) {
            if let Call::Prompt { done, .. } = call {
                let _ = done.send(Err(why.clone()));
            }
        }
        self.finish(CloseReason::Ended, Some(problem));
    }

    /// Ends the program and everything that it started.
    fn end_program(&mut self) -> Option<Ended> {
        // Once this returns, it was started already or never will be.
        let starting = self.starting.take().and_then(|starting| {
            self.start.gate.withdraw(&starting.asking);
            starting.result.recv().ok()?.ok()
        });
        if let Some(program) = starting {
            return Some(program.stop());
        }
        self.live.take().map(|live| live.program.stop())
    }

    /// The program did not obey Stop in time, or ended while it did.
    fn cut_off(&mut self) {
        let left = self.end_program().and_then(|e| still_runs(&e));
        self.unanswered();
        let outputs = self.adapter.turn().gone(None);
        let events = outputs.into_iter().filter_map(|output| match output {
            Output::Event(body, key) => Some((with_problem(body, left.clone()), key)),
            _ => None,
        });
        if self.save(events.collect()).is_ok() {
            self.turn = None;
            self.reopen();
            self.tell_stopped();
        }
    }

    /// Starts the program again and opens the same session. No prompt is sent.
    fn reopen(&mut self) {
        // A prompt sent meanwhile waits for the new program.
        self.restarting.store(true, Ordering::Release);
        self.ready.store(false, Ordering::Release);
        let problem = self.end_program().and_then(|e| still_runs(&e));
        let closed = Body::ConnectionClosed(ConnectionClosed {
            provider: self.start.provider.name().into(),
            reason: CloseReason::Ended,
            problem,
        });
        if self.save(vec![(closed, None)]).is_ok() {
            self.connected = false;
            let Start { open, files, .. } = &self.start;
            self.adapter = self.start.provider.adapter(open.clone(), files.clone());
            let name = self.start.provider.title();
            self.launch(format!(
                "openform ended {name}'s program, so that nothing from the last turn goes on running. It has to start again to go on with this session. No prompt is sent to it."
            ));
        }
    }

    fn ended_by_itself(&mut self) {
        if self.stopping.is_some() {
            return self.cut_off();
        }
        let log = self.live.as_ref().map(|live| live.log.clone());
        let ended = self.end_program();
        let name = self.start.provider.title();
        let how = match ended.as_ref().and_then(|e| e.code) {
            Some(code) => format!("{name} ended by itself, with code {code}."),
            None => format!("{name} ended by itself."),
        };
        if matches!(self.state, State::Opening(_)) {
            let (how, next) = match log.and_then(|log| log.reason()) {
                Some(said) => (
                    format!("{how} It said: “{said}”"),
                    format!("Repair that in {name}, then try again. Or use another agent program."),
                ),
                None => (
                    how,
                    format!("Install {name} again, or use another agent program."),
                ),
            };
            return self.not_opened(&error(ErrorCode::Internal, &how, &next), ProblemKind::Other);
        }
        let problem = Problem {
            kind: ProblemKind::Other,
            message: format!("{how} Open the session again to go on with it."),
        };
        let left = ended.and_then(|e| still_runs(&e));
        self.finish(CloseReason::ProgramEnded, Some(joined(problem, left)));
    }

    /// Ends everything: the program, the turn, and the connection.
    fn finish(&mut self, reason: CloseReason, problem: Option<Problem>) {
        if self.state == State::Closed {
            return;
        }
        self.state = State::Closed;
        self.ready.store(false, Ordering::Release);
        self.restarting.store(false, Ordering::Release);
        self.unanswered();
        let left = self.end_program().and_then(|e| still_runs(&e));
        let problem = match problem {
            Some(problem) => Some(joined(problem, left)),
            None => left,
        };
        let outputs = self.adapter.turn().gone(problem.clone());
        let mut events: Vec<Event> = vec![];
        for output in outputs {
            if let Output::Event(body, key) = output {
                events.push((body, key));
            }
        }
        if self.connected {
            let provider = self.start.provider.name().into();
            let closed = ConnectionClosed {
                provider,
                reason,
                problem,
            };
            events.push((Body::ConnectionClosed(closed), None));
        }
        // When this fails, the next start of openform closes what is open.
        let _ = self.record(events);
        self.turn = None;
        self.tell_stopped();
    }
}

fn unusable(problem: &Problem) -> CommandError {
    let (code, next) = match problem.kind {
        ProblemKind::SignInNeeded => (
            ErrorCode::NotAllowed,
            "Sign in to the agent's program, then try again.",
        ),
        _ => (
            ErrorCode::Internal,
            "Try again. If it happens again, check the agent's program and its settings.",
        ),
    };
    error(code, &problem.message, next)
}

/// What to tell the user when something would not end.
fn still_runs(ended: &Ended) -> Option<Problem> {
    let Rest::Left(ids) = &ended.rest else {
        return None;
    };
    let which = if ids.is_empty() {
        String::new()
    } else {
        let ids: Vec<_> = ids.iter().map(ToString::to_string).collect();
        format!(" Its process number is {}.", ids.join(", "))
    };
    Some(Problem {
        kind: ProblemKind::Other,
        message: format!(
            "Something that the agent started is still running, and openform could not end it.{which} End it in your system's task manager."
        ),
    })
}

/// Says both in one message.
fn joined(mut problem: Problem, more: Option<Problem>) -> Problem {
    if let Some(more) = more {
        problem.message = format!("{} {}", problem.message, more.message);
    }
    problem
}

fn with_problem(mut body: Body, problem: Option<Problem>) -> Body {
    if let Body::TurnEnded(TurnEnded { problem: of, .. }) = &mut body
        && problem.is_some()
    {
        *of = problem;
    }
    body
}

fn refuse(call: Call) {
    let _ = match call {
        Call::Prompt { done, .. } => done.send(Err(closed())).is_ok(),
        Call::Add { done, .. } | Call::Answer { done, .. } => done.send(Err(closed())).is_ok(),
        // It has stopped for certain.
        Call::Stop { done } => done.send(Ok(())).is_ok(),
        Call::Close | Call::Judged { .. } => true,
    };
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use openform_processes::Environment;

    #[test]
    fn why_a_program_ended_is_found_in_its_log() {
        // OpenCode 1.4.11 with settings that it cannot read, and with a store that a
        // newer one wrote.
        let settings = "Performing one time database migration...\nDatabase migration complete.\n\u{1b}[91m\u{1b}[1mError: \u{1b}[0mConfiguration is invalid at /home/x/opencode.json\n↳ Unrecognized key: \"nonsense\" \n";
        let expected = "Error: Configuration is invalid at /home/x/opencode.json ↳ Unrecognized key: \"nonsense\"";
        assert_eq!(reason_in(settings).as_deref(), Some(expected));
        let last = reason_in("one\ntwo\n\nthree\nfour\n");
        assert_eq!(last.as_deref(), Some("two three four"));
        assert_eq!(reason_in(" \n\u{1b}[0m\n"), None);
        let key = reason_in("Error: no such key sk-proj-0123456789abcdefghijklmnop").unwrap();
        assert!(!key.contains("0123456789"), "{key}");
        assert_eq!(reason_in(&"é".repeat(9000)).unwrap().chars().count(), 300);
    }

    #[test]
    fn only_the_end_of_a_log_is_kept() {
        let log = Log::default();
        let text = format!("{}\nError: the end", "x".repeat(20_000));
        log.read(text.as_bytes());
        assert_eq!(log.hold().text.len(), Log::KEPT);
        assert_eq!(log.reason().as_deref(), Some("Error: the end"));
    }

    struct Nothing;
    impl Record for Nothing {
        fn add(&self, _: Vec<Draft>) -> Result<(), CommandError> {
            Ok(())
        }
        fn text(
            &self,
            _: Source,
            _: &Context,
            _: PreviewOf,
            _: &str,
            _: &str,
        ) -> Result<(), CommandError> {
            Ok(())
        }
    }

    impl openform_gate::History for Nothing {
        fn save(&self, _: &Context, _: Vec<Body>) -> Result<(), String> {
            Ok(())
        }
    }

    #[test]
    fn a_prompt_that_waits_is_not_sent_after_a_stop() {
        let provider = Provider::OpenCode;
        let program = provider.program(
            "x".into(),
            vec![],
            "x".into(),
            ("x".as_ref(), Access::AsSetUp),
            Environment::default(),
        );
        let start = Start {
            before: Vec::new(),
            provider,
            gate: Arc::new(Gate::new(Arc::new(Nothing))),
            launcher: Launcher {
                supervisor: "x".into(),
                notes: "x".into(),
            },
            program,
            speaks_for: None,
            loads: None,
            sha256: None,
            own: "x".into(),
            open: Open {
                folder: "x".into(),
                model: None,
                access: Access::AsSetUp,
                resume: None,
                every_change: true,
                chats: false,
                tools: None,
                asks: None,
                skills: None,
                pick_models: false,
                models_off: None,
                called: None,
            },
            sandbox: Sandbox::None,
            context: Context::default(),
            in_crew: None,
            source: Source::Test,
            record: Arc::new(Nothing),
            files: Arc::new(crate::NoFiles),
            limits: Limits::default(),
            judge: None,
        };
        let (calls, input) = sync_channel(1);
        let mut worker = Worker::new(start, calls, input, channel().0);
        worker.state = State::Opening(Instant::now() + Duration::from_secs(60));
        let (done, prompted) = channel();
        worker.serve(Call::Prompt {
            text: "Do it.".into(),
            asked_by: Asker::User,
            done,
        });
        let (done, stopped) = channel();
        worker.serve(Call::Stop { done });
        assert!(stopped.try_recv().unwrap().is_ok());
        let why = prompted.try_recv().unwrap().unwrap_err();
        assert!(why.message.contains("not sent"), "{why:?}");
        assert!(worker.waiting.is_empty());
    }

    #[test]
    fn long_lines_wait_for_each_other() {
        let used = Arc::new(AtomicU64::new(0));
        let line = vec![0; usize::try_from(LINE_LIMIT).unwrap() / 2 + 1];
        let first = Room::wait(&used, &line);
        let (tell, told) = channel();
        let second = thread::spawn(move || {
            let _room = Room::wait(&used, &line);
            tell.send(()).unwrap();
        });
        assert!(told.recv_timeout(Duration::from_millis(100)).is_err());
        drop(first);
        told.recv_timeout(Duration::from_secs(10)).unwrap();
        second.join().unwrap();
    }

    #[test]
    fn what_still_runs_is_told_next_to_the_reason() {
        let left = still_runs(&Ended {
            code: None,
            rest: Rest::Left(vec![7]),
        });
        let problem = Problem {
            kind: ProblemKind::Protocol,
            message: "It broke.".into(),
        };
        let both = joined(problem.clone(), left);
        assert!(both.message.starts_with("It broke. "));
        assert!(both.message.contains("process number is 7"));
        assert_eq!(joined(problem.clone(), None), problem);
    }
}
