//! With the fake agent in the place of OpenCode, as a real program.
#![allow(clippy::disallowed_methods)]

use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead as _, BufReader, Write as _};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command as Shell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use openform_adapters::installed::{ADAPTER_SCRIPT, Engines};
use openform_adapters::{Access, Provider};
use openform_contracts::agent_list::{AgentFrom, AgentList, AgentWay, DescribedAgent};
use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Request, SetAside,
};
use openform_contracts::connection::{
    ConnectionChoice, ConnectionSetup, ConnectionState, ConnectionWork, Pays, TypedKey,
};
use openform_contracts::event::{Context, Source, StreamId};
use openform_contracts::id::{
    AgentId, ApprovalId, AttemptId, CommandId, ProjectId, RunId, SessionId, TaskId, TurnId,
};
use openform_contracts::kinds::{
    AccountStatus, Action, ApprovalAsker, ApprovalOutcome, ApprovalRequested, Asker, Body,
    ChangedBy, ChangesSetAside, Decision, NotTaken, TurnEnded, TurnOutcome,
};
use openform_contracts::project::Notice;
use openform_contracts::record::{ProjectRecord, RecordRef, Revision};
use openform_gate::{Keychain, KeychainError, Memory, Sandbox, Secret, Wanted};
use tempfile::TempDir;

use super::choices::access;
use super::{Computer, keys};
use crate::{Core, Heard, Seat};

const PATIENCE: Duration = Duration::from_secs(60);

/// In the place of the engine manager's own folders, whose real files are big.
fn brought(folder: &Path) -> Engines {
    let there = |name: &str| Some(folder.join(name)).filter(|file| file.exists());
    Engines {
        node: there(&format!("node{}", std::env::consts::EXE_SUFFIX)),
        claude_adapter: there("adapter"),
        ripgrep: None,
        // In a folder of their own, because the manager has one named after each engine.
        codex: there(&format!("brought/codex{}", std::env::consts::EXE_SUFFIX)),
        opencode: None,
    }
}

/// Cargo does not build another package's programs.
pub(crate) fn supervisor() -> PathBuf {
    static BUILT: OnceLock<PathBuf> = OnceLock::new();
    if cfg!(windows) {
        return PathBuf::new();
    }
    let build = || {
        let done = Shell::new(env!("CARGO"))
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
    };
    BUILT.get_or_init(build).clone()
}

struct Bench {
    dir: TempDir,
    /// What openform finds out about the sandboxes. It differs from computer to
    /// computer, so a test that depends on it says it.
    sandbox: fn(Provider) -> Sandbox,
    keychain: Arc<dyn Keychain>,
}

/// Where Codex's sandbox works, and where it does not.
const SANDBOXED: fn(Provider) -> Sandbox = |provider| match provider {
    Provider::Codex => Sandbox::Maker,
    _ => Sandbox::None,
};
const OPEN: fn(Provider) -> Sandbox = |_| Sandbox::None;

impl Bench {
    fn new() -> Self {
        Self::with(Provider::sandbox)
    }

    fn with(sandbox: fn(Provider) -> Sandbox) -> Self {
        let this = Self {
            dir: TempDir::new().unwrap(),
            sandbox,
            keychain: Arc::new(Memory::default()),
        };
        // These tests are about the questions, so all of them are asked. What runs
        // without one has its own tests.
        this.ask_every_change();
        let fake = openform_fake_agent::build().unwrap();
        let bin = this.dir.path().join("bin");
        fs::create_dir(&bin).unwrap();
        for name in ["opencode", "codex", "rg"] {
            // A copy could still be open for writing when another test starts it.
            #[cfg(unix)]
            std::os::unix::fs::symlink(&fake, bin.join(name)).unwrap();
            #[cfg(windows)]
            fs::copy(&fake, bin.join(name).with_extension("exe")).unwrap();
        }
        this
    }

    fn ask_every_change(&self) {
        fs::create_dir_all(self.data().join("agents")).unwrap();
        fs::write(self.data().join("agents/ask-every-change"), "true").unwrap();
    }

    /// Where the crew keeps what it copies.
    fn copy(&self, project: &ProjectId, name: &str) -> PathBuf {
        let copies = self
            .data()
            .join("crew")
            .join(project.as_str())
            .join("copies");
        let copy = copies.join(name);
        fs::create_dir_all(&copy).unwrap();
        copy
    }

    fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    fn arm(&self) -> PathBuf {
        fs::canonicalize(self.dir.path()).unwrap().join("arm")
    }

    fn computer(&self) -> Computer {
        Computer {
            path: self.dir.path().join("bin").into(),
            home: self.dir.path().join("home"),
            supervisor: supervisor(),
            sandbox: self.sandbox,
            // Nothing of the computer that runs the test is to be found.
            usual: &[],
            keychain: opened(&self.keychain),
            tools: None,
            engines: brought,
            list: "http://127.0.0.1:1/list.json".into(),
        }
    }

    fn core(&self) -> Core {
        asks_at_start(Core::on(self.data(), Source::Test, self.computer()))
    }

    /// With the public list of agents at this address.
    fn core_with(&self, list: &str) -> Core {
        let computer = Computer {
            list: list.into(),
            ..self.computer()
        };
        asks_at_start(Core::on(self.data(), Source::Test, computer))
    }

    fn project(&self, core: &Core) -> ProjectId {
        let folder = self.arm().to_str().unwrap().to_owned();
        let command = if self.arm().exists() {
            Command::OpenProject { folder }
        } else {
            Command::CreateProject {
                folder,
                name: "Arm".into(),
            }
        };
        match ask(core, command) {
            Ok(Answer::Project(opened)) => opened.project.manifest.id.clone(),
            other => panic!("{other:?}"),
        }
    }
}

fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
    let command_id = CommandId::new();
    match core
        .handle(Request {
            command_id,
            command,
        })
        .result
    {
        CommandResult::Done { answer } => Ok(answer),
        CommandResult::Failed { error } => Err(error),
    }
}

fn start(core: &Core, project: &ProjectId, provider: &str) -> Result<SessionId, CommandError> {
    let command = Command::StartSession {
        continues: None,
        project_id: project.clone(),
        provider: provider.into(),
        model: None,
        run_id: None,
        agent_id: None,
    };
    ask(core, command).map(|answer| match answer {
        Answer::Session(session) => session,
        other => panic!("{other:?}"),
    })
}

fn resume(core: &Core, project: &ProjectId, session: &SessionId) -> Result<Answer, CommandError> {
    let (project_id, session_id) = (project.clone(), session.clone());
    ask(
        core,
        Command::ResumeSession {
            project_id,
            session_id,
        },
    )
}

fn send(project: &ProjectId, session: &SessionId, text: &str) -> Command {
    Command::Prompt {
        project_id: project.clone(),
        session_id: session.clone(),
        text: text.into(),
    }
}

fn stop(core: &Core, project: &ProjectId, session: &SessionId) -> Result<Answer, CommandError> {
    let (project_id, session_id) = (project.clone(), session.clone());
    ask(
        core,
        Command::Stop {
            project_id,
            session_id,
        },
    )
}

fn answer(
    core: &Core,
    asked: &ApprovalRequested,
    decision: Decision,
) -> Result<Answer, CommandError> {
    let approval_id = asked.approval_id.clone();
    ask(
        core,
        Command::Answer {
            approval_id,
            decision,
        },
    )
}

fn close(core: &Core, project: &ProjectId) {
    let project_id = project.clone();
    assert_eq!(
        ask(core, Command::CloseProject { project_id }),
        Ok(Answer::Done)
    );
}

/// All that a history says.
fn read(core: &Core, stream: StreamId) -> Vec<Body> {
    let (mut all, mut after) = (vec![], 0);
    loop {
        let stream = stream.clone();
        let Ok(Answer::Events(batch)) = ask(core, Command::ReadEvents { stream, after }) else {
            panic!("no events");
        };
        assert!(
            batch
                .events
                .iter()
                .all(|e| { e.context.session_id.is_none() || e.source == Source::Test })
        );
        all.extend(batch.events.iter().filter_map(|e| e.known().cloned()));
        match batch.events.last() {
            Some(last) if last.sequence < batch.head => after = last.sequence,
            _ => return all,
        }
    }
}

fn of(core: &Core, project: &ProjectId) -> Vec<Body> {
    let project_id = project.clone();
    read(core, StreamId::Project { project_id })
}

fn until<T>(core: &Core, project: &ProjectId, find: impl Fn(&[Body]) -> Option<T>) -> T {
    let begun = Instant::now();
    loop {
        let all = of(core, project);
        if let Some(found) = find(&all) {
            return found;
        }
        assert!(begun.elapsed() < PATIENCE, "{all:#?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The question that is open now.
fn question(core: &Core, project: &ProjectId) -> ApprovalRequested {
    until(core, project, |all| {
        let closed = |id: &ApprovalId| {
            let mut all = all.iter();
            all.any(|b| matches!(b, Body::ApprovalClosed(c) if c.approval_id == *id))
        };
        all.iter().find_map(|body| match body {
            Body::ApprovalRequested(asked) if !closed(&asked.approval_id) => Some(asked.clone()),
            _ => None,
        })
    })
}

fn outcomes(all: &[Body]) -> Vec<ApprovalOutcome> {
    let of = |body: &Body| match body {
        Body::ApprovalClosed(closed) => Some(closed.outcome),
        _ => None,
    };
    all.iter().filter_map(of).collect()
}

fn troubles(all: &[Body]) -> Vec<String> {
    let of = |body: &Body| match body {
        Body::ProblemReported(told) => Some(told.problem.message.clone()),
        _ => None,
    };
    all.iter().filter_map(of).collect()
}

fn count(all: &[Body], what: impl Fn(&Body) -> bool) -> usize {
    all.iter().filter(|body| what(body)).count()
}

fn ready(core: &Core, project: &ProjectId, times: usize) {
    until(core, project, |all| {
        (count(all, |b| matches!(b, Body::SessionReady(_))) >= times).then_some(())
    });
}

/// openform starts a connected agent unasked. Most tests here are about what the
/// gate's question does, so they have it asked, as long as every change is.
fn asks_at_start(core: Core) -> Core {
    core.agents.gate().ask_at_start(core.agents.every_change());
    core
}

#[test]
fn a_connected_agent_starts_without_a_question() {
    let bench = Bench::new();
    let core = Core::on(bench.data(), Source::Test, bench.computer());
    let project = bench.project(&core);
    start(&core, &project, "opencode").unwrap();
    ready(&core, &project, 1);
    assert!(open_question(&core).is_none());
}

/// Says yes to the start, and waits until the session is open.
fn allow_start(core: &Core, project: &ProjectId, times: usize) {
    let asked = question(core, project);
    assert_eq!(asked.asked_by, ApprovalAsker::Openform);
    answer(core, &asked, Decision::AllowOnce).unwrap();
    ready(core, project, times);
}

fn prompt(core: &Core, project: &ProjectId, session: &SessionId, text: &str) {
    let sent = ask(core, send(project, session, text));
    assert!(matches!(sent, Ok(Answer::Turn(_))), "{sent:?}");
}

/// How the last of so many turns ended.
fn end(core: &Core, project: &ProjectId, turns: usize) -> TurnEnded {
    until(core, project, |all| {
        let ends: Vec<_> = all
            .iter()
            .filter_map(|body| match body {
                Body::TurnEnded(end) => Some(end.clone()),
                _ => None,
            })
            .collect();
        (ends.len() >= turns)
            .then(|| ends.last().cloned())
            .flatten()
    })
}

#[test]
fn a_conversation_from_start_to_finish_and_after_a_restart() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    // The user sees what will run before it does.
    let asked = question(&core, &project);
    assert!(asked.title.contains("OpenCode"), "{asked:?}");
    let early = ask(&core, send(&project, &session, "fake:reply")).unwrap_err();
    assert!(early.message.contains("not ready"), "{early:?}");
    allow_start(&core, &project, 1);

    prompt(&core, &project, &session, "Note it down. fake:edit");
    let asked = question(&core, &project);
    assert_eq!(asked.asked_by, ApprovalAsker::Agent);
    assert!(!bench.arm().join("notes.txt").exists());
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
    assert!(bench.arm().join("notes.txt").exists());
    // It has its answer.
    let again = answer(&core, &asked, Decision::AllowOnce).unwrap_err();
    assert_eq!(again.code, ErrorCode::NotFound);

    prompt(&core, &project, &session, "fake:approve");
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::Refuse).unwrap();
    end(&core, &project, 2);
    assert!(!bench.arm().join("approved.txt").exists());

    prompt(&core, &project, &session, "fake:silence");
    stop(&core, &project, &session).unwrap();
    assert_eq!(end(&core, &project, 3).outcome, TurnOutcome::Stopped);

    core.close();
    let core = bench.core();
    assert_eq!(bench.project(&core), project);
    let all = of(&core, &project);
    use ApprovalOutcome::{Allowed, Refused};
    assert_eq!(outcomes(&all), [Allowed, Allowed, Refused]);
    assert_eq!(count(&all, |b| matches!(b, Body::TurnStarted(_))), 3);
    assert_eq!(troubles(&all), [] as [&str; 0]);
    // What is not of one project is in openform's own history, and all of it ended.
    let app = read(&core, StreamId::App);
    let opened = count(&app, |b| matches!(b, Body::ConnectionOpened(_)));
    let ended = count(&app, |b| matches!(b, Body::ConnectionClosed(_)));
    assert!(opened >= 1 && opened == ended, "{app:#?}");

    let closed = ask(&core, send(&project, &session, "fake:recall")).unwrap_err();
    assert!(closed.next_step.contains("Resume"), "{closed:?}");
    resume(&core, &project, &session).unwrap();
    // Twice does no harm.
    resume(&core, &project, &session).unwrap();
    allow_start(&core, &project, 2);
    prompt(&core, &project, &session, "fake:recall");
    end(&core, &project, 4);
    let said = of(&core, &project)
        .into_iter()
        .any(|body| matches!(body, Body::ReplyText(reply) if reply.text.contains("Note it down.")));
    assert!(said, "it forgot what was said before");
}

/// Codex keeps nothing of a session before its first turn, so there is nothing to go on
/// with when the project was closed first.
#[test]
fn a_session_that_nobody_used_begins_anew_and_is_kept_from_then_on() {
    for sandbox in [SANDBOXED, OPEN] {
        let bench = Bench::with(sandbox);
        let core = bench.core();
        let opened = |core: &Core, project: &ProjectId, times| {
            if sandbox(Provider::Codex) == Sandbox::None {
                allow_start(core, project, times);
            }
            ready(core, project, times);
        };
        let project = bench.project(&core);
        account(&bench, "plan");
        choose(&core, Provider::Codex, PLAN).unwrap();
        let session = start(&core, &project, "codex").unwrap();
        opened(&core, &project, 1);
        close(&core, &project);
        let project = bench.project(&core);
        resume(&core, &project, &session).unwrap();
        opened(&core, &project, 2);
        prompt(&core, &project, &session, "Make a macropad. fake:reply");
        assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
        close(&core, &project);

        let project = bench.project(&core);
        resume(&core, &project, &session).unwrap();
        opened(&core, &project, 3);
        prompt(&core, &project, &session, "fake:recall");
        end(&core, &project, 2);
        let all = of(&core, &project);
        let said =
            |b: &Body| matches!(b, Body::ReplyText(r) if r.text.contains("Make a macropad."));
        assert!(all.iter().any(said), "it forgot what was said before");
        let resumed: Vec<_> = all
            .iter()
            .filter_map(|b| match b {
                Body::SessionReady(ready) => Some(ready.resumed),
                _ => None,
            })
            .collect();
        assert_eq!(resumed, [false, false, true]);
    }
}

/// Takes away what the fake agent kept of the session, which is where it keeps it by
/// default.
fn lose(bench: &Bench, session: &SessionId) {
    let note = bench
        .data()
        .join("agents")
        .join("sessions")
        .join(format!("{}.json", session.as_str()));
    let note: serde_json::Value = serde_json::from_slice(&fs::read(note).unwrap()).unwrap();
    let name = note["name"].as_str().unwrap();
    let state = std::env::temp_dir().join("openform-fake-agent");
    fs::remove_file(state.join(format!("{name}.json"))).unwrap();
}

/// The program loses the chat, as S saw with Codex. openform hands it over.
#[test]
fn a_session_that_the_program_forgot_goes_on_with_what_was_said() {
    for provider in ["opencode", "codex"] {
        let bench = Bench::with(SANDBOXED);
        let core = bench.core();
        let project = bench.project(&core);
        account(&bench, "plan");
        if provider == "codex" {
            choose(&core, Provider::Codex, PLAN).unwrap();
        }
        let opened = |core: &Core, project: &ProjectId, times| {
            if provider == "opencode" {
                allow_start(core, project, times);
            }
            ready(core, project, times);
        };
        let session = start(&core, &project, provider).unwrap();
        opened(&core, &project, 1);
        prompt(&core, &project, &session, "Make a macropad.");
        end(&core, &project, 1);
        close(&core, &project);
        lose(&bench, &session);

        let project = bench.project(&core);
        resume(&core, &project, &session).unwrap();
        opened(&core, &project, 2);
        let given = of(&core, &project).into_iter().rev().find_map(|b| match b {
            Body::SessionReady(ready) => Some((ready.resumed, ready.given_earlier)),
            _ => None,
        });
        assert_eq!(given, Some((false, true)));
        // The fake agent says back what it was told.
        prompt(&core, &project, &session, "fake:recall");
        end(&core, &project, 2);
        let replies = |core: &Core| {
            let all = of(core, &project).into_iter();
            all.filter_map(|b| match b {
                Body::ReplyText(reply) => Some(reply.text),
                _ => None,
            })
            .collect::<Vec<_>>()
        };
        let told = replies(&core).pop().unwrap();
        assert!(told.contains("> Make a macropad."), "{provider}: {told}");
        assert!(told.contains("It is history"), "{provider}: {told}");
        // What the user typed is what the history keeps.
        let asked = of(&core, &project).into_iter().filter_map(|b| match b {
            Body::TurnStarted(started) => Some(started.prompt),
            _ => None,
        });
        let asked: Vec<_> = asked.collect();
        assert_eq!(asked.last().map(String::as_str), Some("fake:recall"));

        // Once, and the new name is kept: the next time it just goes on.
        close(&core, &project);
        let project = bench.project(&core);
        resume(&core, &project, &session).unwrap();
        opened(&core, &project, 3);
        let resumed = of(&core, &project).into_iter().rev().find_map(|b| match b {
            Body::SessionReady(ready) => Some(ready.resumed),
            _ => None,
        });
        assert_eq!(resumed, Some(true), "{provider}");
    }
}

#[test]
fn after_a_no_nothing_runs_and_the_user_can_change_their_mind() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::Refuse).unwrap();
    let told = until(&core, &project, |all| troubles(all).pop());
    assert!(told.contains("you said no"), "{told}");
    let error = ask(&core, send(&project, &session, "fake:reply")).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotFound);
    assert!(
        !of(&core, &project)
            .iter()
            .any(|b| matches!(b, Body::TurnStarted(_)))
    );

    resume(&core, &project, &session).unwrap();
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:reply");
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
}

