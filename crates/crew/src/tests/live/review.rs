//! What an independent review of this part found, as tests.

use openform_contracts::id::AgentId;
use openform_contracts::kinds::ProjectChanged;
use openform_contracts::run::AttemptState;

use super::*;
use crate::live::Live;
use crate::tests::bench::{Bench, put};
use crate::{Heard, Model, Program, Programs as _, Runs, Seat};

fn changes(desk: &Desk) -> Vec<ProjectChanged> {
    let changed = |body| match body {
        Body::ProjectChanged(changed) => Some(changed),
        _ => None,
    };
    desk.bodies().into_iter().filter_map(changed).collect()
}

/// As any program with the user's rights can do it, past openform.
fn drop_the_conditions(desk: &Desk) {
    let _ = put_conditions(desk, serde_json::json!([]));
}

/// Gives the conditions that were there before.
fn put_conditions(desk: &Desk, new: serde_json::Value) -> serde_json::Value {
    let mut tasks = fs::read_dir(desk.arm().join("tasks")).unwrap();
    let file = tasks.next().unwrap().unwrap().path();
    // openform can be writing it at this moment.
    let json = (0..50).find_map(|_| {
        let json = serde_json::from_slice(&fs::read(&file).ok()?).ok();
        json.or_else(|| {
            std::thread::sleep(Duration::from_millis(2));
            None
        })
    });
    let mut json: serde_json::Value = json.unwrap();
    let old = std::mem::replace(&mut json["done_when"], new);
    fs::write(&file, json.to_string()).unwrap();
    old
}

/// What another program changes just before openform changes the same is told as the other
/// program's, and it cannot take a check away. Codex is kept in its copy, so the user's
/// other programs may change the project while it works.
#[test]
fn a_change_by_another_program_is_never_told_as_openforms_own() {
    for pause in [30, 300, 1000] {
        let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("missing.txt")])]);
        desk.start(on_codex(&desk, "small")).unwrap();
        desk.until(only_starts, works);
        drop_the_conditions(&desk);
        std::thread::sleep(Duration::from_millis(pause));
        let stopped = |desk: &Desk| {
            desk.troubles()
                .iter()
                .any(|t| t.contains("was changed while"))
        };
        desk.until(yes, stopped);
        let outside = |c: &ProjectChanged| c.by == ChangedBy::Outside;
        assert!(changes(&desk).iter().any(outside), "{pause} ms");
        assert!(!desk.arm().join("notes.txt").exists(), "{pause} ms");
        assert_eq!(desk.states(), [TaskState::Submitted]);
        let told = desk.troubles();
        let told = told
            .iter()
            .find(|t| t.contains("was changed while"))
            .unwrap();
        assert!(told.contains("git hash-object missing.txt") && told.contains("Now: nothing."));
    }
}

/// As the message asks for, and without a new try or a pause.
#[test]
fn work_goes_on_when_its_conditions_are_put_back() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    desk.start(on_codex(&desk, "small")).unwrap();
    desk.until(only_starts, works);
    let old = put_conditions(&desk, serde_json::json!([]));
    let told = |desk: &Desk| {
        let troubles = desk.troubles();
        let all = troubles.iter().filter(|t| t.contains("was changed while"));
        all.count()
    };
    desk.until(yes, |desk| told(desk) > 0);
    // Told once for each change, and not again each time that the run looks around.
    std::thread::sleep(Duration::from_secs(4));
    assert_eq!(told(&desk), 1);
    assert!(!desk.arm().join("notes.txt").exists());
    put_conditions(&desk, old);
    desk.until(yes, over);
    assert_eq!(desk.states(), [TaskState::Accepted]);
    assert_eq!(told(&desk), 1);
}

/// The crew writes down how far its work got while the project still has its old id.
#[test]
fn a_project_that_gets_its_own_id_keeps_no_task_at_work() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    desk.start(on_codex(&desk, "small")).unwrap();
    desk.until(only_starts, works);
    let project_id = desk.project.clone();
    match desk.ask(Command::MakeIndependent { project_id }).unwrap() {
        Answer::Project(project) => desk.project = project.project.manifest.id.clone(),
        other => panic!("{other:?}"),
    }
    assert_eq!(desk.programs(), 0);
    assert_eq!(desk.state_on_disk(), "interrupted");
    desk.start(on_codex(&desk, "small")).unwrap();
}

