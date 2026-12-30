//! A whole run as the screen asks for it, with the fake agent as a real program.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command as Shell;
use std::sync::{Arc, OnceLock, Weak};
use std::time::{Duration, Instant};

use openform_adapters::Provider;
use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Request,
};
use openform_contracts::connection::{ConnectionChoice, Pays};
use openform_contracts::event::{Context, Event, Source, StreamId};
use openform_contracts::id::{ApprovalId, CommandId, ProjectId, RunId, TaskId};
use openform_contracts::kinds::{
    ApprovalAsker, ApprovalOutcome, ApprovalRequested, Body, ChangedBy, Decision, TaskState,
};
use openform_contracts::project::{Checker, PassCondition, Task};
use openform_contracts::record::{Edit, ProjectRecord};
use openform_contracts::run::{Budget, ModelsFor, NewRun, Paid, RunNow, RunState, WorkModel};
use openform_core::{Computer, Core, Opening};
use openform_gate::{KeychainError, Sandbox};
use tempfile::TempDir;

use crate::{Approved, Command as _, Limits, Model, Runs, live, live::Check};

const PATIENCE: Duration = Duration::from_secs(120);

/// Where it is, for a test that starts itself again with another home.
const SUPERVISOR: &str = "OPENFORM_TEST_SUPERVISOR";

/// Cargo does not build another package's programs.
fn supervisor() -> PathBuf {
    static BUILT: OnceLock<PathBuf> = OnceLock::new();
    if cfg!(windows) {
        return PathBuf::new();
    }
    if let Some(built) = std::env::var_os(SUPERVISOR) {
        return built.into();
    }
    let build = || {
        let done = Shell::new(env!("CARGO"))
            .args(["build", "--quiet", "--locked", "--message-format", "json"])
            .args(["-p", "openform-processes", "--bin", "openform-supervisor"])
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&done.stderr);
        assert!(done.status.success(), "{said}");
        String::from_utf8_lossy(&done.stdout)
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .filter(|m| m["target"]["name"] == "openform-supervisor")
            .find_map(|m| m["executable"].as_str().map(PathBuf::from))
            .unwrap()
    };
    BUILT.get_or_init(build).clone()
}

/// The keys of whoever runs the test are none of its business.
fn no_keychain() -> Opening {
    Arc::new(|| Err(KeychainError::NotAvailable("a test has none".into())))
}

/// Codex keeps its agents in their copies, whatever the computer of this test has.
fn apart(provider: Provider) -> Sandbox {
    match provider {
        Provider::Codex => Sandbox::Maker,
        _ => Sandbox::None,
    }
}

struct Desk {
    core: Option<Arc<Core>>,
    /// The core holds them, and nobody else.
    runs: Weak<Runs>,
    project: ProjectId,
    dir: TempDir,
}

impl Desk {
    fn new(tasks: Vec<Task>) -> Self {
        let dir = TempDir::new().unwrap();
        let bin = dir.path().join("bin");
        fs::create_dir(&bin).unwrap();
        let fake = openform_fake_agent::build().unwrap();
        for name in ["opencode", "codex", "rg"] {
            #[cfg(unix)]
            std::os::unix::fs::symlink(&fake, bin.join(name)).unwrap();
            #[cfg(windows)]
            fs::copy(&fake, bin.join(name).with_extension("exe")).unwrap();
        }
        Self::with(dir, tasks)
    }

    /// With the programs that are in the folder `bin` of this one.
    fn with(dir: TempDir, tasks: Vec<Task>) -> Self {
        let mut this = Self {
            core: None,
            runs: Weak::new(),
            project: ProjectId::new(),
            dir,
        };
        this.open();
        let edits = tasks.into_iter().map(|task| Edit::Write {
            record: Box::new(ProjectRecord::Task(task)),
            based_on: None,
        });
        let command = Command::ChangeProject {
            project_id: this.project.clone(),
            edits: edits.collect(),
        };
        this.ask(command).unwrap();
        this
    }

    fn arm(&self) -> PathBuf {
        fs::canonicalize(self.dir.path()).unwrap().join("arm")
    }