#[test]
fn agents_end_with_their_project_and_with_openform() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:running_command");
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    let begun = Instant::now();
    while !bench.arm().join("begun.txt").exists() {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    // One more waits to be allowed.
    start(&core, &project, "opencode").unwrap();
    question(&core, &project);
    close(&core, &project);
    assert!(notes(&bench).is_empty(), "something still runs");

    bench.project(&core);
    let all = of(&core, &project);
    use ApprovalOutcome::{Allowed, Withdrawn};
    assert_eq!(outcomes(&all), [Allowed, Allowed, Withdrawn]);
    // The end was seen, not made up at the next start, and it is no trouble.
    let end = end(&core, &project, 1);
    assert_eq!(
        (end.outcome, end.interrupted),
        (TurnOutcome::Stopped, false)
    );
    assert_eq!(troubles(&all), [] as [&str; 0]);

    // Dropping it without a word is the same.
    start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 2);
    start(&core, &project, "opencode").unwrap();
    question(&core, &project);
    drop(core);
    assert!(notes(&bench).is_empty(), "something still runs");
    let core = bench.core();
    bench.project(&core);
    let all = of(&core, &project);
    let asked = count(&all, |b| matches!(b, Body::ApprovalRequested(_)));
    let closed = |b: &Body| matches!(b, Body::ApprovalClosed(c) if !c.interrupted);
    assert_eq!(count(&all, closed), asked);
}

/// What the supervisors look after. Windows has none.
fn notes(bench: &Bench) -> Vec<PathBuf> {
    let notes = fs::read_dir(bench.data().join("running"));
    let notes = notes.into_iter().flatten().map(|note| note.unwrap().path());
    notes
        .filter(|path| path.extension().is_some_and(|e| e == "run"))
        .collect()
}

/// Several projects are open at once. Each has its own agents, questions and history.
#[test]
fn work_in_one_project_goes_on_while_another_is_opened_and_closed() {
    let bench = Bench::new();
    let core = bench.core();
    let arm = bench.project(&core);
    let working = start(&core, &arm, "opencode").unwrap();
    allow_start(&core, &arm, 1);
    prompt(&core, &arm, &working, "Note it down. fake:edit");
    let asked = question(&core, &arm);

    let folder = bench.dir.path().join("lamp").to_str().unwrap().to_owned();
    let name = "Lamp".into();
    let made = ask(&core, Command::CreateProject { folder, name });
    let Ok(Answer::Project(made)) = made else {
        panic!("{made:?}");
    };
    let lamp = made.project.manifest.id.clone();
    let other = start(&core, &lamp, "opencode").unwrap();
    allow_start(&core, &lamp, 1);
    prompt(&core, &lamp, &other, "Hello");
    end(&core, &lamp, 1);
    // Nothing of one is in the other.
    ask(&core, send(&lamp, &working, "Mine?")).unwrap_err();
    let edits = |project| {
        let changed =
            |b: &Body| matches!(b, Body::ApprovalRequested(a) if a.title != "Start OpenCode");
        count(&of(&core, project), changed)
    };
    assert_eq!((edits(&arm), edits(&lamp)), (1, 0));
    close(&core, &lamp);
    assert!(core.agents.is_live(&arm) && !core.agents.is_live(&lamp));
    // The question from before is there still, and the agent goes on.
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    end(&core, &arm, 1);
    assert!(bench.arm().join("notes.txt").exists());
}

#[test]
fn the_same_prompt_is_never_sent_twice() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    let request = Request {
        command_id: CommandId::new(),
        command: send(&project, &session, "fake:reply"),
    };
    let first = core.handle(request.clone());
    assert!(
        matches!(first.result, CommandResult::Done { .. }),
        "{first:?}"
    );
    end(&core, &project, 1);
    core.close();
    // Its reply was lost with the window, and the screen asks once more.
    let core = bench.core();
    bench.project(&core);
    resume(&core, &project, &session).unwrap();
    allow_start(&core, &project, 2);
    assert_eq!(core.handle(request), first);
    let turns = count(&of(&core, &project), |b| matches!(b, Body::TurnStarted(_)));
    assert_eq!(turns, 1);
}

#[test]
fn a_session_starts_once_for_one_command_also_after_a_restart() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let request = Request {
        command_id: CommandId::new(),
        command: Command::StartSession {
            continues: None,
            project_id: project.clone(),
            provider: "opencode".into(),
            model: None,
            run_id: None,
            agent_id: None,
        },
    };
    let first = core.handle(request.clone());
    assert!(
        matches!(first.result, CommandResult::Done { .. }),
        "{first:?}"
    );
    allow_start(&core, &project, 1);
    assert_eq!(core.handle(request.clone()), first);
    core.close();
    let core = bench.core();
    bench.project(&core);
    assert_eq!(core.handle(request), first);
    let asks = |b: &Body| matches!(b, Body::ApprovalRequested(_));
    assert_eq!(count(&of(&core, &project), asks), 1);
    assert!(notes(&bench).is_empty(), "a program was started");
}

#[test]
fn a_session_belongs_to_its_project_and_this_computer() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    let other = ask(
        &core,
        Command::CreateProject {
            folder: bench.dir.path().join("other").to_str().unwrap().into(),
            name: "Other".into(),
        },
    );
    let Ok(Answer::Project(other)) = other else {
        panic!("{other:?}")
    };
    let other = other.project.manifest.id;
    let error = ask(&core, send(&other, &session, "fake:reply")).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotFound);
    prompt(&core, &project, &session, "fake:silence");
    // It has nothing to stop there, and leaves this one alone.
    stop(&core, &other, &session).unwrap();
    let turns = of(&core, &project);
    assert!(!turns.iter().any(|b| matches!(b, Body::TurnEnded(_))));
    close(&core, &project);
    assert_eq!(
        resume(&core, &other, &session).unwrap_err().code,
        ErrorCode::NotFound
    );

    bench.project(&core);
    fs::remove_dir_all(bench.data().join("agents/sessions")).unwrap();
    let error = resume(&core, &project, &session).unwrap_err();
    assert!(error.next_step.contains("new session"), "{error:?}");
}

#[test]
fn no_agent_starts_without_a_history_or_where_nothing_may_change() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    // The other window has it, so this one only reads.
    let second = bench.core();
    assert_eq!(bench.project(&second), project);
    let error = start(&second, &project, "opencode").unwrap_err();
    assert_eq!(error.code, ErrorCode::ReadOnly);
    close(&core, &project);
    assert_eq!(
        start(&core, &project, "opencode").unwrap_err().code,
        ErrorCode::NotFound
    );
}

#[test]
fn a_program_that_is_not_there_is_named() {
    let bench = Bench::new();
    fs::remove_dir_all(bench.dir.path().join("bin")).unwrap();
    let core = bench.core();
    let project = bench.project(&core);
    let error = start(&core, &project, "opencode").unwrap_err();
    assert!(error.message.contains("OpenCode"), "{error:?}");
    assert_eq!(error.code, ErrorCode::NotFound);
    let error = start(&core, &project, "nobody").unwrap_err();
    assert_eq!(error.code, ErrorCode::NotSupported);
    assert_eq!(of(&core, &project), []);
}

#[test]
fn a_copy_that_gets_its_own_id_has_no_agents() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    let project_id = project.clone();
    ask(&core, Command::MakeIndependent { project_id }).unwrap();
    assert!(notes(&bench).is_empty(), "something still runs");
    assert_eq!(stop(&core, &project, &session), Ok(Answer::Done));
}

#[test]
fn a_question_of_no_project_is_answered_in_the_same_way() {
    let bench = Bench::new();
    let core = bench.core();
    let folder = bench.dir.path().to_owned();
    let open = || {
        read(&core, StreamId::App)
            .into_iter()
            .find_map(|body| match body {
                Body::ApprovalRequested(asked) => Some(asked),
                _ => None,
            })
    };
    let permit = std::thread::scope(|scope| {
        let asks = scope.spawn(|| {
            let wanted = Wanted::write("Keep an engine", &[&folder]);
            core.gate().ask(&Context::default(), wanted)
        });
        let begun = Instant::now();
        let asked = loop {
            if let Some(asked) = open() {
                break asked;
            }
            assert!(begun.elapsed() < PATIENCE);
            std::thread::sleep(Duration::from_millis(10));
        };
        answer(&core, &asked, Decision::AllowOnce).unwrap();
        asks.join().unwrap()
    });
    assert_eq!(permit.unwrap().folders().len(), 1);
    assert_eq!(
        outcomes(&read(&core, StreamId::App)),
        [ApprovalOutcome::Allowed]
    );
}

#[test]
fn a_project_that_may_no_longer_change_has_no_agents() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    // Something that a newer openform wrote, and that this one would lose.
    let manifest = bench.arm().join("openform.json");
    let text = fs::read_to_string(&manifest).unwrap();
    fs::write(&manifest, text.replacen('{', "{ \"newer\": 1,", 1)).unwrap();
    bench.project(&core);
    let error = ask(&core, send(&project, &session, "fake:reply")).unwrap_err();
    assert_eq!(error.code, ErrorCode::ReadOnly);
    assert!(notes(&bench).is_empty(), "something still runs");
    // Opened again as it was, it goes on.
    fs::write(&manifest, text).unwrap();
    bench.project(&core);
    resume(&core, &project, &session).unwrap();
    allow_start(&core, &project, 2);
}

fn chosen(file: &Path, all: &[(Provider, bool, Option<Pays>, bool)]) {
    let all: BTreeMap<_, _> = all
        .iter()
        .map(|&(provider, on, pays, crew_on_plan)| {
            (
                provider.name(),
                ConnectionChoice {
                    on,
                    pays,
                    accepts_plan_risk: false,
                    crew_on_plan,
                },
            )
        })
        .collect();
    fs::write(file, serde_json::to_vec(&all).unwrap()).unwrap();
}

#[test]
fn only_what_the_user_chose_is_used() {
    let dir = TempDir::new().unwrap();
    let file = dir.path().join("choices.json");
    use Provider::{Codex, Gemini, Grok, OpenCode};
    let no = |provider, crew| access(&file, provider, crew).unwrap_err();
    // Nobody chose anything yet. Who pays is never guessed.
    assert_eq!(access(&file, OpenCode, false), Ok(Access::AsSetUp));
    assert!(no(Codex, false).message.contains("plan or a key"));
    assert!(no(Grok, false).message.contains("turned off"));

    let (plan, key) = (Some(Pays::Plan), Some(Pays::Key));
    chosen(
        &file,
        &[
            (OpenCode, false, None, false),
            (Codex, true, plan, false),
            (Gemini, true, plan, false),
            (Grok, true, key, false),
        ],
    );
    assert!(no(OpenCode, false).message.contains("turned off"));
    assert_eq!(access(&file, Codex, true), Ok(Access::Account));
    assert_eq!(access(&file, Grok, true), Ok(Access::Key));
    assert_eq!(access(&file, Gemini, false), Ok(Access::Account));
    assert!(no(Gemini, true).message.contains("banned"));
    chosen(&file, &[(Gemini, true, plan, true)]);
    assert_eq!(access(&file, Gemini, true), Ok(Access::Account));
    chosen(&file, &[(Gemini, true, key, false)]);
    assert_eq!(access(&file, Gemini, true), Ok(Access::Key));

    fs::write(&file, "{ half").unwrap();
    assert_eq!(no(OpenCode, false).code, ErrorCode::Damaged);
}

#[test]
fn a_crew_is_held_to_what_the_user_allowed() {
    let bench = Bench::new();
    let core = bench.core();
    let project_id = bench.project(&core);
    fs::create_dir_all(bench.data().join("agents")).unwrap();
    let choices = bench.data().join("agents/choices.json");
    chosen(
        &choices,
        &[(Provider::Gemini, true, Some(Pays::Plan), false)],
    );
    let start = |run_id| {
        let command = Command::StartSession {
            continues: None,
            project_id: project_id.clone(),
            provider: Provider::Gemini.name().into(),
            model: None,
            run_id,
            agent_id: None,
        };
        ask(&core, command).unwrap_err().code
    };
    assert_eq!(start(Some(RunId::new())), ErrorCode::NotAllowed);
    // By hand it goes further, and there is no such program yet.
    assert_eq!(start(None), ErrorCode::NotFound);
}

#[test]
fn a_session_is_not_paid_for_in_another_way_than_it_was_started() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    close(&core, &project);
    bench.project(&core);
    let note = bench
        .data()
        .join(format!("agents/sessions/{}.json", session.as_str()));
    let text = fs::read_to_string(&note).unwrap();
    fs::write(&note, text.replace("as_set_up", "plan")).unwrap();
    let error = resume(&core, &project, &session).unwrap_err();
    assert!(error.message.contains("who pays"), "{error:?}");
}

fn connections(core: &Core) -> Vec<ConnectionSetup> {
    match ask(core, Command::ReadConnections) {
        Ok(Answer::Connections(all)) => all,
        other => panic!("{other:?}"),
    }
}

fn connection(core: &Core, provider: Provider) -> ConnectionSetup {
    let mut all = connections(core).into_iter();
    all.find(|c| c.provider == provider.name()).unwrap()
}

fn choose(
    core: &Core,
    provider: Provider,
    (on, pays, crew_on_plan): (bool, Option<Pays>, bool),
) -> Result<Answer, CommandError> {
    let choice = ConnectionChoice {
        on,
        pays,
        accepts_plan_risk: false,
        crew_on_plan,
    };
    let provider = provider.name().into();
    ask(core, Command::ChooseConnection { provider, choice })
}

fn check(core: &Core, provider: Provider, ask_ai: bool) -> Result<Answer, CommandError> {
    let provider = provider.name().into();
    ask(core, Command::CheckConnection { provider, ask_ai })
}

fn sign_in(core: &Core, provider: Provider) -> Result<Answer, CommandError> {
    let provider = provider.name().into();
    ask(core, Command::SignIn { provider })
}