/// OpenCode has no sandbox, so it can have been the agent itself, and openform puts the
/// conditions back (0024). The work is then judged by them.
#[test]
fn an_agent_that_can_write_everywhere_cannot_take_its_check_away() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("missing.txt")])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(only_starts, works);
    drop_the_conditions(&desk);
    let asked = desk.until(yes, |desk| {
        let all = desk.bodies();
        let mut all = all.iter();
        all.any(|b| matches!(b, Body::TestRecorded(test) if !test.passed))
    });
    assert!(asked.iter().any(is_check));
    let set_aside = |b: &Body| matches!(b, Body::ChangesSetAside(_));
    assert!(desk.bodies().iter().any(set_aside));
    let mut tasks = fs::read_dir(desk.arm().join("tasks")).unwrap();
    let file = tasks.next().unwrap().unwrap().path();
    assert!(fs::read_to_string(file).unwrap().contains("missing.txt"));
    assert!(!desk.arm().join("notes.txt").exists());
}

#[test]
fn a_crash_in_a_merge_is_told_once_and_as_the_agents() {
    let mut bench = Bench::new();
    let temp = bench.keep().unwrap();
    let base = bench.base.clone();
    drop(bench);
    let folder = base.join("desk arm").to_str().unwrap().to_owned();
    let open = || {
        let data = base.join("data");
        let computer = Computer {
            list: String::new(),
            path: "".into(),
            home: base.join("home"),
            supervisor: supervisor(),
            sandbox: super::apart,
            tools: None,
            usual: &[],
            keychain: super::no_keychain(),
            engines: |_| openform_adapters::installed::Engines::default(),
        };
        let core = Arc::new(Core::on(data.clone(), Source::Test, computer));
        crate::join(&core, data, Source::Test);
        let mut desk = Desk {
            runs: std::sync::Weak::new(),
            core: Some(core),
            project: ProjectId::new(),
            dir: TempDir::new().unwrap(),
        };
        let folder = folder.clone();
        match desk.ask(Command::OpenProject { folder }) {
            Ok(Answer::Project(opened)) => desk.project = opened.project.manifest.id.clone(),
            other => panic!("{other:?}"),
        }
        desk
    };
    // The history has the whole project from before.
    let desk = open();
    let before = changes(&desk).len();
    desk.core.as_ref().unwrap().close();
    drop(desk);

    let mut bench = Bench::open(&base);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, "notes/a.txt", "a");
    let mut parts = fs::read_dir(begun.folder.join("parts")).unwrap();
    let part = parts.next().unwrap().unwrap().path();
    let mut json: serde_json::Value = serde_json::from_slice(&fs::read(&part).unwrap()).unwrap();
    json["name"] = "Changed by the agent".into();
    fs::write(&part, json.to_string()).unwrap();
    bench.hand_in(&begun);
    *bench.history.broken.lock().unwrap() = true;
    let now = jiff::Timestamp::now();
    let merged = bench.crew.merge(&mut bench.project, &begun.attempt.id, now);
    assert!(merged.is_err());
    let row = bench.crew.attempt(&begun.attempt.id).unwrap();
    assert_eq!(row.attempt.state, AttemptState::Merged);
    drop(bench);

    let desk = open();
    let told = changes(&desk).split_off(before);
    let parts = |c: &&ProjectChanged| {
        let mut all = c.changes.iter();
        all.any(|c| matches!(c.target, openform_contracts::record::RecordRef::Part(_)))
    };
    let by: Vec<_> = told.iter().filter(parts).map(|c| &c.by).collect();
    assert!(matches!(by[..], [ChangedBy::Agent { .. }]), "{told:#?}");
    assert!(told.iter().all(|c| c.by != ChangedBy::Outside), "{told:#?}");
    drop(temp);
}

