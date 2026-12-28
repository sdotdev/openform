//! What an independent reviewer tried against the runner, as tests. Here a program and
//! a command can be slow, break, or speak at the wrong moment.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::mpsc::channel;
use std::thread;

use super::super::bench::Dice;
use super::*;

/// How many of the moments are tried. Files and threads are slow on the computers that
/// check Windows and macOS.
const EACH: usize = if cfg!(target_os = "linux") { 1 } else { 5 };

/// Called with the program and "ready", "prompt" or "close".
type AtProgram = Box<dyn Fn(&Puppet, &str) + Send + Sync>;
/// Called with "command", "wait" or "close".
type AtCommand = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Default)]
struct Count {
    opened: AtomicUsize,
    prompted: AtomicUsize,
    commands: AtomicUsize,
    /// Programs that run, for each task.
    alive: Mutex<BTreeMap<String, usize>>,
    /// One task had two at some time.
    two: AtomicBool,
}

struct Puppet {
    seat: Seat,
    heard: Heard,
    turn: Mutex<TurnId>,
    prompts: AtomicUsize,
    closed: AtomicBool,
    rig: Arc<Shared>,
}

struct Shared {
    at_program: AtProgram,
    at_command: AtCommand,
    count: Count,
    /// A turn never ends by itself.
    hangs: bool,
}

impl Puppet {
    fn task(&self) -> String {
        self.seat.context.task_id.as_ref().unwrap().to_string()
    }

    fn turn_ends(&self, outcome: TurnOutcome) {
        let turn = self.turn.lock().unwrap().clone();
        let ended = TurnEnded {
            outcome,
            problem: None,
            interrupted: false,
        };
        (self.heard)(Some(&turn), &Body::TurnEnded(ended));
    }
}

impl Program for Puppet {
    fn ready(&self) -> Result<Pays, CommandError> {
        (self.rig.at_program)(self, "ready");
        if self.closed.load(Ordering::SeqCst) {
            return Err(error(ErrorCode::Invalid, "It was closed."));
        }
        Ok(Pays::Plan)
    }

    fn prompt(&self, _: &str) -> Result<TurnId, CommandError> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(error(ErrorCode::Invalid, "It was closed."));
        }
        self.rig.count.prompted.fetch_add(1, Ordering::SeqCst);
        self.prompts.fetch_add(1, Ordering::SeqCst);
        let turn = TurnId::new();
        *self.turn.lock().unwrap() = turn.clone();
        (self.rig.at_program)(self, "prompt");
        if !self.rig.hangs {
            let task = self.task();
            put(&self.seat.folder, &format!("notes/{task}.txt"), "done");
            self.turn_ends(TurnOutcome::Completed);
        }
        Ok(turn)
    }

    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        (self.rig.at_program)(self, "close");
        self.rig.count.alive.lock().unwrap().insert(self.task(), 0);
    }
}

struct Job(Arc<Shared>, AtomicBool);

impl Command for Job {
    fn wait(&self) -> Result<(bool, String), CommandError> {
        (self.0.at_command)("wait");
        if self.1.load(Ordering::SeqCst) {
            return Err(error(ErrorCode::Invalid, "It was closed."));
        }
        Ok((true, "ok".into()))
    }

    fn close(&self) {
        self.1.store(true, Ordering::SeqCst);
        (self.0.at_command)("close");
    }
}

struct Rig {
    project: Mutex<Option<ProjectStore>>,
    shared: Arc<Shared>,
    problems: Mutex<Vec<String>>,
    folders: Mutex<Vec<PathBuf>>,
    /// The start of this task's program breaks.
    breaks: Mutex<Option<String>>,
    /// The project itself breaks.
    broken: AtomicBool,
    /// How often it was asked for.
    looks: AtomicUsize,
}

