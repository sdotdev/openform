use std::sync::{Arc, Barrier, Mutex};
use std::time::Duration;

use openform_contracts::event::Source;
use openform_contracts::id::{AgentId, AttemptId, ReservationId};
use openform_contracts::kinds::{Asker, Body, ChangedBy, TaskState, TurnOutcome};
use openform_contracts::run::{AttemptState, Budget, Cost, Money, Tokens};

use super::bench::{Bench, History, SKETCH, at, edit, id, lay_out, put, usd};
use crate::{
    Approved, Choice, Crew, CrewError, Cut, Day, Limits, Most, Outcome, Plan, Price, Rate, Reached,
};

fn some_money(limit: f64) -> Budget {
    Budget {
        money: Some(usd(limit)),
        ..Budget::default()
    }
}

fn at_most(dollars: f64) -> Price {
    Price::AtMost {
        money: usd(dollars),
    }
}

fn known(dollars: f64) -> Cost {
    Cost::Known {
        money: usd(dollars),
    }
}

impl Bench {
    fn prompt(
        &self,
        attempt: &AttemptId,
        price: Price,
        now: i64,
    ) -> Result<ReservationId, CrewError> {
        self.costs(attempt, price);
        self.crew
            .before_prompt(&self.project, attempt, Most::default(), None, at(now))
            .map(|a| a.prompt)
    }

    /// Sets the price of a prompt to an attempt's model.
    fn costs(&self, attempt: &AttemptId, price: Price) {
        let rate = match price {
            Price::AtMost { money } => Some(Rate::Prompt { at_most: money }),
            Price::Included | Price::Unknown => None,
        };
        let model = self.crew.attempt(attempt).unwrap().model.unwrap();
        self.crew
            .set_rate(&model, rate.as_ref(), &ChangedBy::User)
            .unwrap();
    }

    fn paid(&self, prompt: &ReservationId, cost: Cost) -> Option<Reached> {
        self.crew
            .after_prompt(&self.project, prompt, cost, Tokens::default(), None, at(1))
            .unwrap()
    }
}

#[test]
fn three_agents_work_at_once_and_each_change_arrives() {
    let mut bench = Bench::new();
    // `c` waits for `a`, and `d` is a fourth that finds no place.
    let run = bench.start();
    let begun = ["a", "b", "c"].map(|task| bench.begin(&run, task));
    bench.set_task("t2", |t| t.waits_for.clear());
    let agent: AgentId = "agent-d".parse().unwrap();
    let fourth = bench.crew.begin(
        &mut bench.project,
        &run,
        &id("t2"),
        &agent,
        &bench.model,
        Asker::User,
        at(0),
    );
    assert!(matches!(fourth, Err(CrewError::NotNow(_))), "{fourth:?}");

    let together = Barrier::new(3);
    let Bench { crew, project, .. } = &mut bench;
    let project = Mutex::new(project);
    std::thread::scope(|scope| {
        for (n, begun) in begun.iter().enumerate() {
            let (crew, project, together) = (&*crew, &project, &together);
            scope.spawn(move || {
                let attempt = &begun.attempt.id;
                for round in 0..20 {
                    together.wait();
                    let allowed = {
                        let project = project.lock().unwrap();
                        crew.before_prompt(&project, attempt, Most::default(), None, at(round))
                            .unwrap()
                    };
                    put(
                        &begun.folder,
                        &format!("code/{n}/{round}.txt"),
                        &format!("{n} {round}\n"),
                    );
                    crew.renew(attempt, at(round)).unwrap();
                    let project = project.lock().unwrap();
                    crew.after_prompt(
                        &project,
                        &allowed.prompt,
                        Cost::Included,
                        Tokens::default(),
                        None,
                        at(round),
                    )
                    .unwrap();
                }
                edit(
                    &begun.folder,
                    "code/arm.ino",
                    ["speed = 10", "start()", "wait(5)"][n],
                    &format!("agent{n}()"),
                );
                let mut project = project.lock().unwrap();
                crew.hand_in(&mut project, attempt, at(30)).unwrap();
                assert_eq!(
                    crew.merge(&mut project, attempt, at(31)).unwrap(),
                    Outcome::Merged
                );
            });
        }
    });
    let want = SKETCH
        .replace("speed = 10", "agent0()")
        .replace("start()", "agent1()")
        .replace("wait(5)", "agent2()");
    assert_eq!(bench.read("code/arm.ino"), want);
    for n in 0..3 {
        for round in 0..20 {
            assert_eq!(
                bench.read(&format!("code/{n}/{round}.txt")),
                format!("{n} {round}\n")
            );
        }
    }
    for task in ["a", "b", "c"] {
        assert_eq!(bench.state(task), TaskState::Accepted);
    }
    assert_eq!(bench.crew.used(&run).unwrap().prompts, 60);
    bench
        .crew
        .end_run(&mut bench.project, &run, at(40))
        .unwrap();
    let ended = bench
        .history
        .count(|_, b| matches!(b, Body::RunEnded(e) if e.outcome == TurnOutcome::Completed));
    assert_eq!(ended, 1);
    assert_eq!(bench.history.kinds().last(), Some(&"run.ended"));
}

