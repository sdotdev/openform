//! A planning agent proposes tasks, and the user says which of them count.

use openform_contracts::id::TaskId;
use openform_contracts::kinds::{ChangedBy, Discipline};
use openform_contracts::project::Task;
use openform_contracts::record::{Edit, ProjectRecord};
use openform_contracts::run::{OpenWork, WorkDecision};

use super::*;

/// The task "a" is the planning, and "b" and "c" are ordinary ones.
fn planning(acts: &[Act]) -> App {
    let app = App::with(&[("a", acts)], |bench| {
        bench.set_task("a", |t| t.discipline = Some(Discipline::Lead));
    });
    app.start(NewRun {
        only: vec![id("a")],
        ..new(vec![plan()])
    })
    .unwrap();
    app
}

fn tasks(app: &App) -> Vec<Task> {
    let project = app.world.project.lock().unwrap();
    project.as_ref().unwrap().project().tasks.clone()
}

fn proposed(app: &App) -> (AttemptId, OpenWork) {
    let (attempt, work, open) = app.waits("a");
    assert_eq!(work.changes, vec![]);
    (attempt, open)
}

fn take(
    app: &App,
    attempt: &AttemptId,
    open: &OpenWork,
    tasks: Vec<Task>,
) -> Result<(), CommandError> {
    let seen = open.seen.clone().unwrap();
    app.decide(attempt, WorkDecision::TakeTasks { seen, tasks })
}

#[test]
fn proposed_tasks_count_when_the_user_says_so_and_as_they_changed_them() {
    let app = planning(&[Act::Proposes]);
    let before = tasks(&app);
    let (attempt, open) = proposed(&app);
    // The first file could not be read, and the agent heard of that.
    assert_eq!(app.asked(), 2);
    {
        let agents = app.world.agents.lock().unwrap();
        let asked = agents[0].asked.lock().unwrap();
        for part in [
            "proposed-tasks.json",
            "r1: Lifts 200 g",
            "- b (queued): Task b",
        ] {
            assert!(asked[0].contains(part), "{part:?} in {}", asked[0]);
        }
        assert!(!asked[0].contains("- a ("), "{}", asked[0]);
        assert!(asked[1].contains("cannot be read"), "{}", asked[1]);
    }
    // Nothing counts yet, and nobody began anything.
    assert!(!open.changed_nothing);
    assert_eq!(tasks(&app).len(), before.len());
    assert_eq!(app.file("proposed-tasks.json"), None);
    let [lid, paint] = &open.proposed[..] else {
        panic!("{:?}", open.proposed);
    };
    assert_eq!(paint.waits_for.len(), 2);
    assert!(paint.waits_for.contains(&lid.id) && paint.waits_for.contains(&id("b")));
    assert_eq!(paint.done_when[0].checked_by, Checker::User);
    assert!(
        matches!(&lid.done_when[0].checked_by, Checker::Command { program, .. } if program == "check")
    );
    // An ordinary yes to the work is not one to the tasks.
    let seen = open.seen.clone().unwrap();
    assert!(app.decide(&attempt, WorkDecision::Accept { seen }).is_err());
    assert_eq!(app.state("a"), TaskState::Submitted);

    let mine = Task {
        title: "Paint the lid blue".into(),
        waits_for: vec![id("b")],
        ..paint.clone()
    };
    take(&app, &attempt, &open, vec![mine.clone()]).unwrap();
    app.accepted("a");
    let after = tasks(&app);
    assert_eq!(after.len(), before.len() + 1);
    assert_eq!(after.iter().find(|t| t.id == mine.id), Some(&mine));
    // The run was only for the planning, and nobody begins the new task by themselves.
    until("the end", || app.read().is_none());
    assert_eq!(
        (app.state("b"), app.state("c")),
        (TaskState::Queued, TaskState::Queued)
    );
    assert_eq!(app.begun(), 1);
}