impl Programs for Rig {
    fn open(&self, seat: Seat, heard: Heard) -> Result<Arc<dyn Program>, CommandError> {
        let task = seat.context.task_id.clone().unwrap().to_string();
        let breaks = self.breaks.lock().unwrap().as_ref() == Some(&task);
        assert!(!breaks, "a stand-in breaks");
        let count = &self.shared.count;
        count.opened.fetch_add(1, Ordering::SeqCst);
        let mut alive = count.alive.lock().unwrap();
        let of = alive.entry(task).or_default();
        *of += 1;
        if *of > 1 {
            count.two.store(true, Ordering::SeqCst);
        }
        drop(alive);
        Ok(Arc::new(Puppet {
            seat,
            heard,
            turn: Mutex::new(TurnId::new()),
            prompts: AtomicUsize::default(),
            closed: AtomicBool::default(),
            rig: self.shared.clone(),
        }))
    }
}

impl Around for Rig {
    fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        assert!(!self.broken.load(Ordering::SeqCst), "a stand-in breaks");
        self.looks.fetch_add(1, Ordering::SeqCst);
        self.project.lock().unwrap().as_mut().map(act).is_some()
    }

    fn command(
        &self,
        _: &PassCondition,
        folder: &Path,
        _: Context,
    ) -> Result<Arc<dyn Command>, CommandError> {
        (self.shared.at_command)("command");
        self.shared.count.commands.fetch_add(1, Ordering::SeqCst);
        self.folders.lock().unwrap().push(folder.into());
        Ok(Arc::new(Job(self.shared.clone(), AtomicBool::default())))
    }

    fn problem(&self, problem: CrewError) {
        self.problems.lock().unwrap().push(problem.to_string());
    }

    fn memory_free(&self) -> Option<u64> {
        None
    }
}

struct Play {
    rig: Arc<Rig>,
    crew: Arc<Crew>,
    run: RunId,
    temp: Option<tempfile::TempDir>,
}

impl Play {
    fn new(mut bench: Bench, hangs: bool, at_program: AtProgram, at_command: AtCommand) -> Self {
        for task in bench.project.project().tasks.clone() {
            if !["a", "b", "c"].contains(&task.id.as_str()) {
                bench.set_task(task.id.as_str(), |t| t.state = TaskState::Cancelled);
            }
        }
        let run = bench.start_with(Budget::default(), Limits::default());
        let temp = bench.keep();
        let shared = Shared {
            at_program,
            at_command,
            count: Count::default(),
            hangs,
        };
        let rig = Rig {
            project: Mutex::new(Some(bench.project)),
            shared: Arc::new(shared),
            problems: Mutex::default(),
            folders: Mutex::default(),
            breaks: Mutex::default(),
            broken: AtomicBool::default(),
            looks: AtomicUsize::default(),
        };
        Self {
            rig: Arc::new(rig),
            crew: Arc::new(bench.crew),
            run,
            temp,
        }
    }

    fn go(&self) -> Arc<Runner> {
        let most = Most {
            input: Some(1_000),
            output: Some(1_000),
        };
        let (crew, rig) = (self.crew.clone(), self.rig.clone());
        Arc::new(Runner::start(crew, self.run.clone(), most, rig.clone(), rig).unwrap())
    }

    fn count(&self) -> &Count {
        &self.rig.shared.count
    }

    fn prompted(&self) -> usize {
        self.count().prompted.load(Ordering::SeqCst)
    }

    fn alive(&self) -> usize {
        self.count().alive.lock().unwrap().values().sum()
    }

    fn accepted(&self, task: &str) -> bool {
        let project = self.rig.project.lock().unwrap();
        let tasks = &project.as_ref().unwrap().project().tasks;
        tasks.iter().find(|t| t.id == id(task)).unwrap().state == TaskState::Accepted
    }

    fn first(&self, task: &str) -> crate::AttemptRow {
        let rows = self.crew.attempts().unwrap();
        let mut of = rows.into_iter().filter(|r| r.attempt.task_id == id(task));
        of.next().unwrap()
    }

    fn told(&self) -> Vec<String> {
        self.rig.problems.lock().unwrap().clone()
    }
}

