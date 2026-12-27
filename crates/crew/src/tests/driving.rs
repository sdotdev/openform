use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::time::Duration;

use openform_contracts::id::{AttemptId, ReservationId, RunId, TaskId};
use openform_contracts::kinds::{Body, TaskState, TurnOutcome};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::run::{AttemptState, Budget, Cost, Tokens};

use super::bench::{Bench, Dice, at, edit, id, on_plan, put};
use crate::{
    CrewError, Do, Doing, Drive, Limits, Model, Most, News, Refusal, Refused, RunState, Step, Turn,
};

const MOST: Most = Most {
    input: Some(1_000),
    output: Some(1_000),
};

/// The word on the last prompt. The stage puts its real id in.
const LAST: &str = "last";

fn turn(turn: Turn) -> News {
    let prompt = LAST.parse().unwrap();
    News::Turn { prompt, turn }
}

fn went(outcome: TurnOutcome) -> News {
    turn(Turn {
        outcome,
        said: String::new(),
        problem: None,
        refusal: None,
        cost: Cost::Included,
        tokens: Tokens::default(),
    })
}

fn done() -> News {
    went(TurnOutcome::Completed)
}

fn no_more(resets: i64) -> News {
    turn(Turn {
        said: String::new(),
        refusal: Some(Refusal {
            why: Refused::Limit {
                resets: Some(at(resets)),
            },
            said: "You have hit your usage limit.".into(),
        }),
        outcome: TurnOutcome::Failed,
        problem: None,
        cost: Cost::Included,
        tokens: Tokens::default(),
    })
}

fn not_sent() -> News {
    News::NotSent {
        prompt: LAST.parse().unwrap(),
        why: "The pipe is closed.".into(),
    }
}

/// A program as the stand-in for the real connections sees it.
#[derive(Debug)]
struct Program {
    folder: PathBuf,
    model: Model,
    task: TaskId,
    open: bool,
    asked: Vec<String>,
    prompts: Vec<ReservationId>,
    /// Whether a prompt is with it now.
    busy: bool,
    ending: bool,
}

/// Does what a drive asks, and checks that it never asks for the impossible.
struct Stage {
    bench: Bench,
    drive: Drive,
    run: RunId,
    programs: BTreeMap<AttemptId, Program>,
    checks: Vec<(AttemptId, PassCondition, String)>,
    /// What the user allows for a day.
    day: Option<crate::Day>,
    problems: Vec<CrewError>,
    logs: usize,
    now: i64,
}

impl Stage {
    fn new(bench: Bench) -> Self {
        Self::with(bench, Budget::default(), Limits::default())
    }

    fn with(mut bench: Bench, budget: Budget, limits: Limits) -> Self {
        // The example has work of its own.
        let others: Vec<TaskId> = bench
            .project
            .project()
            .tasks
            .iter()
            .map(|t| t.id.clone())
            .collect();
        for task in others {
            if !["a", "b", "c"].contains(&task.as_str()) {
                bench.set_task(task.as_str(), |t| t.state = TaskState::Cancelled);
            }
        }
        let run = bench.start_with(budget, limits);
        let drive = Drive::new(&bench.crew, run.clone(), MOST).unwrap();
        Self {
            bench,
            drive,
            run,
            programs: BTreeMap::new(),
            checks: vec![],
            day: None,
            problems: vec![],
            logs: 0,
            now: 0,
        }
    }

    fn tick(&mut self) {
        let Self { bench, drive, .. } = self;
        let step = drive.tick(
            &mut bench.project,
            &bench.crew,
            self.day.as_ref(),
            at(self.now),
        );
        self.act(step);
    }

    fn tell(&mut self, attempt: &AttemptId, mut news: News) {
        if let News::Turn { prompt, .. } | News::NotSent { prompt, .. } = &mut news
            && prompt.as_str() == LAST
            && let Some(last) = self.programs[attempt].prompts.last()
        {
            *prompt = last.clone();
        }
        match &news {
            News::Opened => self.programs.get_mut(attempt).unwrap().open = true,
            News::Turn { prompt, .. } | News::NotSent { prompt, .. } => {
                let program = self.programs.get_mut(attempt).unwrap();
                // Another word on one before says nothing about the last.
                if program.prompts.last() == Some(prompt) {
                    program.busy = false;
                }
            }
            News::Ended(_) => drop(self.programs.remove(attempt).unwrap()),
            News::Checked {
                condition, seen, ..
            } => {
                self.checks
                    .retain(|c| (&c.0, &c.1, &c.2) != (attempt, condition, seen));
            }
            _ => {}
        }
        let Self { bench, drive, .. } = self;
        let step = drive.tell(
            &mut bench.project,
            &bench.crew,
            attempt,
            news,
            self.day.as_ref(),
            at(self.now),
        );
        self.act(step);
    }