    /// openform starts, and opens the project.
    fn open(&mut self) {
        let data = self.dir.path().join("data");
        // These tests are about the questions, so all of them are asked.
        fs::create_dir_all(data.join("agents")).unwrap();
        fs::write(data.join("agents/ask-every-change"), "true").unwrap();
        let computer = Computer {
            list: String::new(),
            path: self.dir.path().join("bin").into(),
            home: self.dir.path().join("home"),
            supervisor: supervisor(),
            sandbox: apart,
            tools: None,
            usual: &[],
            keychain: no_keychain(),
            engines: |_| openform_adapters::installed::Engines::default(),
        };
        let core = Arc::new(Core::on(data.clone(), Source::Test, computer));
        let runs = live::runs(&core, data, Source::Test);
        self.runs = Arc::downgrade(&runs);
        core.join(runs);
        self.core = Some(core);
        self.open_project();
    }

    fn open_project(&mut self) {
        let folder = self.arm().to_str().unwrap().to_owned();
        let command = if self.arm().exists() {
            Command::OpenProject { folder }
        } else {
            let name = "Arm".into();
            Command::CreateProject { folder, name }
        };
        match self.ask(command) {
            Ok(Answer::Project(opened)) => self.project = opened.project.manifest.id.clone(),
            other => panic!("{other:?}"),
        }
    }

    fn ask(&self, command: Command) -> Result<Answer, CommandError> {
        let request = Request {
            command_id: CommandId::new(),
            command,
        };
        match self.core.as_ref().unwrap().handle(request).result {
            CommandResult::Done { answer } => Ok(answer),
            CommandResult::Failed { error } => Err(error),
        }
    }

    fn start(&self, run: NewRun) -> Result<RunId, CommandError> {
        let command = Command::StartRun {
            project_id: self.project.clone(),
            run: Box::new(run),
        };
        self.ask(command).map(|answer| match answer {
            Answer::Run(Some(now)) => now.run_id,
            other => panic!("{other:?}"),
        })
    }

    fn now(&self) -> Option<RunNow> {
        let project_id = self.project.clone();
        match self.ask(Command::ReadRun { project_id }) {
            Ok(Answer::Run(now)) => now.map(|now| *now),
            other => panic!("{other:?}"),
        }
    }

    fn all(&self) -> Vec<Event> {
        let (mut all, mut after) = (vec![], 0);
        loop {
            let stream = StreamId::Project {
                project_id: self.project.clone(),
            };
            let Ok(Answer::Events(batch)) = self.ask(Command::ReadEvents { stream, after }) else {
                panic!("no events");
            };
            let last = batch.events.last().map(|e| e.sequence);
            all.extend(batch.events);
            match last {
                Some(last) if last < batch.head => after = last,
                _ => return all,
            }
        }
    }

    fn bodies(&self) -> Vec<Body> {
        self.all()
            .iter()
            .filter_map(|e| e.known().cloned())
            .collect()
    }

    fn answer(
        &self,
        asked: &ApprovalRequested,
        decision: Decision,
    ) -> Result<Answer, CommandError> {
        let approval_id = asked.approval_id.clone();
        self.ask(Command::Answer {
            approval_id,
            decision,
        })
    }

    /// Answers each question in this way until something is so.
    fn until(
        &self,
        decide: impl Fn(&ApprovalRequested) -> Option<Decision>,
        so: impl Fn(&Self) -> bool,
    ) -> Vec<ApprovalRequested> {
        let begun = Instant::now();
        let mut answered: Vec<ApprovalRequested> = vec![];
        while !so(self) {
            let all = self.bodies();
            let closed = |id: &ApprovalId| {
                let mut all = all.iter();
                all.any(|b| matches!(b, Body::ApprovalClosed(c) if c.approval_id == *id))
            };
            for body in &all {
                if let Body::ApprovalRequested(asked) = body
                    && !closed(&asked.approval_id)
                    && let Some(decision) = decide(asked)
                    && self.answer(asked, decision).is_ok()
                {
                    answered.push(asked.clone());
                }
            }
            assert!(begun.elapsed() < PATIENCE, "{all:#?}");
            std::thread::sleep(Duration::from_millis(20));
        }
        answered
    }

    fn states(&self) -> Vec<TaskState> {
        let folder = self.arm().to_str().unwrap().to_owned();
        match self.ask(Command::OpenProject { folder }) {
            Ok(Answer::Project(opened)) => opened.project.tasks.iter().map(|t| t.state).collect(),
            other => panic!("{other:?}"),
        }
    }

    /// As it stands in the folder, also when openform is closed.
    fn state_on_disk(&self) -> String {
        let mut tasks = fs::read_dir(self.arm().join("tasks")).unwrap();
        let file = tasks.next().unwrap().unwrap().path();
        let task: serde_json::Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        task["state"].as_str().unwrap().into()
    }

    fn close_project(&self) {
        let project_id = self.project.clone();
        let closed = self.ask(Command::CloseProject { project_id });
        assert_eq!(closed, Ok(Answer::Done));
    }