fn comes(seconds: u64, so: impl Fn() -> bool) -> bool {
    let begun = Instant::now();
    while !so() {
        if begun.elapsed() > Duration::from_secs(seconds) {
            return false;
        }
        nap(5);
    }
    true
}

fn nap(ms: u64) {
    thread::sleep(Duration::from_millis(ms));
}

/// Whether closing returns in time.
fn closes(runner: &Arc<Runner>) -> bool {
    let (told, closed) = channel();
    let runner = runner.clone();
    thread::spawn(move || {
        runner.close();
        let _ = told.send(());
    });
    closed.recv_timeout(Duration::from_secs(60)).is_ok()
}

fn as_it_should() -> (AtProgram, AtCommand) {
    (Box::new(|_, _| {}), Arc::new(|_| {}))
}

fn with_checks(texts: &[&str]) -> Bench {
    let mut bench = Bench::new();
    bench.conditions("a", texts.iter().map(|text| command(text)).collect());
    bench
}

// Whatever comes from outside can break ----------------------------------------

#[test]
fn a_program_that_breaks_while_it_ends_does_not_hold_up_the_end_of_openform() {
    let breaks: AtProgram = Box::new(|_, at| assert!(at != "close", "a stand-in breaks"));
    let play = Play::new(Bench::new(), true, breaks, as_it_should().1);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    assert!(closes(&runner), "it never returns");
    // It may still run, so the user has to know.
    assert!(play.told().iter().any(|t| t.contains("may still run")));
}

#[test]
fn a_program_that_breaks_is_ended_and_the_user_hears_of_it() {
    for (when, prompts) in [("ready", 0), ("prompt", 1)] {
        let breaks: AtProgram = Box::new(move |puppet, at| {
            assert!(at != when || puppet.task() != "a", "a stand-in breaks");
        });
        let play = Play::new(Bench::new(), false, breaks, as_it_should().1);
        let runner = play.go();
        let ended = || {
            runner.changed();
            let rows = play.crew.attempts().unwrap();
            let mut of = rows.iter().filter(|r| r.attempt.task_id == id("a"));
            of.next()
                .is_some_and(|r| r.attempt.state != AttemptState::Running)
        };
        assert!(comes(60, ended), "{when}: nobody ever hears of it");
        let row = play.first("a");
        let why = row.ended_because.unwrap();
        assert!(why.contains("openform made a mistake"), "{when}: {why}");
        // Nobody knows whether it left, so it counts.
        assert_eq!(row.attempt.prompt_sent, prompts == 1, "{when}");
        assert!(comes(60, || play.accepted("b") && play.accepted("c")));
        let used = play.crew.used(&play.run).unwrap();
        assert_eq!(used.prompts, 2 + prompts, "{when}");
        assert!(closes(&runner));
        assert_eq!(play.alive(), 0);
    }
}

#[test]
fn a_command_that_breaks_is_a_check_that_did_not_run() {
    for when in ["command", "wait"] {
        let first = AtomicBool::new(true);
        let breaks: AtCommand = Arc::new(move |at| {
            let breaks = at == when && first.swap(false, Ordering::SeqCst);
            assert!(!breaks, "a stand-in breaks");
        });
        let play = Play::new(with_checks(&["x"]), false, as_it_should().0, breaks);
        let runner = play.go();
        let told = || {
            let all = play.told();
            all.iter()
                .any(|t| t.contains("\"x\" was not checked. openform made"))
        };
        assert!(comes(60, told), "{when}: {:?}", play.told());
        runner.settled(play.first("a").attempt.id);
        assert!(comes(60, || play.accepted("a")), "{when}");
    }
}

#[test]
fn a_start_that_breaks_takes_nobody_else_with_it() {
    let (program, job) = as_it_should();
    let play = Play::new(Bench::new(), false, program, job);
    *play.rig.breaks.lock().unwrap() = Some("a".into());
    let runner = play.go();
    let others = || play.accepted("b") && play.accepted("c");
    assert!(comes(60, others));
    let why = || play.first("a").ended_because.unwrap_or_default();
    assert!(comes(60, || why().contains("openform made a mistake")));
    assert!(!runner.is_over());
    assert!(closes(&runner));
    assert_eq!(play.alive(), 0);
}