    fn act(&mut self, step: Step) {
        self.problems.extend(step.problems);
        for one in step.todo {
            match one {
                Do::Open {
                    attempt,
                    model,
                    folder,
                    ..
                } => {
                    assert!(folder.join("openform.json").is_file());
                    let task = self.bench.crew.attempt(&attempt).unwrap().attempt.task_id;
                    let program = Program {
                        folder,
                        model,
                        task,
                        open: false,
                        asked: vec![],
                        prompts: vec![],
                        busy: false,
                        ending: false,
                    };
                    assert!(self.programs.insert(attempt, program).is_none());
                }
                Do::Prompt {
                    attempt,
                    prompt,
                    text,
                } => {
                    let program = self.programs.get_mut(&attempt).unwrap();
                    assert!(program.open && !program.busy && !program.ending);
                    program.busy = true;
                    program.asked.push(text);
                    program.prompts.push(prompt);
                }
                Do::End { attempt, .. } => {
                    let program = self.programs.get_mut(&attempt).unwrap();
                    assert!(!program.ending, "asked twice");
                    program.ending = true;
                }
                Do::Check {
                    attempt,
                    condition,
                    seen,
                } => {
                    assert!(
                        !self
                            .checks
                            .iter()
                            .any(|c| *c == (attempt.clone(), condition.clone(), seen.clone()))
                    );
                    self.checks.push((attempt, condition, seen));
                }
                Do::ReadLog { attempt } => {
                    assert!(self.programs.contains_key(&attempt));
                    self.logs += 1;
                }
            }
        }
        self.hold();
    }

    /// What is true after every step.
    fn hold(&self) {
        let crew = &self.bench.crew;
        let at_once = crew.run(&self.run).unwrap().limits.at_once as usize;
        assert!(self.programs.len() <= at_once, "too many programs");
        let mine: BTreeSet<_> = self.programs.keys().collect();
        assert_eq!(self.drive.at_work().collect::<BTreeSet<_>>(), mine);
        let mut tasks = BTreeSet::new();
        for row in crew.attempts().unwrap() {
            if row.attempt.state == AttemptState::Running {
                // A start that the history refused is given up in the next step.
                let refused = *self.bench.history.broken.lock().unwrap();
                assert!(
                    mine.contains(&row.attempt.id) || refused,
                    "no program does this"
                );
                assert!(tasks.insert(row.attempt.task_id), "two do the same");
            }
        }
    }

    fn at(&self, task: &str) -> AttemptId {
        let mut found = self
            .programs
            .iter()
            .filter(|(_, p)| p.task.as_str() == task);
        found
            .next()
            .unwrap_or_else(|| panic!("nobody does {task}"))
            .0
            .clone()
    }

    fn working(&self) -> Vec<&str> {
        let mut tasks: Vec<_> = self.programs.values().map(|p| p.task.as_str()).collect();
        tasks.sort_unstable();
        tasks
    }

    fn folder(&self, task: &str) -> PathBuf {
        self.programs[&self.at(task)].folder.clone()
    }

    fn open(&mut self, task: &str) -> AttemptId {
        let attempt = self.at(task);
        self.tell(&attempt, News::Opened);
        attempt
    }

    fn end(&mut self, attempt: &AttemptId) {
        assert!(self.programs[attempt].ending, "nobody asked for that");
        self.tell(attempt, News::Ended("It ended.".into()));
    }

    /// Opens, works, hands in and ends.
    fn complete(&mut self, task: &str) {
        let attempt = self.open(task);
        put(&self.folder(task), &format!("notes/{task}.txt"), task);
        self.tell(&attempt, done());
        self.end(&attempt);
    }

