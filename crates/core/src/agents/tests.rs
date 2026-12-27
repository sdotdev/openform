//! With the fake agent in the place of OpenCode, as a real program.
#![allow(clippy::disallowed_methods)]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command as Shell;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use openform_adapters::{Access, Provider};
use openform_contracts::command::{
    Answer, Command, CommandError, CommandResult, ErrorCode, Request, SetAside,
};
use openform_contracts::event::{Context, Source, StreamId};
use openform_contracts::id::{ApprovalId, CommandId, ProjectId, RunId, SessionId};
use openform_contracts::kinds::{
    ApprovalAsker, ApprovalOutcome, ApprovalRequested, Body, ChangedBy, ChangesSetAside, Decision,
    NotTaken, TurnEnded, TurnOutcome,
};
use openform_contracts::project::Notice;
use openform_contracts::record::{ProjectRecord, RecordRef, Revision};
use openform_gate::Wanted;
use tempfile::TempDir;

use super::Computer;
use super::choices::{Choice, Pays, access};
use crate::Core;

const PATIENCE: Duration = Duration::from_secs(60);

/// Cargo does not build another package's programs.
fn supervisor() -> PathBuf {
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
}

impl Bench {
    fn new() -> Self {
        let this = Self {
            dir: TempDir::new().unwrap(),
        };
        let fake = openform_fake_agent::build().unwrap();
        let bin = this.dir.path().join("bin");
        fs::create_dir(&bin).unwrap();
        for name in ["opencode", "rg"] {
            // A copy could still be open for writing when another test starts it.
            #[cfg(unix)]
            std::os::unix::fs::symlink(&fake, bin.join(name)).unwrap();
            #[cfg(windows)]
            fs::copy(&fake, bin.join(name).with_extension("exe")).unwrap();
        }
        this
    }

    fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }

    fn arm(&self) -> PathBuf {
        fs::canonicalize(self.dir.path()).unwrap().join("arm")
    }

    fn core(&self) -> Core {
        let computer = Computer {
            path: self.dir.path().join("bin").into(),
            home: self.dir.path().join("home"),
            supervisor: supervisor(),
        };
        Core::on(self.data(), Source::Test, computer)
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
                Choice {
                    on,
                    pays,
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
        home: bench.dir.path().join("home"),
        supervisor: supervisor(),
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