/// It breaks once, right after some step, and another runner goes on.
#[test]
fn a_run_that_broke_at_any_step_goes_on_with_another_runner() {
    struct Once(Arc<Rig>, AtomicUsize, usize);
    impl Around for Once {
        fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
            let open = self.0.project(act);
            let step = self.1.fetch_add(1, Ordering::SeqCst);
            assert!(step != self.2, "a stand-in breaks");
            open
        }
        fn command(
            &self,
            condition: &PassCondition,
            folder: &Path,
            context: Context,
        ) -> Result<Arc<dyn Command>, CommandError> {
            self.0.command(condition, folder, context)
        }
        fn problem(&self, problem: CrewError) {
            self.0.problem(problem);
        }
        fn memory_free(&self) -> Option<u64> {
            None
        }
    }
    for step in (0..36).step_by(3 * EACH) {
        let (program, job) = as_it_should();
        let play = Play::new(with_checks(&["x", "y"]), false, program, job);
        let most = Most {
            input: Some(1_000),
            output: Some(1_000),
        };
        let around = Arc::new(Once(play.rig.clone(), AtomicUsize::new(0), step));
        let (crew, run) = (play.crew.clone(), play.run.clone());
        let broken = Runner::start(crew, run, most, play.rig.clone(), around).unwrap();
        assert!(comes(60, || broken.is_over()), "step {step}");
        assert_eq!(play.alive(), 0, "step {step}");
        let runner = play.go();
        // Where a prompt had left, only the user can say that it goes on.
        let rows = || play.crew.attempts().unwrap();
        let waits = |task: &str| {
            rows().iter().any(|r| {
                let one = &r.attempt;
                let sent = one.state == AttemptState::Interrupted && one.prompt_sent;
                one.task_id == id(task) && sent
            })
        };
        let settled = || {
            runner.changed();
            ["a", "b", "c"].iter().all(|t| play.accepted(t) || waits(t))
        };
        assert!(comes(60, settled), "step {step}: {:?}", play.told());
        assert!(closes(&runner));
        assert!(!play.count().two.load(Ordering::SeqCst));
    }
}

/// The worst: what holds the run itself breaks.
#[test]
fn a_run_that_breaks_leaves_no_program_and_says_so() {
    let (program, job) = as_it_should();
    let play = Play::new(Bench::new(), true, program, job);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    play.rig.broken.store(true, Ordering::SeqCst);
    runner.changed();
    assert!(comes(60, || runner.is_over()));
    assert_eq!(play.alive(), 0, "it says that no program runs");
    let told = play.told();
    assert!(
        told.iter().any(|t| t.contains("The run stopped.")),
        "{told:?}"
    );
    assert!(closes(&runner));
}

// Commands ----------------------------------------------------------------------

#[test]
fn no_command_runs_once_it_is_closed() {
    let running = Arc::new(AtomicUsize::new(0));
    let now = running.clone();
    // It goes on for a while, also when it is told to end.
    let slow: AtCommand = Arc::new(move |at| {
        if at == "wait" {
            now.fetch_add(1, Ordering::SeqCst);
            nap(1_000);
            now.fetch_sub(1, Ordering::SeqCst);
        }
    });
    let play = Play::new(with_checks(&["x"]), false, as_it_should().0, slow);
    let runner = play.go();
    assert!(comes(60, || running.load(Ordering::SeqCst) == 1));
    runner.close();
    assert!(runner.is_over());
    assert_eq!(running.load(Ordering::SeqCst), 0);
}