#[test]
fn a_run_starts_once_for_one_command_also_after_a_restart() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    let request = Request {
        command_id: CommandId::new(),
        command: Command::StartRun {
            project_id: desk.project.clone(),
            run: Box::new(with("opencode", Paid::Key)),
        },
    };
    let first = desk.core.as_ref().unwrap().handle(request.clone()).result;
    assert!(matches!(first, CommandResult::Done { .. }), "{first:?}");
    let core = desk.core.take().unwrap();
    core.close();
    drop(core);
    desk.open();
    let again = desk.core.as_ref().unwrap().handle(request).result;
    assert_eq!(again, first);
    let begun = |b: &&Body| matches!(b, Body::RunStarted(_));
    assert_eq!(desk.bodies().iter().filter(begun).count(), 1);
    assert_eq!(desk.now(), None);
}

/// It would not count in the limits of the run.
#[test]
fn the_user_cannot_prompt_an_agent_of_a_run() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(only_starts, works);
    let session_id = desk.all().into_iter().find_map(|e| e.context.session_id);
    let project_id = desk.project.clone();
    let prompt = Command::Prompt {
        project_id,
        session_id: session_id.unwrap(),
        text: "Do something else.".into(),
    };
    let e = desk.ask(prompt).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotAllowed);
    assert!(e.message.contains("was not sent"), "{}", e.message);
}

#[test]
fn an_agent_that_openform_does_not_know_starts_no_run() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    let e = desk.start(with("no-such", Paid::Key)).unwrap_err();
    assert_eq!(e.code, ErrorCode::Invalid);
    assert_eq!(desk.now(), None);
}

/// Whether a yes to this check can be one for the whole run.
fn lasts(desk: &Desk, program: &str, arguments: &[&str]) -> bool {
    let text = format!("{program} {arguments:?}");
    let condition = PassCondition {
        text: text.clone(),
        checked_by: Checker::Command {
            program: program.into(),
            arguments: arguments.iter().map(|a| (*a).into()).collect(),
        },
    };
    let context = Context {
        project_id: Some(desk.project.clone()),
        run_id: Some(RunId::new()),
        ..Context::default()
    };
    let core = Arc::downgrade(desk.core.as_ref().unwrap());
    let check = Check::new(core, &condition, &desk.arm(), context).unwrap();
    std::thread::scope(|scope| {
        scope.spawn(|| drop(check.wait()));
        let begun = Instant::now();
        let asked = loop {
            let asked = desk.bodies().into_iter().find_map(|body| match body {
                Body::ApprovalRequested(asked) if asked.title.contains(&*text) => Some(asked),
                _ => None,
            });
            if let Some(asked) = asked {
                break asked;
            }
            assert!(begun.elapsed() < PATIENCE);
            std::thread::sleep(Duration::from_millis(10));
        };
        check.close();
        asked.choices.contains(&Decision::AllowForRun)
    })
}

#[test]
fn a_check_that_reads_a_script_is_allowed_once_at_a_time() {
    let desk = Desk::new(vec![]);
    let script = desk.arm().join(if cfg!(windows) {
        "tools/check.exe"
    } else {
        "tools/check"
    });
    fs::create_dir_all(script.parent().unwrap()).unwrap();
    fs::copy(openform_fake_agent::build().unwrap(), &script).unwrap();
    let name = script.strip_prefix(desk.arm()).unwrap().to_str().unwrap();
    let name = name.replace('\\', "/");
    assert!(lasts(&desk, &name, &["motion"]));
    assert!(!lasts(&desk, &name, &["openform.json"]));
    assert!(!lasts(&desk, &name, &["--settings=openform.json"]));
    assert!(!lasts(&desk, "git", &["status"]));
}