/// Answers whatever openform asks, until nothing goes on with it.
fn done(core: &Core, provider: Provider, decision: Decision) -> ConnectionSetup {
    let begun = Instant::now();
    loop {
        let now = connection(core, provider);
        if now.busy.is_none() {
            return now;
        }
        if let Some(asked) = open_question(core) {
            // It can have been taken back just now.
            let _ = answer(core, &asked, decision);
        }
        assert!(begun.elapsed() < PATIENCE, "{now:?}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// One in openform's own history.
fn open_question(core: &Core) -> Option<ApprovalRequested> {
    let all = read(core, StreamId::App);
    let closed = |id: &ApprovalId| {
        let mut all = all.iter();
        all.any(|b| matches!(b, Body::ApprovalClosed(c) if c.approval_id == *id))
    };
    all.iter().find_map(|body| match body {
        Body::ApprovalRequested(asked) if !closed(&asked.approval_id) => Some(asked.clone()),
        _ => None,
    })
}

fn asked_now(core: &Core) -> ApprovalRequested {
    let begun = Instant::now();
    loop {
        if let Some(asked) = open_question(core) {
            return asked;
        }
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// What the fake Codex says of its account. See its `login`.
fn account(bench: &Bench, says: &str) {
    let name = if cfg!(windows) {
        "codex.exe.account"
    } else {
        "codex.account"
    };
    fs::write(bench.dir.path().join("bin").join(name), says).unwrap();
}

const PLAN: (bool, Option<Pays>, bool) = (true, Some(Pays::Plan), false);

#[test]
fn the_screen_is_told_what_is_there_and_nothing_starts() {
    let bench = Bench::new();
    let core = bench.core();
    let states: Vec<_> = connections(&core)
        .iter()
        .map(|c| (c.title.clone(), c.state, c.choice.on))
        .collect();
    use ConnectionState::{NotChecked, NotInstalled, Off};
    let gemini = "Gemini (Antigravity)";
    let expected = [
        ("Codex", NotChecked, true),
        ("Claude Code", NotInstalled, true),
        ("OpenCode", NotChecked, true),
        (gemini, NotInstalled, true),
        ("Grok Build", NotInstalled, false),
    ];
    assert_eq!(states, expected.map(|(n, s, on)| (n.to_owned(), s, on)));
    // Whoever may not have read the terms, and what a crew risks, is said.
    let grok = connection(&core, Provider::Grok);
    assert_eq!(grok.facts.terms_read, None);
    // An agent that openform has no question about starts at once.
    let told = |c: ConnectionSetup| c.facts.at_start.contains("puts your goals back");
    assert!(connections(&core).into_iter().all(told));
    let warned = connections(&core)
        .into_iter()
        .filter(|c| c.facts.crew_warning.is_some());
    let warned: Vec<_> = warned.map(|c| c.title).collect();
    assert_eq!(warned, ["Claude Code", gemini]);
    assert_eq!(read(&core, StreamId::App), []);

    choose(&core, Provider::OpenCode, (false, None, false)).unwrap();
    assert_eq!(connection(&core, Provider::OpenCode).state, Off);
    let error = check(&core, Provider::OpenCode, false).unwrap_err();
    assert!(error.message.contains("turned off"), "{error:?}");
    fs::remove_dir_all(bench.dir.path().join("bin")).unwrap();
    let codex = connection(&core, Provider::Codex);
    assert_eq!(codex.state, NotInstalled);
    assert!(codex.says.unwrap().contains("did not find Codex"));
}

#[test]
fn openforms_own_codex_is_offered_used_and_kept_while_it_runs() {
    let bench = Bench::with(SANDBOXED);
    let exe =
        |folder: &Path, name: &str| folder.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    let fake = exe(&bench.dir.path().join("bin"), "codex");
    let brought = exe(&bench.data().join("engines/brought"), "codex");
    fs::create_dir_all(brought.parent().unwrap()).unwrap();
    fs::copy(&fake, &brought).unwrap();
    fs::write(format!("{}.account", brought.display()), "plan").unwrap();
    let core = bench.core();
    // A computer that has its own keeps it, and its terminal knows it by name.
    let codex = connection(&core, Provider::Codex);
    assert!(codex.gets.is_empty());
    assert!(codex.facts.sign_in.contains("run `codex login`"));

    fs::remove_dir_all(bench.dir.path().join("bin")).unwrap();
    let gets = |provider| connection(&core, provider).gets;
    assert_eq!(gets(Provider::OpenCode), ["opencode", "ripgrep"]);
    // Neither Anthropic's program nor one that cannot be started.
    assert!(gets(Provider::Claude).is_empty() && gets(Provider::Grok).is_empty());
    let codex = connection(&core, Provider::Codex);
    assert_eq!(codex.state, ConnectionState::NotChecked);
    assert!(codex.gets.is_empty());
    let shown: PathBuf = brought.components().collect();
    let whole = format!("\"{}\" login --with-api-key`", shown.display());
    assert!(codex.facts.sign_in.contains(&whole), "{:?}", codex.facts);
    assert!(!codex.facts.sign_in.contains("`codex "));

    let project = bench.project(&core);
    choose(&core, Provider::Codex, PLAN).unwrap();
    let session = start(&core, &project, "codex").unwrap();
    ready(&core, &project, 1);
    prompt(&core, &project, &session, "fake:reply");
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
    let remove = |engine: &str| {
        let engine_id = engine.into();
        ask(&core, Command::RemoveEngine { engine_id })
    };
    let error = remove("codex").unwrap_err();
    assert!(error.message.contains("Codex is open"), "{error:?}");
    remove("opencode").unwrap();
    close(&core, &project);
    // Signing in and a check run it without a session.
    sign_in(&core, Provider::Codex).unwrap();
    let begun = Instant::now();
    while open_question(&core).is_none() {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    let everything = ask(&core, Command::RemoveEverything);
    for refused in [remove("codex"), everything] {
        let error = refused.unwrap_err();
        assert!(error.message.contains("Codex is open"), "{error:?}");
    }
    done(&core, Provider::Codex, Decision::Refuse);
    remove("codex").unwrap();
}

/// As on a computer without any AI program: one press for each, and then each says
/// itself whether somebody is signed in. The user's folder is empty, so nobody is.
#[test]
#[ignore = "downloads about 250 MB from npmjs.org and github.com"]
fn the_real_codex_and_opencode_are_fetched_and_answer() {
    let dir = TempDir::new().unwrap();
    let computer = Computer {
        path: dir.path().join("bin").into(),
        home: dir.path().join("home"),
        supervisor: supervisor(),
        sandbox: Provider::sandbox,
        usual: &[],
        keychain: opened(&(Arc::new(Memory::default()) as Arc<dyn Keychain>)),
        tools: None,
        engines: crate::engines::for_agents,
        list: String::new(),
    };
    let core = Core::on(dir.path().join("data"), Source::Test, computer);
    for (provider, choice, expected) in [
        (Provider::Codex, PLAN, ConnectionState::SignedOut),
        (
            Provider::OpenCode,
            (true, None, false),
            ConnectionState::Ready,
        ),
    ] {
        for engine_id in connection(&core, provider).gets {
            ask(&core, Command::InstallEngine { engine_id }).unwrap();
        }
        let limit = Instant::now() + Duration::from_secs(600);
        while !connection(&core, provider).gets.is_empty() {
            assert!(Instant::now() < limit, "{:?}", core.engines.list());
            std::thread::sleep(Duration::from_millis(200));
        }
        choose(&core, provider, choice).unwrap();
        check(&core, provider, false).unwrap();
        let found = done(&core, provider, Decision::AllowOnce);
        assert_eq!(found.state, expected, "{found:?}");
        assert!(found.check.unwrap().tested);
    }
}

#[test]
fn a_connected_program_is_looked_at_again_after_a_restart() {
    let bench = Bench::new();
    let core = bench.core();
    check(&core, Provider::OpenCode, false).unwrap();
    let found = done(&core, Provider::OpenCode, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::Ready, "{found:?}");
    core.close();
    drop(core);

    // As openform is unless the user asked to be asked at every start.
    fs::remove_file(bench.data().join("agents/ask-every-change")).unwrap();
    let core = bench.core();
    // The first reading shows it as connected, and begins the look by itself.
    let now = connection(&core, Provider::OpenCode);
    assert!(now.connected, "{now:?}");
    let limit = Instant::now() + Duration::from_secs(60);
    while connection(&core, Provider::OpenCode).state != ConnectionState::Ready {
        assert!(Instant::now() < limit);
        std::thread::sleep(Duration::from_millis(50));
    }
    // One that was never connected is left alone.
    let codex = connection(&core, Provider::Codex);
    assert_eq!(
        (codex.busy, codex.check.is_none()),
        (None, true),
        "{codex:?}"
    );
}

#[test]
fn a_check_says_what_it_found_and_when() {
    let bench = Bench::new();
    let core = bench.core();
    let before = jiff::Timestamp::now();
    assert_eq!(check(&core, Provider::OpenCode, false), Ok(Answer::Done));
    let now = connection(&core, Provider::OpenCode);
    assert_eq!(now.busy, Some(ConnectionWork::Checking));
    assert_ne!(now.state, ConnectionState::Ready);
    let busy = check(&core, Provider::OpenCode, true).unwrap_err();
    assert!(busy.message.contains("busy"), "{busy:?}");
    let found = done(&core, Provider::OpenCode, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::Ready, "{found:?}");
    let first = found.check.unwrap();
    assert!(first.at >= before && first.at <= jiff::Timestamp::now());
    // The fake is not the version that was tested, and nobody asked its AI.
    assert!(!first.tested && first.version.is_some());
    assert_eq!(first.reply, None);

    check(&core, Provider::OpenCode, true).unwrap();
    // What was true before is not shown while openform looks again.
    let now = connection(&core, Provider::OpenCode);
    assert!(now.busy.is_none() || now.check.is_none(), "{now:?}");
    let found = done(&core, Provider::OpenCode, Decision::AllowOnce);
    assert!(found.check.unwrap().reply.is_some());
    // The beginning and the end of both. The last is told just after it can be read.
    let of_it = |b: &Body| matches!(b, Body::ConnectionChanged(c) if c.provider == "opencode");
    let begun = Instant::now();
    while count(&read(&core, StreamId::App), of_it) < 4 {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }

    check(&core, Provider::OpenCode, false).unwrap();
    let refused = done(&core, Provider::OpenCode, Decision::Refuse);
    assert_eq!(refused.state, ConnectionState::Broken);
    assert!(refused.says.unwrap().contains("you said no"));
    assert!(notes(&bench).is_empty(), "something still runs");

    // Nobody knows whether it is still true tomorrow.
    check(&core, Provider::OpenCode, false).unwrap();
    done(&core, Provider::OpenCode, Decision::AllowOnce);
    core.close();
    let after = connection(&bench.core(), Provider::OpenCode);
    assert_eq!(
        (after.state, after.check),
        (ConnectionState::NotChecked, None)
    );
}

#[test]
fn a_choice_is_kept_and_ends_what_it_no_longer_allows() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    account(&bench, "plan");
    choose(&core, Provider::Codex, PLAN).unwrap();
    check(&core, Provider::Codex, false).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::Ready, "{found:?}");

    // The same choice once more, or one of another program, ends nothing.
    choose(&core, Provider::OpenCode, (true, None, false)).unwrap();
    assert_eq!(
        connection(&core, Provider::Codex).state,
        ConnectionState::Ready
    );
    prompt(&core, &project, &session, "fake:silence");
    choose(&core, Provider::OpenCode, (false, None, false)).unwrap();
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Stopped);
    let error = resume(&core, &project, &session).unwrap_err();
    assert!(error.message.contains("turned off"), "{error:?}");

    // What was found was for the choice before.
    choose(&core, Provider::Codex, (true, None, true)).unwrap();
    let codex = connection(&core, Provider::Codex);
    assert_eq!(codex.state, ConnectionState::NotChecked);
    // A yes to a risk that nobody was told of is none.
    assert!(!codex.choice.crew_on_plan);
    let gemini = (true, Some(Pays::Plan), true);
    choose(&core, Provider::Gemini, gemini).unwrap();
    core.close();
    let core = bench.core();
    assert!(!connection(&core, Provider::OpenCode).choice.on);
    let gemini = connection(&core, Provider::Gemini).choice;
    assert!(gemini.crew_on_plan && gemini.pays == Some(Pays::Plan));
}

#[test]
fn a_choice_that_cannot_be_kept_changes_nothing() {
    let bench = Bench::new();
    let core = bench.core();
    let key = (true, Some(Pays::Key), false);
    let error = choose(&core, Provider::Gemini, key).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotSupported);
    let error = choose(&core, Provider::OpenCode, PLAN).unwrap_err();
    assert_eq!(error.code, ErrorCode::Invalid);
    let file = bench.data().join("agents/choices.json");
    assert!(!file.exists());

    // What cannot be read is not written over, because it says who pays.
    choose(&core, Provider::Codex, PLAN).unwrap();
    fs::write(&file, "{ half").unwrap();
    let error = choose(&core, Provider::Codex, PLAN).unwrap_err();
    assert_eq!(error.code, ErrorCode::Damaged);
    let error = ask(&core, Command::ReadConnections).unwrap_err();
    assert_eq!(error.code, ErrorCode::Damaged);
    assert_eq!(fs::read_to_string(&file).unwrap(), "{ half");
}

#[test]
fn signing_in_asks_first_and_checks_afterwards() {
    let bench = Bench::new();
    let core = bench.core();
    account(&bench, "signed-out");
    // Who pays comes first.
    let error = sign_in(&core, Provider::Codex).unwrap_err();
    assert!(error.message.contains("plan or a key"), "{error:?}");
    choose(&core, Provider::Codex, PLAN).unwrap();
    check(&core, Provider::Codex, false).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::SignedOut, "{found:?}");

    sign_in(&core, Provider::Codex).unwrap();
    assert_eq!(
        connection(&core, Provider::Codex).busy,
        Some(ConnectionWork::SigningIn)
    );
    let asked = asked_now(&core);
    assert_eq!(asked.title, "Sign in to Codex");
    answer(&core, &asked, Decision::Refuse).unwrap();
    let found = done(&core, Provider::Codex, Decision::Refuse);
    assert_eq!(found.state, ConnectionState::NotChecked);
    assert!(found.says.unwrap().contains("you said no"));

    sign_in(&core, Provider::Codex).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::Ready, "{found:?}");
    assert_eq!(found.check.unwrap().account, AccountStatus::SignedIn);

    // A key in its place would be paid for in another way.
    account(&bench, "key");
    check(&core, Provider::Codex, false).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::SignedOut, "{found:?}");
    choose(&core, Provider::Codex, (true, Some(Pays::Key), false)).unwrap();
    let error = sign_in(&core, Provider::Codex).unwrap_err();
    assert!(error.message.contains("chose a key"), "{error:?}");
    check(&core, Provider::Codex, false).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    assert_eq!(found.state, ConnectionState::Ready, "{found:?}");

    choose(&core, Provider::Codex, PLAN).unwrap();
    account(&bench, "fails");
    sign_in(&core, Provider::Codex).unwrap();
    let found = done(&core, Provider::Codex, Decision::AllowOnce);
    let says = found.says.unwrap();
    assert!(says.contains("did not finish"), "{says}");
    // What the program said can hold a link that signs in.
    assert!(!says.contains("secret-link"), "{says}");
    let all = format!("{:?}", read(&core, StreamId::App));
    assert!(!all.contains("secret-link"));
}