#[test]
fn tasks_start_in_the_order_of_what_they_wait_for() {
    let mut bench = Bench::new();
    bench.set_task("b", |t| t.waits_for = vec![id("a")]);
    bench.set_task("c", |t| t.waits_for = vec![id("b")]);
    let run = bench.start();
    // `t2` waits for `t1`, which is done in the example.
    let ready = |bench: &mut Bench| -> Vec<String> {
        let ready = bench.crew.ready(&mut bench.project, &run, at(1)).unwrap();
        ready.tasks.iter().map(|t| t.to_string()).collect()
    };
    assert_eq!(ready(&mut bench), ["a", "t2"]);
    let begun = bench.begin(&run, "a");
    assert_eq!(ready(&mut bench), ["t2"]);
    bench.hand_in(&begun);
    // Handed in is not done.
    assert_eq!(ready(&mut bench), ["t2"]);
    assert_eq!(bench.merge(&begun.attempt.id), Outcome::Merged);
    assert_eq!(ready(&mut bench), ["b", "t2"]);

    // What can never start says so, and why.
    let begun = bench.begin(&run, "b");
    bench
        .crew
        .cut(
            &mut bench.project,
            &begun.attempt.id,
            Cut::Failed,
            "It gave up.",
            at(2),
        )
        .unwrap();
    assert_eq!(ready(&mut bench), ["t2"]);
    assert_eq!(bench.state("c"), TaskState::Blocked);
    let why = bench.history.count(|_, b| {
        matches!(b, Body::TaskChanged(t) if t.state == TaskState::Blocked
            && t.reason.as_ref().is_some_and(|r| r.contains("Task b"))
            && t.waits_for == [id("b")])
    });
    assert_eq!(why, 1);
    bench
        .crew
        .choose(&mut bench.project, &id("b"), Choice::Restart, at(3))
        .unwrap();
    assert_eq!(ready(&mut bench), ["b", "t2"]);
    assert_eq!(bench.state("c"), TaskState::Queued);
    bench
        .crew
        .choose(&mut bench.project, &id("b"), Choice::Drop, at(3))
        .unwrap();
    assert_eq!(ready(&mut bench), ["t2"]);
}

#[test]
fn an_agent_that_goes_silent_loses_its_task_for_good() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    bench.prompt(attempt, Price::Included, 0).unwrap();
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    // It holds the task as long as it says so.
    let lease = bench.crew.renew(attempt, at(100)).unwrap();
    assert_eq!((lease.number, lease.until), (1, at(220)));
    assert_eq!(bench.crew.look_after(&bench.project, at(219)).unwrap(), []);
    let end = bench.crew.look_after(&bench.project, at(220)).unwrap();
    assert_eq!(
        end.iter().map(|e| &e.attempt).collect::<Vec<_>>(),
        [attempt]
    );

    // Its program is slow to end, and tries to go on.
    for refused in [
        bench
            .crew
            .hand_in(&mut bench.project, attempt, at(221))
            .err(),
        bench.crew.renew(attempt, at(221)).err(),
        bench.prompt(attempt, Price::Included, 221).err(),
        bench.crew.merge(&mut bench.project, attempt, at(221)).err(),
    ] {
        assert!(
            matches!(refused, Some(CrewError::LeaseOver | CrewError::NotNow(_))),
            "{refused:?}"
        );
    }
    // Even with a clock that was set back.
    assert!(bench.crew.renew(attempt, at(0)).is_err());
    // It is asked for until the program has ended, and nobody takes its place.
    let ready = bench.crew.ready(&mut bench.project, &run, at(221)).unwrap();
    assert!(!ready.tasks.contains(&id("a")) && ready.free == 2);
    assert_eq!(bench.crew.look_after(&bench.project, at(221)).unwrap(), end);
    let gone = &mut bench.project;
    bench
        .crew
        .cut(gone, attempt, Cut::Interrupted, "It is gone.", at(222))
        .unwrap();
    assert_eq!(bench.crew.look_after(&bench.project, at(222)).unwrap(), []);
    assert_eq!(bench.state("a"), TaskState::Interrupted);

    // It was asked something, so nobody goes on without the user.
    let ready = bench.crew.ready(&mut bench.project, &run, at(222)).unwrap();
    assert!(!ready.tasks.contains(&id("a")));
    bench
        .crew
        .choose(&mut bench.project, &id("a"), Choice::Continue, at(222))
        .unwrap();
    let again = bench.begin(&run, "a");
    assert_eq!(again.lease.number, 2);
    assert_ne!(again.attempt.id, *attempt);
    let text = std::fs::read_to_string(again.folder.join("code/arm.ino")).unwrap();
    assert!(text.contains("speed = 20"), "{text}");
    bench.finish(&again);
    assert!(bench.read("code/arm.ino").contains("speed = 20"));
}

