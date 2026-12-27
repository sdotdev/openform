//! A place for one agent to work, and a record of everything that it did.
#![allow(dead_code, clippy::unwrap_used, clippy::panic)]

pub mod model;

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use openform_adapters::{Connection, Limits, Open, Provider, Record, Start};
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{ProjectId, SessionId, TurnId};
use openform_contracts::kinds::{
    ApprovalOutcome, ApprovalRequested, Asker, Body, CloseReason, IgnoredReason, ProblemKind,
    ToolOutcome, TurnEnded,
};
use openform_contracts::stream::PreviewOf;
use openform_fake_agent::script::Protocol;
use openform_processes::{Environment, Launcher};
use tempfile::TempDir;

#[derive(Default)]
struct Kept {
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
    pub protocol: Protocol,
    pub args: Vec<&'static str>,
    pub resume: Option<String>,
    pub program: Option<PathBuf>,
    /// The real program instead of the fake one.
    pub real: Option<Real>,
    pub limits: Limits,
}

impl Wanted {
    pub fn new(protocol: Protocol) -> Self {
        let limits = Limits {
            start: Duration::from_secs(5),
            stop: Duration::from_secs(3),
            ask: Duration::from_secs(2),
            ..Limits::default()
        };
        Self {
            protocol,
            args: vec![],
            resume: None,
            program: None,
            real: None,
            limits,
        }
    }
}

pub struct Real {
    pub path: PathBuf,
    pub before: Vec<OsString>,
    pub environment: Environment,
    pub model: Option<String>,
}

pub fn provider(protocol: Protocol) -> Provider {
    match protocol {
        Protocol::Codex => Provider::Codex,
        Protocol::Acp => Provider::OpenCode,
    }
}

pub struct Agent(Connection);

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

    pub fn close(self) {
        self.0.close();
    }
}

pub struct Desk {
    dir: TempDir,
    pub memory: Arc<Memory>,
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
        let dir = TempDir::new().unwrap();
        fs::create_dir(dir.path().join("work")).unwrap();
        let context = Context {
            project_id: Some(ProjectId::new()),
            session_id: Some(SessionId::new()),
            ..Context::default()
        };
        Self {
            dir,
            memory: Arc::default(),
            context,
        }
    }

    pub fn home(&self) -> PathBuf {
        self.dir.path().join("home")
    }

    pub fn work(&self) -> PathBuf {
        self.dir.path().join("work")
    }

    pub fn has(&self, file: &str) -> bool {
        self.work().join(file).exists()
    }

    pub fn open(&self, wanted: Wanted) -> Agent {
        self.try_open(wanted)
            .unwrap_or_else(|e| panic!("{e:?}: {}", self.log()))
    }

    pub fn try_open(&self, wanted: Wanted) -> Result<Agent, CommandError> {
        let provider = provider(wanted.protocol);
        let mut model = None;
        let program = if let Some(real) = wanted.real {
            model = real.model;
            provider.program(real.path, real.before, self.work(), real.environment)
        } else {
            let path = wanted
                .program
                .unwrap_or_else(|| openform_fake_agent::build().unwrap());
            let mut program = provider.program(path, vec![], self.work(), Environment::clean());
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
        let start = Start {
            provider,
            launcher: launcher(self.dir.path().join("notes")),
            program,
            open: Open {
                folder: self.work().to_str().unwrap().into(),
                model,
                resume: wanted.resume,
            },
            context: self.context.clone(),
            source: Source::Test,
            record: self.memory.clone(),
            limits: wanted.limits,
        };
        Connection::open(start).map(Agent)
    }

    pub fn break_record(&self, broken: bool) {
        self.memory.hold().broken = broken;
    }

    /// Every line that openform sent.
    pub fn log(&self) -> String {
        fs::read_to_string(self.dir.path().join("log")).unwrap_or_default()
    }

    pub fn sent_prompts(&self) -> usize {
        let log = self.log();
        log.lines()
            .filter(|l| l.contains("turn/start\"") || l.contains("session/prompt"))
            .count()
    }

    pub fn bodies(&self) -> Vec<Body> {
        let kept = self.memory.hold();
        kept.drafts.iter().map(|d| d.body.clone()).collect()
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
    std::thread::scope(|scope| {
        for _ in 0..8 {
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