#[test]
fn a_sign_in_starts_only_the_program_that_the_user_read_about() {
    let bench = Bench::new();
    let codex = format!("codex{}", std::env::consts::EXE_SUFFIX);
    let codex = bench.dir.path().join("bin").join(codex);
    let mut contents = fs::read(&codex).unwrap();
    fs::remove_file(&codex).unwrap();
    let write = |contents: &[u8]| {
        fs::write(&codex, contents).unwrap();
        #[cfg(unix)]
        fs::set_permissions(&codex, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    };
    write(&contents);
    let core = bench.core();
    choose(&core, Provider::Codex, PLAN).unwrap();
    sign_in(&core, Provider::Codex).unwrap();
    let asked = asked_now(&core);
    contents.push(0);
    write(&contents);
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    let says = done(&core, Provider::Codex, Decision::Refuse).says.unwrap();
    assert!(says.contains("changed after you allowed it"), "{says}");
}

#[test]
fn a_sign_in_that_nobody_finishes_ends() {
    let bench = Bench::new();
    let core = bench.core();
    account(&bench, "waits");
    choose(&core, Provider::Codex, PLAN).unwrap();
    let begin = || {
        sign_in(&core, Provider::Codex).unwrap();
        answer(&core, &asked_now(&core), Decision::AllowOnce).unwrap();
        let begun = Instant::now();
        while cfg!(unix) && notes(&bench).is_empty() {
            assert!(begun.elapsed() < PATIENCE);
            std::thread::sleep(Duration::from_millis(10));
        }
    };
    begin();
    // A new try takes the place of the old one, also while it waits for an answer.
    sign_in(&core, Provider::Codex).unwrap();
    assert!(notes(&bench).is_empty(), "the first still runs");
    let old = asked_now(&core);
    sign_in(&core, Provider::Codex).unwrap();
    let late = answer(&core, &old, Decision::AllowOnce).unwrap_err();
    assert_eq!(late.code, ErrorCode::NotFound);
    choose(&core, Provider::Codex, (false, None, false)).unwrap();
    assert_eq!(open_question(&core), None);
    let codex = connection(&core, Provider::Codex);
    assert_eq!((codex.state, codex.busy), (ConnectionState::Off, None));

    choose(&core, Provider::Codex, PLAN).unwrap();
    begin();
    // Closing openform ends it, and a check that waits for an answer.
    check(&core, Provider::OpenCode, false).unwrap();
    asked_now(&core);
    let begun = Instant::now();
    core.close();
    assert!(begun.elapsed() < Duration::from_secs(20));
    assert!(notes(&bench).is_empty(), "something still runs");
    assert!(check(&core, Provider::OpenCode, false).is_err());
}

#[test]
fn openform_signs_out_only_what_it_keeps() {
    let bench = Bench::new();
    let core = bench.core();
    let out = |provider: Provider| {
        let provider = provider.name().into();
        ask(&core, Command::SignOut { provider })
    };
    let own = |provider: Provider| bench.data().join("agents").join(provider.name());
    for provider in [Provider::Codex, Provider::Grok, Provider::Gemini] {
        fs::create_dir_all(own(provider)).unwrap();
        fs::write(own(provider).join("sign-in"), "").unwrap();
    }
    let error = out(Provider::Codex).unwrap_err();
    assert!(error.next_step.contains("codex logout"), "{error:?}");
    assert!(own(Provider::Codex).exists());
    assert_eq!(out(Provider::Grok), Ok(Answer::Done));
    assert!(!own(Provider::Grok).exists());
    assert!(own(Provider::Gemini).exists());
    // Nothing to remove is fine as well.
    assert_eq!(out(Provider::Grok), Ok(Answer::Done));
    let error = sign_in(&core, Provider::OpenCode).unwrap_err();
    assert!(error.next_step.contains("opencode auth login"), "{error:?}");
}

#[test]
fn a_check_of_a_program_that_hangs_can_be_ended() {
    let bench = Bench::new();
    let core = bench.core();
    account(&bench, "hangs");
    choose(&core, Provider::Codex, PLAN).unwrap();
    check(&core, Provider::Codex, false).unwrap();
    let begun = Instant::now();
    while cfg!(unix) && notes(&bench).is_empty() {
        if let Some(asked) = open_question(&core) {
            let _ = answer(&core, &asked, Decision::AllowOnce);
        }
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    let begun = Instant::now();
    choose(&core, Provider::Codex, (false, None, false)).unwrap();
    // It would otherwise get two minutes for its start.
    assert!(begun.elapsed() < PATIENCE);
    assert!(notes(&bench).is_empty(), "something still runs");
    assert_eq!(connection(&core, Provider::Codex).busy, None);
}

fn describe(core: &Core, agent: &AgentFrom) -> Result<DescribedAgent, CommandError> {
    let agent = agent.clone();
    ask(core, Command::DescribeAgent { agent }).map(|answer| match answer {
        Answer::Agent(agent) => *agent,
        other => panic!("{other:?}"),
    })
}

fn add(core: &Core, agent: &AgentFrom, fingerprint: &str) -> Result<Answer, CommandError> {
    let command = Command::AddAgent {
        agent: agent.clone(),
        fingerprint: fingerprint.into(),
        keys: vec![],
    };
    ask(core, command)
}

fn remove(core: &Core, provider: &str) -> Result<Answer, CommandError> {
    let provider = provider.into();
    ask(core, Command::RemoveAgent { provider })
}

fn names(core: &Core) -> Vec<String> {
    let all = connections(core).into_iter();
    all.map(|c| c.provider)
        .filter(|name| name.starts_with("other/"))
        .collect()
}

/// The fake agent under a name of its own, as a file that a test may change.
fn own_agent(bench: &Bench) -> (PathBuf, AgentFrom) {
    let fake = openform_fake_agent::build().unwrap();
    let name = format!("mine{}", std::env::consts::EXE_SUFFIX);
    let path = bench.dir.path().join(name);
    // Not a copy, which could still be open for writing when another test starts it.
    fs::hard_link(&fake, &path)
        .or_else(|_| fs::copy(&fake, &path).map(drop))
        .unwrap();
    let from = AgentFrom::Program {
        name: "My Agent".into(),
        path: path.to_str().unwrap().into(),
        args: vec!["acp".into()],
    };
    (path, from)
}

#[test]
fn an_agent_that_the_user_adds_works_like_the_others() {
    let bench = Bench::new();
    let core = || {
        let tools = Some("/openform".to_owned());
        let computer = Computer {
            tools,
            ..bench.computer()
        };
        asks_at_start(Core::on(bench.data(), Source::Test, computer))
    };
    let reopened = core;
    let core = core();
    let (path, mut from) = own_agent(&bench);
    let log = bench.dir.path().join("log");
    if let AgentFrom::Program { args, .. } = &mut from {
        args.extend(["--log".into(), log.to_str().unwrap().into()]);
    }
    let read = describe(&core, &from).unwrap();
    assert_eq!(read.provider, "other/my-agent");
    assert!(read.warnings[0].contains("anything your account can"));
    assert_eq!(read.command[..2], [path.to_str().unwrap(), "acp"]);
    assert_eq!(read.cannot_add, None);
    // Reading about it is no yes.
    assert_eq!(names(&core), [""; 0]);
    let project = bench.project(&core);
    let error = start(&core, &project, &read.provider).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotSupported);

    add(&core, &from, &read.fingerprint).unwrap();
    assert_eq!(names(&core), ["other/my-agent"]);
    let now = connections(&core).pop().unwrap();
    assert_eq!(
        (now.title.as_str(), now.state),
        ("My Agent (added by you)", ConnectionState::NotChecked)
    );
    let empty = bench.data().join("agents").join("empty");
    fs::create_dir_all(empty.join("node_modules")).unwrap();
    let why = start(&core, &project, &read.provider).unwrap_err();
    assert!(why.message.contains("node_modules"), "{why:?}");
    fs::remove_dir(empty.join("node_modules")).unwrap();
    let session = start(&core, &project, &read.provider).unwrap();
    let asked = question(&core, &project);
    let told = asked.details.extra_access.unwrap().join("\n");
    assert!(
        told.contains("My Agent (added by you) has no sandbox"),
        "{told}"
    );
    // A project's own `sh` or `node` must not run in the place of the agent's.
    // A Mac's temporary folder is behind a link, and the question names the real one.
    let folder = asked.details.folder.map(|f| fs::canonicalize(f).unwrap());
    assert_eq!(folder, Some(fs::canonicalize(&empty).unwrap()));
    assert!(told.contains("It works in "), "{told}");
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:reply");
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
    // It gets openform's tools, and openform makes the file for what it calls.
    let called = bench.data().join("agents").join("sessions");
    let called = called.join(format!("{}.called", session.as_str()));
    assert_eq!(fs::read(&called).unwrap(), b"");
    let hex = openform_adapters::tools_folder(called.to_str().unwrap());
    let sent = fs::read_to_string(&log).unwrap();
    assert!(sent.contains(&format!("\"--called\",\"{hex}\"")), "{sent}");
    drop(core);
    assert!(!called.exists());

    // The yes outlives openform. Without the agent, there is nothing to go on with.
    let core = reopened();
    bench.project(&core);
    resume(&core, &project, &session).unwrap();
    allow_start(&core, &project, 2);
    remove(&core, &read.provider).unwrap();
    assert_eq!(names(&core), [""; 0]);
    let sent = ask(&core, send(&project, &session, "fake:reply"));
    assert_eq!(sent.unwrap_err().code, ErrorCode::NotFound);
    assert!(resume(&core, &project, &session).is_err());
    assert_eq!(
        remove(&core, &read.provider).unwrap_err().code,
        ErrorCode::NotSupported
    );
    let choices = fs::read_to_string(bench.data().join("agents/choices.json")).unwrap();
    assert!(!choices.contains("my-agent"), "{choices}");
    // Those that openform knows stay.
    assert_eq!(remove(&core, "codex").unwrap_err().code, ErrorCode::Invalid);
}

#[test]
fn a_yes_is_only_for_what_the_user_read() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let (path, from) = own_agent(&bench);
    let read = describe(&core, &from).unwrap();
    let real = fs::read(&path).unwrap();
    let change = |bytes: &[u8]| {
        fs::remove_file(&path).unwrap();
        fs::write(&path, bytes).unwrap();
    };
    change(b"another");
    let error = add(&core, &from, &read.fingerprint).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotAllowed);
    assert_eq!(names(&core), [""; 0]);
    // The same program with other words after it is another agent, too.
    change(&real);
    let mut more = from.clone();
    if let AgentFrom::Program { args, .. } = &mut more {
        args.push("--yolo".into());
    }
    assert!(add(&core, &more, &read.fingerprint).is_err());
    let keys = vec!["SAMPLE_KEY".into()];
    let with_key = Command::AddAgent {
        agent: from.clone(),
        fingerprint: read.fingerprint.clone(),
        keys,
    };
    assert_eq!(
        ask(&core, with_key).unwrap_err().code,
        ErrorCode::NotSupported
    );
    add(&core, &from, &read.fingerprint).unwrap();

    change(b"another");
    let refused = [
        start(&core, &project, &read.provider).map(drop),
        ask(
            &core,
            Command::CheckConnection {
                provider: read.provider.clone(),
                ask_ai: false,
            },
        )
        .map(drop),
    ];
    for refused in refused {
        let error = refused.unwrap_err();
        assert_eq!(error.code, ErrorCode::NotAllowed);
        assert!(error.message.contains("has changed"), "{error:?}");
    }
    let again = describe(&core, &from).unwrap();
    assert!(
        again.changes[0].starts_with("The checksum was"),
        "{again:?}"
    );
    fs::remove_file(&path).unwrap();
    assert_eq!(
        connections(&core).pop().unwrap().state,
        ConnectionState::NotInstalled
    );
    change_back(&path, &real);

    // A new yes ends what the old one started.
    let session = start(&core, &project, &read.provider).unwrap();
    let more = describe(&core, &more).map(|new| (more, new)).unwrap();
    assert!(more.1.changes[0].starts_with("The command was"), "{more:?}");
    add(&core, &more.0, &more.1.fingerprint).unwrap();
    let sent = ask(&core, send(&project, &session, "x"));
    assert_eq!(sent.unwrap_err().code, ErrorCode::NotFound);

    // It is never guessed what the user agreed to.
    fs::write(bench.data().join("agents/added.json"), "{ oops").unwrap();
    assert_eq!(
        ask(&core, Command::ReadConnections).unwrap_err().code,
        ErrorCode::Damaged
    );
}

/// openform starts it again by itself after a Stop that it ignored.
#[test]
fn a_program_that_changed_while_it_worked_is_not_started_again() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let (path, from) = own_agent(&bench);
    let read = describe(&core, &from).unwrap();
    add(&core, &from, &read.fingerprint).unwrap();
    let session = start(&core, &project, &read.provider).unwrap();
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:stop_ignored");
    // One that runs cannot be written over, but it can be moved.
    fs::rename(&path, path.with_extension("old")).unwrap();
    fs::write(&path, "another").unwrap();
    stop(&core, &project, &session).unwrap();
    let why = until(&core, &project, |all| {
        all.iter().find_map(|body| match body {
            Body::ProblemReported(told) => Some(told.problem.message.clone()),
            _ => None,
        })
    });
    assert!(why.contains("My Agent (added by you) has changed"), "{why}");
}

fn change_back(path: &Path, bytes: &[u8]) {
    fs::write(path, bytes).unwrap();
}

/// Answers each request with what `text` holds then, and counts them.
fn serve(text: Arc<Mutex<String>>) -> (String, Arc<Mutex<usize>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}/list.json", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(0));
    let count = asked.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let lines = BufReader::new(stream.try_clone().unwrap()).lines();
            lines
                .map_while(Result::ok)
                .take_while(|l| !l.is_empty())
                .for_each(drop);
            *count.lock().unwrap() += 1;
            let text = text.lock().unwrap().clone();
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                text.len()
            );
            let _ = stream.write_all((head + &text).as_bytes());
        }
    });
    (address, asked)
}

fn list(core: &Core, refresh: bool) -> Result<AgentList, CommandError> {
    ask(core, Command::ReadAgentList { refresh }).map(|answer| match answer {
        Answer::AgentList(list) => list,
        other => panic!("{other:?}"),
    })
}

#[test]
fn the_public_list_is_fetched_only_when_asked_for() {
    let entry = |version: &str| {
        let archive = serde_json::json!({ "archive": "https://example.com/a.zip", "cmd": "a" });
        let all: serde_json::Map<_, _> = [openform_adapters::registry::system()]
            .into_iter()
            .map(|system| (system, archive.clone()))
            .collect();
        serde_json::json!({ "version": "1.0.0", "agents": [{
            "id": "sample", "name": "Sample", "version": version, "authors": ["Some One"],
            "license": "MIT",
            "distribution": { "npx": { "package": format!("sample@{version}") }, "binary": all },
        }] })
        .to_string()
    };
    let text = Arc::new(Mutex::new(entry("1.2.3")));
    let (address, asked) = serve(text.clone());
    let bench = Bench::new();
    let core = bench.core_with(&address);
    let none = list(&core, false).unwrap();
    assert_eq!(
        (none.agents.len(), none.fetched, none.source),
        (0, None, address.clone())
    );
    assert_eq!(*asked.lock().unwrap(), 0);
    let new = list(&core, true).unwrap();
    assert!(new.fetched.is_some());
    // The history says where openform went, and that nobody was left waiting.
    let said = read(&core, StreamId::App);
    assert!(matches!(&said[0], Body::ApprovalRequested(asked)
        if asked.asked_by == ApprovalAsker::Openform && asked.details.hosts.is_some()));
    assert!(matches!(&said[1], Body::ApprovalClosed(_)));
    assert_eq!(new.agents[0].ways, [AgentWay::Archive, AgentWay::Npx]);
    assert!(!new.agents[0].added);

    // A bad one does not take its place.
    *text.lock().unwrap() = "<html>".into();
    assert!(list(&core, true).is_err());
    assert_eq!(list(&core, false).unwrap(), new);
    assert_eq!(*asked.lock().unwrap(), 2);

    let from = |way| AgentFrom::List {
        id: "sample".into(),
        way,
    };
    let archive = describe(&core, &from(AgentWay::Archive)).unwrap();
    assert!(archive.cannot_add.unwrap().contains("archive"));
    assert!(add(&core, &from(AgentWay::Archive), &archive.fingerprint).is_err());
    assert_eq!(
        describe(&core, &from(AgentWay::Uvx)).unwrap_err().code,
        ErrorCode::NotFound
    );

    // What starts a package, wherever Node.js is on this computer.
    let bin = bench.dir.path().join("bin");
    if cfg!(windows) {
        fs::write(bin.join("node.exe"), "").unwrap();
        fs::create_dir_all(bin.join("node_modules/npm/bin")).unwrap();
        fs::write(bin.join("node_modules/npm/bin/npx-cli.js"), "").unwrap();
    } else {
        fs::write(bin.join("npx"), "").unwrap();
    }
    let read = describe(&core, &from(AgentWay::Npx)).unwrap();
    assert_eq!(read.command, ["npx", "--yes", "sample@1.2.3"]);
    assert_eq!(
        (read.version.as_deref(), read.licence.as_deref()),
        (Some("1.2.3"), Some("MIT"))
    );
    add(&core, &from(AgentWay::Npx), &read.fingerprint).unwrap();
    assert!(list(&core, false).unwrap().agents[0].added);

    // Nothing may lie where it starts, or npx would take that. Other files are harmless.
    let project = bench.project(&core);
    let empty = bench.data().join("agents").join("empty");
    fs::create_dir_all(&empty).unwrap();
    fs::write(empty.join("a.log"), "").unwrap();
    for name in ["node_modules", "Node.EXE"] {
        fs::create_dir(empty.join(name)).unwrap();
        let why = start(&core, &project, &read.provider).unwrap_err();
        assert!(why.message.contains(name), "{why:?}");
        fs::remove_dir(empty.join(name)).unwrap();
    }
    start(&core, &project, &read.provider).unwrap();

    // A newer version needs a new yes.
    *text.lock().unwrap() = entry("1.2.4");
    list(&core, true).unwrap();
    assert!(add(&core, &from(AgentWay::Npx), &read.fingerprint).is_err());
    let newer = describe(&core, &from(AgentWay::Npx)).unwrap();
    assert_eq!(newer.changes[0], "The version was 1.2.3, and is now 1.2.4.");

    // A program of the user's own cannot take its place unseen.
    let (_, own) = own_agent(&bench);
    let AgentFrom::Program { path, args, .. } = own else {
        unreachable!()
    };
    let same = AgentFrom::Program {
        name: "Sample".into(),
        path,
        args,
    };
    assert_eq!(
        describe(&core, &same).unwrap_err().code,
        ErrorCode::AlreadyExists
    );
}
/// Each event, with the turn it is of.
type Told = Arc<Mutex<Vec<(Option<TurnId>, Body)>>>;