    /// How many programs of this openform run now. On Windows none leaves a note.
    fn programs(&self) -> usize {
        let notes = fs::read_dir(self.dir.path().join("data/running"));
        let notes = notes.into_iter().flatten().map(|note| note.unwrap().path());
        notes
            .filter(|path| path.extension().is_some_and(|e| e == "run"))
            .count()
    }

    fn troubles(&self) -> Vec<String> {
        let of = |body: Body| match body {
            Body::ProblemReported(told) => Some(told.problem.message),
            _ => None,
        };
        self.bodies().into_iter().filter_map(of).collect()
    }
}

fn task(title: &str, detail: &str, done_when: Vec<PassCondition>) -> Task {
    Task {
        id: TaskId::new(),
        title: title.into(),
        detail: detail.into(),
        state: TaskState::Queued,
        waits_for: vec![],
        requirements: vec![],
        discipline: None,
        done_when,
        budget: None,
    }
}

/// Passes when this file is there.
fn has(file: &str) -> PassCondition {
    PassCondition {
        text: format!("{file} is there"),
        checked_by: Checker::Command {
            program: "git".into(),
            arguments: vec!["hash-object".into(), file.into()],
        },
    }
}

fn with(provider: &str, paid: Paid) -> NewRun {
    NewRun {
        name: "Build the arm".into(),
        models: vec![ModelsFor {
            auto: false,
            discipline: None,
            models: vec![WorkModel {
                provider: provider.into(),
                model: None,
                paid,
                most_per_prompt: None,
            }],
        }],
        budget: Budget::default(),
        without_cap: paid == Paid::Key,
        at_once: Some(2),
        allowed: vec![],
        only: vec![],
    }
}

fn yes(_: &ApprovalRequested) -> Option<Decision> {
    Some(Decision::AllowOnce)
}

fn is_check(asked: &ApprovalRequested) -> bool {
    asked.asked_by == ApprovalAsker::Openform && asked.title.starts_with("Check ")
}

/// Says yes to the start of a program, and to nothing that it asks.
fn only_starts(asked: &ApprovalRequested) -> Option<Decision> {
    (asked.asked_by == ApprovalAsker::Openform).then_some(Decision::AllowOnce)
}

/// The agent is at work, and waits for its answer.
fn works(desk: &Desk) -> bool {
    let mut all = desk.bodies().into_iter();
    all.any(|b| matches!(b, Body::ApprovalRequested(a) if a.asked_by == ApprovalAsker::Agent))
}

fn over(desk: &Desk) -> bool {
    desk.now().is_none()
}

#[test]
fn a_run_goes_from_the_command_to_work_that_is_checked_and_in_the_project() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    let run = desk.start(with("opencode", Paid::Key)).unwrap();
    assert_eq!(desk.now().unwrap().state, RunState::Going);

    let asked = desk.until(yes, over);
    // The start of the program, the change that it wants to make, and the check.
    assert_eq!(asked.len(), 3, "{asked:#?}");
    assert!(asked[0].title.contains("OpenCode"));
    assert_eq!(asked[1].asked_by, ApprovalAsker::Agent);
    assert!(is_check(&asked[2]));
    let command = asked[2].details.command.clone().unwrap();
    assert!(command.ends_with("hash-object notes.txt"), "{command}");

    assert_eq!(desk.states(), [TaskState::Accepted]);
    assert!(desk.arm().join("notes.txt").exists());
    assert_eq!(desk.troubles(), [""; 0]);
    let all = desk.all();
    // Each names the run, so the screen can show it there.
    for event in &all {
        if matches!(event.known(), Some(Body::ApprovalRequested(_))) {
            assert_eq!(event.context.run_id.as_ref(), Some(&run), "{event:#?}");
        }
    }
    // Nobody from outside changed a thing, and nothing is told twice.
    let changes: Vec<_> = all
        .iter()
        .filter_map(|e| match e.known() {
            Some(Body::ProjectChanged(change)) => Some(change),
            _ => None,
        })
        .collect();
    assert!(
        changes.iter().all(|c| !matches!(c.by, ChangedBy::Outside)),
        "{changes:#?}"
    );
    for (at, one) in changes.iter().enumerate() {
        assert!(!changes[..at].contains(one), "{changes:#?}");
    }
}