#[test]
fn no_command_begins_once_it_is_closed() {
    for round in (0..30).step_by(EACH) {
        let (closed, near) = (Arc::new(AtomicBool::new(false)), Arc::new(End::default()));
        let late = Arc::new(AtomicBool::new(false));
        let (over, came, bad) = (closed.clone(), near.clone(), late.clone());
        let begins: AtCommand = Arc::new(move |at| {
            if at == "command" {
                came.come();
                nap(5);
                if over.load(Ordering::SeqCst) {
                    bad.store(true, Ordering::SeqCst);
                }
            }
        });
        let play = Play::new(with_checks(&["x"]), false, as_it_should().0, begins);
        let runner = play.go();
        if round % 2 == 0 {
            near.wait();
        } else {
            nap(round * 5);
        }
        runner.close();
        closed.store(true, Ordering::SeqCst);
        nap(20);
        assert!(!late.load(Ordering::SeqCst), "round {round}");
    }
}

/// The project changes while two checks of the same work run. The first of them ends
/// slowly, and its folder is not laid out anew under it.
#[test]
fn a_new_round_waits_for_the_folder_of_the_last() {
    let (begun, now, most) = (
        Arc::new(AtomicUsize::new(0)),
        Arc::new(AtomicUsize::new(0)),
        Arc::new(AtomicUsize::new(0)),
    );
    let (late, go) = (Arc::new(End::default()), Arc::new(End::default()));
    let (count, running, at_most) = (begun.clone(), now.clone(), most.clone());
    let (first, second) = (late.clone(), go.clone());
    let slow: AtCommand = Arc::new(move |at| {
        if at == "wait" {
            let number = count.fetch_add(1, Ordering::SeqCst);
            let together = running.fetch_add(1, Ordering::SeqCst) + 1;
            at_most.fetch_max(together, Ordering::SeqCst);
            match number {
                0 => first.wait(),
                1 => second.wait(),
                _ => nap(300),
            }
            running.fetch_sub(1, Ordering::SeqCst);
        }
    });
    let play = Play::new(with_checks(&["x", "y"]), false, as_it_should().0, slow);
    let runner = play.go();
    let both = || begun.load(Ordering::SeqCst) == 2 && play.accepted("b") && play.accepted("c");
    assert!(comes(60, both));
    let work = play.first("a").attempt.id;
    {
        let mut project = play.rig.project.lock().unwrap();
        let project = project.as_mut().unwrap();
        put(project.root(), "notes/user.txt", "x");
        project.read(&[]).unwrap();
        let now = jiff::Timestamp::now();
        play.crew.prepare(project, &work, now).unwrap();
    }
    go.come();
    // One of the new round has a free folder, and the other one has none before the first
    // of all ends.
    assert!(comes(60, || begun.load(Ordering::SeqCst) >= 3));
    nap(300);
    late.come();
    assert!(comes(60, || play.accepted("a")), "{:?}", play.told());
    assert_eq!(
        most.load(Ordering::SeqCst),
        2,
        "three at once in two folders"
    );
    let folders = play.rig.folders.lock().unwrap().clone();
    assert_eq!(folders.iter().collect::<BTreeSet<_>>().len(), 2);
    assert!(folders.len() >= 4);
    assert_eq!(play.told(), [""; 0]);
    runner.close();
}

/// What waited for its folder is out of date by the time that it is free. That is
/// nobody's fault, so nobody is asked about it.
#[test]
fn a_check_that_waited_too_long_is_looked_at_again_by_itself() {
    let begun = Arc::new(AtomicUsize::new(0));
    let (first, second) = (Arc::new(End::default()), Arc::new(End::default()));
    let (count, one, two) = (begun.clone(), first.clone(), second.clone());
    let slow: AtCommand = Arc::new(move |at| {
        if at == "wait" {
            match count.fetch_add(1, Ordering::SeqCst) {
                0 => one.wait(),
                1 => two.wait(),
                _ => {}
            }
        }
    });
    let play = Play::new(with_checks(&["x", "y"]), false, as_it_should().0, slow);
    let runner = play.go();
    let both = || begun.load(Ordering::SeqCst) == 2 && play.accepted("b") && play.accepted("c");
    assert!(comes(60, both));
    let work = play.first("a").attempt.id;
    let look = |text: &str| {
        let mut project = play.rig.project.lock().unwrap();
        let project = project.as_mut().unwrap();
        put(project.root(), "notes/user.txt", text);
        project.read(&[]).unwrap();
        let now = jiff::Timestamp::now();
        play.crew.prepare(project, &work, now).unwrap();
    };
    look("1");
    second.come();
    // One of them is new by now, and the other waits.
    assert!(comes(60, || begun.load(Ordering::SeqCst) == 3));
    nap(300);
    look("2");
    first.come();
    assert!(comes(60, || play.accepted("a")), "{:?}", play.told());
    assert_eq!(play.told(), [""; 0]);
    runner.close();
}