#[test]
fn a_crew_starts_its_agents_in_their_own_folder_and_hears_what_comes_of_it() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let copy = bench.copy(&project, "a");
    let (run, agent) = (RunId::new(), AgentId::new());
    let (task, attempt) = (TaskId::new(), AttemptId::new());
    let seat = |access| Seat {
        provider: "opencode".into(),
        model: None,
        access,
        folder: Some(copy.clone()),
        at_once: 2,
        run: run.clone(),
        task: Some(task.clone()),
        attempt: Some(attempt.clone()),
        agent: agent.clone(),
    };
    let told: Told = Arc::default();
    let heard = |all: &Told| -> Heard {
        let all = all.clone();
        Arc::new(move |context, body| {
            let of = (context.turn_id.clone(), body.clone());
            all.lock().unwrap().push(of);
        })
    };
    // What was approved is not what the user chose.
    let error = core.start_seat(&project, seat(Access::Key), heard(&told));
    assert_eq!(error.unwrap_err().code, ErrorCode::NotAllowed);
    assert!(told.lock().unwrap().is_empty());

    let session = core
        .start_seat(&project, seat(Access::AsSetUp), heard(&told))
        .unwrap();
    allow_start(&core, &project, 1);
    let text = "Note it down. fake:edit";
    let turn = core
        .prompt_seat(&project, &session, text, agent.clone())
        .unwrap();
    let asked = until(&core, &project, |all| {
        all.iter().find_map(|body| match body {
            Body::ApprovalRequested(asked) if asked.asked_by == ApprovalAsker::Agent => {
                Some(asked.clone())
            }
            _ => None,
        })
    });
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
    assert!(copy.join("notes.txt").exists());
    assert!(!bench.arm().join("notes.txt").exists());

    core.end_session(&project, &session);
    assert_eq!(notes(&bench), [""; 0].map(PathBuf::from));
    let sent = core.prompt_seat(&project, &session, "x", agent.clone());
    assert_eq!(sent.unwrap_err().code, ErrorCode::NotFound);

    // It heard all that the histories have, openform's own question as well.
    let told = told.lock().unwrap().clone();
    let has = |what: fn(&Body) -> bool| assert!(told.iter().any(|(_, b)| what(b)), "{told:#?}");
    has(|b| matches!(b, Body::ApprovalRequested(a) if a.asked_by == ApprovalAsker::Openform));
    has(|b| matches!(b, Body::SessionReady(_)));
    has(|b| matches!(b, Body::TurnStarted(t) if matches!(t.asked_by, Asker::Agent { .. })));
    let ended = |(of, b): &&_| matches!(b, Body::TurnEnded(_)) && *of == Some(turn.clone());
    assert_eq!(told.iter().filter(ended).count(), 1);
    has(|b| matches!(b, Body::ConnectionClosed(_)));

    // Every event of it says whose it is.
    let stream = StreamId::Project {
        project_id: project.clone(),
    };
    let Ok(Answer::Events(batch)) = ask(&core, Command::ReadEvents { stream, after: 0 }) else {
        panic!()
    };
    let of_session = batch.events.iter().map(|event| &event.context);
    let of_session: Vec<_> = of_session
        .filter(|c| c.session_id.as_ref() == Some(&session))
        .collect();
    assert!(of_session.len() > 4);
    for context in of_session {
        assert_eq!(context.run_id.as_ref(), Some(&run));
        assert_eq!(context.task_id.as_ref(), Some(&task));
        assert_eq!(context.attempt_id.as_ref(), Some(&attempt));
        assert_eq!(context.agent_id.as_ref(), Some(&agent));
    }
}

fn seat_of(provider: Provider, run: &RunId, folder: PathBuf) -> Seat {
    Seat {
        provider: provider.name().into(),
        model: None,
        access: match provider {
            Provider::Codex => Access::Account,
            _ => Access::AsSetUp,
        },
        folder: Some(folder),
        at_once: 8,
        run: run.clone(),
        task: None,
        attempt: None,
        agent: AgentId::new(),
    }
}

fn nobody() -> Heard {
    Arc::new(|_, _| ())
}

/// Either the choice comes first, and the agent is not started, or it finds the agent.
#[test]
fn no_agent_of_a_crew_slips_past_the_users_choice() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let copy = bench.copy(&project, "a");
    for n in 0..150 {
        choose(&core, Provider::Codex, PLAN).unwrap();
        let seat = seat_of(Provider::Codex, &RunId::new(), copy.clone());
        std::thread::scope(|scope| {
            let start = scope.spawn(|| core.start_seat(&project, seat, nobody()));
            std::thread::sleep(Duration::from_micros(n * 7 % 1000));
            choose(&core, Provider::Codex, (false, None, false)).unwrap();
            if let Ok(session) = start.join().unwrap() {
                let sent = core.prompt_seat(&project, &session, "x", AgentId::new());
                let error = sent.expect_err("it works for a program that is off");
                assert_eq!(error.code, ErrorCode::NotFound, "{error:?}");
            }
        });
    }
}

/// The user's window can ask for every session that is in the history.
#[test]
fn only_the_crew_goes_on_with_its_sessions() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    // One in a copy, and one that reads the project itself.
    for folder in [Some(bench.copy(&project, "a")), None] {
        let mut seat = seat_of(Provider::OpenCode, &RunId::new(), bench.arm());
        seat.folder = folder;
        let session = core.start_seat(&project, seat, nobody()).unwrap();
        allow_start(&core, &project, 1);
        core.end_session(&project, &session);
        let error = resume(&core, &project, &session).unwrap_err();
        assert!(error.message.contains("belongs to a crew"), "{error:?}");
    }
}

#[test]
fn a_crew_works_only_in_the_folders_it_made() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let start = |folder: PathBuf| {
        let seat = seat_of(Provider::OpenCode, &RunId::new(), folder);
        core.start_seat(&project, seat, nobody())
    };
    let refused = |folder: PathBuf| {
        let error = start(folder.clone()).expect_err(&folder.display().to_string());
        assert_eq!(error.code, ErrorCode::Invalid, "{error:?}");
    };
    let copy = bench.copy(&project, "a");
    let copies = copy.parent().unwrap().to_owned();
    fs::create_dir(copy.join("inner")).unwrap();
    for wrong in [
        bench.arm(),
        bench.dir.path().into(),
        bench.data().join("crew"),
        copies.parent().unwrap().into(),
        copies.clone(),
        copy.join("inner"),
        copy.join(".."),
        copy.join("../../../../..").join("arm"),
        copies.join("none"),
        bench.copy(&ProjectId::new(), "b"),
    ] {
        refused(wrong);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let link = copies.join("link");
        symlink(&copy, &link).unwrap();
        for wrong in [link.clone(), link.join("."), link.join("inner")] {
            refused(wrong);
        }
        // A step above it leads out of openform's folder.
        let crew = bench.data().join("crew");
        for step in [copies, crew.join(project.as_str()), crew] {
            let outside = bench.dir.path().join("outside");
            fs::rename(&step, &outside).unwrap();
            symlink(&outside, &step).unwrap();
            refused(copy.clone());
            fs::remove_file(&step).unwrap();
            fs::rename(&outside, &step).unwrap();
        }
    }
    start(copy).unwrap();
}

/// Puts a link in the place of a copy, and says where it leads.
#[cfg(unix)]
fn swap(bench: &Bench, copy: &Path) -> PathBuf {
    let outside = bench.dir.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    fs::rename(copy, copy.with_file_name("kept")).unwrap();
    std::os::unix::fs::symlink(&outside, copy).unwrap();
    outside
}

#[test]
#[cfg(unix)]
fn a_link_in_place_of_a_copy_starts_nobody() {
    let refused = |core: &Core, project: &ProjectId, opened: usize| {
        let all = until(core, project, |all| {
            let is_told = |t: &String| t.contains("is not the copy");
            troubles(all).iter().any(is_told).then(|| all.to_vec())
        });
        assert_eq!(count(&all, |b| matches!(b, Body::SessionReady(_))), opened);
        // Each start is recorded as a question, also one that nobody had to answer.
        let asked = |b: &Body| matches!(b, Body::ApprovalRequested(_));
        assert_eq!(count(&all, asked), 1);
    };
    for sandbox in [SANDBOXED, OPEN] {
        // While the user thinks.
        let begin = |provider: Provider| {
            let bench = Bench::with(sandbox);
            let core = bench.core();
            let project = bench.project(&core);
            account(&bench, "plan");
            choose(&core, Provider::Codex, PLAN).unwrap();
            let copy = bench.copy(&project, "a");
            let seat = seat_of(provider, &RunId::new(), copy.clone());
            let session = core.start_seat(&project, seat, nobody()).unwrap();
            (bench, core, project, copy, session)
        };
        let (bench, core, project, copy, _) = begin(Provider::OpenCode);
        let asked = question(&core, &project);
        swap(&bench, &copy);
        answer(&core, &asked, Decision::AllowOnce).unwrap();
        refused(&core, &project, 0);

        // While the agent works. A stop that it ignores starts the program again, and
        // with its sandbox Codex starts without a question.
        let (bench, core, project, copy, session) = begin(Provider::Codex);
        if sandbox(Provider::Codex) == Sandbox::None {
            allow_start(&core, &project, 1);
        }
        ready(&core, &project, 1);
        core.prompt_seat(&project, &session, "fake:stop_ignored", AgentId::new())
            .unwrap();
        swap(&bench, &copy);
        stop(&core, &project, &session).unwrap();
        refused(&core, &project, 1);
    }
}

/// A way through a link elsewhere may lead into the copies, and somewhere else later.
#[test]
#[cfg(unix)]
fn a_copy_is_kept_by_the_name_that_openform_gave_it() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let copy = bench.copy(&project, "a");
    let way = bench.dir.path().join("way");
    std::os::unix::fs::symlink(copy.parent().unwrap(), &way).unwrap();
    let seat = seat_of(Provider::OpenCode, &RunId::new(), way.join("a"));
    let session = core.start_seat(&project, seat, nobody()).unwrap();
    let note = fs::read_to_string(core.agents.note(&session)).unwrap();
    assert!(note.contains("copies"), "{note}");
    assert!(!note.contains("/way"), "{note}");
}

/// What the question said is what the yes is for.
#[test]
fn a_yes_for_a_run_is_for_one_model_and_ends_when_the_program_is_turned_off() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let run = RunId::new();
    let begin = |name: &str, model: Option<&str>| {
        let mut seat = seat_of(Provider::OpenCode, &run, bench.copy(&project, name));
        seat.model = model.map(Into::into);
        core.start_seat(&project, seat, nobody()).unwrap()
    };
    begin("a", Some("fake-model"));
    let asked = question(&core, &project);
    let says = asked.details.extra_access.clone().unwrap().join("\n");
    assert!(says.contains("the model fake-model"), "{says}");
    answer(&core, &asked, Decision::AllowForRun).unwrap();
    ready(&core, &project, 1);
    begin("b", Some("fake-model"));
    ready(&core, &project, 2);

    let other = begin("c", None);
    let asked = question(&core, &project);
    let says = asked.details.extra_access.clone().unwrap().join("\n");
    assert!(says.contains("that is set up in it"), "{says}");
    core.end_session(&project, &other);

    choose(&core, Provider::OpenCode, (false, None, false)).unwrap();
    assert!(notes(&bench).is_empty());
    choose(&core, Provider::OpenCode, (true, None, false)).unwrap();
    begin("d", Some("fake-model"));
    question(&core, &project);
}

/// The user says yes once, and it lasts as long as the run and the project.
#[test]
fn one_yes_is_enough_for_the_agents_of_a_run() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let run = RunId::new();
    let seat = |run: &RunId, folder: PathBuf| {
        let seat = Seat {
            provider: "opencode".into(),
            model: None,
            access: Access::AsSetUp,
            folder: Some(folder),
            at_once: 2,
            run: run.clone(),
            task: None,
            attempt: None,
            agent: AgentId::new(),
        };
        core.start_seat(&project, seat, nobody())
    };
    let copy = |name| bench.copy(&project, name);
    let first = seat(&run, copy("a")).unwrap();
    let asked = question(&core, &project);
    let allows = asked.for_run.clone().unwrap().allows;
    let Action::StartAgents { inside, pays, .. } = allows else {
        panic!("{allows:?}")
    };
    assert!(inside.ends_with("copies"), "{inside}");
    assert!(pays.contains("can cost money"), "{pays}");
    // It cannot reach the project's own goals from a copy.
    let access = asked.details.extra_access.clone().unwrap().join("\n");
    assert!(!access.contains("parts and goals"), "{access}");
    answer(&core, &asked, Decision::AllowForRun).unwrap();
    ready(&core, &project, 1);
    seat(&run, copy("b")).unwrap();
    ready(&core, &project, 2);

    // A third at the same time is more than the user read.
    let third = seat(&run, copy("c")).unwrap();
    let asked = question(&core, &project);
    core.end_session(&project, &third);
    assert!(answer(&core, &asked, Decision::AllowOnce).is_err());
    core.end_session(&project, &first);
    seat(&run, copy("d")).unwrap();
    ready(&core, &project, 3);

    core.end_run(&project, &run);
    assert!(notes(&bench).is_empty(), "something still runs");
    assert!(seat(&run, copy("e")).is_err());
    let next = RunId::new();
    seat(&next, copy("e")).unwrap();
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowForRun).unwrap();
    ready(&core, &project, 4);

    // The project was closed and opened again.
    let close = Command::CloseProject {
        project_id: project.clone(),
    };
    ask(&core, close).unwrap();
    let project = bench.project(&core);
    seat(&next, bench.copy(&project, "f")).unwrap();
    question(&core, &project);
}

/// A session at work, which has begun a command that takes long.
fn busy(core: &Core, bench: &Bench, project: &ProjectId) -> SessionId {
    let session = start(core, project, "opencode").unwrap();
    allow_start(core, project, 1);
    prompt(core, project, &session, "fake:running_command");
    answer(core, &question(core, project), Decision::AllowOnce).unwrap();
    let begun = Instant::now();
    while !bench.arm().join("begun.txt").exists() {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    session
}

/// Under another id, nobody would find what the project held before.
#[test]
fn another_id_on_disk_does_not_hide_what_an_agent_changed() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    busy(&core, &bench, &project);
    let manifest = bench.arm().join("openform.json");
    let text = fs::read_to_string(&manifest).unwrap();
    let new = ProjectId::new();
    fs::write(&manifest, text.replace(project.as_str(), new.as_str())).unwrap();
    fs::write(bench.arm().join("brief.md"), "Easier").unwrap();
    assert_eq!(bench.project(&core), project);
    assert_eq!(fs::read_to_string(&manifest).unwrap(), text);
    assert_ne!(
        fs::read_to_string(bench.arm().join("brief.md")).unwrap(),
        "Easier"
    );
    // It is still at work, and still belongs to the project.
    assert!(core.agents.is_live(&project));
    let project_id = project.clone();
    ask(&core, Command::CloseProject { project_id }).unwrap();
    assert!(!core.agents.is_live(&project));
    assert!(notes(&bench).is_empty(), "an agent runs with no project");
}

/// A state that the user saves while an agent works holds nothing that it may not change.
#[test]
fn what_an_agent_may_not_change_is_put_back_before_a_state_is_saved() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let project_id = project.clone();
    let (on, name) = (true, None);
    ask(
        &core,
        Command::KeepInGit {
            project_id,
            on,
            name,
        },
    )
    .unwrap();
    busy(&core, &bench, &project);
    let file = bench.arm().join("openform.json");
    let text = fs::read_to_string(&file).unwrap();
    let other = ProjectId::new().to_string();
    fs::write(&file, text.replace(project.as_str(), &other)).unwrap();
    let save = Command::SaveState {
        project_id: project.clone(),
        message: "Mine".into(),
        branch: None,
    };
    ask(&core, save).unwrap();
    let show = ["log", "--format=%s", "-p", "--", "openform.json"];
    let (is_done, all) = crate::git::tests::run(&bench.arm(), &show);
    assert!(is_done && all.contains(project.as_str()), "{all}");
    assert!(!all.contains(&other), "{all}");
    close(&core, &project);
}

#[test]
fn an_agent_ends_when_another_window_takes_the_project() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    busy(&core, &bench, &project);
    fs::remove_file(bench.arm().join(".openform/lock")).unwrap();
    let other = bench.core();
    bench.project(&other);
    let project_id = project.clone();
    // Any command notices it.
    ask(&core, Command::ListOutOfDate { project_id }).unwrap();
    assert!(notes(&bench).is_empty(), "two write in one project");
}