#[test]
fn a_no_to_a_check_lets_nothing_in() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    let decide = |asked: &ApprovalRequested| {
        Some(if is_check(asked) {
            Decision::Refuse
        } else {
            Decision::AllowOnce
        })
    };
    let refused = |desk: &Desk| {
        desk.bodies()
            .iter()
            .any(|b| matches!(b, Body::ApprovalClosed(c) if c.outcome == ApprovalOutcome::Refused))
    };
    let asked = desk.until(decide, refused);
    assert!(is_check(asked.last().unwrap()));
    std::thread::sleep(Duration::from_secs(1));
    assert!(!desk.arm().join("notes.txt").exists());
    assert_ne!(desk.states(), [TaskState::Accepted]);
}

#[test]
fn a_check_that_fails_goes_back_to_the_agent() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("missing.txt")])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    // It is asked for more than one round of the work.
    let rounds = |desk: &Desk| {
        let starts = |b: &&Body| matches!(b, Body::TurnStarted(_));
        desk.bodies().iter().filter(starts).count() > 1
    };
    desk.until(yes, rounds);
    let tested = desk.bodies().into_iter().find_map(|b| match b {
        Body::TestRecorded(test) => Some(test),
        _ => None,
    });
    let tested = tested.unwrap();
    assert!(!tested.passed);
    assert!(tested.evidence.contains("missing.txt"), "{tested:?}");
    assert!(!desk.arm().join("notes.txt").exists());
}

#[test]
fn closing_the_project_ends_the_work_and_it_can_be_taken_up_again() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    let first = desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(only_starts, works);
    assert!(cfg!(windows) || desk.programs() == 1);
    assert_eq!(desk.state_on_disk(), "running");
    desk.close_project();
    assert_eq!(desk.programs(), 0);
    assert_eq!(desk.state_on_disk(), "interrupted");
    let missing = desk.start(with("opencode", Paid::Key)).unwrap_err();
    assert_eq!(missing.code, ErrorCode::NotFound);

    desk.open_project();
    assert_eq!(desk.now(), None);
    let second = desk.start(with("opencode", Paid::Key)).unwrap();
    assert_ne!(first, second);
}

#[test]
fn stop_ends_the_agents_and_takes_their_questions_back() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    let run_id = desk.start(with("opencode", Paid::Key)).unwrap();
    let asked = |desk: &Desk| {
        let mut all = desk.bodies().into_iter();
        all.any(|b| matches!(b, Body::ApprovalRequested(_)))
    };
    desk.until(|_| None, asked);
    let project_id = desk.project.clone();
    desk.ask(Command::StopRun { project_id, run_id }).unwrap();
    desk.until(|_| None, over);
    let closed: Vec<_> = desk
        .bodies()
        .into_iter()
        .filter_map(|b| match b {
            Body::ApprovalClosed(c) => Some(c.outcome),
            _ => None,
        })
        .collect();
    assert_eq!(closed, [ApprovalOutcome::Withdrawn]);
    // Another run can begin at once.
    desk.start(with("opencode", Paid::Key)).unwrap();
}

#[test]
fn a_crew_can_work_in_the_example_as_soon_as_it_is_made() {
    let mut desk = Desk::new(vec![]);
    let parent = desk.dir.path().to_str().unwrap().to_owned();
    match desk.ask(Command::CreateExample {
        parent,
        example: None,
    }) {
        Ok(Answer::Project(opened)) => desk.project = opened.project.manifest.id.clone(),
        other => panic!("{other:?}"),
    }
    let command = Command::ChangeProject {
        project_id: desk.project.clone(),
        edits: vec![Edit::Write {
            record: Box::new(ProjectRecord::Task(task("Note", "fake:edit", vec![]))),
            based_on: None,
        }],
    };
    desk.ask(command).unwrap();
    desk.start(with("opencode", Paid::Key)).unwrap();
    assert!(desk.now().is_some());
}

#[test]
fn a_no_to_the_start_sends_nothing_and_says_so() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    let refused = |desk: &Desk| {
        let no = |b: &Body| matches!(b, Body::ApprovalClosed(c) if c.outcome == ApprovalOutcome::Refused);
        desk.bodies().iter().any(no)
    };
    desk.until(|_| Some(Decision::Refuse), refused);
    std::thread::sleep(Duration::from_secs(1));
    let all = desk.bodies();
    assert!(!all.iter().any(|b| matches!(b, Body::TurnStarted(_))));
    assert_eq!(desk.programs(), 0);
    assert_ne!(desk.states(), [TaskState::Accepted]);
}