#[test]
fn the_user_hears_which_command_does_not_end() {
    let (free, begun) = (Arc::new(End::default()), Arc::new(End::default()));
    let (until, came) = (free.clone(), begun.clone());
    let stuck: AtCommand = Arc::new(move |at| {
        if at == "wait" {
            came.come();
            until.wait();
        }
    });
    let play = Play::new(with_checks(&["x"]), false, as_it_should().0, stuck);
    let runner = play.go();
    begun.wait();
    let other = runner.clone();
    let closing = thread::spawn(move || other.close());
    let told = || {
        play.told()
            .iter()
            .any(|t| t.contains("\"x\" and does not end"))
    };
    assert!(comes(60, told), "{:?}", play.told());
    // Once, however long it takes.
    nap(4_000);
    assert_eq!(play.told().len(), 1, "{:?}", play.told());
    assert!(!runner.is_over());
    free.come();
    closing.join().unwrap();
}

// Closing -----------------------------------------------------------------------

#[test]
fn no_prompt_leaves_once_it_is_closed() {
    for round in (0..48u64).step_by(EACH) {
        let slow: AtProgram = Box::new(move |_, at| {
            if at == "ready" {
                nap(round % 7);
            }
        });
        let play = Play::new(Bench::new(), round % 2 == 0, slow, as_it_should().1);
        let runner = play.go();
        if round % 3 == 0 {
            comes(5, || play.count().opened.load(Ordering::SeqCst) >= 1);
            thread::sleep(Duration::from_micros(round * 60));
        } else {
            nap(round / 2);
        }
        runner.close();
        let now = || {
            let count = play.count();
            let all = [&count.opened, &count.commands, &count.prompted];
            all.map(|one| one.load(Ordering::SeqCst))
        };
        let then = now();
        assert_eq!(play.alive(), 0);
        nap(15);
        assert_eq!(now(), then, "round {round}");
        assert!(!play.count().two.load(Ordering::SeqCst));
    }
}

#[test]
fn it_says_at_once_whether_it_is_over_also_while_it_closes() {
    let slow: AtProgram = Box::new(|_, at| {
        if at == "close" {
            nap(2_000);
        }
    });
    let play = Play::new(Bench::new(), true, slow, as_it_should().1);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    let other = runner.clone();
    let closing = thread::spawn(move || other.close());
    nap(200);
    let begun = Instant::now();
    assert!(!runner.is_over());
    assert!(begun.elapsed() < Duration::from_millis(500));
    closing.join().unwrap();
    assert!(runner.is_over());
}

#[test]
fn a_project_that_closes_at_any_moment_gets_no_new_program() {
    for round in (0..25u64).step_by(EACH) {
        let slow: AtProgram = Box::new(|_, _| nap(5));
        let play = Play::new(
            with_checks(&["x"]),
            round % 2 == 0,
            slow,
            Arc::new(|_| nap(5)),
        );
        let runner = play.go();
        nap(round * 8);
        play.rig.project.lock().unwrap().take();
        let opened = || play.count().opened.load(Ordering::SeqCst);
        let before = opened();
        assert!(comes(60, || runner.is_over()), "round {round}");
        assert_eq!(play.alive(), 0);
        // One can have been on its way at that moment.
        assert!(opened() <= before + 1, "round {round}");
    }
}