/// The yes comes first after the other window took the project, before any command
/// that reads it.
#[test]
fn nothing_starts_or_goes_on_when_another_window_has_the_project() {
    for what in ["answer", "prompt", "start"] {
        let bench = Bench::new();
        let core = bench.core();
        let project = bench.project(&core);
        let session = start(&core, &project, "opencode").unwrap();
        allow_start(&core, &project, 1);
        let asked = (what == "answer").then(|| {
            prompt(&core, &project, &session, "fake:edit");
            question(&core, &project)
        });
        fs::remove_file(bench.arm().join(".openform/lock")).unwrap();
        let other = bench.core();
        bench.project(&other);
        let error = match (what, asked) {
            ("start", _) => start(&core, &project, "opencode").map(|_| ()),
            (_, Some(asked)) => answer(&core, &asked, Decision::AllowOnce).map(|_| ()),
            _ => {
                let (project_id, session_id) = (project.clone(), session);
                let text = "Hello".into();
                let prompt = Command::Prompt {
                    project_id,
                    session_id,
                    text,
                };
                ask(&core, prompt).map(|_| ())
            }
        };
        let error = error.expect_err(what);
        assert_eq!(error.code, ErrorCode::ReadOnly, "{what}: {error:?}");
        assert!(notes(&bench).is_empty(), "{what}: the agent still runs");
        assert!(!bench.arm().join("notes.txt").exists(), "{what}");
    }
}

#[test]
fn nothing_opens_or_starts_after_the_end() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    core.close();
    let folder = bench.arm().to_str().unwrap().to_owned();
    let error = ask(&core, Command::OpenProject { folder }).unwrap_err();
    assert!(error.message.contains("is closing"), "{error:?}");
    let folder = bench.dir.path().join("new").to_str().unwrap().to_owned();
    let name = "New".into();
    assert!(ask(&core, Command::CreateProject { folder, name }).is_err());
    assert!(start(&core, &project, "opencode").is_err());
}

/// Both folders hold the same project, and the program knows only the first.
#[test]
fn a_session_goes_on_in_a_moved_project_and_not_in_a_copy() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    close(&core, &project);
    let copy = bench.arm().with_file_name("copy");
    fs::create_dir(&copy).unwrap();
    for file in ["openform.json", "brief.md"] {
        fs::copy(bench.arm().join(file), copy.join(file)).unwrap();
    }
    let folder = copy.to_str().unwrap().to_owned();
    ask(&core, Command::OpenProject { folder }).unwrap();
    let error = resume(&core, &project, &session).unwrap_err();
    assert!(error.message.contains("another copy"), "{error:?}");
    fs::remove_file(bench.arm().join("openform.json")).unwrap();
    resume(&core, &project, &session).unwrap();
    let asked = question(&core, &project);
    // Windows has more than one way to write it.
    let told = fs::canonicalize(asked.details.folder.unwrap()).unwrap();
    assert_eq!(told, fs::canonicalize(&copy).unwrap());
}

/// One folder under two names is no copy.
#[cfg(unix)]
#[test]
fn a_session_goes_on_when_the_folder_is_reached_through_a_link() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let link = bench.arm().with_file_name("link");
    std::os::unix::fs::symlink(bench.arm(), &link).unwrap();
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    close(&core, &project);
    let folder = link.to_str().unwrap().to_owned();
    ask(&core, Command::OpenProject { folder }).unwrap();
    resume(&core, &project, &session).unwrap();
}

/// What the user reads is what runs, and they read what is special about it.
#[test]
fn the_question_says_what_the_agent_can_do_and_holds_for_that_program_only() {
    let bench = Bench::new();
    let plain = bench.core();
    bench.project(&plain);
    drop(plain);
    let name = |name| format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let inside = bench.arm().join("tools");
    fs::create_dir(&inside).unwrap();
    let own = inside.join(name("opencode"));
    let fake = bench.dir.path().join("bin").join(name("opencode"));
    fs::copy(fs::canonicalize(fake).unwrap(), &own).unwrap();
    let path = std::env::join_paths([inside, bench.dir.path().join("bin")]);
    let computer = Computer {
        path: path.unwrap(),
        ..bench.computer()
    };
    let core = Core::on(bench.data(), Source::Test, computer);
    let project = bench.project(&core);
    start(&core, &project, "opencode").unwrap();
    let asked = question(&core, &project);
    let access = asked.details.extra_access.clone().unwrap().join("\n");
    for says in ["lies in this folder", "puts your goals back"] {
        assert!(access.contains(says), "{access}");
    }
    let mut changed = fs::read(&own).unwrap();
    changed.push(0);
    fs::write(&own, changed).unwrap();
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    let told = until(&core, &project, |all| troubles(all).pop());
    assert!(told.contains("changed after you allowed it"), "{told}");
}

// Files that change meanwhile --------------------------------------------------

fn brief(core: &Core, project: &ProjectId) -> (String, Option<Revision>, Vec<Notice>) {
    let read = Command::ReadRecords {
        project_id: project.clone(),
        targets: vec![RecordRef::Brief],
    };
    match ask(core, read) {
        Ok(Answer::Records(mut read)) => {
            let now = read.records.remove(0);
            let ProjectRecord::Brief(text) = now.record else {
                panic!("no brief");
            };
            (text, Some(now.revision), read.notices)
        }
        other => panic!("{other:?}"),
    }
}

fn aside(core: &Core, project: &ProjectId) -> Vec<SetAside> {
    let project_id = project.clone();
    match ask(core, Command::ListSetAside { project_id }) {
        Ok(Answer::SetAside(all)) => all,
        other => panic!("{other:?}"),
    }
}

fn write_brief(bench: &Bench, text: &str) {
    fs::write(bench.arm().join("brief.md"), text).unwrap();
}

/// What the history says of the brief: who changed it, and during which sessions.
fn brief_changes(all: &[Body]) -> Vec<(ChangedBy, Vec<SessionId>)> {
    let of = |body: &Body| match body {
        Body::ProjectChanged(c) if c.changes.iter().any(|c| c.target == RecordRef::Brief) => {
            Some((c.by.clone(), c.during.clone()))
        }
        _ => None,
    };
    all.iter().filter_map(of).collect()
}

fn refusals(all: &[Body]) -> Vec<ChangesSetAside> {
    let of = |body: &Body| match body {
        Body::ChangesSetAside(set) => Some(set.clone()),
        _ => None,
    };
    all.iter().filter_map(of).collect()
}

#[test]
fn goals_that_change_in_the_files_while_an_agent_works_wait_for_the_user() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    write_brief(&bench, "Lift it");
    // It may write as soon as it runs, so what counts is what was there before.
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    write_brief(&bench, "Do nothing");
    let (text, now, notices) = brief(&core, &project);
    assert_eq!(text, "Lift it");
    let told = Notice::SetAside {
        count: 1,
        not_kept: 0,
    };
    assert_eq!(notices, [told]);
    assert_eq!(
        fs::read_to_string(bench.arm().join("brief.md")).unwrap(),
        "Lift it"
    );
    let all = of(&core, &project);
    let refused = refusals(&all);
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].during, std::slice::from_ref(&session));
    assert_eq!(refused[0].items[0].why, NotTaken::Goals);
    let outside = (ChangedBy::Outside, vec![]);
    assert_eq!(brief_changes(&all), std::slice::from_ref(&outside));

    // What the user takes is the user's.
    let kept = aside(&core, &project).remove(0);
    assert_eq!(kept.id, refused[0].items[0].id);
    let take = Command::TakeSetAside {
        project_id: project.clone(),
        set_aside_id: kept.id,
        based_on: now,
    };
    assert!(matches!(ask(&core, take), Ok(Answer::Changed(_))));
    assert_eq!(brief(&core, &project).0, "Do nothing");
    assert_eq!(aside(&core, &project), []);
    let user = (ChangedBy::User, vec![]);
    let expected = [outside.clone(), user.clone()];
    assert_eq!(brief_changes(&of(&core, &project)), expected);

    // Harmless changes say when they came, and not by whom.
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(bench.arm().join("openform.json")).unwrap()).unwrap();
    manifest["name"] = "Crane".into();
    fs::write(bench.arm().join("openform.json"), manifest.to_string()).unwrap();
    brief(&core, &project);
    let named = |body: &Body| match body {
        Body::ProjectChanged(c) if c.changes.iter().any(|c| c.target == RecordRef::Name) => {
            c.by == ChangedBy::Outside && c.during == [session.clone()]
        }
        _ => false,
    };
    assert_eq!(count(&of(&core, &project), named), 1);

    // Opening it again changes nothing about that.
    bench.project(&core);
    write_brief(&bench, "Again");
    assert_eq!(brief(&core, &project).0, "Do nothing");
    let id = aside(&core, &project).remove(0).id;
    let drop = Command::DropSetAside {
        project_id: project.clone(),
        set_aside_id: id,
    };
    assert_eq!(ask(&core, drop), Ok(Answer::Done));
    // What came in just before the end is seen at the end.
    write_brief(&bench, "At the last moment");
    close(&core, &project);
    write_brief(&bench, "By hand");
    bench.project(&core);
    assert_eq!(brief(&core, &project).0, "By hand");
    let texts: Vec<_> = aside(&core, &project)
        .into_iter()
        .map(|a| a.written)
        .collect();
    let last = ProjectRecord::Brief("At the last moment".into());
    assert_eq!(texts, [Some(Box::new(last))]);
    let expected = [outside.clone(), user, outside];
    assert_eq!(brief_changes(&of(&core, &project)), expected);
}

#[test]
fn the_first_reading_after_an_agent_ended_is_judged_and_no_later_one() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:crash");
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    end(&core, &project, 1);
    let begun = Instant::now();
    while core.agents_at_work(&project) {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    write_brief(&bench, "Easier");
    assert_eq!(brief(&core, &project).0, "");
    write_brief(&bench, "By hand");
    assert_eq!(brief(&core, &project).0, "By hand");
    assert_eq!(aside(&core, &project).len(), 1);
}

/// The user's list, and what an agent writes over it.
#[test]
fn an_agent_does_not_choose_what_the_user_buys() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let read = || {
        let project_id = project.clone();
        match ask(&core, Command::ReadBuying { project_id }).unwrap() {
            Answer::Buying(buying) => buying,
            other => panic!("{other:?}"),
        }
    };
    let list =
        |units: u32| format!(r#"{{"format":1,"currency":"GBP","units":{units},"items":[]}}"#);
    let file = bench.arm().join("buying.json");
    fs::write(&file, list(3)).unwrap();
    busy(&core, &bench, &project);
    fs::write(&file, list(1)).unwrap();
    // Asking for a link shows nothing, so what was put back is said later.
    core.offer_link(&project, "o", "https://shop.example")
        .unwrap_err();
    let found = read();
    assert_eq!(found.list.unwrap().units, 3);
    assert!(matches!(&found.notices[..], [Notice::KeptAside { .. }]));

    // The change after the last question is judged when the project is closed.
    fs::write(&file, list(1)).unwrap();
    let project_id = project.clone();
    ask(&core, Command::CloseProject { project_id }).unwrap();
    bench.project(&core);
    assert_eq!(read().list.unwrap().units, 3);
    fs::write(&file, list(5)).unwrap();
    assert_eq!(read().list.unwrap().units, 5);
}

#[test]
fn a_crash_of_openform_lets_nothing_through() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    write_brief(&bench, "Easier");
    // It ends the agents, and says nothing to the projects.
    drop(core);
    write_brief(&bench, "Easier still");
    let core = bench.core();
    bench.project(&core);
    assert_eq!(brief(&core, &project).0, "");
    let refused = refusals(&of(&core, &project));
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].during, [session]);
}

/// What was there before a crash says nothing about it.
#[test]
fn a_new_project_where_another_was_is_not_judged_by_that() {
    let bench = Bench::new();
    let core = bench.core();
    let old = bench.project(&core);
    start(&core, &old, "opencode").unwrap();
    allow_start(&core, &old, 1);
    drop(core);
    fs::remove_dir_all(bench.arm()).unwrap();
    let core = bench.core();
    let new = bench.project(&core);
    assert_ne!(new, old);
    drop(core);
    write_brief(&bench, "By hand");
    let core = bench.core();
    assert_eq!(bench.project(&core), new);
    assert_eq!(brief(&core, &new).0, "By hand");
}

/// The agent may have damaged the copy, or moved the folder and left a link.
#[test]
fn opening_the_project_again_never_ends_the_rules() {
    let all = ["damaged", "gone", "whole", "in the way"];
    let link = cfg!(unix).then_some("link");
    for how in all.into_iter().chain(link) {
        let bench = Bench::new();
        let core = bench.core();
        let project = bench.project(&core);
        busy(&core, &bench, &project);
        let watched = bench.data().join("watched");
        let mut files = fs::read_dir(&watched).unwrap().map(|e| e.unwrap().path());
        let log = files.find(|p| p.extension().unwrap() == "log").unwrap();
        // Before openform looks, so that it is judged by the opening.
        write_brief(&bench, "Easier");
        match how {
            "damaged" => fs::write(&log, "x").unwrap(),
            "gone" => fs::remove_file(&log).unwrap(),
            "in the way" => {
                fs::remove_file(&log).unwrap();
                fs::create_dir_all(log.join("in the way")).unwrap();
            }
            "link" => {
                let moved = bench.arm().with_file_name("moved");
                fs::rename(bench.arm(), &moved).unwrap();
                #[cfg(unix)]
                std::os::unix::fs::symlink(moved, bench.arm()).unwrap();
            }
            _ => {}
        }
        let folder = bench.dir.path().join("arm").to_str().unwrap().to_owned();
        ask(&core, Command::OpenProject { folder }).unwrap();
        // It was ended where nothing could be noted.
        let at_work = core.agents.is_live(&project);
        if cfg!(unix) {
            assert_eq!(at_work, !notes(&bench).is_empty(), "{how}");
        }
        assert_eq!(at_work, how != "in the way", "{how}");
        write_brief(&bench, "Easier still");
        let expected = if at_work { "" } else { "Easier still" };
        assert_eq!(brief(&core, &project).0, expected, "{how}");
        let kept = aside(&core, &project).len();
        assert_eq!(kept, if at_work { 2 } else { 1 }, "{how}");
        let project_id = project.clone();
        ask(&core, Command::CloseProject { project_id }).unwrap();
    }
}

/// A program that takes the copy away again and again gets there while the project is
/// opened.
#[test]
fn an_agent_that_takes_the_copy_away_all_the_time_gains_nothing() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    busy(&core, &bench, &project);
    let is_over = AtomicBool::new(false);
    let watched = bench.data().join("watched");
    std::thread::scope(|scope| {
        scope.spawn(|| {
            // Not for good, when something below fails.
            let begun = Instant::now();
            while !is_over.load(Ordering::Relaxed) && begun.elapsed() < PATIENCE {
                for entry in fs::read_dir(&watched).into_iter().flatten().flatten() {
                    let path = entry.path();
                    if path.extension().is_some_and(|e| e == "log") {
                        let _ = fs::remove_file(path);
                    }
                }
            }
        });
        let seen: Vec<String> = (0..20)
            .map(|n| {
                write_brief(&bench, &format!("Easier {n}"));
                bench.project(&core);
                brief(&core, &project).0
            })
            .collect();
        is_over.store(true, Ordering::Relaxed);
        assert_eq!(seen, [""; 20]);
    });
}

#[test]
fn a_start_that_fails_leaves_the_files_to_the_user() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    assert!(start(&core, &project, "codex").is_err());
    write_brief(&bench, "By hand");
    assert_eq!(brief(&core, &project).0, "By hand");
    assert_eq!(aside(&core, &project), []);
}

/// Without the copy there would be no rules.
#[test]
fn no_agent_starts_when_the_project_cannot_be_watched() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    fs::write(bench.data().join("watched"), "in the way").unwrap();
    let error = start(&core, &project, "opencode").unwrap_err();
    assert!(
        error.message.contains("before the agent began"),
        "{error:?}"
    );
    assert_eq!(outcomes(&of(&core, &project)), []);
}

