//! What the user decides about finished work, as the screen sends it.

use openform_contracts::id::{ConflictId, TaskId};
use openform_contracts::kinds::ChangedBy;
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::run::{ConflictAnswer, OpenWork, TaskChoice, Work, WorkDecision};

use super::*;

impl App {
    /// The last attempt at this task.
    pub(super) fn attempt(&self, task: &str) -> Option<AttemptId> {
        let events = self.history.events();
        let mut begun = events.iter().rev().filter(|e| {
            matches!(e.known(), Some(Body::AttemptStarted(_)))
                && e.context.task_id == Some(id(task))
        });
        begun.next().and_then(|e| e.context.attempt_id.clone())
    }

    /// The finished work of this task, once it waits for the user.
    pub(super) fn waits(&self, task: &str) -> (AttemptId, Work, OpenWork) {
        until("finished work", || self.state(task) == TaskState::Submitted);
        let attempt = self.attempt(task).unwrap();
        let work = self.runs.work(&self.id, &attempt).unwrap();
        let open = work.open.clone().unwrap();
        (attempt, work, open)
    }

    pub(super) fn state(&self, task: &str) -> TaskState {
        let project = self.world.project.lock().unwrap();
        let tasks = &project.as_ref().unwrap().project().tasks;
        tasks.iter().find(|t| t.id == id(task)).unwrap().state
    }

    pub(super) fn decide(
        &self,
        attempt: &AttemptId,
        decision: WorkDecision,
    ) -> Result<(), CommandError> {
        self.runs.decide_work(&self.id, attempt, decision)
    }

    pub(super) fn file(&self, path: &str) -> Option<String> {
        let project = self.world.project.lock().unwrap();
        std::fs::read_to_string(project.as_ref().unwrap().root().join(path)).ok()
    }

    pub(super) fn accepted(&self, task: &str) {
        until("the merge", || self.state(task) == TaskState::Accepted);
    }
}

fn only(task: &'static str, checked_by: Option<Checker>) -> impl FnOnce(&mut Bench) {
    move |bench| {
        for other in ["a", "b", "c"].into_iter().filter(|other| *other != task) {
            bench.set_task(other, |t| t.state = TaskState::Cancelled);
        }
        let text = "It looks right".into();
        let condition = checked_by.map(|checked_by| PassCondition { text, checked_by });
        bench.set_task(task, |t| t.done_when = condition.into_iter().collect());
    }
}

#[test]
fn work_goes_into_the_project_when_the_user_has_decided_all_of_it() {
    let app = App::with(&[("a", &[Act::Meddles])], only("a", Some(Checker::User)));
    app.start(new(vec![plan()])).unwrap();
    let (attempt, work, open) = app.waits("a");
    let seen = open.seen.unwrap();
    let changed: Vec<_> = work.changes.iter().map(|c| c.path.as_str()).collect();
    assert!(changed.contains(&"notes/same.txt") && changed.contains(&".vscode/settings.json"));
    assert!(!open.changed_nothing);
    let [condition] = &open.conditions[..] else {
        panic!("{:?}", open.conditions);
    };
    assert!(!condition.met);
    let [obeyed] = &open.obeyed[..] else {
        panic!("{:?}", open.obeyed);
    };
    assert!(obeyed.why.contains("VS Code"), "{obeyed:?}");
    let [password] = &open.left_out[..] else {
        panic!("{:?}", open.left_out);
    };
    assert!(password.path == ".env" && password.can_take);

    let confirm = |seen: &str| WorkDecision::Confirm {
        condition: condition.condition.clone(),
        seen: seen.into(),
        note: "I tried it.".into(),
    };
    let agree = |seen: &str| WorkDecision::Agree {
        path: obeyed.path.clone(),
        seen: seen.into(),
    };
    // A yes to something else than what is there counts for nothing.
    for wrong in [confirm("other"), agree("other")] {
        assert!(app.decide(&attempt, wrong).is_err());
    }
    let early = WorkDecision::Accept { seen: seen.clone() };
    let e = app.decide(&attempt, early).unwrap_err();
    assert!(e.message.contains("still open"), "{e:?}");
    app.decide(&attempt, confirm(&seen)).unwrap();
    app.decide(&attempt, agree(&seen)).unwrap();
    let (_, _, open) = app.waits("a");
    assert!(open.conditions[0].met && open.obeyed.is_empty());
    assert_eq!(open.conditions[0].evidence.as_deref(), Some("I tried it."));
    assert_eq!(app.file("notes/same.txt"), None);
    let leave = WorkDecision::LeftOut {
        path: ".env".into(),
        take: false,
    };
    app.decide(&attempt, leave).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.state("a"), TaskState::Accepted);
    assert_eq!(app.file("notes/same.txt").as_deref(), Some("a"));
    assert_eq!(app.file(".env"), None);
    let work = app.runs.work(&app.id, &attempt).unwrap();
    assert_eq!(work.open, None);
    assert!(app.decide(&attempt, confirm(&seen)).is_err());
}