    /// Why the last attempt at a task ended.
    fn reason(&self, task: &str) -> String {
        let rows = self.bench.crew.attempts().unwrap();
        let mut of = rows.into_iter().filter(|r| r.attempt.task_id == id(task));
        of.next_back().unwrap().ended_because.unwrap()
    }

    fn over(&self) -> bool {
        self.bench.crew.run(&self.run).unwrap().state == RunState::Ended
    }

    fn quiet(&self) {
        assert!(self.problems.is_empty(), "{:?}", self.problems);
    }
}

fn command(text: &str) -> PassCondition {
    PassCondition {
        text: text.into(),
        checked_by: Checker::Command {
            program: "make".into(),
            arguments: vec![text.into()],
        },
    }
}

#[test]
fn a_run_goes_from_the_first_task_to_the_last_by_itself() {
    let mut bench = Bench::new();
    bench.set_task("b", |t| t.waits_for = vec![id("a")]);
    bench.set_task("c", |t| t.waits_for = vec![id("a")]);
    let mut stage = Stage::new(bench);
    stage.tick();
    assert_eq!(stage.working(), ["a"]);
    stage.complete("a");
    assert_eq!(stage.bench.read("notes/a.txt"), "a");
    assert_eq!(stage.working(), ["b", "c"]);
    // What waited for it has it.
    assert!(stage.folder("b").join("notes/a.txt").is_file());
    stage.complete("c");
    assert!(!stage.over());
    stage.complete("b");
    assert!(stage.over());
    for task in ["a", "b", "c"] {
        assert_eq!(stage.bench.state(task), TaskState::Accepted);
    }
    stage.quiet();
    // The second task went to an agent that was there already.
    let joined = |_: &_, b: &Body| matches!(b, Body::AgentJoined(_));
    assert_eq!(stage.bench.history.count(joined), 2);
}

#[test]
fn an_agent_is_told_what_its_task_is() {
    let mut bench = Bench::new();
    let wanted = bench.project.project().requirements[0].clone();
    bench.conditions("a", vec![command("It fits")]);
    bench.set_task("a", |t| {
        t.title = "Shorten the arm".into();
        t.detail = "By 10 mm.".into();
        t.requirements = vec![wanted.id.clone()];
    });
    let mut stage = Stage::new(bench);
    stage.tick();
    let attempt = stage.open("a");
    let text = &stage.programs[&attempt].asked[0];
    for part in [
        "Shorten the arm",
        "By 10 mm.",
        "It fits",
        &wanted.text,
        "openform.json",
    ] {
        assert!(text.contains(part), "{part:?} in {text}");
    }
}

#[test]
fn the_program_ends_before_its_work_is_merged() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, done());
    stage.tick();
    assert!(!stage.bench.root().join("notes/a.txt").exists());
    stage.end(&attempt);
    assert_eq!(stage.bench.read("notes/a.txt"), "a");
    stage.quiet();
}

#[test]
fn work_that_breaks_a_rule_goes_back_to_whoever_made_it() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    let file = stage.folder("a").join("openform.json");
    let good = std::fs::read_to_string(&file).unwrap();
    std::fs::write(&file, "{").unwrap();
    stage.tell(&attempt, done());
    let asked = &stage.programs[&attempt].asked;
    assert_eq!(asked.len(), 2);
    assert!(asked[1].contains("openform.json"), "{}", asked[1]);
    std::fs::write(&file, good).unwrap();
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, done());
    stage.end(&attempt);
    assert_eq!(stage.bench.state("a"), TaskState::Accepted);

    // It does not go on for ever.
    let attempt = stage.open("b");
    std::fs::write(stage.folder("b").join("openform.json"), "{").unwrap();
    for _ in 0..3 {
        stage.tell(&attempt, done());
    }
    assert_eq!(stage.programs[&attempt].asked.len(), 3);
    stage.end(&attempt);
    assert_eq!(stage.bench.state("b"), TaskState::Failed);
    assert!(stage.reason("b").contains("openform.json"));
    stage.quiet();
}