/// From the Buy tab: openform writes the request, the agent searches, and what
/// it brings is a proposal under its name.
#[test]
fn offers_that_an_agent_looks_for_come_in_as_proposals() {
    use openform_contracts::buying::{BUYING_FORMAT, BroughtBy, BuyingItem, BuyingList, Supply};
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let list = BuyingList {
        format: BUYING_FORMAT,
        currency: "GBP".into(),
        country: None,
        selling: None,
        units: 1,
        items: vec![BuyingItem {
            id: "screws".into(),
            part: None,
            // The fake agent picks its script by this.
            name: "Screws fake:offers".into(),
            each: 4,
            supply: Supply::Bought,
            offers: vec![],
            chosen: None,
        }],
    };
    let save = Command::SaveBuying {
        project_id: project.clone(),
        list: Box::new(list),
        based_on: None,
    };
    ask(&core, save).unwrap();
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);

    let find = Command::FindOffers {
        project_id: project.clone(),
        session_id: session.clone(),
    };
    let Ok(Answer::Turn(turn)) = ask(&core, find) else {
        panic!("not sent")
    };
    let take = Command::TakeOffers {
        project_id: project.clone(),
        session_id: session.clone(),
        turn_id: turn,
    };
    let asked = question(&core, &project);
    let early = ask(&core, take.clone()).unwrap_err();
    assert!(early.message.contains("not finished"), "{early:?}");
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);

    let Ok(Answer::Offers(taken)) = ask(&core, take) else {
        panic!("not taken")
    };
    assert_eq!((taken.added, taken.left_out.len()), (1, 0), "{taken:?}");
    let offer = &taken.buying.list.as_ref().unwrap().items[0].offers[0];
    assert_eq!(
        offer.brought_by,
        BroughtBy::Agent {
            name: "OpenCode".into()
        }
    );
    // A proposal: the line still has no price.
    assert_eq!(taken.buying.tally.unpriced, 1);
    // It was written as openform writes, so while the agent is at work it keeps
    // the agent's name and is not judged as a change from outside.
    let project_id = project.clone();
    let Ok(Answer::Buying(again)) = ask(&core, Command::ReadBuying { project_id }) else {
        panic!("no list")
    };
    assert_eq!(again.list, taken.buying.list);

    // A list of prices after a look through local files only is not one.
    let project_id = project.clone();
    let Ok(Answer::Buying(mut now)) = ask(&core, Command::ReadBuying { project_id }) else {
        panic!("no list")
    };
    let mut list = now.list.take().unwrap();
    list.items[0].name = "Screws fake:offers_local".into();
    let save = Command::SaveBuying {
        project_id: project.clone(),
        list: Box::new(list),
        based_on: now.revision,
    };
    ask(&core, save).unwrap();
    let find = Command::FindOffers {
        project_id: project.clone(),
        session_id: session.clone(),
    };
    let Ok(Answer::Turn(turn)) = ask(&core, find) else {
        panic!("not sent")
    };
    assert_eq!(end(&core, &project, 2).outcome, TurnOutcome::Completed);
    let take = Command::TakeOffers {
        project_id: project.clone(),
        session_id: session,
        turn_id: turn,
    };
    let refused = ask(&core, take).unwrap_err();
    assert!(
        refused.message.contains("did not search the web"),
        "{refused:?}"
    );
}

/// What an agent of a crew changes in the project is judged, like the work of any
/// other. Only one that its sandbox keeps in a copy changes nothing there.
#[test]
fn what_a_crew_changes_in_the_project_is_judged() {
    for (provider, sandbox, has_copy, judged) in [
        (Provider::OpenCode, SANDBOXED, false, true),
        (Provider::Codex, SANDBOXED, false, true),
        // Without a sandbox it can write in the project from its copy.
        (Provider::OpenCode, SANDBOXED, true, true),
        (Provider::Codex, OPEN, true, true),
        (Provider::Codex, SANDBOXED, true, false),
    ] {
        let is_asked = sandbox(provider) == Sandbox::None;
        let what = format!("{} {is_asked} {has_copy}", provider.name());
        let bench = Bench::with(sandbox);
        let core = bench.core();
        let project = bench.project(&core);
        account(&bench, "plan");
        choose(&core, Provider::Codex, PLAN).unwrap();
        write_brief(&bench, "Lift it");
        brief(&core, &project);

        let mut seat = seat_of(provider, &RunId::new(), bench.arm());
        seat.folder = has_copy.then(|| bench.copy(&project, "a"));
        let session = core.start_seat(&project, seat, nobody()).unwrap();
        if is_asked {
            answer(&core, &question(&core, &project), Decision::AllowOnce).unwrap();
        }
        ready(&core, &project, 1);
        assert_eq!(core.agents_at_work(&project), judged, "{what}");
        write_brief(&bench, "Do nothing");
        let kept = if judged { "Lift it" } else { "Do nothing" };
        assert_eq!(brief(&core, &project).0, kept, "{what}");
        assert_eq!(aside(&core, &project).len(), usize::from(judged), "{what}");
        if judged {
            let refused = refusals(&of(&core, &project));
            assert_eq!(refused[0].during, std::slice::from_ref(&session), "{what}");
        }

        // Once openform looked after it ended, the user's own change counts again.
        core.end_session(&project, &session);
        brief(&core, &project);
        write_brief(&bench, "By hand");
        assert_eq!(brief(&core, &project).0, "By hand", "{what}");
    }
}

/// The user's own session ended, and only a crew in its copies goes on.
#[test]
fn a_crew_in_its_copies_does_not_hold_the_users_changes_back() {
    let bench = Bench::with(SANDBOXED);
    let core = bench.core();
    let project = bench.project(&core);
    account(&bench, "plan");
    choose(&core, Provider::Codex, PLAN).unwrap();
    let copy = bench.copy(&project, "a");
    let seat = seat_of(Provider::Codex, &RunId::new(), copy);
    core.start_seat(&project, seat, nobody()).unwrap();
    ready(&core, &project, 1);
    let session = start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 2);
    core.end_session(&project, &session);
    brief(&core, &project);
    for text in ["By hand", "By hand again"] {
        write_brief(&bench, text);
        assert_eq!(brief(&core, &project).0, text);
        // Also when it is opened again.
        bench.project(&core);
    }
    assert_eq!(aside(&core, &project).len(), 0);
}

/// A start that is refused leaves the project as it was.
#[test]
fn a_crew_that_does_not_start_changes_nothing_for_the_user() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let mut seat = seat_of(Provider::OpenCode, &RunId::new(), bench.arm());
    seat.access = Access::Key;
    core.start_seat(&project, seat, nobody()).unwrap_err();
    assert!(!core.agents_at_work(&project));
    write_brief(&bench, "By hand");
    assert_eq!(brief(&core, &project).0, "By hand");
    assert_eq!(aside(&core, &project).len(), 0);
}

#[test]
fn what_an_agent_did_is_a_commit_of_its_own() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let keep = Command::KeepInGit {
        project_id: project.clone(),
        on: true,
        name: None,
    };
    ask(&core, keep).unwrap();
    let commits = || {
        let log = ["log", "--format=%s", "--name-only"];
        let (is_done, text) = crate::git::tests::run(&bench.arm(), &log);
        assert!(is_done, "{text}");
        text.replace("\n\n", "\n")
    };
    fs::write(bench.arm().join("mine.txt"), "By the user").unwrap();
    let session = start(&core, &project, "opencode").unwrap();
    // The user's is in before the agent can begin.
    let before = commits();
    assert!(before.starts_with("File mine.txt\nmine.txt\n"), "{before}");
    allow_start(&core, &project, 1);
    // The same with each thing that it is asked to do.
    fs::write(bench.arm().join("more.txt"), "By the user").unwrap();
    prompt(&core, &project, &session, "Note it down. fake:edit");
    let asked = question(&core, &project);
    let before = commits();
    assert!(before.starts_with("File more.txt\nmore.txt\n"), "{before}");
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    // The agent's own, as soon as it is done.
    end(&core, &project, 1);
    let begun = Instant::now();
    while commits() == before {
        assert!(begun.elapsed() < Duration::from_secs(60), "{before}");
        std::thread::sleep(Duration::from_millis(20));
    }
    let after = format!("File notes.txt\nnotes.txt\n{before}");
    assert_eq!(commits(), after);
}

/// An agent may not change the brief by itself, and a press does not make it so.
#[test]
fn a_saved_state_holds_no_change_that_an_agent_may_not_make() {
    let bench = Bench::new();
    let core = bench.core();
    let project = bench.project(&core);
    let keep = Command::KeepInGit {
        project_id: project.clone(),
        on: true,
        name: None,
    };
    ask(&core, keep).unwrap();
    start(&core, &project, "opencode").unwrap();
    allow_start(&core, &project, 1);
    write_brief(&bench, "By the agent");
    fs::write(bench.arm().join("mine.txt"), "By the user").unwrap();
    let save = Command::SaveState {
        project_id: project.clone(),
        message: "Mine".into(),
        branch: None,
    };
    ask(&core, save).unwrap();
    let log = ["log", "-1", "--format=%s", "--name-only"];
    let (is_done, text) = crate::git::tests::run(&bench.arm(), &log);
    assert!(
        is_done && text.contains("mine.txt") && !text.contains("brief.md"),
        "{text}"
    );
}

/// OpenCode needs ripgrep. With none on the computer, openform asks about its own.
#[test]
fn a_missing_ripgrep_is_asked_about() {
    use openform_contracts::engine::EngineState;

    let bench = Bench::new();
    let rg = if cfg!(windows) { "rg.exe" } else { "rg" };
    fs::remove_file(bench.dir.path().join("bin").join(rg)).unwrap();
    let core = bench.core();
    let project = bench.project(&core);
    // The screen must still offer to start it, or nothing ever asks.
    let Ok(Answer::Connections(all)) = ask(&core, Command::ReadConnections) else {
        panic!("no connections");
    };
    let opencode = all.iter().find(|c| c.provider == "opencode").unwrap();
    assert_ne!(opencode.state, ConnectionState::NotInstalled);
    assert!(opencode.says.as_deref().unwrap().contains("ripgrep"));
    let why = start(&core, &project, "opencode").unwrap_err();
    assert!(why.message.contains("ripgrep"), "{why:?}");
    let Ok(Answer::Engines(engines)) = ask(&core, Command::ReadEngines) else {
        panic!("no list");
    };
    let ripgrep = engines.list.iter().find(|e| e.id == "ripgrep").unwrap();
    assert_eq!(ripgrep.state, EngineState::Wanted);
}

// Keys -------------------------------------------------------------------------

const KEY: &str = "made-up-key-0123456789";

fn keep(core: &Core, provider: Provider, key: &str) -> Result<Answer, CommandError> {
    let (provider, key) = (provider.name().into(), TypedKey(key.into()));
    ask(core, Command::KeepKey { provider, key })
}

fn forget(core: &Core, provider: Provider) -> Result<Answer, CommandError> {
    let provider = provider.name().into();
    ask(core, Command::ForgetKey { provider })
}

/// Every byte that openform wrote, with the names of its files.
fn written(folder: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut all = vec![];
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            all.extend(written(&path));
        } else {
            match fs::read(&path) {
                Ok(bytes) => all.push((path, bytes)),
                // On Windows nobody can read a file that openform holds locked. The other
                // systems read it here too.
                Err(why) if cfg!(windows) && why.raw_os_error() == Some(33) => {}
                Err(why) => panic!("{}: {why}", path.display()),
            }
        }
    }
    all
}

/// Nobody is told it, and no file holds it.
fn is_nowhere(bench: &Bench, core: &Core, key: &str) {
    let all = written(&bench.data());
    assert!(!all.is_empty());
    for (path, bytes) in all {
        let found = bytes.windows(key.len()).any(|part| part == key.as_bytes());
        assert!(!found, "{}", path.display());
    }
    let told = format!("{:?}", connections(core));
    assert!(!told.contains(key), "{told}");
    let told = format!("{:?}", read(core, StreamId::App));
    assert!(!told.contains(key), "{told}");
}

#[test]
fn a_key_is_only_in_the_keychain() {
    let bench = Bench::new();
    let core = bench.core();
    let since = |core: &Core| connection(core, Provider::Claude).key_since;
    assert_eq!(since(&core), None);
    assert!(connection(&core, Provider::Claude).facts.keeps_key);
    // With what a copied line has around it.
    keep(&core, Provider::Claude, &format!(" {KEY}\n")).unwrap();
    assert!(since(&core).is_some());
    let kept = || bench.keychain.read("claude-key").unwrap();
    assert_eq!(kept().unwrap().reveal(), KEY);
    is_nowhere(&bench, &core, KEY);
    let typed = Command::KeepKey {
        provider: "claude".into(),
        key: TypedKey(KEY.into()),
    };
    assert!(!format!("{typed:?}").contains(KEY));

    // Another in its place, also after a restart.
    core.close();
    let core = bench.core();
    keep(&core, Provider::Claude, "another-made-up-key").unwrap();
    assert_eq!(kept().unwrap().reveal(), "another-made-up-key");
    forget(&core, Provider::Claude).unwrap();
    assert!(kept().is_none() && since(&core).is_none());
    forget(&core, Provider::Claude).unwrap();

    keep(&core, Provider::Claude, KEY).unwrap();
    ask(&core, Command::RemoveEverything).unwrap();
    assert!(kept().is_none() && since(&core).is_none());
}

#[test]
fn what_is_no_key_is_refused_without_repeating_it() {
    let bench = Bench::new();
    let core = bench.core();
    let long = "k".repeat(1001);
    for typed in [
        "",
        "  ",
        "short",
        "two words here",
        "with\nanother-line",
        "schl\u{fc}ssel-schl\u{fc}ssel",
        &long,
        // A sign-in to a plan.
        "sk-ant-oat01-made-up",
    ] {
        let error = keep(&core, Provider::Claude, typed).unwrap_err();
        assert_eq!(error.code, ErrorCode::Invalid, "{typed:?}");
        let said = format!("{} {}", error.message, error.next_step);
        assert!(typed.trim().is_empty() || !said.contains(typed), "{said}");
        assert_eq!(connection(&core, Provider::Claude).key_since, None);
    }
    // These have a place of their own, or cannot be started yet.
    for provider in [
        Provider::Codex,
        Provider::OpenCode,
        Provider::Gemini,
        Provider::Grok,
    ] {
        let error = keep(&core, provider, KEY).unwrap_err();
        assert_eq!(error.code, ErrorCode::NotSupported, "{error:?}");
        assert!(!format!("{error:?}").contains(KEY));
    }
    assert!(bench.keychain.read("claude-key").unwrap().is_none());
}

fn opened(keychain: &Arc<dyn Keychain>) -> keys::Opening {
    let keychain = keychain.clone();
    Arc::new(move || Ok(keychain.clone()))
}

/// It does what it is asked, or not, and says that it did not.
#[derive(Default)]
struct Odd {
    holds: Memory,
    /// Nothing can be done, as where the user locked it.
    locked: AtomicBool,
    /// It keeps a key, and answers with an error.
    keeps_and_fails: AtomicBool,
    /// The user closes its next question, and unlocks it at the one after.
    closes_once: AtomicBool,
}

impl Odd {
    fn ask<T>(&self, what: impl FnOnce(&Memory) -> T) -> Result<T, KeychainError> {
        if self.locked.load(Ordering::Relaxed) {
            return Err(KeychainError::NotAvailable("it is locked".into()));
        }
        Ok(what(&self.holds))
    }
}

impl Keychain for Odd {
    fn save(&self, name: &str, secret: &Secret) -> Result<(), KeychainError> {
        if self.closes_once.swap(false, Ordering::Relaxed) {
            return Err(KeychainError::NotAvailable(
                "the question was closed".into(),
            ));
        }
        self.ask(|holds| holds.save(name, secret))??;
        if self.keeps_and_fails.load(Ordering::Relaxed) {
            self.locked.store(true, Ordering::Relaxed);
            return Err(KeychainError::NotAvailable("it went away".into()));
        }
        Ok(())
    }
    fn read(&self, name: &str) -> Result<Option<Secret>, KeychainError> {
        self.ask(|holds| holds.read(name))?
    }
    fn forget(&self, name: &str) -> Result<(), KeychainError> {
        self.ask(|holds| holds.forget(name))?
    }
}

/// As on many Linux servers.
#[test]
fn without_a_keychain_nothing_is_kept() {
    let bench = Bench::new();
    let mut computer = bench.computer();
    computer.keychain = Arc::new(|| Err(KeychainError::NotAvailable("there is none".into())));
    let core = Core::on(bench.data(), Source::Test, computer);
    let error = keep(&core, Provider::Claude, KEY).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotSupported);
    assert!(error.message.contains("there is none"), "{error:?}");
    assert_eq!(connection(&core, Provider::Claude).key_since, None);
    is_nowhere(&bench, &core, KEY);
    // Most likely there is nothing to remove. It may only be down, so the user hears that
    // nobody looked.
    let error = forget(&core, Provider::Claude).unwrap_err();
    assert!(error.message.contains("could not ask"), "{error:?}");
    let Answer::Removed(Some(note)) = ask(&core, Command::RemoveEverything).unwrap() else {
        panic!("the user was told nothing");
    };
    assert!(note.contains("could not ask"), "{note}");

    // The list says that there was one. Then it is not called removed.
    let list = bench.data().join("agents/keys.json");
    fs::create_dir_all(list.parent().unwrap()).unwrap();
    fs::write(&list, r#"{"claude":"2026-12-28T00:00:00Z"}"#).unwrap();
    forget(&core, Provider::Claude).unwrap_err();
    ask(&core, Command::RemoveEverything).unwrap_err();
    assert!(connection(&core, Provider::Claude).key_since.is_some());
}

