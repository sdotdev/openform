//! A runner with stand-ins for the programs. Each has a thread of its own, as the real
//! ones do, so words cross here as they cross there.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::Context;
use openform_contracts::id::{AttemptId, ProjectId, RunId, TurnId};
use openform_contracts::kinds::{
    AccountChanged, AccountStatus, Body, CloseReason, ConnectionClosed, Problem, ProblemKind,
    ReplyText, SessionReady, TaskState, TurnEnded, TurnOutcome,
};
use openform_contracts::project::{Checker, Notice, PassCondition};
use openform_contracts::run::{AttemptState, Budget};
use openform_core::ProjectStore;

use super::bench::{Bench, History, id, put, with_key};
use crate::{
    Around, Command, Crew, CrewError, Heard, Limits, Most, Pays, Program, Programs, RunState,
    Runner, Seat,
};

/// What an agent does. Whatever the test says nothing about goes well.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Act {
    Work,
    /// It says that it is done, and has changed nothing.
    Nothing,
    /// It writes the same file as others, a password, and something for an editor.
    Meddles,
    /// It changes nothing that counts, and leaves a password behind.
    Forgets,
    /// It proposes tasks, and only the second time in a way that can be read.
    Proposes,
    /// It proposes tasks, and changes a file of the project too.
    ProposesAndWorks,
    /// It works until somebody ends it.
    Hang,
    /// The user has not said yes to its start yet.
    Unanswered,
    /// The user said no to its start.
    Denied,
    /// Its program ends as it starts, because nobody is signed in to it.
    SignedOut,
    /// Its program ends right after it said that it is ready, before anybody read that.
    Fleeting,
    /// Its program does not start.
    Broken,
    /// It cannot even be asked to start.
    Missing,
    Pays(Pays),
    /// It pays with the plan until it was asked once, and then with a key.
    Switches,
    /// The user signs in to something else while it works, and it goes on with a key.
    SwitchesAtWork,
    /// The provider takes no more work.
    Limit,
    /// The program ends in the middle of its work.
    Dies,
    /// Each of its turns is over before the prompt returns, and the first one leaves
    /// something that openform cannot take.
    Hasty,
    /// The prompt does not leave.
    NotSent,
}

/// Two tasks, where the second waits for the first and for one that exists.
const PROPOSED: &str = r#"[
  { "name": "lid", "title": "Print the lid", "detail": "2 mm thick.", "kind": "mechanical",
    "requirements": ["r1"],
    "done_when": [{ "text": "It holds", "command": ["check", "lid"] }] },
  { "name": "paint", "title": "Paint the lid", "detail": "White.", "kind": "brand",
    "after": ["lid", "b"], "requirements": ["r1"],
    "done_when": [{ "text": "It looks right" }] }
]"#;

fn error(code: ErrorCode, message: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: "Look at it.".into(),
        conflicts: vec![],
    }
}

/// Something that ends once, and that others wait for.
#[derive(Default)]
struct End(Mutex<bool>, Condvar);

impl End {
    fn come(&self) {
        *self.0.lock().unwrap() = true;
        self.1.notify_all();
    }

    fn wait(&self) {
        let ended = self.0.lock().unwrap();
        drop(self.1.wait_while(ended, |ended| !*ended).unwrap());
    }

    fn has_come(&self) -> bool {
        *self.0.lock().unwrap()
    }
}

struct Agent {
    act: Act,
    seat: Seat,
    heard: Heard,
    ready: AtomicBool,
    busy: Arc<AtomicBool>,
    asked: Mutex<Vec<String>>,
    /// Somebody wants it to end, and it has ended.
    ending: Arc<End>,
    ended: Arc<End>,
}

impl Agent {
    fn turn_ends(heard: &Heard, turn: &TurnId, outcome: TurnOutcome, problem: Option<Problem>) {
        heard(
            Some(turn),
            &Body::TurnEnded(TurnEnded {
                outcome,
                problem,
                interrupted: false,
            }),
        );
    }

    fn goes(heard: &Heard, ended: &End, reason: CloseReason) {
        heard(
            None,
            &Body::ConnectionClosed(ConnectionClosed {
                provider: "stand-in".into(),
                reason,
                problem: None,
            }),
        );
        ended.come();
    }
}