#[test]
fn a_command_decides_and_a_failure_goes_back_with_the_reason() {
    let mut bench = Bench::new();
    bench.conditions("a", vec![command("one"), command("two")]);
    let mut stage = Stage::new(bench);
    stage.tick();
    stage.complete("a");
    assert_eq!(stage.checks.len(), 2);
    let (first, one, seen) = stage.checks[0].clone();
    let given = stage.bench.crew.to_check(&first, &one, &seen).unwrap();
    assert!(given.folder.join("notes/a.txt").is_file());
    let answer = |condition: &PassCondition, seen: &str, passed| News::Checked {
        condition: condition.clone(),
        seen: seen.into(),
        passed,
        evidence: "2 of 9 tests failed.".into(),
    };
    stage.tell(&first, answer(&one, &seen, false));
    assert_eq!(stage.bench.state("a"), TaskState::Running);
    // The other check comes too late to matter.
    let two = stage.checks[0].1.clone();
    stage.tell(&first, answer(&two, &seen, true));
    let second = stage.open("a");
    assert!(stage.programs[&second].asked[0].contains("2 of 9 tests failed."));
    assert!(stage.folder("a").join("notes/a.txt").is_file());
    stage.tell(&second, done());
    stage.end(&second);
    for condition in [&one, &two] {
        assert_ne!(stage.bench.state("a"), TaskState::Accepted);
        let seen = stage.checks[0].2.clone();
        // One that was made of the work before says nothing about this.
        stage.tell(&second, answer(condition, "something else", true));
        stage.tell(&second, answer(condition, &seen, true));
    }
    assert_eq!(stage.bench.state("a"), TaskState::Accepted);

    let mut bench = Bench::new();
    bench.conditions("a", vec![one.clone()]);
    let mut stage = Stage::new(bench);
    stage.tick();
    for _ in 0..3 {
        stage.complete("a");
        let (attempt, _, seen) = stage.checks[0].clone();
        stage.tell(&attempt, answer(&one, &seen, false));
    }
    assert_eq!(stage.bench.state("a"), TaskState::Failed);
    stage.quiet();
}

#[test]
fn what_only_a_person_can_judge_waits_for_one() {
    let mut bench = Bench::new();
    let looks = PassCondition {
        text: "It looks right".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![looks.clone()]);
    let mut stage = Stage::new(bench);
    stage.tick();
    for task in ["a", "b", "c"] {
        stage.complete(task);
    }
    stage.tick();
    assert!(!stage.over() && stage.checks.is_empty());
    let rows = stage.bench.crew.attempts().unwrap();
    let attempt = rows
        .iter()
        .find(|r| r.attempt.task_id.as_str() == "a")
        .unwrap()
        .attempt
        .id
        .clone();
    let seen = stage.bench.fits(&attempt).seen;
    let Bench { crew, project, .. } = &mut stage.bench;
    let user = openform_contracts::kinds::ChangedBy::User;
    crew.checked(project, &attempt, &looks, &seen, true, &user, "", at(3))
        .unwrap();
    stage.tell(&attempt, News::Settled);
    assert!(stage.over());
    stage.quiet();
}

#[test]
fn what_other_programs_obey_waits_for_the_user_while_checks_run() {
    let mut bench = Bench::new();
    bench.conditions("a", vec![command("one")]);
    let mut stage = Stage::new(bench);
    stage.tick();
    let attempt = stage.open("a");
    put(&stage.folder("a"), ".vscode/tasks.json", "{}");
    stage.tell(&attempt, done());
    stage.end(&attempt);
    let pass = |stage: &mut Stage| {
        let (_, condition, seen) = stage.checks[0].clone();
        let passed = News::Checked {
            condition,
            seen,
            passed: true,
            evidence: String::new(),
        };
        stage.tell(&attempt, passed);
    };
    pass(&mut stage);
    for task in ["b", "c"] {
        stage.complete(task);
    }
    stage.tick();
    assert!(!stage.over() && !stage.bench.root().join(".vscode/tasks.json").exists());
    let fits = stage.bench.fits(&attempt);
    let Bench { crew, project, .. } = &mut stage.bench;
    let user = openform_contracts::kinds::ChangedBy::User;
    crew.agree(
        project,
        &attempt,
        &fits.obeyed[0].path,
        &fits.seen,
        &user,
        at(3),
    )
    .unwrap();
    stage.tell(&attempt, News::Settled);
    // The others changed the project since, so the command runs on that once more.
    pass(&mut stage);
    assert_eq!(stage.bench.read(".vscode/tasks.json"), "{}");
    assert!(stage.over());
    stage.quiet();
}