#[test]
fn the_user_says_which_of_two_changes_stays() {
    let acts: &[(&str, &[Act])] = &[("a", &[Act::Meddles]), ("b", &[Act::Meddles])];
    let app = App::with(acts, |bench| {
        bench.set_task("c", |t| t.state = TaskState::Cancelled);
        for task in ["a", "b"] {
            bench.set_task(task, |t| t.done_when.clear());
        }
        bench.set_task("b", |t| t.waits_for.clear());
    });
    app.start(new(vec![plan()])).unwrap();
    let clear = |task: &str| {
        let (attempt, _, open) = app.waits(task);
        if open.conflicts.is_empty() {
            for path in open.left_out {
                let (path, take) = (path.path, false);
                app.decide(&attempt, WorkDecision::LeftOut { path, take })
                    .unwrap();
            }
            for one in open.obeyed {
                let (path, seen) = (one.path, open.seen.clone().unwrap());
                app.decide(&attempt, WorkDecision::Agree { path, seen })
                    .unwrap();
            }
        }
    };
    app.waits("a");
    app.waits("b");
    clear("a");
    app.accepted("a");
    let (attempt, _, open) = app.waits("b");
    assert_eq!(open.seen, None);
    let [conflict] = &open.conflicts[..] else {
        panic!("{:?}", open.conflicts);
    };
    let settle = |conflict_id: ConflictId, answer| WorkDecision::Settle {
        conflict_id,
        answer,
    };
    let wrong = settle(ConflictId::new(), ConflictAnswer::Attempt);
    let e = app.decide(&attempt, wrong).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // It is on the screen of this work, and not on that of the other.
    let (other, answer) = (app.attempt("a").unwrap(), ConflictAnswer::Attempt);
    let elsewhere = app.decide(&other, settle(conflict.id.clone(), answer));
    assert_eq!(elsewhere.unwrap_err().code, ErrorCode::NotFound);
    // Only a pin can have both.
    let both = settle(conflict.id.clone(), ConflictAnswer::Both);
    assert!(app.decide(&attempt, both).is_err());
    let answer = ConflictAnswer::Text("from both".into());
    app.decide(&attempt, settle(conflict.id.clone(), answer))
        .unwrap();
    clear("b");
    app.accepted("b");
    assert_eq!(app.file("notes/same.txt").as_deref(), Some("from both"));
}

#[test]
fn work_that_changed_nothing_is_taken_or_sent_back_with_a_reason() {
    let app = App::with(&[("a", &[Act::Nothing, Act::Nothing])], only("a", None));
    app.start(new(vec![plan()])).unwrap();
    let (attempt, work, open) = app.waits("a");
    assert!(open.changed_nothing && work.changes.is_empty());
    let back = WorkDecision::SendBack {
        why: "The lid is missing.".into(),
        again: true,
    };
    app.decide(&attempt, back).unwrap();
    until("the second", || app.asked() == 2);
    let agents = app.world.agents.lock().unwrap().clone();
    let asked = agents.iter().flat_map(|a| a.asked.lock().unwrap().clone());
    let last = asked.last().unwrap();
    assert!(last.contains("The lid is missing."), "{last}");
    let (second, _, open) = app.waits("a");
    assert_ne!(second, attempt);
    let old = WorkDecision::Accept {
        seen: "other".into(),
    };
    assert!(app.decide(&second, old).is_err());
    let seen = open.seen.unwrap();
    app.decide(&second, WorkDecision::Accept { seen }).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.state("a"), TaskState::Accepted);
}

#[test]
fn a_check_that_did_not_run_is_run_again_when_the_user_says_so() {
    let command = Checker::Command {
        program: "make".into(),
        arguments: vec![],
    };
    let app = App::with(&[], only("a", Some(command)));
    let goes = |how| {
        let mut all = app.world.goes.lock().unwrap();
        all.insert("It looks right".into(), how);
    };
    goes(Goes::NotAllowed);
    let run = app.start(new(vec![plan()])).unwrap().run_id;
    until("the word on that", || {
        !app.world.problems.lock().unwrap().is_empty()
    });
    let (attempt, _, open) = app.waits("a");
    // Nobody can say that a command passed.
    let condition = open.conditions[0].condition.clone();
    let (seen, note) = (open.seen.unwrap(), String::new());
    let confirm = WorkDecision::Confirm {
        condition,
        seen,
        note,
    };
    let e = app.decide(&attempt, confirm).unwrap_err();
    assert!(e.message.contains("A command checks this"), "{e:?}");
    goes(Goes::Well);
    app.decide(&attempt, WorkDecision::CheckAgain).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.state("a"), TaskState::Accepted);
    let e = app.decide(&attempt, WorkDecision::CheckAgain).unwrap_err();
    assert!(e.next_step.contains("Start a run"), "{e:?}");
    drop(run);
}

