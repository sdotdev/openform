//! What an independent reviewer tried against the drive, as tests.

use super::*;

const MB: u64 = 1024 * 1024;

fn only_a(conditions: Vec<PassCondition>) -> Stage {
    let mut bench = Bench::new();
    bench.set_task("c", |t| t.state = TaskState::Cancelled);
    bench.conditions("a", conditions);
    Stage::new(bench)
}

/// One check could not run. The user looks at the work after the project changed, so the
/// other is out of date. All is asked again, and when all pass the work goes in.
#[test]
fn a_new_round_of_checks_forgets_what_could_not_run() {
    let mut stage = only_a(vec![command("one"), command("two")]);
    stage.tick();
    stage.complete("a");
    assert_eq!(stage.checks.len(), 2);
    let (id, one, seen) = stage.checks[0].clone();
    let two = stage.checks[1].1.clone();
    stage.checks.remove(0);
    stage.tell(
        &id,
        News::NotChecked {
            condition: one,
            seen: seen.clone(),
            why: "No.".into(),
        },
    );
    // Another task merges, and the user opens the work of a.
    stage.complete("b");
    let fits = stage.bench.fits(&id);
    assert_ne!(fits.seen, seen);
    let ok = |c, s| News::Checked {
        condition: c,
        seen: s,
        passed: true,
        evidence: "ok".into(),
    };
    stage.tell(&id, ok(two, seen));
    assert_eq!(stage.checks.len(), 2, "a new round of both");
    for (id, c, s) in stage.checks.clone() {
        stage.tell(&id, ok(c, s));
    }
    for _ in 0..100 {
        stage.now += 30;
        stage.tick();
    }
    assert_eq!(
        stage.bench.state("a"),
        TaskState::Accepted,
        "all passed and nothing merged"
    );
}

/// Its start waited two minutes for a yes. It has only just begun.
#[test]
fn one_that_waited_for_a_yes_grows_only_from_then_on() {
    let bench = Bench::new();
    bench.approve(vec![on_plan("opencode")]);
    let mut stage = Stage::new(bench);
    stage.drive.memory_free(Some(1_700 * MB));
    stage.tick();
    assert_eq!(stage.working(), ["a"]);
    for _ in 0..4 {
        stage.now += 30;
        stage.tick();
    }
    assert_eq!(stage.working(), ["a"], "while it waits it counts");
    // The yes comes; nothing has grown, 1,700 are free, 600 of them soon a's.
    stage.open("a");
    assert_eq!(stage.working(), ["a"], "b began in the same step");
    // A minute later its program has grown, so what is free is really free.
    stage.now += 61;
    stage.tick();
    assert_eq!(stage.working().len(), 2);
}

/// A check that could not run is not asked for again when nothing changed, also when
/// the outcome of another one is lost.
#[test]
fn a_lost_outcome_does_not_bring_back_a_check_that_the_user_denied() {
    let mut stage = only_a(vec![command("one"), command("two")]);
    stage.tick();
    stage.complete("a");
    let (id, one, seen) = stage.checks.remove(0);
    let two = stage.checks[0].1.clone();
    let why = "You did not allow it.".into();
    stage.tell(
        &id,
        News::NotChecked {
            condition: one,
            seen: seen.clone(),
            why,
        },
    );
    *stage.bench.history.broken.lock().unwrap() = true;
    let passed = |condition| News::Checked {
        condition,
        seen: seen.clone(),
        passed: true,
        evidence: "ok".into(),
    };
    stage.tell(&id, passed(two));
    *stage.bench.history.broken.lock().unwrap() = false;
    for _ in 0..5 {
        stage.now += 30;
        stage.tick();
    }
    let asked: Vec<&str> = stage.checks.iter().map(|c| c.1.text.as_str()).collect();
    assert!(!asked.contains(&"one"), "{asked:?}");
    stage.tell(&id, News::Settled);
    assert!(stage.checks.iter().any(|c| c.1.text == "one"));
}

#[test]
fn waiting_for_memory_with_a_full_disk_does_not_flood() {
    let bench = Bench::new();
    bench.approve(vec![on_plan("opencode")]);
    let mut stage = Stage::new(bench);
    stage.drive.memory_free(Some(100 * MB));
    *stage.bench.history.broken.lock().unwrap() = true;
    for i in 0..50 {
        stage.now += 3;
        stage.drive.memory_free(Some((100 + i) * MB));
        stage.tick();
    }
    *stage.bench.history.broken.lock().unwrap() = false;
    for i in 0..50 {
        stage.now += 3;
        stage.drive.memory_free(Some((100 + i) * MB));
        stage.tick();
    }
    let n = stage.bench.history.count(|_, b| matches!(b, Body::TaskChanged(t) if t.reason.as_ref().is_some_and(|r| r.contains("waits for memory"))));
    assert!(n <= 6, "{n}"); // once before and once after the fault, for each task
    assert!(stage.working().is_empty());
}

/// Free memory swings, one works, several wait: how often is it said?
#[test]
fn swinging_memory_does_not_flood() {
    let bench = Bench::new();
    bench.approve(vec![on_plan("opencode")]);
    let mut stage = Stage::new(bench);
    stage.drive.memory_free(Some(700 * MB));
    stage.tick();
    stage.open("a");
    for i in 0..300 {
        stage.now += 3;
        stage.drive.memory_free(Some((i * 37 % 1600) * MB));
        stage.tick();
    }
    let n = stage.bench.history.count(|_, b| matches!(b, Body::TaskChanged(t) if t.reason.as_ref().is_some_and(|r| r.contains("waits for memory"))));
    assert_eq!(n, 2);
}

/// Nothing new after close, whatever is told, at any phase.
#[test]
fn nothing_follows_a_close() {
    for phase in 0..6 {
        let mut stage = only_a(vec![command("one"), command("two")]);
        stage.tick();
        let a = stage.at("a");
        if phase > 0 {
            stage.open("a");
        }
        if phase > 1 {
            put(&stage.folder("a"), "notes/a.txt", "a");
        }
        if phase == 2 {
            stage.tell(&a, done());
        }
        if phase > 2 {
            stage.tell(&a, done());
            stage.end(&a);
        }
        let step = stage.drive.close();
        assert!(step.todo.iter().all(|d| matches!(d, Do::End { .. })));
        stage.act(step);
        let before = stage.programs.len();
        let news: Vec<(AttemptId, News)> = stage
            .programs
            .keys()
            .flat_map(|id| {
                [
                    (id.clone(), News::Opened),
                    (id.clone(), News::Heard(Doing::Working)),
                    (id.clone(), News::Settled),
                ]
            })
            .collect();
        for (id, n) in news {
            stage.tell(&id, n);
        }
        for (id, c, s) in stage.checks.clone() {
            stage.tell(
                &id,
                News::Checked {
                    condition: c,
                    seen: s,
                    passed: phase != 4,
                    evidence: "x".into(),
                },
            );
        }
        stage.tell(&a, News::Settled);
        for _ in 0..3 {
            stage.tick();
        }
        assert_eq!(stage.programs.len(), before);
        assert!(stage.checks.is_empty());
        for id in stage.programs.keys().cloned().collect::<Vec<_>>() {
            stage.end(&id);
        }
        stage.tick();
        assert!(stage.programs.is_empty() && !stage.over());
        assert!(
            !stage.bench.root().join("notes/a.txt").exists(),
            "merged after close"
        );
    }
}