#[test]
fn what_was_not_proposed_or_could_never_start_is_refused() {
    let app = planning(&[Act::Proposes]);
    let (attempt, open) = proposed(&app);
    let [lid, paint] = &open.proposed[..] else {
        panic!("{:?}", open.proposed);
    };
    let with = |task: &Task, change: &dyn Fn(&mut Task)| {
        let mut task = task.clone();
        change(&mut task);
        task
    };
    let count = tasks(&app).len();
    let cases = [
        ("not proposed", vec![with(lid, &|t| t.id = TaskId::new())]),
        ("not proposed", vec![with(lid, &|t| t.id = id("b"))]),
        ("there twice", vec![lid.clone(), lid.clone()]),
        ("needs a title", vec![with(lid, &|t| t.title = " ".into())]),
        ("left out", vec![paint.clone()]),
        (
            "planning itself",
            vec![with(lid, &|t| t.discipline = Some(Discipline::Lead))],
        ),
        (
            "wait for each other",
            vec![
                with(lid, &|t| t.waits_for = vec![paint.id.clone()]),
                paint.clone(),
            ],
        ),
    ];
    for (why, tasks) in cases {
        let e = take(&app, &attempt, &open, tasks).unwrap_err();
        assert!(e.message.contains(why), "{why:?} in {}", e.message);
    }
    let old = OpenWork {
        seen: Some("something else".into()),
        ..open.clone()
    };
    assert!(take(&app, &attempt, &old, vec![lid.clone()]).is_err());
    assert_eq!(
        (tasks(&app).len(), app.state("a")),
        (count, TaskState::Submitted)
    );
    // None of them is an answer as well.
    take(&app, &attempt, &open, vec![]).unwrap();
    app.accepted("a");
    assert_eq!(tasks(&app).len(), count);
}

/// openform can end after the tasks were added and before the planning was done.
#[test]
fn a_task_that_was_already_added_stays_as_it_is() {
    let app = planning(&[Act::Proposes]);
    let (attempt, open) = proposed(&app);
    let there = Task {
        title: "Print the lid in blue".into(),
        ..open.proposed[0].clone()
    };
    {
        let mut project = app.world.project.lock().unwrap();
        let add = Edit::Write {
            record: Box::new(ProjectRecord::Task(there.clone())),
            based_on: None,
        };
        let project = project.as_mut().unwrap();
        project.change(&[add], &ChangedBy::User).unwrap();
    }
    take(&app, &attempt, &open, open.proposed.clone()).unwrap();
    app.accepted("a");
    let after = tasks(&app);
    assert_eq!(after.iter().filter(|t| t.id == there.id).count(), 1);
    assert_eq!(after.iter().find(|t| t.id == there.id), Some(&there));
    assert!(after.iter().any(|t| t.id == open.proposed[1].id));
}

#[test]
fn a_planning_agent_that_changes_the_project_is_told_and_its_changes_never_come_in() {
    let app = planning(&[Act::ProposesAndWorks]);
    until("the end of its tries", || {
        app.attempt("a").is_some() && app.asked() > 2 && app.state("a") != TaskState::Running
    });
    assert_ne!(app.state("a"), TaskState::Accepted);
    let agents = app.world.agents.lock().unwrap();
    let asked = agents[0].asked.lock().unwrap();
    assert!(asked[2].contains("while it plans"), "{}", asked[2]);
    drop(asked);
    drop(agents);
    assert_eq!(app.file("notes/a.txt"), None);
}

#[test]
fn a_proposal_that_goes_back_is_the_start_of_the_next_one() {
    let app = planning(&[Act::Proposes, Act::Proposes]);
    let (attempt, open) = proposed(&app);
    let why = "The lid needs a hinge.".to_owned();
    app.decide(
        &attempt,
        WorkDecision::SendBack {
            why: why.clone(),
            again: true,
        },
    )
    .unwrap();
    until("the next one", || {
        app.attempt("a").is_some_and(|now| now != attempt)
    });
    let (second, again) = proposed(&app);
    assert_ne!(second, attempt);
    let agents = app.world.agents.lock().unwrap();
    let all: Vec<String> = agents
        .iter()
        .flat_map(|a| a.asked.lock().unwrap().clone())
        .collect();
    drop(agents);
    let told = all
        .iter()
        .find(|text| text.contains(&why))
        .expect("the reason");
    let list = told.split("## What was proposed before").nth(1);
    assert!(
        list.is_some_and(|list| list.contains("Print the lid")),
        "{told}"
    );
    // The tasks of the first one are gone, and those of the second are its own.
    assert!(take(&app, &second, &again, vec![open.proposed[0].clone()]).is_err());
    take(&app, &second, &again, again.proposed.clone()).unwrap();
    app.accepted("a");
}

