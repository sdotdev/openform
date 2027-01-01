//! A place for one agent to work, and a record of everything that it did.
// Tests start Cargo and Git, and a model that listens, without the gate.
#![allow(
    dead_code,
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::panic
)]

pub mod model;
pub mod place;

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use openform_adapters::other::Agreed;
use openform_adapters::{Access, AsksAt, Connection, Disk, Limits, Open, Provider, Record, Start};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{ProjectId, SessionId, TurnId};
use openform_contracts::kinds::{
    ApprovalOutcome, ApprovalRequested, Asker, Body, CloseReason, Decision, IgnoredReason,
    ProblemKind, ToolOutcome, TurnEnded,
};
use openform_contracts::stream::PreviewOf;
use openform_fake_agent::script::Protocol;
use openform_gate::{Gate, History};
use openform_processes::{Environment, Launcher, Program};
use tempfile::TempDir;

#[derive(Default)]
struct Kept {
    /// What openform says was said before, to a program that has lost it.
    said: Option<String>,
    drafts: Vec<Draft>,
    /// By turn and kind.
    text: Vec<(TurnId, PreviewOf, String, String)>,
    broken: bool,
}

#[derive(Default)]
pub struct Memory(Mutex<Kept>);

fn broken() -> CommandError {
    CommandError {
        code: ErrorCode::DiskFull,
        message: "The disk is full.".into(),
        next_step: "Free some space.".into(),
        conflicts: vec![],
    }
}

impl Memory {
    fn hold(&self) -> std::sync::MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Record for Memory {
    fn said(&self, _sessions: &[SessionId]) -> Option<String> {
        self.hold().said.clone()
    }

    fn add(&self, events: Vec<Draft>) -> Result<(), CommandError> {
        let mut kept = self.hold();
        if kept.broken {
            // Whatever was sent too early gets the time to do harm.
            drop(kept);
            std::thread::sleep(Duration::from_millis(500));
            return Err(broken());
        }
        for draft in &events {
            // The history refuses anything else.
            draft.check().unwrap();
        }
        kept.drafts.extend(events);
        Ok(())
    }

    fn text(
        &self,
        source: Source,
        context: &Context,
        of: PreviewOf,
        block: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        assert_eq!(source, Source::Test);
        let turn = context.turn_id.clone().unwrap();
        let mut kept = self.hold();
        if kept.broken {
            return Err(broken());
        }
        kept.text.push((turn, of, block.into(), text.into()));
        Ok(())
    }
}

/// The gate's questions, and what the user says to them. Kept away from the
/// agent's events, so that a test of those sees nothing else.
#[derive(Default)]
pub struct Starts {
    gate: OnceLock<Arc<Gate>>,
    bodies: Mutex<Vec<Body>>,
    /// What to answer at once. With nothing, the question stays open.
    answer: Mutex<Option<Decision>>,
}

impl Starts {
    fn new() -> Arc<Self> {
        let this = Arc::new(Self::default());
        *this.answer.lock().unwrap() = Some(Decision::AllowOnce);
        // The two hold each other, which does not matter in a test.
        let _ = this.gate.set(Arc::new(Gate::new(this.clone())));
        this
    }

    pub fn gate(&self) -> &Arc<Gate> {
        self.gate.get().unwrap()
    }

    pub fn answer(&self, answer: Option<Decision>) {
        *self.answer.lock().unwrap() = answer;
    }

    /// Each start that the gate heard of, asked about or not.
    pub fn questions(&self) -> Vec<ApprovalRequested> {
        let all = self.bodies.lock().unwrap();
        let asked = all.iter().filter_map(|body| match body {
            Body::ApprovalRequested(asked) => Some(asked.clone()),
            _ => None,
        });
        asked.collect()
    }