/// The user closes openform with work that waits for them, and decides the next day.
#[test]
fn decisions_need_no_run() {
    let app = App::with(&[], only("a", Some(Checker::Reviewer)));
    let run = app.start(new(vec![plan()])).unwrap().run_id;
    let (attempt, ..) = app.waits("a");
    app.runs.stop(&app.id, &run).unwrap();
    until("the end", || app.read().is_none());
    app.runs.close(&app.id);
    app.runs.opened(&app.id).unwrap();
    let (_, _, open) = app.waits("a");
    let decision = WorkDecision::Confirm {
        condition: open.conditions[0].condition.clone(),
        seen: open.seen.unwrap(),
        note: String::new(),
    };
    app.decide(&attempt, decision).unwrap();
    assert_eq!(app.state("a"), TaskState::Accepted);
    assert_eq!(app.file("notes/a.txt").as_deref(), Some("done"));
}

/// The last decision about it says nothing about whether it is done.
#[test]
fn work_that_changed_nothing_does_not_come_in_by_itself() {
    let app = App::with(&[("a", &[Act::Forgets])], only("a", None));
    let run = app.start(new(vec![plan()])).unwrap().run_id;
    let (attempt, _, open) = app.waits("a");
    assert!(open.changed_nothing);
    app.runs.stop(&app.id, &run).unwrap();
    until("the end", || app.read().is_none());
    let (path, take) = (".env".into(), false);
    app.decide(&attempt, WorkDecision::LeftOut { path, take })
        .unwrap();
    let (_, _, open) = app.waits("a");
    assert!(open.changed_nothing && open.left_out.is_empty());
    let seen = open.seen.unwrap();
    app.decide(&attempt, WorkDecision::Accept { seen }).unwrap();
    assert_eq!(app.state("a"), TaskState::Accepted);
}

#[test]
fn a_task_that_did_not_end_well_goes_on_starts_again_or_is_dropped() {
    let app = App::with(
        &[("a", &[Act::Dies, Act::Dies, Act::Dies])],
        only("a", None),
    );
    let choose = |choice| app.runs.decide_task(&app.id, &id("a"), choice);
    app.start(new(vec![plan()])).unwrap();
    let cut = |times: usize| {
        until("the end of the agent", || {
            app.asked() == times && app.state("a") == TaskState::Interrupted
        });
    };
    cut(1);
    let work = app.runs.work(&app.id, &app.attempt("a").unwrap()).unwrap();
    assert_eq!(work.open, None);
    assert_eq!(work.changes.len(), 1);
    choose(TaskChoice::Continue).unwrap();
    cut(2);
    let second = app
        .history
        .count(|_, body| matches!(body, Body::AttemptStarted(a) if a.continues.is_some()));
    assert_eq!(second, 1);
    choose(TaskChoice::Restart).unwrap();
    cut(3);
    choose(TaskChoice::Drop).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.state("a"), TaskState::Cancelled);
    let unknown = app
        .runs
        .decide_task(&app.id, &TaskId::new(), TaskChoice::Drop);
    assert_eq!(unknown.unwrap_err().code, ErrorCode::NotFound);
}

/// Whoever changed them, and also when nothing would be left to check.
#[test]
fn conditions_that_changed_during_the_work_wait_for_the_user() {
    let app = App::with(&[("a", &[Act::Work])], only("a", Some(Checker::User)));
    app.start(new(vec![plan()])).unwrap();
    let (attempt, _, open) = app.waits("a");
    assert_eq!(open.conditions_before, None);
    let before = open.conditions[0].condition.clone();
    {
        let mut project = app.world.project.lock().unwrap();
        let project = project.as_mut().unwrap();
        let target = RecordRef::Task(id("a"));
        let now = project.read(&[target]).unwrap().records.remove(0);
        let ProjectRecord::Task(mut task) = now.record else {
            panic!("{now:?}");
        };
        task.done_when.clear();
        let edit = Edit::Write {
            record: Box::new(ProjectRecord::Task(task)),
            based_on: Some(now.revision),
        };
        project.change(&[edit], &ChangedBy::Openform).unwrap();
    }
    // The run looks again, and puts nothing into the project by itself.
    app.decide(&attempt, WorkDecision::CheckAgain).unwrap();
    until("a word on it", || {
        let told = app.world.problems.lock().unwrap();
        told.iter().any(|p| p.contains("was changed while"))
    });
    let (_, _, open) = app.waits("a");
    assert_eq!(open.conditions_before, Some(vec![before]));
    assert!(open.conditions.is_empty());
    let agree = |seen: String| app.decide(&attempt, WorkDecision::NewConditions { seen });
    let e = agree("something else".into()).unwrap_err();
    assert!(e.message.contains("has changed since"), "{e:?}");
    assert_eq!(app.state("a"), TaskState::Submitted);
    agree(open.seen.unwrap()).unwrap();
    app.accepted("a");
}