#[test]
fn a_task_goes_back_by_itself_only_when_nothing_was_asked() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    bench.prompt(&two.attempt.id, at_most(0.5), 0).unwrap();
    let mut bench = bench.restart();
    assert_eq!(
        bench.recovered.interrupted,
        [one.attempt.id.clone(), two.attempt.id.clone()]
    );
    assert_eq!(bench.state("a"), TaskState::Queued);
    assert_eq!(bench.state("b"), TaskState::Interrupted);
    // What the prompt cost is not known, and it still counts.
    let used = bench.crew.used(&run).unwrap();
    assert_eq!((used.money, used.cost_unknown), (vec![usd(0.5)], 1));
    // The history ended them, and the crew did not say it twice.
    for begun in [&one, &two] {
        let ended = bench.history.count(|e, b| {
            matches!(b, Body::AttemptEnded(_))
                && e.context.attempt_id.as_ref() == Some(&begun.attempt.id)
        });
        assert_eq!(ended, 1);
    }
    // The run is over with its program. The next one takes the task up.
    assert!(
        bench
            .crew
            .ready(&mut bench.project, &run, at(1))
            .unwrap()
            .tasks
            .is_empty()
    );
    let run = bench.start();
    let again = bench.begin(&run, "a");
    assert_eq!((again.lease.number, again.attempt.continues), (2, None));
}

#[test]
fn what_a_helper_asked_for_counts_for_its_agent() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let helper = bench
        .crew
        .help(
            &mut bench.project,
            &begun.attempt.id,
            &"helper".parse().unwrap(),
            &bench.model,
            at(0),
        )
        .unwrap();
    bench.prompt(&helper.id, Price::Included, 0).unwrap();
    let mut bench = bench.restart();
    assert_eq!(bench.state("a"), TaskState::Interrupted);
}

#[test]
fn a_restart_begins_from_the_project_and_keeps_the_old_work() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    bench.prompt(&begun.attempt.id, Price::Included, 0).unwrap();
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    bench
        .crew
        .cut(
            &mut bench.project,
            &begun.attempt.id,
            Cut::Interrupted,
            "It crashed.",
            at(1),
        )
        .unwrap();
    bench
        .crew
        .choose(&mut bench.project, &id("a"), Choice::Restart, at(1))
        .unwrap();
    let again = bench.begin(&run, "a");
    assert_eq!(again.attempt.continues, None);
    let text = std::fs::read_to_string(again.folder.join("code/arm.ino")).unwrap();
    assert_eq!(text, SKETCH);
    let old = bench.crew.changes(&begun.attempt.id).unwrap();
    assert!(old[0].diff.as_ref().unwrap().contains("+int speed = 20;"));
}