/// With Codex there is nothing to warn of, so the start of the run is the yes to it.
#[test]
fn one_yes_for_the_run_starts_all_of_its_agents() {
    for (provider, paid, questions) in [("codex", Paid::Plan, 0), ("opencode", Paid::Key, 1)] {
        let desk = Desk::new(vec![
            task("First", "fake:edit", vec![]),
            task("Second", "fake:ready", vec![]),
        ]);
        if provider == "codex" {
            account(&desk, "plan");
            let choice = ConnectionChoice {
                on: true,
                pays: Some(Pays::Plan),
                accepts_plan_risk: false,
                crew_on_plan: false,
            };
            let provider = provider.into();
            desk.ask(Command::ChooseConnection { provider, choice })
                .unwrap();
        }
        // Two that ask at the same moment are both answered here.
        let run = NewRun {
            at_once: Some(1),
            ..with(provider, paid)
        };
        desk.start(run).unwrap();
        let decide = |asked: &ApprovalRequested| {
            Some(match asked.asked_by {
                ApprovalAsker::Openform => Decision::AllowForRun,
                ApprovalAsker::Agent => Decision::AllowOnce,
            })
        };
        // The second changes nothing, so the user has to say whether it is done.
        let both = |desk: &Desk| desk.states() == [TaskState::Accepted, TaskState::Submitted];
        let asked = desk.until(decide, both);
        let starts = |a: &&ApprovalRequested| a.asked_by == ApprovalAsker::Openform;
        assert_eq!(asked.iter().filter(starts).count(), questions, "{asked:#?}");
    }
}

/// What the fake Codex says of its account, beside the program itself.
fn account(desk: &Desk, says: &str) {
    let name = if cfg!(windows) {
        "bin/codex.exe.account"
    } else {
        "bin/codex.account"
    };
    fs::write(desk.dir.path().join(name), says).unwrap();
}

/// Codex on a plan, which starts without a question of the gate.
fn on_codex(desk: &Desk, model: &str) -> NewRun {
    account(desk, "plan");
    let choice = ConnectionChoice {
        on: true,
        pays: Some(Pays::Plan),
        accepts_plan_risk: false,
        crew_on_plan: false,
    };
    let provider = "codex".into();
    desk.ask(Command::ChooseConnection { provider, choice })
        .unwrap();
    let mut run = with("codex", Paid::Plan);
    run.models[0].models[0].model = Some(model.into());
    run
}

/// Nobody would ask about it, so the crew itself holds each agent to what the user read
/// when they started the run.
#[test]
fn no_agent_starts_that_the_yes_to_the_run_did_not_cover() {
    let sessions = |desk: &Desk| {
        let all = desk.bodies();
        let ready = all.iter().filter(|b| matches!(b, Body::SessionReady(_)));
        ready.count()
    };
    for what in [
        "another model",
        "one more at the same time",
        "both as before",
    ] {
        let both = [("First", "fake:edit"), ("Second", "fake:edit")];
        let desk = Desk::new(both.map(|(title, text)| task(title, text, vec![])).into());
        let run = NewRun {
            at_once: Some(1),
            ..on_codex(&desk, "small")
        };
        let id = desk.start(run).unwrap();
        desk.until(only_starts, works);
        let crew = desk.runs.upgrade().unwrap().crew_of(&desk.project);
        let core = desk.core.as_ref().unwrap();
        match what {
            "another model" => {
                let large = Approved::for_all(vec![Model {
                    provider: "codex".into(),
                    name: Some("large".into()),
                    paid: Paid::Plan,
                }]);
                assert!(core.with_project(&desk.project, &mut |project| {
                    crew.approve(project, &large, &ChangedBy::User).unwrap();
                }));
            }
            "one more at the same time" => {
                let limits = Limits {
                    at_once: 2,
                    ..Limits::default()
                };
                crew.set_limits(&id, Budget::default(), limits, false, &ChangedBy::User)
                    .unwrap();
            }
            _ => {
                desk.until(yes, |desk| sessions(desk) == 2);
                assert_eq!(desk.now().map(|now| now.state), Some(RunState::Going));
                continue;
            }
        }
        // The run asks for a new yes, and until then nobody begins.
        let paused = |desk: &Desk| desk.now().is_some_and(|now| now.state == RunState::Paused);
        desk.until(only_starts, paused);
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(sessions(&desk), 1, "{what}");
        let why = crew
            .attempts()
            .unwrap()
            .last()
            .unwrap()
            .ended_because
            .clone();
        let why = why.unwrap_or_default();
        assert!(why.contains("does not cover this agent"), "{what}: {why}");
        drop(crew);
    }
}