    pub fn outcomes(&self) -> Vec<ApprovalOutcome> {
        let all = self.bodies.lock().unwrap();
        let closed = all.iter().filter_map(|body| match body {
            Body::ApprovalClosed(closed) => Some(closed.outcome),
            _ => None,
        });
        closed.collect()
    }
}

impl History for Starts {
    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), String> {
        for body in &events {
            let now = jiff::Timestamp::now();
            let draft = Draft::new(Source::Test, now, context.clone(), body.clone());
            draft.check().unwrap();
        }
        let question = match events.as_slice() {
            [Body::ApprovalRequested(asked)] => Some(asked.approval_id.clone()),
            _ => None,
        };
        self.bodies.lock().unwrap().extend(events);
        let answer = *self.answer.lock().unwrap();
        if let (Some(id), Some(answer)) = (question, answer) {
            self.gate().answer(&id, answer).unwrap();
        }
        Ok(())
    }
}

/// What the events say about one turn.
#[derive(Debug, Default)]
pub struct Seen {
    pub end: Option<TurnEnded>,
    pub text: String,
    pub tools: BTreeMap<String, ToolOutcome>,
    pub asked: Vec<ApprovalRequested>,
    closed: Vec<(String, ApprovalOutcome)>,
    problems: Vec<ProblemKind>,
    pub unknown: Vec<String>,
    pub ignored: Vec<(String, IgnoredReason)>,
}

impl Seen {
    pub fn approvals(&self) -> Vec<ApprovalOutcome> {
        self.closed.iter().map(|(_, outcome)| *outcome).collect()
    }

    pub fn problem_kinds(&self) -> Vec<ProblemKind> {
        self.problems.clone()
    }
}

pub struct Wanted {
    pub provider: Provider,
    pub args: Vec<&'static str>,
    pub resume: Option<String>,
    pub program: Option<PathBuf>,
    pub speaks_for: Option<PathBuf>,
    /// The real program instead of the fake one.
    pub real: Option<Real>,
    /// Just this, as it is.
    pub exact: Option<Program>,
    pub sha256: Option<String>,
    pub limits: Limits,
    pub access: Access,
    pub tools: Option<String>,
    pub asks: Option<AsksAt>,
    pub skills: Option<String>,
    /// The agent only sends others, as in a chat.
    pub chats: bool,
}

impl Wanted {
    pub fn new(provider: Provider) -> Self {
        let limits = Limits {
            start: Duration::from_secs(5),
            stop: Duration::from_secs(3),
            ask: Duration::from_secs(2),
            ..Limits::default()
        };
        Self {
            tools: None,
            asks: None,
            skills: None,
            chats: false,
            provider,
            args: vec![],
            resume: None,
            program: None,
            speaks_for: None,
            real: None,
            exact: None,
            sha256: None,
            limits,
            access: match provider {
                Provider::OpenCode | Provider::Other(_) => Access::AsSetUp,
                _ => Access::Key,
            },
        }
    }
}

pub struct Real {
    pub path: PathBuf,
    pub before: Vec<OsString>,
    pub environment: Environment,
    pub model: Option<String>,
    pub speaks_for: Option<PathBuf>,
    pub loads: Option<PathBuf>,
}

/// Those that openform knows, and one that it does not.
pub fn every_provider() -> impl Iterator<Item = Provider> {
    let program = std::env::current_exe().unwrap();
    let other = Agreed::by_hand("fake", "The fake agent", &program, &[]).unwrap();
    Provider::ALL.into_iter().chain([other.provider()])
}

/// Where a key goes. The other two keep theirs in their own settings.
pub fn key_name(provider: Provider) -> Option<&'static str> {
    match provider {
        Provider::Claude => Some("ANTHROPIC_API_KEY"),
        Provider::Gemini => Some("GEMINI_API_KEY"),
        Provider::Grok => Some("XAI_API_KEY"),
        Provider::Codex | Provider::OpenCode | Provider::Other(_) => None,
    }
}

pub fn protocol(provider: Provider) -> Protocol {
    match provider {
        Provider::Codex => Protocol::Codex,
        _ => Protocol::Acp,
    }
}

pub struct Agent(pub Connection);

impl std::ops::Deref for Agent {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        &self.0
    }
}

impl Agent {
    pub fn prompt(&self, text: &str) -> Result<TurnId, CommandError> {
        self.0.prompt(text, Asker::User)
    }

    /// Its name for the session, once it is open.
    pub fn session(&self) -> &str {
        self.0.session().unwrap()
    }
}