impl Program for Agent {
    fn ready(&self) -> Result<Pays, CommandError> {
        let pays = match self.act {
            Act::Unanswered => {
                self.ending.wait();
                return Err(error(ErrorCode::Invalid, "It was closed."));
            }
            Act::Denied => {
                return Err(error(ErrorCode::NotAllowed, "You did not allow it."));
            }
            Act::SignedOut => {
                Self::goes(&self.heard, &self.ended, CloseReason::ProgramEnded);
                return Err(error(ErrorCode::NotAllowed, "It is not signed in."));
            }
            Act::Fleeting => {
                Self::goes(&self.heard, &self.ended, CloseReason::ProgramEnded);
                return Ok(Pays::Plan);
            }
            Act::Broken => return Err(error(ErrorCode::NotFound, "It is not there.")),
            Act::Pays(pays) => pays,
            Act::Switches if self.ready.load(Ordering::SeqCst) => Pays::Key,
            Act::SwitchesAtWork if !self.asked.lock().unwrap().is_empty() => Pays::Key,
            _ => Pays::Plan,
        };
        if !self.ready.swap(true, Ordering::SeqCst) {
            (self.heard)(
                None,
                &Body::SessionReady(SessionReady {
                    provider: self.seat.model.provider.clone(),
                    resumed: false,
                    given_earlier: false,
                    model: None,
                }),
            );
        }
        Ok(pays)
    }

    fn prompt(&self, text: &str) -> Result<TurnId, CommandError> {
        assert!(self.ready.load(Ordering::SeqCst), "nobody may ask it yet");
        if self.ending.has_come() || self.act == Act::NotSent {
            return Err(error(ErrorCode::Invalid, "The pipe is closed."));
        }
        assert!(!self.busy.swap(true, Ordering::SeqCst), "two at once");
        self.asked.lock().unwrap().push(text.into());
        let (act, folder) = (self.act, self.seat.folder.clone());
        let task = self.seat.context.task_id.clone().unwrap();
        let (heard, busy) = (self.heard.clone(), self.busy.clone());
        let (ending, ended) = (self.ending.clone(), self.ended.clone());
        let turn = TurnId::new();
        let begun = turn.clone();
        let first = self.asked.lock().unwrap().len() == 1;
        if self.act == Act::Hasty {
            let (file, kept) = (folder.join("openform.json"), folder.join("kept"));
            if first {
                std::fs::copy(&file, &kept).unwrap();
                std::fs::write(&file, "{").unwrap();
            } else {
                std::fs::rename(&kept, &file).unwrap();
                put(&folder, &format!("notes/{task}.txt"), "done");
            }
            self.busy.store(false, Ordering::SeqCst);
            Self::turn_ends(&self.heard, &turn, TurnOutcome::Completed, None);
            return Ok(begun);
        }
        std::thread::spawn(move || {
            let says = |block: &str, text: &str| {
                heard(
                    Some(&turn),
                    &Body::ReplyText(ReplyText {
                        block: block.into(),
                        first_piece: 0,
                        last_piece: 0,
                        text: text.into(),
                    }),
                );
            };
            says("1", "I look around.");
            busy.store(false, Ordering::SeqCst);
            match act {
                Act::Hang | Act::SwitchesAtWork => {
                    if act == Act::SwitchesAtWork {
                        heard(
                            None,
                            &Body::AccountChanged(AccountChanged {
                                provider: "stand-in".into(),
                                status: AccountStatus::SignedIn,
                            }),
                        );
                    }
                    put(&folder, &format!("notes/{task}.txt"), "half");
                    ending.wait();
                    Self::turn_ends(&heard, &turn, TurnOutcome::Stopped, None);
                    Self::goes(&heard, &ended, CloseReason::Closed);
                }
                Act::Limit => {
                    let problem = Problem {
                        kind: ProblemKind::UsageLimit,
                        message: "You have hit your usage limit.".into(),
                    };
                    Self::turn_ends(&heard, &turn, TurnOutcome::Failed, Some(problem));
                }
                Act::Dies => {
                    put(&folder, &format!("notes/{task}.txt"), "half");
                    Self::goes(&heard, &ended, CloseReason::ProgramEnded);
                }
                _ => {
                    if !matches!(act, Act::Nothing | Act::Forgets | Act::Proposes) {
                        put(&folder, &format!("notes/{task}.txt"), "done");
                    }
                    if matches!(act, Act::Proposes | Act::ProposesAndWorks) {
                        let text = if first { "[{" } else { PROPOSED };
                        put(&folder, "proposed-tasks.json", text);
                    }
                    if act == Act::Forgets {
                        put(&folder, ".env", "PASSWORD=made-up");
                    }
                    if act == Act::Meddles {
                        put(&folder, "notes/same.txt", task.as_str());
                        put(&folder, ".env", "PASSWORD=made-up");
                        put(&folder, ".vscode/settings.json", "{}");
                    }
                    says("2", "It is ");
                    says("2", "done.");
                    Self::turn_ends(&heard, &turn, TurnOutcome::Completed, None);
                }
            }
        });
        Ok(begun)
    }

