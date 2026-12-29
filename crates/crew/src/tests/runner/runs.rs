//! What the screen asks for, from the start of a run to its end.

mod decide;
mod propose;

use openform_contracts::event::Source;
use openform_contracts::id::ProjectId;
use openform_contracts::kinds::Discipline;
use openform_contracts::project::Notice;
use openform_contracts::run::{ModelsFor, NewRun, Paid, RunNow, WorkModel};

use super::*;
use crate::tests::bench::usd;
use crate::{Events, Openform, Runs};

impl Openform for World {
    fn project(&self, _: &ProjectId, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        Around::project(self, act)
    }

    fn history(&self, _: &ProjectId) -> Result<Arc<dyn Events>, CommandError> {
        Ok(self.history.lock().unwrap().clone().unwrap())
    }

    fn command(
        &self,
        condition: &PassCondition,
        folder: &Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError> {
        Around::command(self, condition, folder, context)
    }

    fn problem(&self, _: &ProjectId, problem: CrewError) {
        Around::problem(self, problem);
    }

    fn notices(&self, _: &ProjectId, notices: Vec<Notice>) {
        self.notices.lock().unwrap().extend(notices);
    }

    fn memory_free(&self) -> Option<u64> {
        None
    }
}

struct App {
    world: Arc<World>,
    runs: Runs,
    id: ProjectId,
    history: Arc<History>,
    temp: Option<tempfile::TempDir>,
}

impl App {
    fn new(acts: &[(&str, &[Act])]) -> Self {
        Self::with(acts, |_| {})
    }

    fn with(acts: &[(&str, &[Act])], prepare: impl FnOnce(&mut Bench)) -> Self {
        let mut bench = Bench::new();
        prepare(&mut bench);
        let others = bench.project.project().tasks.clone();
        for task in others {
            if !["a", "b", "c"].contains(&task.id.as_str()) {
                bench.set_task(task.id.as_str(), |t| t.state = TaskState::Cancelled);
            }
        }
        let (temp, id) = (bench.keep(), bench.project.project().manifest.id.clone());
        let world = Arc::new(World::default());
        for (task, acts) in acts {
            let mut all = world.acts.lock().unwrap();
            all.insert((*task).into(), acts.to_vec());
        }
        *world.project.lock().unwrap() = Some(bench.project);
        *world.history.lock().unwrap() = Some(bench.history.clone());
        // The one of the bench must not be open beside it.
        drop(bench.crew);
        let data = bench.base.join("data");
        let runs = Runs::new(data, Source::Test, world.clone(), world.clone());
        runs.opened(&id).unwrap();
        Self {
            world,
            runs,
            id,
            history: bench.history,
            temp,
        }
    }

    fn start(&self, run: NewRun) -> Result<RunNow, CommandError> {
        self.runs.start(&self.id, run)
    }

    fn read(&self) -> Option<RunNow> {
        self.runs.read(&self.id).unwrap()
    }

    fn asked(&self) -> usize {
        let agents = self.world.agents.lock().unwrap();
        agents.iter().map(|a| a.asked.lock().unwrap().len()).sum()
    }