#[test]
fn slow_and_random_with_closings() {
    for seed in (1..13u64).step_by(EACH) {
        let dice = Arc::new(Mutex::new(Dice(seed * 7_919)));
        let (one, two) = (dice.clone(), dice.clone());
        let mut bench = with_checks(&["x", "y"]);
        bench.set_task("c", |t| t.waits_for = vec![id("a")]);
        let at_program: AtProgram = Box::new(move |puppet, at| {
            let ms = one.lock().unwrap().roll(40);
            nap(ms);
            if at == "prompt" && ms % 3 == 0 {
                puppet.turn_ends(TurnOutcome::Completed);
            }
            if at == "close" && ms % 2 == 0 {
                for _ in 0..3 {
                    puppet.turn_ends(TurnOutcome::Stopped);
                    let closed = ConnectionClosed {
                        provider: "stand-in".into(),
                        reason: CloseReason::Closed,
                        problem: None,
                    };
                    (puppet.heard)(None, &Body::ConnectionClosed(closed));
                }
            }
        });
        let at_command: AtCommand = Arc::new(move |_| {
            let ms = two.lock().unwrap().roll(30);
            nap(ms);
        });
        let play = Play::new(bench, seed % 4 == 0, at_program, at_command);
        for _ in 0..3 {
            let runner = play.go();
            let long = dice.lock().unwrap().roll(300);
            let until = Instant::now() + Duration::from_millis(long);
            while Instant::now() < until {
                runner.changed();
                nap(3);
            }
            assert!(closes(&runner), "it hangs, seed {seed}");
            assert_eq!(play.alive(), 0);
        }
        assert!(!play.count().two.load(Ordering::SeqCst), "seed {seed}");
    }
}

// Words that come twice ------------------------------------------------------------

/// The first turn ends twice, and its work breaks a rule, so the agent is asked again.
#[test]
fn a_turn_that_ends_twice_does_not_end_the_next_one() {
    let at_program: AtProgram = Box::new(|puppet, at| {
        if at == "prompt" && puppet.task() == "a" {
            if puppet.prompts.load(Ordering::SeqCst) == 1 {
                put(&puppet.seat.folder, "openform.json", "{");
                puppet.turn_ends(TurnOutcome::Completed);
                puppet.turn_ends(TurnOutcome::Completed);
            } else {
                // The end of the first comes again, before this one is known.
                let now = std::mem::replace(&mut *puppet.turn.lock().unwrap(), TurnId::new());
                puppet.turn_ends(TurnOutcome::Completed);
                *puppet.turn.lock().unwrap() = now;
                // And once more when it is known.
                let heard = puppet.heard.clone();
                thread::spawn(move || {
                    nap(200);
                    let ended = TurnEnded {
                        outcome: TurnOutcome::Completed,
                        problem: None,
                        interrupted: false,
                    };
                    heard(Some(&TurnId::new()), &Body::TurnEnded(ended));
                });
            }
        }
    });
    let play = Play::new(Bench::new(), true, at_program, as_it_should().1);
    let runner = play.go();
    // One prompt for each of the others.
    assert!(comes(60, || play.prompted() == 4));
    nap(500);
    assert_eq!(play.prompted(), 4, "a third prompt while the second runs");
    assert_eq!(play.first("a").attempt.state, AttemptState::Running);
    runner.close();
}