/// What the user approved for the run is no yes to what they choose later.
#[test]
fn nothing_is_sent_to_a_program_that_would_pay_in_another_way() {
    for (provider, says, why) in [
        ("codex", "key", "would use something else"),
        ("codex", "signed-out", "is not signed in"),
        ("opencode", "", "another way to pay"),
    ] {
        let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
        if !says.is_empty() {
            account(&desk, says);
        }
        let choice = ConnectionChoice {
            on: true,
            pays: Some(Pays::Plan),
            accepts_plan_risk: false,
            crew_on_plan: true,
        };
        let provider = provider.to_owned();
        if provider == "codex" {
            let provider = provider.clone();
            desk.ask(Command::ChooseConnection { provider, choice })
                .unwrap();
        }
        desk.start(with(&provider, Paid::Plan)).unwrap();
        let over = |desk: &Desk| {
            let all = desk.bodies();
            all.iter().any(|b| matches!(b, Body::AttemptEnded(_)))
        };
        desk.until(yes, over);
        // Nor a little later.
        let ends = Instant::now() + Duration::from_secs(2);
        desk.until(yes, |_| Instant::now() > ends);
        let sent = |b: &Body| matches!(b, Body::TurnStarted(_));
        assert!(!desk.bodies().iter().any(sent), "{provider} {says}");
        assert_eq!(desk.programs(), 0, "{provider} {says}");
        // Each for its own reason, so that this fails when the account is not read.
        let given = |b: Body| match b {
            Body::AttemptEnded(ended) => ended.reason,
            _ => None,
        };
        let reasons: Vec<_> = desk.bodies().into_iter().filter_map(given).collect();
        assert!(
            matches!(&reasons[..], [only] if only.contains(why)),
            "{provider} {says}: {reasons:?}"
        );
    }
}

#[test]
fn another_window_that_takes_the_project_ends_the_work_here() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(only_starts, works);
    fs::remove_file(desk.arm().join(".openform/lock")).unwrap();
    let first = desk.core.take();
    desk.open();
    // It notices by itself, without any command.
    let begun = Instant::now();
    while desk.programs() > 0 {
        assert!(begun.elapsed() < PATIENCE, "two write in one project");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!desk.arm().join("notes.txt").exists());
    drop(first);
}

#[test]
fn closing_openform_ends_the_work_and_the_next_start_takes_it_up() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(only_starts, works);
    let core = desk.core.take().unwrap();
    core.close();
    assert_eq!(desk.programs(), 0);
    assert_eq!(desk.state_on_disk(), "interrupted");
    drop(core);

    desk.open();
    assert_eq!(desk.now(), None);
    let ended = |b: &Body| matches!(b, Body::RunEnded(_));
    assert_eq!(desk.bodies().iter().filter(|b| ended(b)).count(), 1);
    assert_eq!(desk.troubles(), [""; 0]);
}

#[test]
fn a_question_for_a_check_goes_away_with_the_run() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    let run_id = desk.start(with("opencode", Paid::Key)).unwrap();
    let asks = |desk: &Desk| {
        let mut all = desk.bodies().into_iter();
        all.any(|b| matches!(b, Body::ApprovalRequested(a) if is_check(&a)))
    };
    desk.until(
        |asked| (!is_check(asked)).then_some(Decision::AllowOnce),
        asks,
    );
    let project_id = desk.project.clone();
    desk.ask(Command::StopRun { project_id, run_id }).unwrap();
    desk.until(|_| None, over);
    let mut last = desk.bodies().into_iter().filter_map(|b| match b {
        Body::ApprovalClosed(closed) => Some(closed.outcome),
        _ => None,
    });
    assert_eq!(last.next_back(), Some(ApprovalOutcome::Withdrawn));
}

/// Runs one check by itself, and says yes to it.
fn run(desk: &Desk, program: &str, arguments: &[&str], longest: Duration) -> Ran {
    let condition = PassCondition {
        text: "It works".into(),
        checked_by: Checker::Command {
            program: program.into(),
            arguments: arguments.iter().map(|a| (*a).into()).collect(),
        },
    };
    let context = Context {
        project_id: Some(desk.project.clone()),
        ..Context::default()
    };
    let core = Arc::downgrade(desk.core.as_ref().unwrap());
    let mut check = Check::new(core, &condition, &desk.arm(), context)?;
    check.longest = longest;
    std::thread::scope(|scope| {
        let ran = scope.spawn(|| check.wait());
        desk.until(yes, |_| ran.is_finished());
        ran.join().unwrap()
    })
}

type Ran = Result<(bool, String), CommandError>;