#[test]
fn agents_who_start_together_cannot_spend_the_same_money() {
    for _ in 0..20 {
        let mut bench = Bench::paid_by_key();
        let run = bench.start_with(some_money(1.0), Limits::default());
        let begun = ["a", "b", "c"].map(|task| bench.begin(&run, task));
        bench.costs(&begun[0].attempt.id, at_most(0.4));
        let together = Barrier::new(3);
        let bench = &bench;
        let allowed: usize = std::thread::scope(|scope| {
            let threads: Vec<_> = begun
                .iter()
                .map(|begun| {
                    let together = &together;
                    // The project cannot be shared between threads, so each has its own.
                    let (project, _) = openform_core::ProjectStore::open(bench.root()).unwrap();
                    scope.spawn(move || {
                        together.wait();
                        let asked = bench.crew.before_prompt(
                            &project,
                            &begun.attempt.id,
                            Most::default(),
                            None,
                            at(0),
                        );
                        asked.is_ok() as usize
                    })
                })
                .collect();
            threads.into_iter().map(|t| t.join().unwrap()).sum()
        });
        assert_eq!(allowed, 2);
        assert_eq!(bench.crew.used(&run).unwrap().money, [usd(0.8)]);
    }
}

#[test]
fn an_unknown_cost_counts_in_full_and_never_as_nothing() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start_with(some_money(1.0), Limits::default());
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    // Nobody can keep a limit on something that has no known price.
    assert!(matches!(
        bench.prompt(attempt, Price::Unknown, 0),
        Err(CrewError::NotNow(_))
    ));
    let euro = Price::AtMost {
        money: Money {
            millionths: 1,
            currency: "EUR".into(),
        },
    };
    assert!(matches!(
        bench.prompt(attempt, euro, 0),
        Err(CrewError::NotNow(_))
    ));
    assert!(!bench.crew.attempt(attempt).unwrap().attempt.prompt_sent);

    let first = bench.prompt(attempt, at_most(0.6), 0).unwrap();
    assert!(bench.crew.attempt(attempt).unwrap().attempt.prompt_sent);
    assert!(matches!(
        bench.prompt(attempt, at_most(0.6), 0),
        // It may still give some of it back.
        Err(CrewError::NotNow(_))
    ));
    let unknown = Cost::Unknown {
        reason: "The provider did not say.".into(),
    };
    assert_eq!(bench.paid(&first, unknown), None);
    assert!(bench.prompt(attempt, at_most(0.6), 0).is_err());
    // The report comes late, and corrects the count.
    assert_eq!(bench.paid(&first, known(0.1)), None);
    let second = bench.prompt(attempt, at_most(0.6), 0).unwrap();
    bench.crew.never_left(&second).unwrap();
    assert_eq!(bench.crew.used(&run).unwrap().money, [usd(0.1)]);
    // It cost more than was said. The agent must stop, and the overshoot shows.
    let third = bench.prompt(attempt, at_most(0.9), 0).unwrap();
    assert_eq!(
        bench.paid(&third, known(1.5)),
        Some(Reached {
            what: "the money of this run".into(),
            over: Some(usd(0.6)),
        })
    );
    assert_eq!(bench.crew.used(&run).unwrap().money, [usd(1.6)]);
    assert!(matches!(
        bench.prompt(attempt, at_most(0.0), 0),
        Err(CrewError::OverBudget(_))
    ));

    bench.hand_in(&begun);
    let said = bench
        .history
        .count(|_, b| matches!(b, Body::AttemptEnded(e) if e.cost == known(1.6)));
    assert_eq!(said, 1);
}

#[test]
fn a_task_and_a_day_have_limits_of_their_own() {
    let mut bench = Bench::paid_by_key();
    bench.set_task("a", |t| {
        t.budget = Some(Budget {
            prompts: Some(2),
            minutes: Some(30),
            ..Budget::default()
        });
    });
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    bench.prompt(&one.attempt.id, at_most(1.0), 0).unwrap();
    bench.prompt(&one.attempt.id, at_most(1.0), 0).unwrap();
    assert!(matches!(
        bench.prompt(&one.attempt.id, at_most(1.0), 0),
        Err(CrewError::TaskLimit { passes: false, .. })
    ));
    bench.prompt(&two.attempt.id, at_most(1.0), 0).unwrap();

    // Another project, in another window, with the same notes and the same day.
    let other = tempfile::tempdir().unwrap();
    let base = other.path().to_owned();
    lay_out(&base);
    let (mut project, _) = openform_core::ProjectStore::open(&base.join("desk arm")).unwrap();
    let history = Arc::new(History::open(&bench.base, &project.project().manifest.id));
    let (crew, _) = Crew::open(
        &bench.base.join("data"),
        &mut project,
        Source::Test,
        history,
        at(0),
    )
    .unwrap();
    let plan = Plan {
        name: "Another".into(),
        by: Asker::User,
        budget: Budget::default(),
        limits: Limits::default(),
        without_cap: true,
        allowed: vec![],
        only: vec![],
    };
    let models = Approved::for_all(vec![bench.model.clone()]);
    crew.approve(&project, &models, &ChangedBy::User).unwrap();
    let run = crew.start_run(&mut project, plan, at(0)).unwrap();
    let begun = crew
        .begin(
            &mut project,
            &run,
            &id("a"),
            &AgentId::new(),
            &bench.model,
            Asker::User,
            at(0),
        )
        .unwrap();
    let day = |limit: f64, began: i64| Day {
        budget: some_money(limit),
        began: at(began),
    };
    let ask = |day: Day, now: i64| {
        crew.before_prompt(
            &project,
            &begun.attempt.id,
            Most::default(),
            Some(&day),
            at(now),
        )
    };
    assert!(matches!(ask(day(3.5, -10), 1), Err(CrewError::NotNow(_))));
    ask(day(4.0, -10), 1).unwrap();
    // The next day starts with nothing used.
    ask(day(1.0, 2), 3).unwrap();
}