    fn close(&self) {
        self.ending.come();
        // One that hangs, or dies, says itself that it is gone.
        let itself = matches!(self.act, Act::Hang | Act::SwitchesAtWork | Act::Dies);
        if itself && !self.asked.lock().unwrap().is_empty() {
            self.ended.wait();
        } else if !self.ended.has_come() {
            Self::goes(&self.heard, &self.ended, CloseReason::Closed);
        }
    }
}

/// How a command of a condition goes.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Goes {
    Well,
    Badly,
    /// The user does not let it run.
    NotAllowed,
    /// The user has not said yes yet.
    Unanswered,
    /// Well, once the test says so.
    Late,
}

struct Running(Goes, End);

impl Command for Running {
    fn wait(&self) -> Result<(bool, String), CommandError> {
        match self.0 {
            Goes::Well => Ok((true, "All is well.".into())),
            Goes::Badly => Ok((false, "The lid does not close.".into())),
            Goes::NotAllowed => Err(error(ErrorCode::NotAllowed, "You did not allow it.")),
            Goes::Late => {
                self.1.wait();
                Ok((true, "All is well.".into()))
            }
            Goes::Unanswered => {
                self.1.wait();
                Err(error(ErrorCode::Invalid, "It was closed."))
            }
        }
    }

    fn close(&self) {
        self.1.come();
    }
}

/// openform around a run, and its programs.
#[derive(Default)]
struct World {
    history: Mutex<Option<Arc<History>>>,
    /// Nothing once the project is closed.
    project: Mutex<Option<ProjectStore>>,
    /// What the agents of each task do, one after the other.
    acts: Mutex<BTreeMap<String, Vec<Act>>>,
    agents: Mutex<Vec<Arc<Agent>>>,
    commands: Mutex<Vec<(String, Arc<Running>)>>,
    goes: Mutex<BTreeMap<String, Goes>>,
    problems: Mutex<Vec<String>>,
    /// The runs that are over.
    over: Mutex<Vec<RunId>>,
    notices: Mutex<Vec<Notice>>,
}

impl Programs for World {
    fn over(&self, _: &ProjectId, run: &RunId) {
        let mut all = self.agents.lock().unwrap().clone();
        all.retain(|one| !one.ended.has_come());
        assert!(all.is_empty(), "an agent is left");
        self.over.lock().unwrap().push(run.clone());
    }

    fn open(&self, seat: Seat, heard: Heard) -> Result<Arc<dyn Program>, CommandError> {
        assert!(seat.folder.join("openform.json").is_file());
        let context = &seat.context;
        assert!(context.project_id.is_some() && context.run_id.is_some());
        assert!(context.attempt_id.is_some() && context.agent_id.is_some());
        let task = context.task_id.clone().unwrap();
        // It must be free, or whoever starts programs could wait for ever.
        drop(self.project.try_lock().expect("the project is held"));
        let act = match self.acts.lock().unwrap().get_mut(task.as_str()) {
            Some(acts) if !acts.is_empty() => acts.remove(0),
            _ => Act::Work,
        };
        if act == Act::Missing {
            return Err(error(ErrorCode::NotFound, "It is not there."));
        }
        let agent = Arc::new(Agent {
            act,
            seat,
            heard,
            ready: AtomicBool::default(),
            busy: Arc::default(),
            asked: Mutex::default(),
            ending: Arc::default(),
            ended: Arc::default(),
        });
        self.agents.lock().unwrap().push(agent.clone());
        Ok(agent)
    }
}