const SLEEPS: (&str, &[&str]) = if cfg!(windows) {
    ("ping", &["-n", "600", "127.0.0.1"])
} else {
    ("sleep", &["600"])
};

#[test]
fn a_check_says_how_it_ended_and_what_it_wrote() {
    let desk = Desk::new(vec![]);
    let (passed, evidence) = run(&desk, "git", &["--version"], PATIENCE).unwrap();
    assert!(passed);
    assert!(evidence.contains("ended well") && evidence.contains("git version"));
    let (passed, evidence) = run(&desk, "git", &["no-such-thing"], PATIENCE).unwrap();
    assert!(!passed);
    assert!(evidence.contains("ended with code 1") && evidence.contains("no-such-thing"));
    // It gets no keyboard, so it cannot wait for one.
    assert!(
        run(&desk, "git", &["hash-object", "--stdin"], PATIENCE)
            .unwrap()
            .0
    );

    let error = run(&desk, "no-such-program", &[], PATIENCE).unwrap_err();
    assert!(error.message.contains("no-such-program"), "{error:?}");
    let begun = Instant::now();
    let error = run(&desk, SLEEPS.0, SLEEPS.1, Duration::from_millis(300)).unwrap_err();
    assert!(error.message.contains("took longer"), "{error:?}");
    assert!(begun.elapsed() < Duration::from_secs(60));
    assert_eq!(desk.programs(), 0);
}

#[test]
fn a_check_that_is_closed_ends_at_any_time() {
    let desk = Desk::new(vec![]);
    let condition = PassCondition {
        text: "It works".into(),
        checked_by: Checker::Command {
            program: SLEEPS.0.into(),
            arguments: SLEEPS.1.iter().map(|a| (*a).into()).collect(),
        },
    };
    let make = || {
        let context = Context {
            project_id: Some(desk.project.clone()),
            ..Context::default()
        };
        let core = Arc::downgrade(desk.core.as_ref().unwrap());
        Check::new(core, &condition, &desk.arm(), context).unwrap()
    };
    // Before it begins.
    let check = make();
    check.close();
    assert!(check.wait().is_err());
    let questions = |desk: &Desk| {
        let of = |b: &&Body| matches!(b, Body::ApprovalRequested(_));
        desk.bodies().iter().filter(of).count()
    };
    assert_eq!(questions(&desk), 0);
    // While the user thinks, and while it runs.
    for (at, answers) in [(1, false), (2, true)] {
        let check = make();
        std::thread::scope(|scope| {
            let ran = scope.spawn(|| check.wait());
            desk.until(
                |_| answers.then_some(Decision::AllowOnce),
                |desk| {
                    let runs = !answers || cfg!(windows) || desk.programs() == 1;
                    questions(desk) == at && runs
                },
            );
            check.close();
            assert!(ran.join().unwrap().is_err());
            check.close();
        });
        assert_eq!(desk.programs(), 0);
    }
}

#[allow(dead_code)]
#[path = "../../../adapters/tests/desk/model.rs"]
mod model;
mod review;

/// The real OpenCode and Codex, in the versions that openform offers, with a stand-in
/// for the model on this computer. It needs `crates/adapters/programs`, or the folder
/// that `OPENFORM_AGENTS` names. See `crates/adapters/tests/programs.rs`.
#[test]
#[ignore = "needs the real programs"]
fn a_run_with_the_real_programs() {
    const INSIDE: &str = "OPENFORM_TEST_INSIDE";
    if std::env::var_os(INSIDE).is_some() {
        return with_the_real_programs();
    }
    // The programs go by the home of whoever starts them, and must never find the
    // account of whoever runs this. So it runs once more, with an empty one.
    let home = TempDir::new().unwrap();
    let mut again = Shell::new(std::env::current_exe().unwrap());
    again
        .args(["tests::live::a_run_with_the_real_programs", "--exact"])
        .args(["--ignored", "--nocapture"])
        .env(INSIDE, "yes")
        .env(SUPERVISOR, supervisor());
    for (name, place) in [
        ("HOME", ""),
        ("USERPROFILE", ""),
        ("XDG_CONFIG_HOME", ".config"),
        ("XDG_DATA_HOME", ".local/share"),
        ("XDG_CACHE_HOME", ".cache"),
        ("XDG_STATE_HOME", ".local/state"),
    ] {
        again.env(name, home.path().join(place));
    }
    assert!(again.status().unwrap().success());
}