#[test]
fn time_runs_out_for_a_run_and_for_a_task() {
    let mut bench = Bench::new();
    bench.set_task("a", |t| {
        t.budget = Some(Budget {
            minutes: Some(5),
            ..Budget::default()
        });
    });
    let budget = Budget {
        minutes: Some(20),
        ..Budget::default()
    };
    let limits = Limits {
        lease: Duration::from_secs(9000),
        ..Limits::default()
    };
    let run = bench.start_with(budget, limits);
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    let due = |bench: &mut Bench, now: i64| -> Vec<AttemptId> {
        let due = bench.crew.look_after(&bench.project, at(now)).unwrap();
        due.into_iter().map(|e| e.attempt).collect()
    };
    assert_eq!(due(&mut bench, 299), []);
    assert_eq!(due(&mut bench, 300), std::slice::from_ref(&one.attempt.id));
    assert!(bench.prompt(&one.attempt.id, Price::Included, 300).is_err());
    bench.prompt(&two.attempt.id, Price::Included, 300).unwrap();
    // It is still working until its program has ended.
    assert_eq!(
        bench.crew.attempt(&one.attempt.id).unwrap().attempt.state,
        AttemptState::Running
    );
    bench
        .crew
        .cut(
            &mut bench.project,
            &one.attempt.id,
            Cut::Stopped,
            "Its time was up.",
            at(301),
        )
        .unwrap();
    assert_eq!(due(&mut bench, 1200), std::slice::from_ref(&two.attempt.id));
}

#[test]
fn helpers_share_the_task_the_copy_and_the_budget() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start_with(some_money(1.0), Limits::default());
    let begun = bench.begin(&run, "a");
    let parent = &begun.attempt.id;
    let help = |bench: &mut Bench, of: &AttemptId| {
        bench
            .crew
            .help(&mut bench.project, of, &AgentId::new(), &bench.model, at(1))
    };
    let first = help(&mut bench, parent).unwrap();
    let second = help(&mut bench, parent).unwrap();
    assert_eq!(first.helps.as_ref(), Some(parent));
    assert!(matches!(
        help(&mut bench, parent),
        Err(CrewError::NotNow(_))
    ));
    assert!(matches!(
        help(&mut bench, &first.id),
        Err(CrewError::NotNow(_))
    ));
    // They take no place from other agents.
    assert_eq!(
        bench
            .crew
            .ready(&mut bench.project, &run, at(1))
            .unwrap()
            .free,
        2
    );
    bench.prompt(&first.id, at_most(0.7), 1).unwrap();
    assert!(matches!(
        bench.prompt(parent, at_most(0.7), 1),
        Err(CrewError::NotNow(_))
    ));

    let early = bench.crew.hand_in(&mut bench.project, parent, at(2));
    assert!(matches!(early, Err(CrewError::NotNow(_))), "{early:?}");
    assert!(
        bench
            .crew
            .hand_in(&mut bench.project, &first.id, at(2))
            .is_err()
    );
    bench
        .crew
        .helper_done(&mut bench.project, &first.id, at(2))
        .unwrap();
    // Their agent goes silent, and they end with it.
    let end = bench.crew.look_after(&bench.project, at(500)).unwrap();
    let ids: Vec<&AttemptId> = end.iter().map(|e| &e.attempt).collect();
    assert_eq!(ids, [parent, &second.id]);
    assert!(bench.prompt(&second.id, at_most(0.1), 1).is_err());
}