impl Around for World {
    fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        self.project.lock().unwrap().as_mut().map(act).is_some()
    }

    fn command(
        &self,
        condition: &PassCondition,
        folder: &Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError> {
        assert!(folder.join("openform.json").is_file());
        assert!(context.attempt_id.is_some());
        let goes = self.goes.lock().unwrap().get(&condition.text).copied();
        let command = Arc::new(Running(goes.unwrap_or(Goes::Well), End::default()));
        let mut all = self.commands.lock().unwrap();
        all.push((condition.text.clone(), command.clone()));
        Ok(command)
    }

    fn problem(&self, problem: CrewError) {
        self.problems.lock().unwrap().push(problem.to_string());
    }

    fn memory_free(&self) -> Option<u64> {
        None
    }
}

struct Stage {
    world: Arc<World>,
    crew: Arc<Crew>,
    run: RunId,
    runner: Runner,
    history: Arc<History>,
    _temp: Option<tempfile::TempDir>,
}

impl Stage {
    fn new(acts: &[(&str, &[Act])]) -> Self {
        Self::with(Bench::new(), World::default(), acts)
    }

    fn with(mut bench: Bench, world: World, acts: &[(&str, &[Act])]) -> Self {
        let others = bench.project.project().tasks.clone();
        for task in others {
            if !["a", "b", "c"].contains(&task.id.as_str()) {
                bench.set_task(task.id.as_str(), |t| t.state = TaskState::Cancelled);
            }
        }
        let run = bench.start_with(Budget::default(), Limits::default());
        let temp = bench.keep();
        for (task, acts) in acts {
            let mut all = world.acts.lock().unwrap();
            all.insert((*task).into(), acts.to_vec());
        }
        *world.project.lock().unwrap() = Some(bench.project);
        let (world, crew) = (Arc::new(world), Arc::new(bench.crew));
        Self {
            runner: runner(&crew, &run, &world),
            world,
            crew,
            run,
            history: bench.history,
            _temp: temp,
        }
    }