/// A yes for the run was for the script as it was.
#[cfg(unix)]
#[test]
fn a_yes_for_the_run_is_no_yes_to_another_script() {
    use std::os::unix::fs::PermissionsExt;
    let script = PassCondition {
        text: "the script passes".into(),
        checked_by: Checker::Command {
            program: "tools/check".into(),
            arguments: vec![],
        },
    };
    let conditions = vec![script, has("notes.txt")];
    let desk = Desk::new(vec![task("Note", "fake:edit", conditions)]);
    let ran = desk.dir.path().join("ran");
    let put = |word: &str| {
        let file = desk.arm().join("tools/check");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let text = format!("#!/bin/sh\necho {word} >> {}\n", ran.display());
        fs::write(&file, text).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    };
    put("first");
    desk.start(with("opencode", Paid::Key)).unwrap();
    let is_script = |a: &ApprovalRequested| a.title.contains("script passes");
    let once = |a: &ApprovalRequested| match (is_script(a), is_check(a)) {
        (true, _) => Some(Decision::AllowForRun),
        (_, true) => None,
        _ => Some(Decision::AllowOnce),
    };
    desk.until(once, |_| ran.exists());
    put("second");
    let asked_again = |desk: &Desk| {
        let mut asked = 0;
        for body in desk.bodies() {
            match body {
                Body::ApprovalRequested(a) if is_script(&a) => asked += 1,
                _ => {}
            }
        }
        asked > 1
    };
    let mut change = desk.arm();
    change.push("user.txt");
    fs::write(change, "something else").unwrap();
    // The other check holds the work until then, and the user edits meanwhile.
    desk.until(
        |a| (!is_script(a)).then_some(Decision::AllowOnce),
        asked_again,
    );
    assert_eq!(fs::read_to_string(&ran).unwrap(), "first\n");
}

#[test]
fn a_question_is_closed_before_its_run_ends() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![has("notes.txt")])]);
    let run_id = desk.start(with("opencode", Paid::Key)).unwrap();
    let asks = |desk: &Desk| {
        let mut all = desk.bodies().into_iter();
        all.any(|b| matches!(b, Body::ApprovalRequested(a) if is_check(&a)))
    };
    desk.until(|a| (!is_check(a)).then_some(Decision::AllowOnce), asks);
    let project_id = desk.project.clone();
    desk.ask(Command::StopRun { project_id, run_id }).unwrap();
    desk.until(|_| None, over);
    let at = |is: fn(&Body) -> bool| desk.bodies().iter().rposition(is).unwrap();
    let closed = at(|b| matches!(b, Body::ApprovalClosed(_)));
    assert!(closed < at(|b| matches!(b, Body::RunEnded(_))));
}

/// An agent of the run `run`, as the runner starts it.
fn agent(desk: &Desk, run: &RunId, heard: Heard) -> Result<Arc<dyn Program>, CommandError> {
    let live = Live {
        core: Arc::downgrade(desk.core.as_ref().unwrap()),
        source: Source::Test,
    };
    let project = desk.project.as_str();
    let folder = format!("data/crew/{project}/copies/a");
    let folder = fs::canonicalize(desk.dir.path()).unwrap().join(folder);
    fs::create_dir_all(&folder).unwrap();
    let seat = Seat {
        model: Model {
            provider: "opencode".into(),
            name: None,
            paid: Paid::Key,
        },
        folder,
        context: Context {
            project_id: Some(desk.project.clone()),
            run_id: Some(run.clone()),
            agent_id: Some(AgentId::new()),
            ..Context::default()
        },
        at_once: 1,
    };
    live.open(seat, heard)
}

/// Otherwise the end of an earlier turn that is told twice would end the next one.
#[test]
fn the_end_of_a_turn_says_which_turn_it_was() {
    let desk = Desk::new(vec![]);
    let (tell, ended) = std::sync::mpsc::channel();
    let heard: Heard = Arc::new(move |turn, body| {
        if matches!(body, Body::TurnEnded(_)) {
            tell.send(turn.cloned()).unwrap();
        }
    });
    let program = agent(&desk, &RunId::new(), heard).unwrap();
    std::thread::scope(|scope| {
        let turn = scope.spawn(|| {
            program.ready().unwrap();
            program.prompt("fake:edit").unwrap()
        });
        desk.until(yes, |_| turn.is_finished());
        let turn = turn.join().unwrap();
        desk.until(yes, |_| match ended.try_recv() {
            Ok(of) => {
                assert_eq!(of.as_ref(), Some(&turn));
                true
            }
            Err(_) => false,
        });
    });
    program.close();
}