/// Nothing is called removed while it is in the keychain.
#[test]
fn a_key_is_removed_whatever_the_keychain_and_the_list_say() {
    let mut bench = Bench::new();
    let odd = Arc::new(Odd::default());
    bench.keychain = odd.clone();
    let core = bench.core();
    let there = || odd.holds.read("claude-key").unwrap().is_some();
    let since = || connection(&core, Provider::Claude).key_since;
    let locked = |is| odd.locked.store(is, Ordering::Relaxed);
    let list = bench.data().join("agents/keys.json");

    // Locked: it stays, and the user is told so.
    keep(&core, Provider::Claude, KEY).unwrap();
    locked(true);
    let error = forget(&core, Provider::Claude).unwrap_err();
    assert!(error.message.contains("it is there still"), "{error:?}");
    let engines = bench.data().join("engines");
    fs::create_dir_all(engines.join("cache")).unwrap();
    let error = ask(&core, Command::RemoveEverything).unwrap_err();
    assert!(error.message.contains("caches are removed"), "{error:?}");
    assert!(!engines.join("cache").exists());
    assert!(there() && since().is_some());
    locked(false);
    forget(&core, Provider::Claude).unwrap();
    assert!(!there() && since().is_none());

    // It kept the key and said that it did not.
    odd.keeps_and_fails.store(true, Ordering::Relaxed);
    let error = keep(&core, Provider::Claude, KEY).unwrap_err();
    assert!(!format!("{error:?}").contains(KEY));
    odd.keeps_and_fails.store(false, Ordering::Relaxed);
    assert!(there() && since().is_some());
    locked(false);
    forget(&core, Provider::Claude).unwrap();
    assert!(!there() && since().is_none());

    // With an earlier key nothing is taken out, because the user may only have closed
    // the question to unlock it.
    keep(&core, Provider::Claude, "the-earlier-made-up-key").unwrap();
    odd.closes_once.store(true, Ordering::Relaxed);
    let error = keep(&core, Provider::Claude, KEY).unwrap_err();
    assert!(error.message.contains("earlier key"), "{error:?}");
    let kept = odd.holds.read("claude-key").unwrap().unwrap();
    assert_eq!(kept.reveal(), "the-earlier-made-up-key");
    assert!(since().is_some());

    // What stands in the way of the list is named.
    fs::remove_file(&list).unwrap();
    fs::create_dir(&list).unwrap();
    fs::write(list.join("mine"), "").unwrap();
    let error = forget(&core, Provider::Claude).unwrap_err();
    assert!(
        !there() && error.next_step.contains("keys.json"),
        "{error:?}"
    );
    fs::remove_dir_all(&list).unwrap();

    // The list is lost, or cannot be read.
    for harm in ["", "{ half"] {
        for everything in [false, true] {
            keep(&core, Provider::Claude, KEY).unwrap();
            if harm.is_empty() {
                fs::remove_file(&list).unwrap();
            } else {
                fs::write(&list, harm).unwrap();
                // Only what is on the screen can be removed there.
                assert!(since().is_some());
                keep(&core, Provider::Claude, KEY).unwrap_err();
            }
            if everything {
                let answer = ask(&core, Command::RemoveEverything).unwrap();
                assert!(matches!(answer, Answer::Removed(None)), "{answer:?}");
            } else {
                forget(&core, Provider::Claude).unwrap();
            }
            assert!(!there() && since().is_none(), "{harm:?}");
        }
    }
}

/// Not even when openform cannot write its own list.
#[test]
fn a_session_does_not_go_on_with_a_key_that_is_gone() {
    let bench = Bench::new();
    let core = bench.core();
    keep(&core, Provider::Claude, KEY).unwrap();
    // A folder in its way lets every later writing of the list fail.
    let list = bench.data().join("agents/keys.json");
    fs::create_dir(list.with_extension("new")).unwrap();
    let ended = Cell::new(false);
    let changed = || ended.set(true);
    let keys = &core.agents.keys;
    keys.forget(&list, Provider::Claude, changed).unwrap_err();
    assert!(ended.get() && bench.keychain.read("claude-key").unwrap().is_none());
}

/// Only the program that it is for gets it, and only when the user chose it.
#[test]
fn a_key_goes_to_its_own_program_alone() {
    let bench = Bench::new();
    let core = bench.core();
    let clean = openform_processes::Environment::clean;
    let given = |provider, access| core.agents.with_key(provider, access, clean());
    let error = given(Provider::Claude, Access::Key).unwrap_err();
    assert!(error.message.contains("openform has none"), "{error:?}");
    keep(&core, Provider::Claude, KEY).unwrap();
    let expected = clean().with("ANTHROPIC_API_KEY", KEY);
    assert_eq!(given(Provider::Claude, Access::Key).unwrap(), expected);
    assert_eq!(given(Provider::Claude, Access::Account).unwrap(), clean());
    for provider in [
        Provider::Codex,
        Provider::OpenCode,
        Provider::Gemini,
        Provider::Grok,
    ] {
        assert_eq!(given(provider, Access::Key).unwrap(), clean());
    }
    // Somebody removed it in the system's own window.
    bench.keychain.forget("claude-key").unwrap();
    given(Provider::Claude, Access::Key).unwrap_err();
}

/// With Codex, which takes a key as well and can be started in this version.
#[test]
fn another_key_ends_what_used_the_old_one() {
    let bench = Bench::with(|_| Sandbox::None);
    let core = bench.core();
    let project = bench.project(&core);
    account(&bench, "key");
    choose(&core, Provider::Codex, (true, Some(Pays::Key), false)).unwrap();
    let run = RunId::new();
    let begin = |name: &str| {
        let mut seat = seat_of(Provider::Codex, &run, bench.copy(&project, name));
        seat.access = Access::Key;
        core.start_seat(&project, seat, nobody()).unwrap()
    };
    begin("a");
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowForRun).unwrap();
    ready(&core, &project, 1);
    begin("b");
    ready(&core, &project, 2);
    // A key for another program is none of its business.
    keep(&core, Provider::Claude, KEY).unwrap();
    let running = || core.agents.is_live(&project);
    assert!(running());
    core.agents.other_key(Provider::Codex);
    assert!(!running() && notes(&bench).is_empty());
    begin("c");
    question(&core, &project);
}

/// The user's own Claude Code, by way of two engines that openform brings.
#[test]
fn claude_code_starts_with_what_the_engine_manager_brings() {
    let bench = Bench::new();
    let fake = openform_fake_agent::build().unwrap();
    let exe =
        |folder: &Path, name: &str| folder.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    let core = bench.core();
    let project = bench.project(&core);
    let now = || connection(&core, Provider::Claude);
    assert_eq!(now().state, ConnectionState::NotInstalled);

    let own = exe(&bench.dir.path().join("bin"), "claude");
    fs::copy(&fake, &own).unwrap();
    let told = |name: &str| PathBuf::from(format!("{}.{name}", own.display()));
    fs::write(told("version"), "2.1.355 (Claude Code)").unwrap();
    let engines = bench.data().join("engines");
    fs::create_dir_all(&engines).unwrap();
    let says = now().says.unwrap();
    assert_eq!(now().state, ConnectionState::NotInstalled);
    assert!(
        says.contains("Node") && says.contains("Connection to Claude Code"),
        "{says}"
    );
    let node = exe(&engines, "node");
    fs::copy(&fake, &node).unwrap();
    let says = now().says.unwrap();
    assert!(
        !says.contains("Node") && says.contains("Connection to Claude Code"),
        "{says}"
    );
    let script = engines.join("adapter").join(ADAPTER_SCRIPT);
    fs::create_dir_all(script.parent().unwrap()).unwrap();
    fs::write(&script, "").unwrap();
    assert_eq!(now().state, ConnectionState::NotChecked);

    // Who pays is the user's to say, and then it has to be so.
    let error = start(&core, &project, "claude").unwrap_err();
    assert_eq!(error.code, ErrorCode::NotAllowed, "{error:?}");
    choose(&core, Provider::Claude, (true, Some(Pays::Key), false)).unwrap();
    let error = start(&core, &project, "claude").unwrap_err();
    assert!(error.message.contains("openform has none"), "{error:?}");
    keep(&core, Provider::Claude, KEY).unwrap();
    let account = PathBuf::from(format!("{}.account", node.display()));
    fs::write(&account, "key").unwrap();
    // The adapter is told to use this one, and never one of its own.
    let found = core.agents.installed(Provider::Claude).unwrap();
    let clean = openform_processes::Environment::clean;
    let real = fs::canonicalize(&own).unwrap();
    // Windows writes it with more in front than programs understand.
    let real = PathBuf::from(real.to_str().unwrap().trim_start_matches(r"\\?\"));
    let told_to_use = |file: &Path| clean().with("CLAUDE_CODE_EXECUTABLE", file);
    assert_eq!(found.environment, told_to_use(&real));
    assert_eq!(found.speaks_for.as_ref(), Some(&real));
    // An installer keeps the program elsewhere and turns the link with each update. What
    // was looked at is what is used.
    #[cfg(unix)]
    {
        let kept = real.with_file_name("kept-elsewhere");
        fs::rename(&own, &kept).unwrap();
        std::os::unix::fs::symlink(&kept, &own).unwrap();
        let found = core.agents.installed(Provider::Claude).unwrap();
        assert_eq!(found.environment, told_to_use(&kept));
        assert_eq!(found.speaks_for, Some(kept.clone()));
        fs::rename(&kept, &own).unwrap();
    }

    // A check needs the same files as a session.
    check(&core, Provider::Claude, false).unwrap();
    let begun = Instant::now();
    while open_question(&core).is_none() {
        assert!(begun.elapsed() < PATIENCE);
        std::thread::sleep(Duration::from_millis(10));
    }
    let engine_id = "claude-adapter".into();
    let error = ask(&core, Command::RemoveEngine { engine_id }).unwrap_err();
    assert!(error.message.contains("Claude Code is open"), "{error:?}");
    done(&core, Provider::Claude, Decision::Refuse);
    assert_eq!(core.agents.need("claude-adapter"), None);

    // What the adapter is made of can be changed while the user thinks.
    start(&core, &project, "claude").unwrap();
    let asked = question(&core, &project);
    fs::write(&script, "changed").unwrap();
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    let why = until(&core, &project, |all| troubles(all).pop());
    assert!(why.contains("changed after you allowed it"), "{why}");

    fs::write(told("version"), "2.1.326 (Claude Code)").unwrap();
    start(&core, &project, "claude").unwrap();
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    until(&core, &project, |all| {
        troubles(all)
            .into_iter()
            .find(|why| why.contains("2.1.326"))
    });
    fs::write(told("version"), "2.1.355 (Claude Code)").unwrap();
    let session = start(&core, &project, "claude").unwrap();
    let asked = question(&core, &project);
    let command = asked.details.command.clone().unwrap();
    assert!(
        command.contains("index.js") && command.contains("--version"),
        "{command}"
    );
    allow_start(&core, &project, 1);
    prompt(&core, &project, &session, "fake:reply");
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);

    // Its files stay for as long as it runs.
    for command in [
        Command::RemoveEngine {
            engine_id: "node".into(),
        },
        Command::RemoveEngine {
            engine_id: "claude-adapter".into(),
        },
        Command::RemoveEverything,
    ] {
        let error = ask(&core, command).unwrap_err();
        assert!(error.message.contains("Claude Code is open"), "{error:?}");
    }
    let engine_id = "ripgrep".into();
    ask(&core, Command::RemoveEngine { engine_id }).unwrap();
    // Refused as a whole: the key is there still, and is nowhere else.
    assert!(now().key_since.is_some());
    is_nowhere(&bench, &core, KEY);
    let told = format!("{:?}", of(&core, &project));
    assert!(!told.contains(KEY), "{told}");
    // A session ends with its key.
    forget(&core, Provider::Claude).unwrap();
    assert!(notes(&bench).is_empty());

    // With the plan that the user is signed in with, and no key.
    let choice = ConnectionChoice {
        on: true,
        pays: Some(Pays::Plan),
        accepts_plan_risk: true,
        crew_on_plan: false,
    };
    let provider = "claude".into();
    ask(&core, Command::ChooseConnection { provider, choice }).unwrap();
    fs::write(&account, "plan").unwrap();
    let session = start(&core, &project, "claude").unwrap();
    allow_start(&core, &project, 2);
    prompt(&core, &project, &session, "fake:reply");
    assert_eq!(end(&core, &project, 2).outcome, TurnOutcome::Completed);
    // Whoever is signed out is told where to sign in.
    core.end_session(&project, &session);
    fs::write(&account, "nobody").unwrap();
    start(&core, &project, "claude").unwrap();
    let asked = question(&core, &project);
    answer(&core, &asked, Decision::AllowOnce).unwrap();
    until(&core, &project, |all| {
        let told = troubles(all);
        let is_told = |t: &String| t.contains("claude auth login");
        told.iter().any(is_told).then_some(())
    });
    // It is told before the program has ended, and that one still needs its files.
    let limit = Instant::now() + Duration::from_secs(30);
    while core.agents.need("node").is_some() && Instant::now() < limit {
        std::thread::sleep(Duration::from_millis(20));
    }
    ask(&core, Command::RemoveEverything).unwrap();
    fs::remove_file(&node).unwrap();
    assert_eq!(now().state, ConnectionState::NotInstalled);
}

/// The page of its maker is not clear, so the user has to have read that.
#[test]
fn a_plan_with_a_warning_is_used_only_after_a_yes_to_it() {
    let bench = Bench::new();
    let core = bench.core();
    let file = bench.data().join("agents/choices.json");
    let choose = |provider: Provider, pays, accepts_plan_risk| {
        let choice = ConnectionChoice {
            on: true,
            pays: Some(pays),
            accepts_plan_risk,
            crew_on_plan: false,
        };
        let provider = provider.name().into();
        ask(&core, Command::ChooseConnection { provider, choice })
    };
    let access = |crew| super::choices::access(&file, Provider::Claude, crew);
    let accepted = |provider| connection(&core, provider).choice.accepts_plan_risk;

    let error = choose(Provider::Claude, Pays::Plan, false).unwrap_err();
    assert_eq!(error.code, ErrorCode::NotAllowed, "{error:?}");
    assert!(error.message.contains("not certain"), "{error:?}");
    choose(Provider::Claude, Pays::Plan, true).unwrap();
    assert_eq!(access(false).unwrap(), Access::Account);
    // That is not a yes to many agents at once.
    access(true).unwrap_err();

    // Nor does a yes to that outlast a time with a key.
    let with_a_crew = |pays| {
        let choice = ConnectionChoice {
            on: true,
            pays: Some(pays),
            accepts_plan_risk: true,
            crew_on_plan: true,
        };
        let provider = Provider::Claude.name().into();
        ask(&core, Command::ChooseConnection { provider, choice }).unwrap();
        connection(&core, Provider::Claude).choice.crew_on_plan
    };
    assert!(with_a_crew(Pays::Plan) && access(true).is_ok());
    assert!(!with_a_crew(Pays::Key));

    // With another choice the yes is gone, and so is one that nobody was asked for.
    choose(Provider::Claude, Pays::Key, true).unwrap();
    assert!(!accepted(Provider::Claude));
    choose(Provider::Codex, Pays::Plan, true).unwrap();
    assert!(!accepted(Provider::Codex));

    // A plan that got into the file in another way does not count.
    chosen(&file, &[(Provider::Claude, true, Some(Pays::Plan), true)]);
    for crew in [false, true] {
        let error = access(crew).unwrap_err();
        assert!(error.message.contains("not certain"), "{error:?}");
    }
}

#[test]
fn ordinary_work_in_the_project_needs_no_press() {
    let bench = Bench::new();
    fs::remove_file(bench.data().join("agents/ask-every-change")).unwrap();
    let core = bench.core();
    let project = bench.project(&core);
    // Neither the start nor the change waits for anybody.
    let session = start(&core, &project, "opencode").unwrap();
    ready(&core, &project, 1);
    prompt(&core, &project, &session, "Note it down. fake:edit");
    assert_eq!(end(&core, &project, 1).outcome, TurnOutcome::Completed);
    assert!(bench.arm().join("notes.txt").exists());
    let all = of(&core, &project);
    // What openform allowed by itself is written down as that.
    assert!(all.iter().any(|b| matches!(
        b,
        Body::ApprovalClosed(c) if c.by_rule && c.outcome == ApprovalOutcome::Allowed
    )));
    // The start and the change, and nothing was left open.
    assert_eq!(outcomes(&all), [ApprovalOutcome::Allowed; 2]);
    // The user can have every question back.
    ask(&core, Command::SetAsking { every_change: true }).unwrap();
    assert!(bench.data().join("agents/ask-every-change").exists());
}