#[test]
fn a_pause_starts_nothing_and_a_stop_waits_for_every_program() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    let prompt = bench.prompt(&one.attempt.id, Price::Included, 0).unwrap();
    bench.crew.pause(&run).unwrap();
    assert!(bench.prompt(&one.attempt.id, Price::Included, 0).is_err());
    assert!(
        bench
            .crew
            .ready(&mut bench.project, &run, at(1))
            .unwrap()
            .tasks
            .is_empty()
    );
    // The step that is under way finishes, and finished work is taken in.
    bench.paid(&prompt, Cost::Included);
    bench.finish(&two);
    bench.crew.resume(&run).unwrap();
    bench.prompt(&one.attempt.id, Price::Included, 0).unwrap();

    let by_agent = ChangedBy::Agent {
        agent_id: AgentId::new(),
    };
    assert!(matches!(
        bench
            .crew
            .set_limits(&run, Budget::default(), Limits::default(), false, &by_agent),
        Err(CrewError::NotForAgents(_))
    ));
    let end = bench.crew.stop(&run).unwrap();
    assert_eq!(end.len(), 1);
    assert!(bench.prompt(&one.attempt.id, Price::Included, 0).is_err());
    assert!(bench.crew.resume(&run).is_err());
    // It had time until now to hand something in.
    assert!(matches!(
        bench
            .crew
            .hand_in(&mut bench.project, &one.attempt.id, at(3)),
        Err(CrewError::NotNow(_))
    ));
    assert!(matches!(
        bench.crew.end_run(&mut bench.project, &run, at(3)),
        Err(CrewError::NotNow(_))
    ));
    bench
        .crew
        .cut(
            &mut bench.project,
            &one.attempt.id,
            Cut::Stopped,
            "You stopped the run.",
            at(4),
        )
        .unwrap();
    bench.crew.end_run(&mut bench.project, &run, at(5)).unwrap();
    let kinds = bench.history.kinds();
    let last = |kind| kinds.iter().rposition(|k| *k == kind).unwrap();
    assert!(last("attempt.ended") < last("run.ended"));
    assert_eq!(
        bench
            .history
            .count(|_, b| matches!(b, Body::RunEnded(e) if e.outcome == TurnOutcome::Stopped)),
        1
    );
}

#[test]
fn what_could_not_be_written_down_is_written_later_and_once() {
    let mut bench = Bench::new();
    let run = bench.start();
    *bench.history.broken.lock().unwrap() = true;
    let refused = bench.crew.begin(
        &mut bench.project,
        &run,
        &id("a"),
        &"x".parse().unwrap(),
        &bench.model,
        Asker::User,
        at(0),
    );
    assert!(matches!(refused, Err(CrewError::History(_))), "{refused:?}");
    *bench.history.broken.lock().unwrap() = false;
    bench.crew.deliver(&mut bench.project).unwrap();
    bench.crew.deliver(&mut bench.project).unwrap();
    assert_eq!(
        bench
            .history
            .count(|_, b| matches!(b, Body::AttemptStarted(_))),
        1
    );
    assert_eq!(bench.state("a"), TaskState::Running);
}

#[test]
fn notes_of_a_newer_openform_are_not_touched() {
    let bench = Bench::new();
    let notes = bench.base.join("data/crew/crew.sqlite");
    let db = rusqlite::Connection::open(&notes).unwrap();
    db.pragma_update(None, "user_version", 99).unwrap();
    assert!(matches!(
        crate::book::Book::open(&notes),
        Err(CrewError::NewerNotes)
    ));
    db.pragma_update(None, "application_id", 1).unwrap();
    assert!(matches!(
        crate::book::Book::open(&notes),
        Err(CrewError::Damaged(_))
    ));
}

#[test]
fn two_windows_can_open_the_notes_for_the_first_time_together() {
    for _ in 0..20 {
        let folder = tempfile::tempdir().unwrap();
        let together = Barrier::new(4);
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    together.wait();
                    crate::book::Book::open(&folder.path().join("crew.sqlite")).unwrap();
                });
            }
        });
    }
}