fn with_the_real_programs() {
    let home = std::env::home_dir().unwrap();
    assert!(home.starts_with(std::env::temp_dir()), "{home:?}");
    let model = model::Model::start();
    let programs = std::env::var_os("OPENFORM_AGENTS").map_or_else(
        || Path::new(env!("CARGO_MANIFEST_DIR")).join("../adapters/programs"),
        PathBuf::from,
    );
    let modules = programs.join("node_modules");
    let write = |path: PathBuf, text: String| {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    let settings = serde_json::json!({
        "enabled_providers": ["scripted"],
        "model": format!("scripted/{}", model::NAME),
        "small_model": format!("scripted/{}", model::NAME),
        "provider": { "scripted": {
            "npm": "@ai-sdk/openai-compatible",
            "name": "openform scripted model",
            "options": { "baseURL": model.address, "apiKey": "none" },
            "models": { model::NAME: { "name": "Scripted, not an AI", "tool_call": true } },
        }},
    });
    write(
        home.join(".config/opencode/opencode.json"),
        settings.to_string(),
    );
    write(
        home.join(".codex/config.toml"),
        format!(
            "model = \"{}\"\nmodel_provider = \"scripted\"\n[model_providers.scripted]\n\
             name = \"openform scripted model\"\nbase_url = \"{}\"\nwire_api = \"responses\"\n",
            model::NAME,
            model.address
        ),
    );
    // On Windows, Codex asks the system for the user's own folder, whatever is set here.
    let all: &[&str] = if cfg!(windows) {
        &["opencode"]
    } else {
        &["opencode", "codex"]
    };
    for provider in all {
        let dir = TempDir::new().unwrap();
        for name in ["opencode", "codex", "rg"] {
            let file = real(&modules, name).unwrap_or_else(|| panic!("{name} is missing"));
            let there = dir.path().join("bin").join(name);
            fs::create_dir_all(there.parent().unwrap()).unwrap();
            #[cfg(unix)]
            std::os::unix::fs::symlink(file, there).unwrap();
            #[cfg(windows)]
            fs::copy(file, there.with_extension("exe")).unwrap();
        }
        let steps = |steps| model::steps(&steps);
        let first = steps(serde_json::json!([{ "write": ["arm.txt", "one"] }]));
        let second = steps(serde_json::json!([{ "run": "echo two > lid.txt" }]));
        let first = task("The arm", &first, vec![has("arm.txt")]);
        let mut second = task("The lid", &second, vec![has("arm.txt"), has("lid.txt")]);
        second.waits_for = vec![first.id.clone()];
        let desk = Desk::with(dir, vec![first, second]);
        let choice = ConnectionChoice {
            on: true,
            pays: Some(Pays::Key),
            accepts_plan_risk: false,
            crew_on_plan: false,
        };
        if *provider == "codex" {
            let provider = (*provider).into();
            desk.ask(Command::ChooseConnection { provider, choice })
                .unwrap();
        }
        desk.start(with(provider, Paid::Key)).unwrap();
        let asked = desk.until(yes, over);
        assert_eq!(desk.states(), [TaskState::Accepted; 2], "{provider}");
        assert!(
            fs::read_to_string(desk.arm().join("arm.txt"))
                .unwrap()
                .contains("one")
        );
        assert!(desk.arm().join("lid.txt").exists());
        assert_eq!(
            asked.iter().filter(|a| is_check(a)).count(),
            3,
            "{provider}"
        );
        let from_agents = |a: &&ApprovalRequested| a.asked_by == ApprovalAsker::Agent;
        assert!(asked.iter().filter(from_agents).count() >= 2, "{provider}");
        assert_eq!(desk.troubles(), [""; 0], "{provider}");
        assert_eq!(desk.programs(), 0, "{provider}");
    }
}

/// The program itself, and not the script that npm puts before it.
fn real(modules: &Path, name: &str) -> Option<PathBuf> {
    let end = std::env::consts::EXE_SUFFIX;
    let below = |folder: PathBuf| {
        let all = fs::read_dir(folder).into_iter().flatten().flatten();
        all.map(|entry| entry.path()).collect::<Vec<_>>()
    };
    let places = match name {
        "opencode" => vec![modules.join("opencode-ai/bin/opencode.exe")],
        "rg" => below(modules.join("@vscode"))
            .into_iter()
            .map(|package| package.join(format!("bin/rg{end}")))
            .collect(),
        _ => below(modules.join("@openai"))
            .into_iter()
            .flat_map(|package| below(package.join("vendor")))
            .map(|system| system.join(format!("bin/codex{end}")))
            .collect(),
    };
    places.into_iter().find(|file| file.is_file())
}