pub struct Desk {
    folder: &'static str,
    pub dir: TempDir,
    pub memory: Arc<Memory>,
    pub starts: Arc<Starts>,
    context: Context,
}

/// Builds the programs, so that a test does not count that time.
pub fn build() {
    supervisor();
    openform_fake_agent::build().unwrap();
}

/// Builds the supervisor once. Cargo does not build another package's programs.
pub fn launcher(notes: PathBuf) -> Launcher {
    Launcher {
        supervisor: supervisor(),
        notes,
    }
}

#[cfg(windows)]
fn supervisor() -> PathBuf {
    PathBuf::new()
}

#[cfg(not(windows))]
fn supervisor() -> PathBuf {
    use std::process::Command;
    use std::sync::OnceLock;
    static BUILT: OnceLock<PathBuf> = OnceLock::new();
    BUILT
        .get_or_init(|| {
            let done = Command::new(env!("CARGO"))
                .args(["build", "--quiet", "--locked", "--message-format", "json"])
                .args(["-p", "openform-processes", "--bin", "openform-supervisor"])
                .output()
                .unwrap();
            assert!(
                done.status.success(),
                "{}",
                String::from_utf8_lossy(&done.stderr)
            );
            String::from_utf8_lossy(&done.stdout)
                .lines()
                .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
                .filter(|m| m["target"]["name"] == "openform-supervisor")
                .find_map(|m| m["executable"].as_str().map(PathBuf::from))
                .unwrap()
        })
        .clone()
}

impl Desk {
    pub fn new() -> Self {
        Self::in_folder("work")
    }

    /// The same, with a folder of this name for the agent.
    pub fn in_folder(folder: &'static str) -> Self {
        let dir = TempDir::new().unwrap();
        fs::create_dir(dir.path().join(folder)).unwrap();
        let context = Context {
            project_id: Some(ProjectId::new()),
            session_id: Some(SessionId::new()),
            ..Context::default()
        };
        Self {
            folder,
            dir,
            memory: Arc::default(),
            starts: Starts::new(),
            context,
        }
    }

    pub fn home(&self) -> PathBuf {
        self.dir.path().join("home")
    }

    /// openform's own folder for the program.
    pub fn own(&self) -> PathBuf {
        self.dir.path().join("own")
    }

    /// Where the agent works. On a Mac, the folder for temporary files is itself
    /// behind a link, and on GitHub's Windows it has a short name.
    pub fn work(&self) -> PathBuf {
        let real = fs::canonicalize(self.dir.path().join(self.folder)).unwrap();
        match real.to_str().unwrap().strip_prefix(r"\\?\") {
            Some(name) => name.into(),
            None => real,
        }
    }

    /// The name of it that openform is given, which is a link where that needs no
    /// rights.
    pub fn folder(&self) -> PathBuf {
        #[cfg(unix)]
        {
            let link = self.dir.path().join("link");
            if !link.exists() {
                std::os::unix::fs::symlink(self.work(), &link).unwrap();
            }
            link
        }
        #[cfg(not(unix))]
        self.dir.path().join(self.folder)
    }

    pub fn has(&self, file: &str) -> bool {
        self.work().join(file).exists()
    }

    pub fn open(&self, wanted: Wanted) -> Agent {
        self.try_open(wanted)
            .unwrap_or_else(|e| panic!("{e:?}: {:?} {}", self.bodies(), self.log()))
    }

    pub fn try_open(&self, wanted: Wanted) -> Result<Agent, CommandError> {
        let agent = self.begin(wanted);
        agent.0.session()?;
        Ok(agent)
    }

    /// Without waiting until it is open.
    pub fn begin(&self, wanted: Wanted) -> Agent {
        Agent(Connection::open(self.start(wanted)).unwrap())
    }