#[test]
fn a_conflict_waits_for_the_user_and_the_rest_goes_on() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    for (task, speed) in [("a", "speed = 20"), ("b", "speed = 30")] {
        edit(&stage.folder(task), "code/arm.ino", "speed = 10", speed);
    }
    for task in ["a", "b", "c"] {
        stage.complete(task);
    }
    stage.tick();
    assert!(!stage.over());
    assert_eq!(stage.bench.state("c"), TaskState::Accepted);
    assert_ne!(stage.bench.state("b"), TaskState::Accepted);
    assert!(stage.bench.read("code/arm.ino").contains("speed = 20"));
    stage.quiet();
}

#[test]
fn a_limit_moves_the_work_to_the_next_model() {
    let bench = Bench::new();
    let (one, two) = (on_plan("one"), on_plan("two"));
    bench.approve(vec![one.clone(), two.clone()]);
    let mut stage = Stage::new(bench);
    stage.tick();
    let attempt = stage.open("a");
    assert_eq!(stage.programs[&attempt].model, one);
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, no_more(5_000));
    // The next starts only when the last has ended.
    assert_eq!(stage.programs.len(), 3);
    stage.end(&attempt);
    let next = stage.open("a");
    assert_eq!(stage.programs[&next].model, two);
    assert!(stage.folder("a").join("notes/a.txt").is_file());
    // The others have not asked anything yet, so they move before they do.
    let other = stage.open("b");
    assert!(stage.programs[&other].asked.is_empty());
    stage.end(&other);
    assert_eq!(stage.programs[&stage.at("b")].model, two);
    stage.quiet();
}

#[test]
fn with_no_other_model_the_work_waits_for_the_reset() {
    let limits = Limits {
        at_once: 1,
        ..Limits::default()
    };
    let mut stage = Stage::with(Bench::new(), Budget::default(), limits);
    stage.tick();
    let attempt = stage.open("a");
    stage.tell(&attempt, no_more(500));
    stage.end(&attempt);
    stage.now = 400;
    stage.tick();
    assert!(stage.programs.is_empty() && !stage.over());
    stage.now = 600;
    stage.tick();
    assert_eq!(stage.programs.len(), 1);
    stage.quiet();
}

#[test]
fn a_program_that_never_starts_is_not_tried_for_ever() {
    let limits = Limits {
        at_once: 1,
        ..Limits::default()
    };
    let mut stage = Stage::with(Bench::new(), Budget::default(), limits);
    stage.tick();
    for _ in 0..3 {
        let attempt = stage.at("a");
        stage.tell(&attempt, News::Ended("The program was not found.".into()));
    }
    assert_eq!(stage.bench.state("a"), TaskState::Failed);
    let reason = stage.reason("a");
    assert!(reason.contains("not found"), "{reason}");
    assert_eq!(stage.working(), ["b"]);
}

#[test]
fn an_agent_that_dies_after_a_prompt_waits_for_the_user() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    stage.tell(&attempt, News::Ended("It crashed.".into()));
    stage.tick();
    assert_eq!(stage.bench.state("a"), TaskState::Interrupted);
    assert_eq!(stage.working(), ["b", "c"]);
    stage.complete("b");
    stage.complete("c");
    // It is not over, because the user has to say what becomes of it.
    assert!(!stage.over());
    // One that certainly asked nothing does it again.
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.at("a");
    stage.tell(&attempt, News::Ended("It crashed.".into()));
    assert_eq!(stage.working(), ["a", "b", "c"]);
}

#[test]
fn stopping_ends_every_program_before_the_run_is_over() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    stage.bench.crew.stop(&stage.run).unwrap();
    stage.tick();
    assert!(stage.programs.values().all(|p| p.ending) && !stage.over());
    // A turn that ends now is too late.
    stage.tell(&attempt, done());
    let all: Vec<_> = stage.programs.keys().cloned().collect();
    for attempt in all {
        assert!(!stage.over());
        stage.end(&attempt);
    }
    assert!(stage.over());
    stage.quiet();
}