/// A yes for the run must not outlive it.
#[test]
fn a_run_that_is_over_starts_no_agent_any_more() {
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    let run = desk.start(with("opencode", Paid::Key)).unwrap();
    let all = |asked: &ApprovalRequested| {
        Some(match asked.asked_by {
            ApprovalAsker::Openform => Decision::AllowForRun,
            ApprovalAsker::Agent => Decision::AllowOnce,
        })
    };
    desk.until(all, over);
    let late = agent(&desk, &run, Arc::new(|_, _| {})).and_then(|program| program.ready());
    let e = late.unwrap_err();
    assert!(e.message.contains("the run ended"), "{e:?}");
}

/// In the same folder too, where nothing else about the command is different.
#[cfg(unix)]
#[test]
fn a_yes_for_the_run_is_for_the_script_as_it_was() {
    use std::os::unix::fs::PermissionsExt;
    let desk = Desk::new(vec![]);
    let file = desk.arm().join("tools/check");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let context = Context {
        project_id: Some(desk.project.clone()),
        run_id: Some(RunId::new()),
        ..Context::default()
    };
    let script = PassCondition {
        text: "the script passes".into(),
        checked_by: Checker::Command {
            program: "tools/check".into(),
            arguments: vec![],
        },
    };
    let asked = |text: &str| {
        fs::write(&file, text).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        let core = Arc::downgrade(desk.core.as_ref().unwrap());
        let check = Check::new(core, &script, &desk.arm(), context.clone()).unwrap();
        std::thread::scope(|scope| {
            let ran = scope.spawn(|| check.wait());
            let answered = desk.until(|_| Some(Decision::AllowForRun), |_| ran.is_finished());
            ran.join().unwrap().unwrap();
            answered.len()
        })
    };
    assert_eq!(asked("#!/bin/sh\ntrue\n"), 1);
    assert_eq!(asked("#!/bin/sh\ntrue\n"), 0);
    assert_eq!(asked("#!/bin/sh\nfalse\n"), 1);
}

/// The core knows the agents and ends them itself. A check is known to the crew alone.
#[cfg(unix)]
#[test]
fn closing_openform_ends_a_check_that_runs() {
    use std::os::unix::fs::PermissionsExt;
    let script = PassCondition {
        text: "the script passes".into(),
        checked_by: Checker::Command {
            program: "tools/check".into(),
            arguments: vec![],
        },
    };
    let desk = Desk::new(vec![task("Note", "fake:edit", vec![script])]);
    let ran = desk.dir.path().join("ran");
    let file = desk.arm().join("tools/check");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let text = format!("#!/bin/sh\ntouch {}\nsleep 100\n", ran.display());
    fs::write(&file, text).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    desk.start(with("opencode", Paid::Key)).unwrap();
    desk.until(yes, |_| ran.exists());
    assert!(desk.programs() > 0);
    desk.core.as_ref().unwrap().close();
    assert_eq!(desk.programs(), 0);
}

/// openform can learn of the closing and the opening in one word.
#[test]
fn a_project_that_was_opened_anew_gets_a_crew_of_its_own() {
    let mut desk = Desk::new(vec![task("Note", "fake:edit", vec![])]);
    let core = desk.core.clone().unwrap();
    let live = Arc::new(Live {
        core: Arc::downgrade(&core),
        source: Source::Test,
    });
    let data = desk.dir.path().join("other");
    let runs = Runs::new(data, Source::Test, live.clone(), live);
    let before = core.history_for_work(&desk.project).unwrap();
    let crews: &dyn openform_core::Crews = &runs;
    crews.now_open(vec![(desk.project.clone(), before.clone())]);
    let run = runs.start(&desk.project, with("opencode", Paid::Key));
    let run = run.unwrap().run_id;
    // The same project again changes nothing.
    crews.now_open(vec![(desk.project.clone(), before)]);
    assert_eq!(runs.read(&desk.project).unwrap().unwrap().run_id, run);

    desk.close_project();
    desk.open_project();
    let after = core.history_for_work(&desk.project).unwrap();
    crews.now_open(vec![(desk.project.clone(), after)]);
    assert_eq!(runs.read(&desk.project).unwrap(), None);
}