#[test]
fn an_agent_can_speak_but_not_say_that_its_work_was_merged() {
    use openform_contracts::kinds::{MergeFinished, MessagePublic};
    let mut bench = Bench::new();
    let run = bench.start();
    let agent = AgentId::new();
    let mut report = |body| {
        bench
            .crew
            .report(&mut bench.project, &run, &agent, body, at(1))
    };
    let hello = MessagePublic {
        text: "Hello.".into(),
        to: None,
    };
    report(Body::MessagePublic(hello)).unwrap();
    let done = MergeFinished {
        files: vec![],
        changes: vec![],
    };
    assert!(report(Body::MergeFinished(done)).is_err());
    assert_eq!(bench.history.kinds(), ["run.started", "message.public"]);
}

#[test]
fn a_program_that_must_end_is_named_whatever_else_is_wrong() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    // The work of the first cannot be read any more.
    std::fs::remove_dir_all(&one.folder).unwrap();
    let end = bench.crew.look_after(&bench.project, at(500)).unwrap();
    let ids: Vec<_> = end.into_iter().map(|e| e.attempt).collect();
    assert_eq!(ids, [one.attempt.id.clone(), two.attempt.id.clone()]);
    // Nothing was asked of either, and still nobody may start beside them.
    let ready = bench.crew.ready(&mut bench.project, &run, at(500)).unwrap();
    assert!(!ready.tasks.contains(&id("a")) && !ready.tasks.contains(&id("b")));
    let mut cut = |attempt| {
        let why = "It stopped answering.";
        bench
            .crew
            .cut(&mut bench.project, attempt, Cut::Interrupted, why, at(501))
    };
    // It says that the work is lost, and it is over all the same.
    assert!(cut(&one.attempt.id).is_err());
    cut(&two.attempt.id).unwrap();
    assert_eq!(bench.crew.look_after(&bench.project, at(501)).unwrap(), []);
    assert_eq!(bench.state("a"), TaskState::Queued);
}

#[test]
fn after_the_computer_slept_an_agent_has_time_to_answer() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    for now in [5, 10] {
        assert_eq!(bench.crew.look_after(&bench.project, at(now)).unwrap(), []);
    }
    // Ten minutes later the lid is opened.
    assert_eq!(bench.crew.look_after(&bench.project, at(610)).unwrap(), []);
    let due = |now: i64| bench.crew.look_after(&bench.project, at(now)).unwrap();
    assert!((615..730).step_by(5).all(|now| due(now).is_empty()));
    // It never answered.
    assert_eq!(due(730)[0].attempt, *attempt);

    // One that says something first, before anybody looked, goes on as well.
    let begun = bench.begin(&run, "b");
    bench.crew.renew(&begun.attempt.id, at(9_000)).unwrap();
    bench
        .crew
        .hand_in(&mut bench.project, &begun.attempt.id, at(9_001))
        .unwrap();
}

/// Looked at so rarely that each look comes after a gap.
#[test]
fn an_agent_that_never_answers_is_given_up_however_rarely_anybody_looks() {
    let mut bench = Bench::new();
    let limits = Limits {
        lease: Duration::from_secs(10),
        ..Limits::default()
    };
    let run = bench.start_with(Budget::default(), limits);
    let begun = bench.begin(&run, "a");
    let due = |now: i64| bench.crew.look_after(&bench.project, at(now)).unwrap();
    // Each sign of life counts for one more wait.
    for from in [0, 15, 30] {
        bench.crew.renew(&begun.attempt.id, at(from)).unwrap();
        assert!([5, 10, 15].iter().all(|n| due(from + n).is_empty()));
    }
    let ended = (50..100).step_by(5).find(|now| !due(*now).is_empty());
    assert_eq!(ended, Some(50));
}