    pub fn start(&self, wanted: Wanted) -> Start {
        let provider = wanted.provider;
        let own = self.own();
        let mut model = None;
        let mut speaks_for = wanted.speaks_for;
        let mut loads = None;
        let program = if let Some(exact) = wanted.exact {
            exact
        } else if let Some(real) = wanted.real {
            model = real.model;
            speaks_for = real.speaks_for;
            loads = real.loads;
            provider.program(
                real.path,
                real.before,
                self.folder(),
                (&own, wanted.access),
                real.environment,
            )
        } else {
            let path = wanted
                .program
                .unwrap_or_else(|| openform_fake_agent::build().unwrap());
            let mut environment = Environment::clean();
            if wanted.access == Access::Key
                && let Some(name) = key_name(provider)
            {
                environment = environment.with(name, "none");
            }
            let own = (&*own, wanted.access);
            let mut program = provider.program(path, vec![], self.folder(), own, environment);
            if protocol(provider) == Protocol::Acp {
                // The fake has no more to go by than the protocol.
                program.args = vec!["acp".into()];
            }
            let options = [
                OsString::from("--state"),
                self.dir.path().join("state").into(),
                "--log".into(),
                self.dir.path().join("log").into(),
            ];
            program.args.extend(options);
            program
                .args
                .extend(wanted.args.into_iter().map(OsString::from));
            program
        };
        // Only for one that openform has no code for, as the core does.
        let called = matches!(provider, Provider::Other(_)).then(|| {
            let called = self.dir.path().join("called");
            fs::write(&called, "").unwrap();
            called.to_str().unwrap().to_owned()
        });
        Start {
            judge: None,
            before: Vec::new(),
            provider,
            gate: self.starts.gate().clone(),
            launcher: launcher(self.dir.path().join("notes")),
            program,
            speaks_for,
            loads,
            sha256: wanted.sha256,
            own,
            open: Open {
                access: wanted.access,
                folder: self.folder().to_str().unwrap().into(),
                model,
                resume: wanted.resume,
                every_change: true,
                chats: wanted.chats,
                called: wanted.tools.as_ref().and(called),
                tools: wanted.tools,
                asks: wanted.asks,
                skills: wanted.skills,
                pick_models: false,
                models_off: None,
            },
            sandbox: provider.sandbox(),
            context: self.context.clone(),
            in_crew: None,
            source: Source::Test,
            record: self.memory.clone(),
            files: Arc::new(Disk),
            limits: wanted.limits,
        }
    }

    /// What a program that has lost a session is to be given.
    pub fn earlier(&self, said: &str) {
        self.memory.hold().said = Some(said.into());
    }

    pub fn break_record(&self, broken: bool) {
        self.memory.hold().broken = broken;
    }

    /// Every line that openform sent.
    pub fn log(&self) -> String {
        fs::read_to_string(self.dir.path().join("log")).unwrap_or_default()
    }

    /// Whether the fake agent ever ran. It makes its log first of all.
    pub fn has_run(&self) -> bool {
        self.dir.path().join("log").exists()
    }

    /// How many times a program was started and greeted.
    pub fn greetings(&self) -> usize {
        let log = self.log();
        log.lines().filter(|l| l.contains("\"initialize\"")).count()
    }

    pub fn sent_prompts(&self) -> usize {
        let log = self.log();
        log.lines()
            .filter(|l| l.contains("turn/start\"") || l.contains("session/prompt"))
            .count()
    }

    /// Everything that was recorded, and when.
    pub fn timeline(&self) -> String {
        let kept = self.memory.hold();
        let line = |d: &Draft| format!("{} {:?}\n", d.timestamp, d.body);
        kept.drafts.iter().map(line).collect()
    }

    pub fn bodies(&self) -> Vec<Body> {
        let kept = self.memory.hold();
        kept.drafts.iter().map(|d| d.body.clone()).collect()
    }

    /// All that was said and printed, in its order.
    pub fn told(&self) -> String {
        let kept = self.memory.hold();
        kept.text.iter().map(|(.., text)| text.as_str()).collect()
    }

    pub fn problems(&self) -> Vec<String> {
        self.bodies()
            .into_iter()
            .filter_map(|body| match body {
                Body::ProblemReported(p) => Some(p.problem.message),
                _ => None,
            })
            .collect()
    }

    pub fn closed(&self) -> Vec<CloseReason> {
        self.bodies()
            .into_iter()
            .filter_map(|body| match body {
                Body::ConnectionClosed(c) => Some(c.reason),
                _ => None,
            })
            .collect()
    }