#[test]
fn a_paused_run_takes_work_in_and_starts_nothing() {
    let mut bench = Bench::new();
    bench.set_task("b", |t| t.waits_for = vec![id("a")]);
    let mut stage = Stage::new(bench);
    stage.tick();
    let attempt = stage.open("a");
    stage.bench.crew.pause(&stage.run).unwrap();
    // One that opens now waits with its first prompt.
    let other = stage.open("c");
    assert!(stage.programs[&other].asked.is_empty());
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, done());
    stage.end(&attempt);
    stage.tick();
    assert_eq!(stage.bench.state("a"), TaskState::Submitted);
    assert_eq!(stage.working(), ["c"]);
    stage.bench.crew.resume(&stage.run).unwrap();
    stage.tick();
    assert_eq!(stage.bench.state("a"), TaskState::Accepted);
    assert_eq!(stage.programs[&other].asked.len(), 1);
    assert_eq!(stage.working(), ["b", "c"]);
    stage.quiet();
}

#[test]
fn a_computer_that_slept_takes_no_task_from_an_agent() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    stage.now = 50_000;
    stage.tick();
    assert!(!stage.programs[&attempt].ending);
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, done());
    stage.end(&attempt);
    assert_eq!(stage.bench.state("a"), TaskState::Accepted);
    stage.quiet();
}

#[test]
fn a_limit_on_tokens_holds_the_next_prompt_back_and_says_so_once() {
    let budget = Budget {
        tokens: Some(3_000),
        ..Budget::default()
    };
    let mut stage = Stage::with(Bench::new(), budget, Limits::default());
    stage.tick();
    let first = stage.open("a");
    let second = stage.open("b");
    assert_eq!(stage.programs[&first].asked.len(), 1);
    for _ in 0..3 {
        stage.tick();
    }
    assert!(stage.programs[&second].asked.is_empty());
    assert_eq!(stage.problems.len(), 1, "{:?}", stage.problems);
    // The first used less than was set aside for it.
    stage.tell(&first, {
        turn(Turn {
            outcome: TurnOutcome::Completed,
            said: String::new(),
            problem: None,
            refusal: None,
            cost: Cost::Included,
            tokens: Tokens {
                input: Some(10),
                output: Some(10),
            },
        })
    });
    assert_eq!(stage.programs[&second].asked.len(), 1);
}

#[test]
fn the_last_prompt_that_a_limit_allows_is_not_cut_short() {
    let one = Budget {
        prompts: Some(1),
        ..Budget::default()
    };
    for whose in ["run", "task", "day"] {
        let mut bench = Bench::new();
        let mut run = Budget::default();
        match whose {
            "run" => run = one.clone(),
            "task" => bench.set_task("a", |t| t.budget = Some(one.clone())),
            _ => {}
        }
        let mut stage = Stage::with(bench, run, Limits::default());
        if whose == "day" {
            stage.day = Some(crate::Day {
                began: at(0),
                budget: one.clone(),
            });
        }
        stage.tick();
        let first = stage.open("a");
        assert_eq!(stage.programs[&first].asked.len(), 1);
        let tokens = Tokens {
            input: Some(5),
            output: Some(5),
        };
        stage.tell(
            &first,
            News::SoFar {
                money: None,
                tokens,
            },
        );
        assert!(!stage.programs[&first].ending, "{whose}");
    }
}

#[test]
fn the_time_of_a_run_ends_its_agents() {
    let budget = Budget {
        minutes: Some(10),
        ..Budget::default()
    };
    let mut stage = Stage::with(Bench::new(), budget, Limits::default());
    stage.tick();
    let asked = stage.open("a");
    stage.now = 700;
    stage.tick();
    assert!(stage.programs.values().all(|p| p.ending));
    let all: Vec<_> = stage.programs.keys().cloned().collect();
    for attempt in all {
        stage.end(&attempt);
    }
    stage.tick();
    assert!(stage.programs.is_empty());
    assert!(
        stage
            .bench
            .crew
            .attempt(&asked)
            .unwrap()
            .attempt
            .prompt_sent
    );
    assert_eq!(stage.bench.state("a"), TaskState::Interrupted);
    // Nobody worked on this one, so nothing is lost.
    assert_eq!(stage.bench.state("b"), TaskState::Queued);
    stage.quiet();
}