/// The project can have a file of the same name, whatever it is for.
#[test]
fn a_file_of_that_name_in_the_project_stays_and_is_no_proposal() {
    const MINE: &str = "[\"mine\"]";
    for (acts, told) in [
        (vec![Act::Proposes], "cannot be read"),
        (vec![Act::Nothing], "was in the project before"),
    ] {
        let works = acts == [Act::Proposes];
        let app = App::with(&[("a", &acts)], |bench| {
            put(bench.root(), "proposed-tasks.json", MINE);
            bench.set_task("a", |t| t.discipline = Some(Discipline::Lead));
        });
        app.start(NewRun {
            only: vec![id("a")],
            ..new(vec![plan()])
        })
        .unwrap();
        if works {
            let (attempt, open) = proposed(&app);
            take(&app, &attempt, &open, open.proposed.clone()).unwrap();
            app.accepted("a");
        } else {
            until("the second try", || app.asked() > 1);
        }
        let agents = app.world.agents.lock().unwrap();
        let asked = agents[0].asked.lock().unwrap();
        assert!(asked[1].contains(told), "{}", asked[1]);
        drop(asked);
        drop(agents);
        assert_eq!(app.file("proposed-tasks.json").as_deref(), Some(MINE));
    }
}

/// The user made the planning task by hand, and it has a condition of its own.
#[test]
fn tasks_are_added_only_when_that_ends_the_planning() {
    let looks_right = PassCondition {
        text: "It is a good plan".into(),
        checked_by: Checker::User,
    };
    let app = App::with(&[("a", &[Act::Proposes])], |bench| {
        bench.set_task("a", |t| {
            t.discipline = Some(Discipline::Lead);
            t.done_when = vec![looks_right.clone()];
        });
    });
    app.start(NewRun {
        only: vec![id("a")],
        ..new(vec![plan()])
    })
    .unwrap();
    let (attempt, open) = proposed(&app);
    let count = tasks(&app).len();
    let e = take(&app, &attempt, &open, open.proposed.clone()).unwrap_err();
    assert!(e.message.contains("still open"), "{e:?}");
    assert_eq!(tasks(&app).len(), count);
    let confirm = WorkDecision::Confirm {
        condition: looks_right,
        seen: open.seen.unwrap(),
        note: String::new(),
    };
    app.decide(&attempt, confirm).unwrap();
    let (_, open) = proposed(&app);
    assert_eq!(open.proposed.len(), 2);
    take(&app, &attempt, &open, open.proposed.clone()).unwrap();
    app.accepted("a");
    assert_eq!(tasks(&app).len(), count + 2);
}

/// A run for planning looks at no other work, so what the user decides about that has
/// to take effect without it.
#[test]
fn finished_work_is_decided_while_another_run_plans() {
    let looks_right = PassCondition {
        text: "It looks right".into(),
        checked_by: Checker::User,
    };
    let app = App::with(&[("a", &[Act::Proposes])], |bench| {
        bench.set_task("a", |t| t.discipline = Some(Discipline::Lead));
        bench.set_task("b", |t| t.done_when = vec![looks_right.clone()]);
    });
    let begin = |task| {
        let only = vec![id(task)];
        let new = NewRun {
            only,
            ..new(vec![plan()])
        };
        app.start(new).unwrap().run_id
    };
    let first = begin("b");
    let (work, _, open) = app.waits("b");
    app.runs.stop(&app.id, &first).unwrap();
    until("the end", || app.read().is_none());
    begin("a");
    let _planned = proposed(&app);
    let e = app.decide(&work, WorkDecision::CheckAgain).unwrap_err();
    assert!(e.message.contains("only for other tasks"), "{e:?}");
    let confirm = WorkDecision::Confirm {
        condition: looks_right,
        seen: open.seen.unwrap(),
        note: String::new(),
    };
    app.decide(&work, confirm).unwrap();
    assert_eq!(app.state("b"), TaskState::Accepted);
    assert_eq!(app.file("notes/b.txt").as_deref(), Some("done"));
}

#[test]
fn a_run_for_a_task_that_is_not_there_does_not_begin() {
    let app = App::new(&[]);
    let only = vec![id("a"), TaskId::new()];
    let e = app
        .start(NewRun {
            only,
            ..new(vec![plan()])
        })
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    assert_eq!(app.read(), None);
}