    pub fn turn(&self, turn: &TurnId) -> Seen {
        let kept = self.memory.hold();
        let mut seen = Seen::default();
        for draft in &kept.drafts {
            if draft.context.turn_id.as_ref() != Some(turn) {
                continue;
            }
            match draft.body.clone() {
                Body::TurnEnded(end) => {
                    seen.problems.extend(end.problem.as_ref().map(|p| p.kind));
                    seen.end = Some(end);
                }
                Body::ToolEnded(tool) => {
                    seen.tools.insert(tool.call, tool.outcome);
                }
                Body::ApprovalRequested(asked) => seen.asked.push(asked),
                Body::ApprovalClosed(closed) => {
                    let id = closed.approval_id.to_string();
                    seen.closed.push((id, closed.outcome));
                }
                Body::ProblemReported(p) => seen.problems.push(p.problem.kind),
                Body::ProviderUnknown(u) => seen.unknown.push(u.name),
                Body::ProviderIgnored(i) => seen.ignored.push((i.name, i.reason)),
                _ => {}
            }
        }
        for (of_turn, of, _, text) in &kept.text {
            if of_turn == turn && *of == PreviewOf::Reply {
                seen.text.push_str(text);
            }
        }
        seen
    }

    pub fn wait_for<T>(&self, turn: &TurnId, find: impl Fn(&Seen) -> Option<T>) -> T {
        self.wait(|| find(&self.turn(turn)))
    }

    pub fn wait<T>(&self, find: impl Fn() -> Option<T>) -> T {
        let until = Instant::now() + Duration::from_secs(30);
        loop {
            if let Some(found) = find() {
                return found;
            }
            assert!(
                Instant::now() < until,
                "{:#?}\n{}",
                self.bodies(),
                self.log()
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// The rules of the contract: what began ends, before its turn does, and each
    /// turn starts and ends once.
    pub fn check_order(&self, case: &str) {
        let kept = self.memory.hold();
        let mut turns: BTreeMap<TurnId, (bool, Vec<String>)> = BTreeMap::new();
        for draft in &kept.drafts {
            let Some(turn) = draft.context.turn_id.clone() else {
                continue;
            };
            if matches!(draft.body, Body::TurnStarted(_)) {
                assert!(!turns.contains_key(&turn), "{case}: started twice");
                turns.insert(turn, (true, vec![]));
                continue;
            }
            let (running, open) = turns.get_mut(&turn).unwrap();
            assert!(*running, "{case}: after the end: {:?}", draft.body);
            let mut close = |name: String| {
                let at = open.iter().position(|o| *o == name);
                open.remove(at.unwrap_or_else(|| panic!("{case}: {name} was not open")));
            };
            match &draft.body {
                Body::ToolStarted(tool) => open.push(tool.call.clone()),
                Body::ToolEnded(tool) => close(tool.call.clone()),
                Body::ApprovalRequested(asked) => open.push(asked.approval_id.to_string()),
                Body::ApprovalClosed(asked) => close(asked.approval_id.to_string()),
                Body::TurnEnded(_) => {
                    assert!(open.is_empty(), "{case}: still open: {open:?}");
                    *running = false;
                }
                _ => {}
            }
        }
    }
}

/// Runs all of them, a few at a time, and fails with every fault at once.
pub fn in_parallel<T: Send>(jobs: Vec<T>, run: impl Fn(T) + Sync) {
    let jobs = Mutex::new(jobs);
    let faults = Mutex::new(0);
    // Each starts three programs. A small Mac chokes on eight of them.
    let cores = std::thread::available_parallelism().map_or(2, usize::from);
    std::thread::scope(|scope| {
        for _ in 0..cores.clamp(4, 8) {
            scope.spawn(|| {
                loop {
                    let next = jobs.lock().unwrap().pop();
                    let Some(job) = next else { return };
                    let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(job)));
                    if done.is_err() {
                        *faults.lock().unwrap() += 1;
                    }
                }
            });
        }
    });
    assert_eq!(*faults.lock().unwrap(), 0, "see the faults above");
}