#[test]
fn a_silent_agent_has_its_log_read() {
    let limits = Limits {
        silent: Duration::from_secs(60),
        ..Limits::default()
    };
    let mut stage = Stage::with(Bench::new(), Budget::default(), limits);
    stage.tick();
    let attempt = stage.open("a");
    stage.now = 30;
    stage.tell(&attempt, News::Heard(Doing::Working));
    stage.now = 80;
    stage.tick();
    assert_eq!(stage.logs, 0);
    stage.now = 95;
    stage.tick();
    assert_eq!(stage.logs, 1);
}

#[test]
fn work_that_was_handed_in_before_a_crash_is_still_merged() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    put(&stage.folder("a"), "notes/a.txt", "a");
    stage.tell(&attempt, done());
    let mut bench = stage.bench.restart();
    assert!(!bench.root().join("notes/a.txt").exists());
    let run = bench.start();
    let mut drive = Drive::new(&bench.crew, run, MOST).unwrap();
    let step = drive.tick(&mut bench.project, &bench.crew, None, at(10));
    assert!(step.problems.is_empty(), "{:?}", step.problems);
    assert_eq!(bench.read("notes/a.txt"), "a");
    assert_eq!(bench.state("a"), TaskState::Accepted);
}

#[test]
fn an_agent_that_the_user_stops_is_the_only_one() {
    let mut stage = Stage::new(Bench::new());
    stage.tick();
    let attempt = stage.open("a");
    let step = stage.drive.stop_agent(&attempt);
    stage.act(step);
    stage.end(&attempt);
    let row = stage.bench.crew.attempt(&attempt).unwrap();
    assert_eq!(row.attempt.state, AttemptState::Stopped);
    assert_eq!(stage.working(), ["b", "c"]);
}

/// Everything happens in every order, and at the end nothing is lost, nothing is
/// done twice and nothing still runs.
#[test]
fn no_order_of_events_stalls_a_run_or_loses_work() {
    in_every_order(12);
}

#[test]
#[ignore = "takes minutes"]
fn no_order_of_a_thousand_stalls_a_run_or_loses_work() {
    in_every_order(1_000);
}