/// A program does its work and ends by itself, and only then its prompt returns.
#[test]
fn what_ended_before_the_prompt_returned_still_counts() {
    for (outcome, ms) in [
        (TurnOutcome::Completed, 0),
        (TurnOutcome::Completed, 200),
        (TurnOutcome::Failed, 200),
    ] {
        let at_program: AtProgram = Box::new(move |puppet, at| {
            if at == "prompt" && puppet.task() == "a" {
                put(&puppet.seat.folder, "notes/a.txt", "done");
                // An old turn says once more that it is over, and means nothing.
                let old = Body::TurnEnded(TurnEnded {
                    outcome: TurnOutcome::Stopped,
                    problem: None,
                    interrupted: false,
                });
                (puppet.heard)(Some(&TurnId::new()), &old);
                let limit = Problem {
                    kind: ProblemKind::UsageLimit,
                    message: "You have hit your usage limit.".into(),
                };
                let ended = Body::TurnEnded(TurnEnded {
                    outcome,
                    problem: (outcome == TurnOutcome::Failed).then_some(limit),
                    interrupted: false,
                });
                let turn = puppet.turn.lock().unwrap().clone();
                (puppet.heard)(Some(&turn), &ended);
                let closed = ConnectionClosed {
                    provider: "stand-in".into(),
                    reason: CloseReason::ProgramEnded,
                    problem: None,
                };
                (puppet.heard)(None, &Body::ConnectionClosed(closed));
                nap(ms);
            }
        });
        let play = Play::new(Bench::new(), true, at_program, as_it_should().1);
        let runner = play.go();
        if outcome == TurnOutcome::Completed {
            assert!(comes(60, || play.accepted("a")), "{ms}: {:?}", play.told());
        } else {
            let limit = || {
                let rows = play.crew.attempts().unwrap();
                let mut all = rows.iter().filter_map(|r| r.ended_because.as_ref());
                all.any(|why| why.contains("usage limit"))
            };
            assert!(comes(60, limit), "the limit is forgotten");
        }
        assert!(closes(&runner));
    }
}

/// A turn can still end once more after its prompt broke. Nothing waits for that.
#[test]
fn a_late_word_after_a_broken_prompt_holds_nothing_up() {
    let at_program: AtProgram = Box::new(|puppet, at| {
        assert!(at != "prompt", "a stand-in breaks");
        if at == "close" {
            puppet.turn_ends(TurnOutcome::Stopped);
        }
    });
    let play = Play::new(Bench::new(), true, at_program, as_it_should().1);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    assert!(closes(&runner));
    assert_eq!(play.alive(), 0);
}

/// The disk is full for openform's own notes, and words come in between.
#[test]
fn a_problem_that_stays_is_told_once_also_with_words_in_between() {
    let (program, job) = as_it_should();
    let play = Play::new(Bench::new(), true, program, job);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    let work = play.first("a").attempt.id;
    let file = play.temp.as_ref().unwrap().path();
    let book = rusqlite::Connection::open(file.join("data/crew/crew.sqlite")).unwrap();
    for (name, what) in [("one", "UPDATE"), ("two", "INSERT")] {
        book.execute_batch(&format!(
            "CREATE TRIGGER {name} BEFORE {what} ON leases BEGIN SELECT RAISE(ABORT, 'the disk is full'); END;"
        ))
        .unwrap();
    }
    for _ in 0..20 {
        runner.changed();
        runner.settled(work.clone());
        nap(10);
    }
    nap(300);
    let told = play.told();
    book.execute_batch("DROP TRIGGER one; DROP TRIGGER two;")
        .unwrap();
    runner.close();
    assert_eq!(told.len(), 1, "{told:?}");
}

/// Somebody who says it again and again does not keep other words waiting.
#[test]
fn many_changes_are_one_look() {
    let (program, job) = as_it_should();
    let play = Play::new(Bench::new(), true, program, job);
    let runner = play.go();
    assert!(comes(60, || play.prompted() == 3));
    let looks = || play.rig.looks.load(Ordering::SeqCst);
    let before = looks();
    {
        // Nothing can be looked at meanwhile.
        let _held = play.rig.project.lock().unwrap();
        for _ in 0..1_000 {
            runner.changed();
        }
    }
    runner.stop_agent(play.first("a").attempt.id);
    assert!(comes(60, || play.first("a").attempt.state
        != AttemptState::Running));
    assert!(looks() - before < 50, "{}", looks() - before);
    // Each later change is seen too, and long before it looks around by itself.
    let begun = Instant::now();
    for _ in 0..10 {
        let before = looks();
        runner.changed();
        assert!(comes(60, || looks() > before));
    }
    assert!(begun.elapsed() < Duration::from_secs(15));
}