    fn begun(&self) -> usize {
        self.world.agents.lock().unwrap().len()
    }
}

fn until(what: &str, so: impl Fn() -> bool) {
    let begun = Instant::now();
    while !so() {
        assert!(
            begun.elapsed() < Duration::from_secs(60),
            "waited for: {what}"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn plan() -> WorkModel {
    WorkModel {
        provider: "stand-in".into(),
        model: None,
        paid: Paid::Plan,
        most_per_prompt: None,
    }
}

fn key(most: Option<f64>) -> WorkModel {
    WorkModel {
        paid: Paid::Key,
        most_per_prompt: most.map(usd),
        ..plan()
    }
}

fn new(models: Vec<WorkModel>) -> NewRun {
    NewRun {
        name: "Build the desk arm".into(),
        models: vec![ModelsFor {
            auto: false,
            discipline: None,
            models,
        }],
        budget: Budget::default(),
        without_cap: false,
        at_once: None,
        allowed: vec![],
        only: vec![],
    }
}

#[test]
fn a_run_starts_from_what_the_user_chose_and_ends_by_itself() {
    let app = App::new(&[]);
    assert_eq!(app.read(), None);
    let run = NewRun {
        at_once: Some(2),
        ..new(vec![plan()])
    };
    let now = app.start(run).unwrap();
    assert_eq!(now.state, RunState::Going);
    until("the end", || app.read().is_none());
    assert_eq!(app.asked(), 3);
    {
        // The user reads this number in the question, and their yes covers no more.
        let agents = app.world.agents.lock().unwrap();
        assert!(agents.iter().all(|agent| agent.seat.at_once == 2));
    }
    let over = || app.world.over.lock().unwrap().clone();
    until("the word that it is over", || {
        over() == [now.run_id.clone()]
    });
    let done = |_: &_, body: &Body| matches!(body, Body::RunEnded(end) if end.outcome == TurnOutcome::Completed);
    // The history hears of it a moment later.
    until("the word on that", || app.history.count(done) == 1);
    // The next one can begin, and has nothing to do.
    app.start(new(vec![plan()])).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.asked(), 3);
}

/// The crew reads the project's files too, and what it finds there is not lost.
#[test]
fn the_user_hears_once_of_a_file_that_is_left_out() {
    let app = App::new(&[]);
    let root = {
        let project = app.world.project.lock().unwrap();
        project.as_ref().unwrap().root().to_owned()
    };
    std::fs::write(root.join("tasks/a (conflicted copy).json"), "{}").unwrap();
    app.start(new(vec![plan()])).unwrap();
    until("the end", || app.read().is_none());
    let notices = app.world.notices.lock().unwrap();
    assert!(
        matches!(&notices[..], [Notice::LeftOut { file, .. }] if file.contains("conflicted")),
        "{notices:?}"
    );
}

/// A run that only waits for the project to open again is not over.
#[test]
fn a_run_that_is_closed_can_still_have_agents_later() {
    let app = App::new(&[("a", &[Act::Unanswered])]);
    app.start(new(vec![plan()])).unwrap();
    until("the first", || app.begun() > 0);
    app.runs.close(&app.id);
    assert_eq!(*app.world.over.lock().unwrap(), []);
}

#[test]
fn a_paused_run_starts_nobody_until_it_goes_on() {
    let app = App::new(&[("a", &[Act::Unanswered])]);
    let mut run = new(vec![plan()]);
    run.at_once = Some(1);
    let id = app.start(run).unwrap().run_id;
    until("the first", || app.begun() == 1);
    let second = app.start(new(vec![plan()])).unwrap_err();
    assert_eq!(second.code, ErrorCode::AlreadyExists);
    let now = app.runs.pause(&app.id, &id).unwrap();
    assert_eq!(now.state, RunState::Paused);
    assert_eq!(app.read().unwrap().state, RunState::Paused);
    let now = app.runs.resume(&app.id, &id).unwrap();
    assert_eq!(now.state, RunState::Going);
    let now = app.runs.stop(&app.id, &id).unwrap();
    assert!(matches!(now.state, RunState::Stopping | RunState::Ended));
    until("the end", || app.read().is_none());
    assert!(app.world.agents.lock().unwrap()[0].ended.has_come());
    assert_eq!(app.begun(), 1);
    // A word on a run of before never touches the one that goes on.
    app.world
        .acts
        .lock()
        .unwrap()
        .insert("a".into(), vec![Act::Hang; 3]);
    app.world
        .acts
        .lock()
        .unwrap()
        .insert("b".into(), vec![Act::Hang; 3]);
    app.start(new(vec![plan()])).unwrap();
    for old in [&id, &RunId::new()] {
        let e = app.runs.stop(&app.id, old).unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
    }
    assert_eq!(app.read().unwrap().state, RunState::Going);
}

#[test]
fn a_run_that_the_history_cannot_take_does_not_stand_in_the_way() {
    let app = App::new(&[]);
    *app.history.broken.lock().unwrap() = true;
    let e = app.start(new(vec![plan()])).unwrap_err();
    assert!(e.message.contains("the disk is full"), "{}", e.message);
    assert_eq!((app.read(), app.begun()), (None, 0));
    *app.history.broken.lock().unwrap() = false;
    app.start(new(vec![plan()])).unwrap();
    until("the end", || app.read().is_none());
    assert_eq!(app.asked(), 3);
    // The history hears of the first one as well.
    let told = |begun| {
        app.history.count(|_, body| match body {
            Body::RunStarted(_) => begun,
            Body::RunEnded(_) => !begun,
            _ => false,
        })
    };
    until("the word on both", || (told(true), told(false)) == (2, 2));
}

#[test]
fn closing_a_project_ends_its_agents_first() {
    let app = App::new(&[("a", &[Act::Hang])]);
    app.start(new(vec![plan()])).unwrap();
    until("a prompt", || app.asked() >= 1);
    app.runs.close(&app.id);
    let agents = app.world.agents.lock().unwrap();
    assert!(agents.iter().all(|agent| agent.ended.has_come()));
    drop(agents);
    assert_eq!(app.read(), None);
    let e = app.start(new(vec![plan()])).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // The run is told as cut short when the project opens again, and a new one can begin.
    app.world.acts.lock().unwrap().clear();
    app.runs.opened(&app.id).unwrap();
    assert_eq!(app.read(), None);
    app.start(new(vec![plan()])).unwrap();
}

#[test]
fn closing_openform_ends_every_agent() {
    let app = App::new(&[("a", &[Act::Hang])]);
    app.start(new(vec![plan()])).unwrap();
    until("a prompt", || app.asked() >= 1);
    app.runs.close_all();
    let agents = app.world.agents.lock().unwrap();
    assert!(agents.iter().all(|agent| agent.ended.has_come()));
    // A project that is only opening at that moment comes too late.
    let e = app.runs.opened(&app.id).unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
}

#[test]
fn what_the_user_did_not_choose_is_refused_before_anything_begins() {
    let app = App::new(&[]);
    let limit = |mut run: NewRun, dollars: f64| {
        run.budget.money = Some(usd(dollars));
        run
    };
    let with = |change: fn(&mut NewRun)| {
        let mut run = new(vec![plan()]);
        change(&mut run);
        run
    };
    let cases = [
        ("No agent", new(vec![])),
        ("needs a limit", new(vec![key(None)])),
        ("needs a limit", new(vec![plan(), key(Some(1.0))])),
        ("Nobody knows", limit(new(vec![key(None)]), 5.0)),
        ("fits into the limit", limit(new(vec![key(Some(6.0))]), 5.0)),
        ("fits into the limit", limit(new(vec![key(Some(0.0))]), 5.0)),
        ("no price", {
            let most_per_prompt = Some(usd(1.0));
            new(vec![WorkModel {
                most_per_prompt,
                ..plan()
            }])
        }),
        ("cannot work at once", with(|r| r.at_once = Some(0))),
        ("cannot work at once", with(|r| r.at_once = Some(21))),
        ("no usable name", with(|r| r.name = " ".into())),
        ("no usable name", with(|r| r.name = "a".repeat(201))),
        ("not the name of a model", {
            with(|r| r.models[0].models[0].model = Some("--all".into()))
        }),
        ("not the name of a model", {
            with(|r| r.models[0].models[0].model = Some(String::new()))
        }),
        ("not the name of a model", {
            with(|r| r.models[0].models[0].model = Some("one\ntwo".into()))
        }),
        ("no known money", {
            with(|r| {
                let mut money = usd(5.0);
                money.currency = "nonsense".into();
                r.budget.money = Some(money);
            })
        }),
        ("limit on tokens", with(|r| r.budget.tokens = Some(1_000))),
        ("there twice", with(|r| r.models.push(r.models[0].clone()))),
        ("two different prices", {
            let mut run = limit(new(vec![key(Some(1.0))]), 5.0);
            run.models.push(ModelsFor {
                auto: false,
                discipline: Some(Discipline::Tester),
                models: vec![key(Some(2.0))],
            });
            run
        }),
    ];
    for (says, run) in cases {
        let e = app.start(run).unwrap_err();
        assert!(e.message.contains(says), "{says}: {e:?}");
        assert!(!e.next_step.is_empty());
        assert_eq!(app.read(), None, "{says}");
    }
    assert_eq!(app.begun(), 0);
}

#[test]
fn a_key_works_within_the_limit_that_the_user_set() {
    let app = App::new(&[
        ("a", &[Act::Pays(Pays::Key)]),
        ("b", &[Act::Pays(Pays::Key)]),
        ("c", &[Act::Pays(Pays::Key)]),
    ]);
    let mut run = new(vec![key(Some(2.0))]);
    run.budget.money = Some(usd(5.0));
    app.start(run).unwrap();
    // Two prompts of at most 2 dollars fit into 5, and a third does not. Nobody says
    // what they cost, so each counts in full.
    until("two prompts", || app.asked() == 2);
    until("the word on the limit", || {
        !app.world.problems.lock().unwrap().is_empty()
    });
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(app.asked(), 2);
    let used = app.read().unwrap().used;
    assert_eq!((used.prompts, used.money), (2, vec![usd(4.0)]));
}

/// As when the core opens a big project, and holds all of them meanwhile.
#[test]
fn a_project_that_is_busy_keeps_neither_the_others_nor_the_end_of_openform_waiting() {
    let app = App::new(&[]);
    let held = app.world.project.lock().unwrap();
    std::thread::scope(|scope| {
        let starting = scope.spawn(|| app.start(new(vec![plan()])));
        std::thread::sleep(Duration::from_millis(200));
        let begun = Instant::now();
        let other = ProjectId::new();
        assert_eq!(app.runs.read(&other).unwrap(), None);
        assert!(app.runs.start(&other, new(vec![plan()])).is_err());
        assert!(begun.elapsed() < Duration::from_millis(500));
        app.runs.close_all();
        assert!(begun.elapsed() < Duration::from_secs(5));
        drop(held);
        // By now openform is about to be gone, so nobody may begin.
        let e = starting.join().unwrap().unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
    });
    assert_eq!(app.begun(), 0);
    // The run did begin on paper. The next start of openform puts an end to it.
    let data = app.temp.as_ref().unwrap().path().join("data");
    let world = app.world.clone();
    let runs = Runs::new(data, Source::Test, world.clone(), world);
    runs.opened(&app.id).unwrap();
    runs.start(&app.id, new(vec![plan()])).unwrap();
}