    /// Waits for it, with a word to the runner so that no test waits for a tick.
    fn until(&self, what: &str, so: impl Fn(&Self) -> bool) {
        let begun = Instant::now();
        while !so(self) {
            assert!(
                begun.elapsed() < Duration::from_secs(60),
                "waited for: {what}. {:?}",
                self.world.problems.lock().unwrap()
            );
            self.runner.changed();
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn state(&self, task: &str) -> TaskState {
        let project = self.world.project.lock().unwrap();
        let tasks = &project.as_ref().unwrap().project().tasks;
        tasks.iter().find(|t| t.id == id(task)).unwrap().state
    }

    fn agents(&self, task: &str) -> Vec<Arc<Agent>> {
        let all = self.world.agents.lock().unwrap();
        let of = all
            .iter()
            .filter(|a| a.seat.context.task_id == Some(id(task)));
        of.cloned().collect()
    }

    fn asked(&self, task: &str) -> Vec<String> {
        let agents = self.agents(task);
        let all = agents.iter().map(|a| a.asked.lock().unwrap().clone());
        all.flatten().collect()
    }

    fn attempts(&self, task: &str) -> Vec<crate::AttemptRow> {
        let mut rows = self.crew.attempts().unwrap();
        rows.retain(|row| row.attempt.task_id == id(task));
        rows
    }

    fn reason(&self, task: &str) -> String {
        let row = self.attempts(task).pop().unwrap();
        row.ended_because.unwrap()
    }

    fn over(&self) -> bool {
        self.runner.is_over()
    }

    fn all_gone(&self) -> bool {
        let all = self.world.agents.lock().unwrap();
        all.iter().all(|agent| agent.ended.has_come())
    }

    fn quiet(&self) {
        let problems = self.world.problems.lock().unwrap();
        assert!(problems.is_empty(), "{problems:?}");
    }
}

fn runner(crew: &Arc<Crew>, run: &RunId, world: &Arc<World>) -> Runner {
    let most = Most {
        input: Some(1_000),
        output: Some(1_000),
    };
    Runner::start(
        crew.clone(),
        run.clone(),
        most,
        world.clone(),
        world.clone(),
    )
    .unwrap()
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
fn it_goes_from_the_first_task_to_the_last_by_itself() {
    let mut bench = Bench::new();
    bench.set_task("b", |t| t.waits_for = vec![id("a")]);
    bench.conditions("c", vec![command("the lid fits")]);
    let stage = Stage::with(bench, World::default(), &[]);
    stage.until("the end of the run", Stage::over);
    stage.quiet();
    for task in ["a", "b", "c"] {
        assert_eq!(stage.state(task), TaskState::Accepted);
        assert_eq!(stage.asked(task).len(), 1);
    }
    assert!(stage.all_gone());
    assert_eq!(stage.crew.run(&stage.run).unwrap().state, RunState::Ended);
    // Once more when other work came in between.
    assert!(!stage.world.commands.lock().unwrap().is_empty());
    assert!(stage.asked("a")[0].contains("Task a"));
}

#[test]
fn the_user_reads_the_last_words_of_an_agent_that_changed_nothing() {
    let stage = Stage::new(&[("a", &[Act::Nothing])]);
    let told = |s: &Stage| {
        s.history.count(|_, body| {
            let text = serde_json::to_string(body).unwrap();
            // Put together from its pieces, and without what it said before that.
            text.contains("It said: It is done.") && !text.contains("I look around.")
        })
    };
    stage.until("a word to the user", |s| told(s) > 0);
}

#[test]
fn a_start_that_the_user_denies_is_not_asked_about_again() {
    let stage = Stage::new(&[("a", &[Act::Denied])]);
    stage.until("the no", |s| s.state("a") == TaskState::Failed);
    stage.until("the others", |s| s.state("c") == TaskState::Accepted);
    assert_eq!(stage.agents("a").len(), 1);
    assert!(stage.asked("a").is_empty());
    assert!(stage.reason("a").contains("You did not allow it."));
}

/// It also says that it ended, and that comes first.
#[test]
fn a_program_that_nobody_is_signed_in_to_is_started_once() {
    let stage = Stage::new(&[("a", &[Act::SignedOut])]);
    stage.until("the no", |s| s.state("a") == TaskState::Failed);
    stage.until("the others", |s| s.state("c") == TaskState::Accepted);
    assert_eq!(stage.agents("a").len(), 1);
    assert!(stage.reason("a").contains("It is not signed in."));
}

#[test]
fn a_program_that_ends_as_it_gets_ready_is_asked_nothing_and_another_is_started() {
    let stage = Stage::new(&[("a", &[Act::Fleeting, Act::Work])]);
    stage.until("the work", |s| s.state("a") == TaskState::Accepted);
    let agents = stage.agents("a");
    assert!(agents.len() >= 2);
    assert!(agents[0].asked.lock().unwrap().is_empty());
}

#[test]
fn a_program_that_does_not_start_is_tried_three_times() {
    let stage = Stage::new(&[("a", &[Act::Broken, Act::Missing, Act::Broken])]);
    stage.until("the last try", |s| s.state("a") == TaskState::Failed);
    assert_eq!(stage.attempts("a").len(), 3);
    assert!(stage.reason("a").contains("It is not there."));
    // What is left of each goes before the next begins.
    let gone = |agent: &Arc<Agent>| agent.ended.has_come();
    assert!(stage.agents("a").iter().all(gone));
}

#[test]
fn nothing_is_sent_to_a_program_that_may_use_a_key_nobody_chose() {
    let acts: &[(&str, &[Act])] = &[
        ("a", &[Act::Pays(Pays::Key)]),
        ("b", &[Act::Pays(Pays::NotKnown)]),
    ];
    let stage = Stage::new(acts);
    for task in ["a", "b"] {
        stage.until("the no", |s| s.state(task) == TaskState::Failed);
        assert!(stage.asked(task).is_empty());
        assert_eq!(stage.agents(task).len(), 1);
        let reason = stage.reason(task);
        assert!(reason.contains("No prompt is sent"), "{reason}");
    }
}

#[test]
fn a_program_that_changes_how_it_pays_is_ended() {
    let acts: &[(&str, &[Act])] = &[("a", &[Act::Switches]), ("b", &[Act::SwitchesAtWork])];
    let stage = Stage::new(acts);
    for (task, prompts) in [("a", 0), ("b", 1)] {
        stage.until("its end", |s| {
            s.attempts(task)
                .first()
                .is_some_and(|r| r.attempt.state != AttemptState::Running)
        });
        assert_eq!(stage.asked(task).len(), prompts, "{task}");
        assert_eq!(stage.agents(task).len(), 1);
        let reason = stage.reason(task);
        assert!(reason.contains("it would use a paid key now"), "{reason}");
    }
}

#[test]
fn a_key_that_the_user_chose_does_the_work() {
    let mut bench = Bench::paid_by_key();
    bench.model = with_key("stand-in");
    let acts: &[(&str, &[Act])] = &[
        ("a", &[Act::Pays(Pays::Key)]),
        ("b", &[Act::Pays(Pays::NotKnown)]),
        ("c", &[Act::Pays(Pays::Plan)]),
    ];
    let stage = Stage::with(bench, World::default(), acts);
    stage.until("the end of the run", Stage::over);
    // Nobody said what it cost, and that is not taken for nothing.
    assert_eq!(stage.crew.used(&stage.run).unwrap().cost_unknown, 3);
}

#[test]
fn closing_ends_every_program_and_another_runner_goes_on() {
    let acts: &[(&str, &[Act])] = &[("a", &[Act::Hang]), ("b", &[Act::Unanswered])];
    let mut bench = Bench::new();
    bench.conditions("c", vec![command("the lid fits")]);
    let world = World::default();
    let goes = Goes::Unanswered;
    world
        .goes
        .lock()
        .unwrap()
        .insert("the lid fits".into(), goes);
    let mut stage = Stage::with(bench, world, acts);
    stage.until("a prompt", |s| s.asked("a").len() == 1);
    stage.until("a question", |s| s.agents("b").len() == 1);
    let checks = |s: &Stage| s.world.commands.lock().unwrap().len();
    stage.until("a command", |s| checks(s) == 1);
    let begun = stage.world.agents.lock().unwrap().len();
    stage.runner.close();
    assert!(stage.over() && stage.all_gone());
    assert_eq!(stage.world.agents.lock().unwrap().len(), begun);
    let command = stage.world.commands.lock().unwrap()[0].1.clone();
    stage.until("the end of the command", |_| command.1.has_come());
    stage.quiet();
    assert_eq!(stage.crew.run(&stage.run).unwrap().state, RunState::Going);
    for task in ["a", "b"] {
        let rows = stage.attempts(task);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].attempt.state, AttemptState::Interrupted);
    }

    stage.world.goes.lock().unwrap().clear();
    stage.runner = runner(&stage.crew, &stage.run, &stage.world);
    // Its prompt was sent, so only the user can say that it goes on.
    stage.until("the others", |s| {
        s.state("b") == TaskState::Accepted && s.state("c") == TaskState::Accepted
    });
    stage.quiet();
}

#[test]
fn a_usage_limit_ends_the_program_and_its_model_waits() {
    let stage = Stage::new(&[("a", &[Act::Limit])]);
    stage.until("the limit", |s| {
        s.attempts("a")
            .first()
            .is_some_and(|r| r.attempt.state != AttemptState::Running)
    });
    assert!(stage.reason("a").contains("usage limit"));
    let mut project = stage.world.project.lock().unwrap();
    let ready = stage
        .crew
        .ready(
            project.as_mut().unwrap(),
            &stage.run,
            jiff::Timestamp::now(),
        )
        .unwrap();
    drop(project);
    assert!(ready.waiting.iter().any(|w| w.task == id("a")));
    assert_eq!(stage.agents("a").len(), 1);
}

#[test]
fn the_end_of_a_program_in_the_middle_of_its_work_is_seen() {
    let stage = Stage::new(&[("a", &[Act::Dies])]);
    stage.until("its end", |s| {
        s.attempts("a")
            .first()
            .is_some_and(|r| r.attempt.state == AttemptState::Interrupted)
    });
    assert!(stage.reason("a").contains("Its program ended."));
}

#[test]
fn a_turn_that_ends_before_its_prompt_returns_counts_each_time() {
    let stage = Stage::new(&[("a", &[Act::Hasty])]);
    stage.until("its work", |s| s.state("a") == TaskState::Accepted);
    assert_eq!(stage.asked("a").len(), 2);
    assert_eq!(stage.agents("a").len(), 1);
}

#[test]
fn a_prompt_that_did_not_leave_costs_nothing_and_the_user_is_asked() {
    let stage = Stage::new(&[("a", &[Act::NotSent])]);
    stage.until("its end", |s| {
        s.attempts("a")
            .first()
            .is_some_and(|r| r.attempt.state == AttemptState::Interrupted)
    });
    assert!(stage.reason("a").contains("The pipe is closed."));
    stage.until("the others", |s| {
        s.state("b") == TaskState::Accepted && s.state("c") == TaskState::Accepted
    });
    assert_eq!(stage.agents("a").len(), 1);
    assert_eq!(stage.crew.used(&stage.run).unwrap().prompts, 2);
}

#[test]
fn a_check_that_fails_goes_back_and_the_others_of_that_work_end() {
    let mut bench = Bench::new();
    let both = vec![command("the lid fits"), command("it holds")];
    bench.conditions("a", both);
    let world = World::default();
    let goes = [
        ("the lid fits", Goes::Unanswered),
        ("it holds", Goes::Badly),
    ];
    let goes = goes.map(|(text, goes)| (text.to_owned(), goes));
    *world.goes.lock().unwrap() = goes.into();
    let stage = Stage::with(bench, world, &[]);
    stage.until("another try", |s| s.agents("a").len() == 2);
    let first = |s: &Stage| {
        let all = s.world.commands.lock().unwrap();
        let mut waits = all.iter().filter(|(text, _)| text == "the lid fits");
        waits.next().is_none_or(|(_, command)| command.1.has_come())
    };
    stage.until("the end of the other", first);
    stage.until("its prompt", |s| s.asked("a").len() == 2);
    assert!(stage.asked("a")[1].contains("The lid does not close."));
}

#[test]
fn a_check_that_could_not_run_says_nothing_about_the_work() {
    let mut bench = Bench::new();
    bench.conditions("a", vec![command("the lid fits")]);
    let world = World::default();
    let goes = Goes::NotAllowed;
    world
        .goes
        .lock()
        .unwrap()
        .insert("the lid fits".into(), goes);
    let stage = Stage::with(bench, world, &[]);
    let told = |s: &Stage| s.world.problems.lock().unwrap().clone();
    stage.until("a word to the user", |s| !told(s).is_empty());
    assert!(told(&stage)[0].contains("\"the lid fits\" was not checked. You did not allow it."));
    let work = stage.attempts("a").pop().unwrap().attempt;
    assert_eq!(work.state, AttemptState::Submitted);
    // The user says no again, and hears of that too, also at once.
    for times in 2..4 {
        stage.runner.settled(work.id.clone());
        let begun = Instant::now();
        while told(&stage).len() < times {
            assert!(begun.elapsed() < Duration::from_secs(20), "{times}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    stage.world.goes.lock().unwrap().clear();
    let ask: AttemptId = work.id;
    stage.runner.settled(ask);
    stage.until("the end of the run", Stage::over);
    assert_eq!(stage.agents("a").len(), 1);
}

#[test]
fn a_check_that_the_user_denied_is_not_asked_about_again_when_another_passes() {
    let mut bench = Bench::new();
    let both = vec![command("the lid fits"), command("it holds")];
    bench.conditions("a", both);
    let world = World::default();
    let goes = [("the lid fits", Goes::NotAllowed), ("it holds", Goes::Late)];
    let goes = goes.map(|(text, goes)| (text.to_owned(), goes));
    *world.goes.lock().unwrap() = goes.into();
    let stage = Stage::with(bench, world, &[("b", &[Act::Hang]), ("c", &[Act::Hang])]);
    let of = |s: &Stage, wanted: &str| {
        let all = s.world.commands.lock().unwrap();
        let of = all.iter().filter(|(text, _)| text == wanted);
        of.map(|(_, command)| command.clone()).collect::<Vec<_>>()
    };
    stage.until("a word to the user", |s| {
        !s.world.problems.lock().unwrap().is_empty()
    });
    stage.until("the other", |s| of(s, "it holds").len() == 1);
    of(&stage, "it holds")[0].1.come();
    for _ in 0..20 {
        stage.runner.changed();
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(of(&stage, "the lid fits").len(), 1);
    // With the user's word it is asked about again, and the other result still counts.
    stage.world.goes.lock().unwrap().clear();
    let work = stage.attempts("a").pop().unwrap().attempt.id;
    stage.runner.settled(work);
    stage.until("the merge", |s| s.state("a") == TaskState::Accepted);
    assert_eq!(of(&stage, "the lid fits").len(), 2);
    assert_eq!(of(&stage, "it holds").len(), 1);
}

#[test]
fn a_full_disk_is_told_once_and_the_run_goes_on_after_it() {
    let stage = Stage::new(&[("a", &[Act::Hang])]);
    stage.until("a prompt", |s| s.asked("a").len() == 1);
    stage.until("the others", |s| {
        s.state("b") == TaskState::Accepted && s.state("c") == TaskState::Accepted
    });
    stage.quiet();
    *stage.history.broken.lock().unwrap() = true;
    stage
        .runner
        .stop_agent(stage.attempts("a")[0].attempt.id.clone());
    let told = |s: &Stage| s.world.problems.lock().unwrap().clone();
    stage.until("a word to the user", |s| !told(s).is_empty());
    for _ in 0..50 {
        stage.runner.changed();
    }
    std::thread::sleep(Duration::from_millis(500));
    let all = told(&stage);
    let once: std::collections::BTreeSet<_> = all.iter().collect();
    assert_eq!(all.len(), once.len(), "{all:?}");
    *stage.history.broken.lock().unwrap() = false;
    stage.until("its end", |s| {
        s.attempts("a")[0].attempt.state == AttemptState::Stopped
    });
}

#[test]
fn stopping_the_run_ends_programs_and_commands() {
    let mut bench = Bench::new();
    bench.conditions("b", vec![command("the lid fits")]);
    let world = World::default();
    let goes = Goes::Unanswered;
    world
        .goes
        .lock()
        .unwrap()
        .insert("the lid fits".into(), goes);
    let stage = Stage::with(bench, world, &[("a", &[Act::Hang])]);
    stage.until("a prompt", |s| s.asked("a").len() == 1);
    stage.until("a command", |s| {
        !s.world.commands.lock().unwrap().is_empty()
    });
    stage.crew.stop(&stage.run).unwrap();
    stage.until("the end of the run", Stage::over);
    assert!(stage.all_gone());
    let command = stage.world.commands.lock().unwrap()[0].1.clone();
    stage.until("the end of the command", |_| command.1.has_come());
    assert_eq!(stage.reason("a"), "You stopped the run.");
}

#[test]
fn stopping_one_agent_leaves_the_others_at_work() {
    let stage = Stage::new(&[("a", &[Act::Hang])]);
    stage.until("a prompt", |s| s.asked("a").len() == 1);
    let attempt = stage.attempts("a")[0].attempt.id.clone();
    stage.runner.stop_agent(attempt);
    stage.until("its end", |s| {
        s.attempts("a")[0].attempt.state != AttemptState::Running
    });
    assert!(stage.agents("a")[0].ended.has_come());
    stage.until("the others", |s| {
        s.state("b") == TaskState::Accepted && s.state("c") == TaskState::Accepted
    });
    assert_eq!(stage.reason("a"), "You stopped it.");
    assert_eq!(stage.agents("a").len(), 1);
}

#[test]
fn a_project_that_closes_first_leaves_no_program_behind() {
    let stage = Stage::new(&[("a", &[Act::Hang])]);
    stage.until("a prompt", |s| s.asked("a").len() == 1);
    stage.world.project.lock().unwrap().take();
    stage.until("the end of the runner", Stage::over);
    assert!(stage.all_gone());
}

#[test]
fn this_computer_says_how_much_memory_is_free() {
    let free = crate::memory_free().unwrap();
    assert!((1 << 20..1 << 50).contains(&free), "{free}");
}

mod review;
mod runs;