#[test]
fn a_limit_on_tokens_holds_when_nobody_counts_them() {
    let mut bench = Bench::paid_by_key();
    let limit = |tokens| Budget {
        tokens: Some(tokens),
        ..Budget::default()
    };
    let run = bench.start_with(limit(1_000), Limits::default());
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    let ask = |bench: &Bench, tokens: Option<u64>| {
        let most = Most {
            input: tokens,
            output: tokens.map(|_| 0),
        };
        let crew = &bench.crew;
        crew.before_prompt(&bench.project, attempt, most, None, at(0))
    };
    assert!(matches!(ask(&bench, None), Err(CrewError::NotNow(_))));
    // What was set aside counts until somebody says better.
    let prompt = ask(&bench, Some(600)).unwrap().prompt;
    assert_eq!(bench.paid(&prompt, Cost::Included), None);
    assert!(matches!(
        ask(&bench, Some(600)),
        Err(CrewError::OverBudget(_))
    ));
    // Without a limit it may leave, and a limit that comes later says why it cannot
    // be kept.
    let set = |budget: Budget| {
        let (limits, no_cap) = (Limits::default(), budget.money.is_none());
        bench
            .crew
            .set_limits(&run, budget, limits, no_cap, &ChangedBy::User)
            .unwrap();
    };
    set(Budget::default());
    bench.costs(attempt, Price::Unknown);
    ask(&bench, None).unwrap();
    bench.costs(attempt, at_most(0.1));
    for budget in [limit(9_000), some_money(5.0)] {
        set(budget);
        let refused = ask(&bench, Some(1));
        assert!(matches!(refused, Err(CrewError::NotNow(_))), "{refused:?}");
    }
}

#[test]
fn a_clock_that_is_set_back_opens_no_day_again() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    bench.costs(&begun.attempt.id, at_most(0.9));
    let ask = |now: i64, began: i64| {
        let day = Day {
            budget: some_money(1.0),
            began: at(began),
        };
        let attempt = &begun.attempt.id;
        bench.crew.before_prompt(
            &bench.project,
            attempt,
            Most::default(),
            Some(&day),
            at(now),
        )
    };
    let day = 24 * 3600;
    ask(day, day - 10).unwrap();
    // Yesterday has not used anything, says the clock. Then it is put right.
    assert!(ask(100, 0).is_err());
    let free = Day::default();
    bench
        .crew
        .before_prompt(
            &bench.project,
            &begun.attempt.id,
            Most::default(),
            Some(&free),
            at(100),
        )
        .unwrap();
    let used = bench.crew.used(&run).unwrap();
    assert_eq!(used.prompts, 2);
    let limit = Day {
        budget: some_money(2.0),
        began: at(day - 10),
    };
    let refused = bench.crew.before_prompt(
        &bench.project,
        &begun.attempt.id,
        Most::default(),
        Some(&limit),
        at(day + 5),
    );
    assert!(matches!(refused, Err(CrewError::NotNow(_))));
}

#[test]
fn whoever_handed_its_work_in_is_done() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    bench.hand_in(&begun);
    let over = |error| assert!(matches!(error, CrewError::LeaseOver), "{error:?}");
    over(bench.crew.renew(attempt, at(3)).unwrap_err());
    over(bench.prompt(attempt, Price::Included, 3).unwrap_err());
    let store = &mut bench.project;
    over(bench.crew.hand_in(store, attempt, at(3)).unwrap_err());
}

/// It reads the sums, and not every prompt of the run.
#[test]
fn a_long_run_is_as_quick_as_a_short_one() {
    let mut bench = Bench::paid_by_key();
    let run = bench.start_with(some_money(1e6), Limits::default());
    let begun = bench.begin(&run, "a");
    let hundred = || {
        let start = std::time::Instant::now();
        for _ in 0..100 {
            let prompt = bench.prompt(&begun.attempt.id, at_most(0.1), 0).unwrap();
            assert_eq!(bench.paid(&prompt, known(0.1)), None);
        }
        start.elapsed()
    };
    let first = hundred();
    for _ in 0..13 {
        hundred();
    }
    // Whatever else this computer does at that moment is not meant.
    let last = (0..3).map(|_| hundred()).min().unwrap();
    println!("the first hundred took {first:?}, and after 1,400 {last:?}");
    assert!(last < first * 3 + std::time::Duration::from_millis(500));
    let used = bench.crew.used(&run).unwrap();
    assert_eq!((used.prompts, used.money), (1_700, vec![usd(170.0)]));
}

#[test]
fn an_agent_hears_what_the_ones_before_it_said() {
    let mut bench = Bench::new();
    bench.set_task("b", |t| t.waits_for = vec![id("a")]);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    bench
        .crew
        .take_in(
            &mut bench.project,
            &begun.attempt.id,
            "Pin 9 drives it.",
            at(2),
        )
        .unwrap();
    let brief = bench.crew.brief(&bench.project, &id("b")).unwrap();
    assert!(brief.contains("What the agents before you said"), "{brief}");
    assert!(brief.contains(": Pin 9 drives it."), "{brief}");
}