fn in_every_order(runs: u64) {
    let mut accepted = 0;
    let mut seen = [0u32; 16];
    for seed in 1..=runs {
        let mut dice = Dice(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15));
        let mut bench = Bench::new();
        bench.approve(vec![on_plan("one"), on_plan("two")]);
        if dice.roll(2) == 0 {
            bench.set_task("b", |t| t.waits_for = vec![id("a")]);
        }
        if dice.roll(2) == 0 {
            bench.conditions("c", vec![command("one"), command("two")]);
        }
        let limits = Limits {
            at_once: 1 + dice.roll(3) as u32,
            ..Limits::default()
        };
        let mut stage = Stage::with(bench, Budget::default(), limits);
        for step in 0..400 {
            // Trouble ends some time, and then everything must come to an end.
            let calm = step > 80;
            let models = [on_plan("one"), on_plan("two")];
            if calm || dice.roll(20) == 0 {
                stage.bench.approve(models.to_vec());
            } else if dice.roll(20) == 0 {
                // The user takes one back.
                stage
                    .bench
                    .approve(vec![models[dice.roll(2) as usize].clone()]);
                seen[12] += 1;
            }
            let broken = !calm && dice.roll(15) == 0;
            *stage.bench.history.broken.lock().unwrap() = broken;
            seen[13] += u32::from(broken);
            stage.now += dice.roll(40) as i64;
            stage.tick();
            if stage.over() {
                break;
            }
            if calm {
                // Whoever took over may have found it all done, and then the user agrees.
                // An agent that said so with nothing there has to do it.
                for row in stage.bench.crew.attempts().unwrap() {
                    if row.nothing_done && row.attempt.state == AttemptState::Submitted {
                        let Bench { crew, project, .. } = &mut stage.bench;
                        let (id, now) = (&row.attempt.id, at(stage.now));
                        if crew.changes(id).unwrap().is_empty() {
                            crew.send_back(project, id, "Do it.", true, now).unwrap();
                        } else {
                            crew.merge(project, id, now).unwrap();
                        }
                    }
                }
                for task in ["a", "b", "c"] {
                    if matches!(
                        stage.bench.state(task),
                        TaskState::Interrupted | TaskState::Failed | TaskState::Blocked
                    ) {
                        let Bench { crew, project, .. } = &mut stage.bench;
                        crew.choose(project, &id(task), crate::Choice::Continue, at(stage.now))
                            .unwrap_or_else(|e| panic!("{seed}: {task} {e}"));
                    }
                }
            }
            if !stage.checks.is_empty() && dice.roll(2) == 0 {
                let which = dice.roll(stage.checks.len() as u64) as usize;
                let (attempt, condition, of) = stage.checks[which].clone();
                let passed = calm || dice.roll(3) > 0;
                seen[usize::from(passed)] += 1;
                stage.tell(
                    &attempt,
                    News::Checked {
                        condition,
                        seen: of,
                        passed,
                        evidence: "So it said.".into(),
                    },
                );
            }
            let all: Vec<_> = stage.programs.keys().cloned().collect();
            if all.is_empty() {
                continue;
            }
            let attempt = &all[dice.roll(all.len() as u64) as usize];
            let program = &stage.programs[attempt];
            let (open, busy, ending) = (program.open, program.busy, program.ending);
            let file = program.folder.join(format!("notes/{}.txt", program.task));
            if let Some(prompt) = program.prompts.first()
                && (!busy || program.prompts.len() > 1)
                && dice.roll(10) == 0
            {
                // It is told again what came of an earlier prompt.
                let prompt = prompt.clone();
                let News::Turn { turn, .. } = done() else {
                    unreachable!()
                };
                seen[14] += 1;
                stage.tell(attempt, News::Turn { prompt, turn });
                continue;
            }
            let news = match dice.roll(if calm { 1 } else { 9 }) {
                _ if ending && dice.roll(2) == 0 => (2, News::Ended("It ended.".into())),
                0..=2 if !open && !ending => (3, News::Opened),
                0..=2 if busy => {
                    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                    std::fs::write(file, "done").unwrap();
                    (4, done())
                }
                3 if busy => (5, no_more(stage.now + 200)),
                4 if busy => (6, went(TurnOutcome::Failed)),
                5 => (7, News::Ended("It crashed.".into())),
                6 if busy => (8, not_sent()),
                7 if busy => {
                    let gone = program.folder.join("openform.json");
                    let text = std::fs::read_to_string(&gone).unwrap();
                    std::fs::write(&gone, "{").unwrap();
                    stage.tell(attempt, done());
                    std::fs::write(&gone, text).unwrap();
                    seen[9] += 1;
                    continue;
                }
                8 => (10, News::Heard(Doing::Working)),
                _ => (11, News::Heard(Doing::Tool)),
            };
            seen[news.0] += 1;
            stage.tell(attempt, news.1);
        }
        let known = |e: &CrewError| matches!(e, CrewError::History(_));
        let of_history = stage.problems.iter().filter(|e| known(e)).count();
        seen[15] += of_history as u32;
        stage.problems.retain(|e| !known(e));
        let told: Vec<_> = ["a", "b", "c"].map(|t| stage.bench.state(t)).into();
        assert!(
            stage.over(),
            "{seed} never ended: {told:?}, {:?}, {:?}",
            stage.programs,
            stage.problems
        );
        stage.quiet();
        for task in ["a", "b", "c"] {
            assert_eq!(stage.bench.state(task), TaskState::Accepted, "{seed}");
            let file = stage.bench.root().join(format!("notes/{task}.txt"));
            assert!(file.exists(), "{seed}: {task} was accepted without work");
            let text = std::fs::read_to_string(file).unwrap();
            assert_eq!(text, "done", "{seed}");
            accepted += 1;
        }
        let rows = stage.bench.crew.attempts().unwrap();
        for task in ["a", "b", "c"] {
            let merged = |r: &&crate::AttemptRow| r.attempt.state == AttemptState::Merged;
            let of = rows.iter().filter(|r| r.attempt.task_id.as_str() == task);
            assert_eq!(of.filter(merged).count(), 1, "{seed}");
        }
    }
    // Otherwise this proves nothing.
    assert!(
        accepted == runs * 3 && seen.iter().all(|n| *n > 0),
        "{seen:?}"
    );
}

mod review;
mod trouble;
