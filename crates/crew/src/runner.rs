//! Carries out what a [`Drive`] asks, with real programs, and tells it what came of
//! that.
//!
//! One thread holds the drive. Whatever can take long, such as a start that waits for
//! the user's yes, has a thread of its own and sends word to that one. So the project
//! is only held for as long as a step takes, and an agent can be ended at any time.
//!
//! The programs themselves come from outside, through [`Programs`]. Whoever starts them
//! asks the gate first. Nothing here answers a question for the user.

use std::collections::{BTreeMap, BTreeSet};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::Context;
use openform_contracts::id::{AgentId, AttemptId, ProjectId, ReservationId, RunId, TurnId};
use openform_contracts::kinds::{Body, PlanWindow, ProblemKind, TurnEnded};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::run::{Cost, Tokens};
use openform_core::ProjectStore;

use crate::budget::Day;
use crate::crew::Crew;
use crate::drive::{Do, Drive, News, Step, Turn};
use crate::error::CrewError;
use crate::models::{Usage, Window};
use crate::{Doing, Model, Most, Paid, Refusal, Refused, RunState};

/// How often the drive looks around when nothing happens.
const TICK: Duration = Duration::from_secs(3);
/// How long a command may take to end before the user hears of it.
const ENDS: Duration = Duration::from_secs(if cfg!(test) { 5 } else { 10 });
/// The most that is kept of what an agent said last, in bytes.
const SAID: usize = 64 * 1024;

/// What one agent's program needs to begin.
#[derive(Debug, Clone, PartialEq)]
pub struct Seat {
    /// Never start it with another model, or paid for in another way.
    pub model: Model,
    /// It works here, and nowhere else.
    pub folder: std::path::PathBuf,
    /// For everything that it causes: its events, and what it asks the user.
    pub context: Context,
    /// How many agents this run may have at the same time.
    pub at_once: u32,
}

/// How a program pays for its work, as far as openform can know.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pays {
    Plan,
    Key,
    /// The user set it up in the program itself, which does not say.
    NotKnown,
}

/// Hears each event of one program after the history has it, in order, with the turn
/// that it belongs to, if any. It returns at once.
pub type Heard = Arc<dyn Fn(Option<&TurnId>, &Body) + Send + Sync>;

/// Starts the programs of agents.
pub trait Programs: Send + Sync + 'static {
    /// Begins to start it and returns at once. The user is asked first, where the gate
    /// says so. Everything about it goes to `heard`, until after its
    /// `connection.closed`.
    fn open(&self, seat: Seat, heard: Heard) -> Result<Arc<dyn Program>, CommandError>;

    /// Whether it can start agents of this provider at all.
    fn knows(&self, _provider: &str) -> bool {
        true
    }

    /// This run is over. All of its programs are gone, and none is asked for again.
    fn over(&self, _project: &ProjectId, _run: &RunId) {}
}

/// One agent's program. Any thread can call it, also while another one waits in it.
pub trait Program: Send + Sync {
    /// Waits until a prompt may be sent, or says why none ever may. A start that the
    /// user did not allow is [`ErrorCode::NotAllowed`]. Returns when it ends or
    /// is closed meanwhile.
    ///
    /// It is asked again before every prompt and after every word on the account,
    /// because the user can sign in to something else in the middle. So it says how the
    /// next prompt would be paid for, and not how the first one was.
    fn ready(&self) -> Result<Pays, CommandError>;

    /// Returns when the prompt is recorded and on its way, with the turn that it
    /// begins. The events of that turn carry exactly this id, or its end is never
    /// heard. It returns also when the program ends meanwhile. An error means that it certainly did not leave. Once this is closed, it
    /// is always an error, because a prompt can be on its way here when that happens.
    fn prompt(&self, text: &str) -> Result<TurnId, CommandError>;

    /// Returns when the program is gone, with everything that it started. Any number
    /// of calls do the same.
    fn close(&self);

    /// What it wrote to its own log since then, if it keeps one.
    fn log(&self, _since: jiff::Timestamp) -> Option<String> {
        None
    }
}

/// A command that shows whether a condition is met.
pub trait Command: Send + Sync {
    /// Waits for it. Whether it passed, and what shows that. An error means that it did
    /// not run to its end, which says nothing about the work.
    fn wait(&self) -> Result<(bool, String), CommandError>;

    /// Ends it, or takes back the question whether it may run, and returns when it is
    /// gone with everything that it started. It is also called after [`Self::wait`],
    /// and any number of calls do the same.
    fn close(&self);
}

/// What a run needs of openform besides the programs.
pub trait Around: Send + Sync + 'static {
    /// Lets this change the project. False when it is not open any more, and then
    /// `act` was not called.
    fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool;

    /// Begins to run the command of this condition in this folder, and returns at once.
    /// The user is asked first, as for any command.
    fn command(
        &self,
        condition: &PassCondition,
        folder: &std::path::Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError>;

    /// Shows this to the user.
    fn problem(&self, problem: CrewError);

    /// What the user allows for a day, over every project.
    fn day(&self) -> Option<Day> {
        None
    }

    /// See [`Drive::memory_free`].
    fn memory_free(&self) -> Option<u64> {
        crate::room::memory_free()
    }

    fn now(&self) -> jiff::Timestamp {
        jiff::Timestamp::now()
    }
}

/// Keeps one run going until it is over or this is closed. Dropping it closes it.
pub struct Runner {
    words: Sender<Word>,
    /// Somebody said already that something changed, and it was not looked at yet.
    changed: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
    over: Arc<AtomicBool>,
}

impl Runner {
    /// Takes the run over and goes on with it. No program of this run may run by now.
    pub fn start(
        crew: Arc<Crew>,
        run: RunId,
        most: Most,
        programs: Arc<dyn Programs>,
        around: Arc<dyn Around>,
    ) -> Result<Self, CrewError> {
        let drive = Drive::new(&crew, run.clone(), most)?;
        let (words, came) = channel();
        let over = Arc::new(AtomicBool::new(false));
        let ended = over.clone();
        let changed = Arc::new(AtomicBool::new(false));
        let work = Work {
            crew,
            run,
            drive,
            programs,
            around,
            words: words.clone(),
            changed: changed.clone(),
            hands: BTreeMap::new(),
            checks: vec![],
            waiting: vec![],
            told: BTreeSet::new(),
            closing: false,
        };
        let thread = thread::Builder::new()
            .name("crew".into())
            .spawn(move || {
                let (crew, run, programs) =
                    (work.crew.clone(), work.run.clone(), work.programs.clone());
                let _ = guarded(|| work.go(&came));
                if crew.run(&run).is_ok_and(|run| run.state == RunState::Ended) {
                    let _ = guarded(|| programs.over(&crew.project, &run));
                }
                ended.store(true, Ordering::SeqCst);
            })
            .map_err(|e| CrewError::NotNow(format!("The run could not begin. {e}")))?;
        Ok(Self {
            words,
            changed,
            thread: Mutex::new(Some(thread)),
            over,
        })
    }

    /// The user changed something: paused, stopped or resumed the run, raised a limit,
    /// or decided about a task. Without this it is seen a few seconds later.
    pub fn changed(&self) {
        // One look sees all changes. More would only keep other words waiting.
        if !self.changed.swap(true, Ordering::SeqCst) {
            self.say(Word::Changed);
        }
    }

    /// The user settled something about this work. See [`News::Settled`].
    pub fn settled(&self, attempt: AttemptId) {
        self.say(Word::Settled(attempt));
    }

    /// Stops one agent, because the user said so. The run goes on.
    pub fn stop_agent(&self, attempt: AttemptId) {
        self.say(Word::Stop(attempt));
    }

    /// Whether the run is over, or this was closed. No program or command of it runs
    /// then. It answers at once, also while another thread closes this.
    pub fn is_over(&self) -> bool {
        self.over.load(Ordering::SeqCst)
    }

    /// Ends every program and command and returns when they are gone. The run is not over, and
    /// another runner can take it up as long as this [`Crew`] is open. Do this before
    /// the project closes, and never while the project is held, or from what
    /// [`Around`] and [`Programs`] do.
    pub fn close(&self) {
        self.say(Word::Close);
        // Held until it has ended, so that a second caller waits for that too.
        let mut thread = self.thread.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(thread) = thread.take() {
            let _ = thread.join();
        }
    }

    /// A run that is over listens to nobody, and that is right.
    fn say(&self, word: Word) {
        let _ = self.words.send(word);
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        self.close();
    }
}

/// What the thread that holds the drive is told.
enum Word {
    Ready(AttemptId, Result<Pays, CommandError>),
    /// It is at work, and may not be any more.
    MayNot(AttemptId, String),
    Heard(AttemptId, Option<TurnId>, Event),
    /// The prompt is on its way, and begins this turn.
    Sent(AttemptId, ReservationId, TurnId),
    NotSent(AttemptId, ReservationId, String),
    Log(AttemptId, ReservationId, String),
    /// Nobody can tell any more what it does, so it has to end.
    Broke(AttemptId, String),
    /// Something that nobody can put right by themselves.
    Trouble(String),
    /// Its program is gone.
    Gone(AttemptId, String),
    /// Its command is gone.
    Checked(Check, Result<(bool, String), NotRun>),
    Changed,
    Settled(AttemptId),
    Stop(AttemptId),
    Close,
}

/// What matters of an event here. Some bring a lot of text that nobody needs twice.
enum Event {
    Doing(Doing),
    /// The agent wrote this, in this stretch of text.
    Text(String, String),
    Uses(String, Option<String>),
    /// Something about who pays may have changed.
    Account,
    /// How much of the plan is used.
    Used(Vec<PlanWindow>),
    TurnEnded(TurnEnded),
    /// The program ended, for this reason.
    Closed(String),
}

fn window(reported: PlanWindow) -> Window {
    Window {
        name: reported.name,
        used_percent: reported.used_percent.map(f64::from),
        resets: reported.resets,
    }
}

impl Event {
    fn of(body: &Body) -> Self {
        match body {
            Body::ReplyText(piece) => Self::Text(piece.block.clone(), piece.text.clone()),
            Body::SessionReady(ready) => Self::Uses(ready.provider.clone(), ready.model.clone()),
            Body::AccountChanged(_) => Self::Account,
            Body::UsageReported(report) => Self::Used(report.windows.clone()),
            Body::TurnEnded(ended) => Self::TurnEnded(ended.clone()),
            Body::ConnectionClosed(closed) => Self::Closed(closed.problem.as_ref().map_or_else(
                || "Its program ended.".to_owned(),
                |problem| problem.message.clone(),
            )),
            body => Self::Doing(Doing::of(body)),
        }
    }
}

/// Why a command did not run to its end.
enum NotRun {
    /// The work or the project changed before it began.
    OutOfDate,
    /// In words for the user.
    Because(String),
}

impl From<String> for NotRun {
    fn from(why: String) -> Self {
        Self::Because(why)
    }
}

/// One program, from the moment it is asked for until it is gone.
struct Hand {
    /// Absent when it could not even begin.
    program: Option<Arc<dyn Program>>,
    model: Model,
    /// The prompt that it works on, and since when.
    prompt: Option<(ReservationId, jiff::Timestamp)>,
    /// The turn that this prompt began, once its program said so.
    turn: Option<TurnId>,
    /// The prompt that is on its way, while nobody knows its turn yet.
    asking: Option<ReservationId>,
    /// Turns that ended meanwhile, one of which can be this one.
    early: Vec<(TurnId, Turn)>,
    /// The last stretch of text, and its name.
    said: (String, String),
    /// It was ready once.
    open: bool,
    ending: bool,
    /// It ended before it was ready, and why.
    shut: Option<String>,
    /// The program is gone and why, but not yet known is which of the turns that ended
    /// was the answer to its prompt.
    gone: Option<String>,
}

impl Hand {
    /// The call that sent this prompt is over. Gives the turns that ended meanwhile.
    fn returned(&mut self, prompt: &ReservationId) -> Vec<(TurnId, Turn)> {
        if self.asking.take_if(|asking| asking == prompt).is_none() {
            return vec![];
        }
        std::mem::take(&mut self.early)
    }
}

/// One command, for one condition on exactly one piece of work.
#[derive(Debug, Clone, PartialEq)]
struct Check {
    attempt: AttemptId,
    condition: PassCondition,
    seen: String,
}

/// A command on its way. It can be closed before it has even begun.
#[derive(Default)]
struct Slot {
    /// Since when it has to end.
    closed: Option<Instant>,
    /// The user knows that it does not end.
    told: bool,
    command: Option<Arc<dyn Command>>,
}

struct Work {
    crew: Arc<Crew>,
    run: RunId,
    drive: Drive,
    programs: Arc<dyn Programs>,
    around: Arc<dyn Around>,
    words: Sender<Word>,
    changed: Arc<AtomicBool>,
    hands: BTreeMap<AttemptId, Hand>,
    /// Each stays until its command is gone.
    checks: Vec<(Check, Arc<Mutex<Slot>>)>,
    /// They wait for an earlier command that still ends in the folder that they need.
    waiting: Vec<Check>,
    /// What goes wrong at the moment.
    told: BTreeSet<String>,
    closing: bool,
}

impl Work {
    /// Returns when no program and no command of this run is left.
    fn go(mut self, came: &Receiver<Word>) {
        if guarded(|| self.go_on(came)).is_ok() {
            return;
        }
        // Whatever it was, the programs must not go on without anybody who watches.
        self.closing = true;
        self.problem(CrewError::NotNow(format!(
            "The run stopped. {MISTAKE} Every agent was ended, and what they did is kept. Open the project again to go on."
        )));
        self.waiting.clear();
        for (_, slot) in &self.checks {
            close(slot, &self.words);
        }
        let all: Vec<AttemptId> = self.hands.keys().cloned().collect();
        for id in all {
            self.end(&id, "The run stopped.".into());
        }
        while !(self.hands.is_empty() && self.checks.is_empty()) {
            match came.recv() {
                Ok(Word::Gone(id, _)) => drop(self.hands.remove(&id)),
                Ok(Word::Checked(check, _)) => self.checks.retain(|(one, _)| *one != check),
                Ok(Word::Trouble(why)) => self.problem(CrewError::NotNow(why)),
                Ok(_) => {}
                Err(_) => break,
            }
        }
    }

    fn go_on(&mut self, came: &Receiver<Word>) {
        self.tick();
        let mut next = Instant::now() + TICK;
        while !self.over() {
            match came.recv_timeout(next.saturating_duration_since(Instant::now())) {
                Ok(word) => self.take(word),
                Err(RecvTimeoutError::Timeout) => {}
                // It holds a sender itself, so this cannot be.
                Err(RecvTimeoutError::Disconnected) => break,
            }
            if Instant::now() >= next {
                self.tick();
                self.name_what_does_not_end();
                next = Instant::now() + TICK;
            }
        }
    }

    /// Whether nothing is left to do, for ever or until somebody takes the run up again.
    fn over(&self) -> bool {
        self.hands.is_empty() && self.checks.is_empty() && self.no_more()
    }

    /// Whether nothing may begin any more.
    fn no_more(&self) -> bool {
        self.closing || {
            let run = self.crew.run(&self.run);
            run.is_ok_and(|run| run.state == RunState::Ended)
        }
    }

    /// Whether the user stopped the run. Its agents end, and its checks with them.
    fn stops(&self) -> bool {
        let run = self.crew.run(&self.run);
        run.is_ok_and(|run| run.state == RunState::Stopping)
    }

    fn take(&mut self, word: Word) {
        match word {
            Word::Ready(id, ready) => self.ready(&id, ready),
            Word::MayNot(id, why) => self.tell(&id, News::MayNot(why)),
            Word::Heard(id, turn, event) => self.heard(&id, turn, event),
            Word::Sent(id, prompt, turn) => self.sent(&id, &prompt, turn),
            Word::Broke(id, why) => {
                self.end(&id, why);
                let gone = self.hands.get_mut(&id).and_then(|hand| {
                    hand.asking = None;
                    hand.early.clear();
                    hand.gone.take()
                });
                self.now_gone(&id, gone);
            }
            Word::Trouble(why) => self.problem(CrewError::NotNow(why)),
            Word::NotSent(id, prompt, why) => {
                let gone = self.hands.get_mut(&id).and_then(|hand| {
                    hand.returned(&prompt);
                    hand.gone.take_if(|_| hand.asking.is_none())
                });
                if self.done_with(&id, Some(&prompt)).is_some() {
                    self.tell(&id, News::NotSent { prompt, why });
                }
                self.now_gone(&id, gone);
            }
            Word::Log(id, prompt, log) => {
                // What it wrote about an earlier prompt says nothing about this one.
                let asked = self.hands.get(&id).and_then(|hand| hand.prompt.as_ref());
                if asked.is_some_and(|(now, _)| *now == prompt) {
                    self.tell(&id, News::Log(log));
                }
            }
            Word::Gone(id, why) => {
                if let Some(hand) = self.hands.get_mut(&id)
                    && !hand.early.is_empty()
                {
                    // It did its work and ended before it was known which turn that was.
                    hand.gone = Some(why);
                    return;
                }
                self.hands.remove(&id);
                self.tell(&id, News::Ended(why));
            }
            Word::Checked(check, result) => {
                let at = self.checks.iter().position(|(one, _)| *one == check);
                let slot = at.map(|at| self.checks.remove(at).1);
                self.check_waiting();
                // Nobody waits for this one any more. The same can be asked for anew by
                // now, and this is not its answer.
                if slot.is_none_or(|slot| inside(&slot).closed.is_some()) {
                    // The end of the run may have waited for it.
                    if self.checks.is_empty() {
                        self.tick();
                    }
                    return;
                }
                if matches!(result, Err(NotRun::Because(_))) {
                    // The user can let it run and say no again, and hears of each.
                    self.told.clear();
                }
                let Check {
                    attempt,
                    condition,
                    seen,
                } = check;
                let news = match result {
                    Ok((passed, evidence)) => News::Checked {
                        condition,
                        seen,
                        passed,
                        evidence,
                    },
                    Err(NotRun::OutOfDate) => News::OutOfDate { condition, seen },
                    Err(NotRun::Because(why)) => News::NotChecked {
                        condition,
                        seen,
                        why,
                    },
                };
                self.tell(&attempt, news);
            }
            Word::Changed => {
                // Whatever changes from here on is looked at once more.
                self.changed.store(false, Ordering::SeqCst);
                self.tick();
            }
            Word::Settled(id) => self.tell(&id, News::Settled),
            Word::Stop(id) => {
                let step = self.drive.stop_agent(&id);
                self.act(step, false);
            }
            Word::Close => self.close(),
        }
    }

    // Steps of the drive -------------------------------------------------------

    fn tick(&mut self) {
        self.step(true, |drive, project, crew, day, now| {
            drive.tick(project, crew, day, now)
        });
    }

    fn tell(&mut self, id: &AttemptId, news: News) {
        self.step(false, move |drive, project, crew, day, now| {
            drive.tell(project, crew, id, news, day, now)
        });
    }

    /// `whole` when it looks at everything, and not only at what follows from a word.
    fn step(
        &mut self,
        whole: bool,
        act: impl FnOnce(&mut Drive, &mut ProjectStore, &Crew, Option<&Day>, jiff::Timestamp) -> Step,
    ) {
        let (day, now) = (self.around.day(), self.around.now());
        self.drive.memory_free(self.around.memory_free());
        self.drive.commands_out(self.checks.len());
        let (mut act, mut step) = (Some(act), None);
        let around = self.around.clone();
        around.project(&mut |project| {
            if let Some(act) = act.take() {
                let drive = &mut self.drive;
                step = Some(act(drive, project, &self.crew, day.as_ref(), now));
            }
        });
        match step {
            Some(step) => self.act(step, whole),
            // The project closed first. What was not written down is put right when it
            // is opened again.
            None => self.close(),
        }
    }

    fn act(&mut self, step: Step, whole: bool) {
        // What stays wrong comes again with every look at everything, and the user reads
        // it once. A step in between that says nothing of it does not put it right.
        let before = if whole {
            std::mem::take(&mut self.told)
        } else {
            self.told.clone()
        };
        for problem in step.problems {
            let text = problem.to_string();
            if self.told.insert(text.clone()) && !before.contains(&text) {
                self.problem(problem);
            }
        }
        for one in step.todo {
            // The project can close at any time, and then nothing begins for it.
            let begins = matches!(one, Do::Open { .. } | Do::Prompt { .. } | Do::Check { .. });
            if begins && !self.around.project(&mut |_| {}) {
                self.close();
                break;
            }
            match one {
                Do::Open {
                    attempt,
                    agent,
                    model,
                    folder,
                } => self.open(attempt, agent, model, folder),
                Do::Prompt {
                    attempt,
                    prompt,
                    text,
                } => self.prompt(attempt, prompt, text),
                Do::End { attempt, why } => self.end(&attempt, why),
                Do::Check {
                    attempt,
                    condition,
                    seen,
                } => self.check(Check {
                    attempt,
                    condition,
                    seen,
                }),
                Do::ReadLog { attempt } => self.read_log(attempt),
            }
        }
        // Such as when another check of the same work failed.
        let no_more = self.no_more() || self.stops();
        let drive = &self.drive;
        let awaits = |c: &Check| !no_more && drive.awaits(&c.attempt, &c.condition, &c.seen);
        self.waiting.retain(awaits);
        for (check, slot) in &self.checks {
            if !awaits(check) {
                close(slot, &self.words);
            }
        }
    }

    fn problem(&self, problem: CrewError) {
        // Whoever shows it cannot be told that they could not.
        let _ = guarded(|| self.around.problem(problem));
    }

    fn close(&mut self) {
        if std::mem::replace(&mut self.closing, true) {
            return;
        }
        let step = self.drive.close();
        self.act(step, false);
        // Also one that the drive never heard of.
        let all: Vec<AttemptId> = self.hands.keys().cloned().collect();
        for id in all {
            self.end(&id, "openform closed.".into());
        }
    }

    // Programs ---------------------------------------------------------------

    fn open(
        &mut self,
        attempt: AttemptId,
        agent: AgentId,
        model: Model,
        folder: std::path::PathBuf,
    ) {
        let context = Context {
            agent_id: Some(agent),
            ..self.context(&attempt)
        };
        let words = self.words.clone();
        let id = attempt.clone();
        let heard: Heard = Arc::new(move |turn: Option<&TurnId>, body: &Body| {
            let _ = words.send(Word::Heard(id.clone(), turn.cloned(), Event::of(body)));
        });
        let covered = self.covered(&attempt, &model);
        if covered.is_err() {
            // The next one would be refused as well, until the user says yes again.
            let _ = self.crew.pause(&self.run);
        }
        let opened = asked(|| {
            covered?;
            let at_once = self.crew.run(&self.run)?.limits.at_once;
            let seat = Seat {
                model: model.clone(),
                folder,
                context,
                at_once,
            };
            self.programs.open(seat, heard)
        });
        let mut hand = Hand {
            program: None,
            model,
            prompt: None,
            turn: None,
            asking: None,
            early: vec![],
            said: Default::default(),
            open: false,
            ending: false,
            shut: None,
            gone: None,
        };
        let words = self.words.clone();
        match opened {
            Ok(program) => {
                hand.program = Some(program.clone());
                self.hands.insert(attempt.clone(), hand);
                aside("crew-start", move || {
                    let _ = words.send(Word::Ready(attempt, asked(|| program.ready())));
                });
            }
            // It takes the same way as one that fails later, after this step.
            Err(e) => {
                self.hands.insert(attempt.clone(), hand);
                let _ = words.send(Word::Ready(attempt, Err(e)));
            }
        }
    }

    /// Many programs start without a question of the gate, so here is the last place that
    /// holds them to what the user said yes to.
    fn covered(&self, attempt: &AttemptId, model: &Model) -> Result<(), CrewError> {
        let task = self.crew.attempt(attempt)?.attempt.task_id;
        // Also one that is still ending.
        let beside = self.hands.len();
        let mut covered = Err(CrewError::NotNow("The project was closed.".into()));
        let around = self.around.clone();
        around.project(&mut |project| {
            covered = self.crew.agreed(project, &self.run, &task, model, beside);
        });
        covered
    }

    fn context(&self, attempt: &AttemptId) -> Context {
        let row = self.crew.attempt(attempt).ok();
        Context {
            project_id: Some(self.crew.project.clone()),
            run_id: Some(self.run.clone()),
            task_id: row.map(|row| row.attempt.task_id),
            attempt_id: Some(attempt.clone()),
            ..Context::default()
        }
    }

    fn ready(&mut self, id: &AttemptId, ready: Result<Pays, CommandError>) {
        let Some(hand) = self.hands.get_mut(id).filter(|hand| !hand.ending) else {
            return;
        };
        if ready.is_ok()
            && let Some(why) = hand.shut.take()
        {
            self.end(id, why);
            return;
        }
        let news = match ready {
            Ok(pays) => match as_chosen(&hand.model, pays) {
                Ok(()) => {
                    hand.open = true;
                    News::Opened
                }
                Err(why) => News::MayNot(why),
            },
            Err(e) if e.code == ErrorCode::NotAllowed => News::MayNot(in_words(&e)),
            // What is left of it has to go first.
            Err(e) => {
                self.end(id, in_words(&e));
                return;
            }
        };
        self.tell(id, news);
    }

    /// Asks a program that is at work how it pays by now. One that is still starting is
    /// asked anyway, and one that ends says so itself.
    fn look_who_pays(&self, id: &AttemptId) {
        let Some(hand) = self.hands.get(id).filter(|h| h.open && !h.ending) else {
            return;
        };
        let Some(program) = hand.program.clone() else {
            return;
        };
        let (model, words, id) = (hand.model.clone(), self.words.clone(), id.clone());
        aside("crew-account", move || {
            let word = match guarded(|| program.ready()) {
                Ok(Ok(pays)) => match as_chosen(&model, pays) {
                    Ok(()) => return,
                    Err(why) => Word::MayNot(id, why),
                },
                // It is ending, and says so itself.
                Ok(Err(_)) => return,
                Err(why) => Word::Broke(id, why),
            };
            let _ = words.send(word);
        });
    }

    fn prompt(&mut self, id: AttemptId, prompt: ReservationId, text: String) {
        let Some(hand) = self.hands.get_mut(&id) else {
            return;
        };
        let Some(program) = hand.program.clone() else {
            return;
        };
        // Its turn can end before the call returns.
        hand.prompt = Some((prompt.clone(), self.around.now()));
        hand.turn = None;
        hand.asking = Some(prompt.clone());
        hand.early.clear();
        hand.said = Default::default();
        let (to, model) = (self.words.clone(), hand.model.clone());
        aside("crew-prompt", move || {
            let word = match asked(|| program.ready()).map(|pays| as_chosen(&model, pays)) {
                Ok(Ok(())) => match guarded(|| program.prompt(&text)) {
                    Ok(Ok(turn)) => Word::Sent(id, prompt, turn),
                    Ok(Err(e)) => Word::NotSent(id, prompt, in_words(&e)),
                    // It may have left, so it counts as sent.
                    Err(why) => Word::Broke(id, why),
                },
                Ok(Err(why)) => Word::NotSent(id, prompt, why),
                Err(e) => Word::NotSent(id, prompt, in_words(&e)),
            };
            let _ = to.send(word);
        });
    }

    /// Takes the prompt back that an agent works on, or only exactly this one.
    fn done_with(&mut self, id: &AttemptId, only: Option<&ReservationId>) -> Option<ReservationId> {
        let hand = self.hands.get_mut(id)?;
        let now = hand
            .prompt
            .take_if(|(now, _)| only.is_none_or(|only| now == only));
        now.map(|(prompt, _)| prompt)
    }

    /// From now on it is known which turn is the answer to this prompt.
    fn sent(&mut self, id: &AttemptId, prompt: &ReservationId, turn: TurnId) {
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        // What follows from the end of this turn can already be the next prompt, so all
        // that belongs to this one goes first.
        let early = hand.returned(prompt);
        let gone = hand.gone.take_if(|_| hand.asking.is_none());
        if hand.prompt.as_ref().is_some_and(|(now, _)| now == prompt) {
            hand.turn = Some(turn.clone());
            if let Some((_, ended)) = early.into_iter().find(|(of, _)| *of == turn) {
                self.turn_over(id, ended);
            }
        }
        self.now_gone(id, gone);
    }

    /// The program was gone before its prompt returned, and by now that has.
    fn now_gone(&mut self, id: &AttemptId, gone: Option<String>) {
        if let Some(why) = gone {
            self.hands.remove(id);
            self.tell(id, News::Ended(why));
        }
    }

    fn turn_over(&mut self, id: &AttemptId, turn: Turn) {
        if let Some(prompt) = self.done_with(id, None) {
            self.tell(id, News::Turn { prompt, turn });
        }
    }

    fn heard(&mut self, id: &AttemptId, of: Option<TurnId>, event: Event) {
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        let doing = match &event {
            Event::Doing(doing) => *doing,
            _ => Doing::Working,
        };
        self.crew.heard(id, doing, self.around.now());
        match event {
            Event::Doing(_) => {}
            Event::Text(block, text) => {
                if hand.said.0 != block {
                    hand.said = (block, String::new());
                }
                let said = &mut hand.said.1;
                said.push_str(&text);
                if said.len() > SAID {
                    // The end says what came out of it.
                    let mut from = said.len() - SAID;
                    while !said.is_char_boundary(from) {
                        from += 1;
                    }
                    said.drain(..from);
                }
            }
            Event::Uses(provider, name) => {
                self.look_who_pays(id);
                self.tell(id, News::Uses { provider, name });
            }
            Event::Account => self.look_who_pays(id),
            Event::Used(windows) => {
                if hand.model.paid == Paid::Plan {
                    let usage = Usage {
                        windows: windows.into_iter().map(window).collect(),
                        at: self.around.now(),
                    };
                    // Only for what the user reads and for the order: nothing waits on it.
                    let _ = self.crew.usage_reported(&hand.model.account(), usage);
                }
            }
            Event::TurnEnded(ended) => {
                let said = std::mem::take(&mut hand.said.1);
                let turn = turn(ended, said);
                match (of, &hand.turn) {
                    // An earlier turn can end twice, and that is not the end of this one.
                    (Some(of), Some(now)) if of != *now => {}
                    (Some(of), None) if hand.asking.is_some() => hand.early.push((of, turn)),
                    (Some(_), None) => {}
                    _ => self.turn_over(id, turn),
                }
            }
            // `ready` returns now as well, and only its answer says whether another try
            // can help. Ended here, a program that is not signed in would start again.
            Event::Closed(why) if !hand.open && !hand.ending => hand.shut = Some(why),
            Event::Closed(why) => self.end(id, why),
        }
    }

    /// Ends a program and all that it started, once, and says so when it is gone.
    fn end(&mut self, id: &AttemptId, why: String) {
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        if std::mem::replace(&mut hand.ending, true) {
            return;
        }
        let (program, words, id) = (hand.program.clone(), self.words.clone(), id.clone());
        aside("crew-end", move || {
            if let Some(program) = program
                && let Err(why) = guarded(|| program.close())
            {
                let _ = words.send(Word::Trouble(format!(
                    "The program of an agent may still run. {why} End it yourself, or restart the computer."
                )));
            }
            let _ = words.send(Word::Gone(id, why));
        });
    }

    fn read_log(&self, id: AttemptId) {
        let Some(hand) = self.hands.get(&id) else {
            return;
        };
        if let (Some(program), Some((prompt, since))) = (hand.program.clone(), hand.prompt.clone())
        {
            let words = self.words.clone();
            aside("crew-log", move || {
                // Without its log, it is only not known why it is silent.
                if let Ok(Some(log)) = guarded(|| program.log(since)) {
                    let _ = words.send(Word::Log(id, prompt, log));
                }
            });
        }
    }

    // Commands -----------------------------------------------------------------

    fn check(&mut self, check: Check) {
        let same = |one: &Check| one.attempt == check.attempt && one.condition == check.condition;
        // Its folder is laid out anew, so whatever still works there has to go first.
        // Only the last that was asked for still counts.
        self.waiting.retain(|one| !same(one));
        if let Some((_, slot)) = self.checks.iter().find(|(one, _)| same(one)) {
            close(slot, &self.words);
            self.waiting.push(check);
            return;
        }
        let slot = Arc::new(Mutex::new(Slot::default()));
        self.checks.push((check.clone(), slot.clone()));
        let (crew, around, to) = (self.crew.clone(), self.around.clone(), self.words.clone());
        let context = self.context(&check.attempt);
        aside("crew-check", move || {
            let result = guarded(|| begin(&crew, &*around, &check, context, &slot, &to));
            let result = result
                .map_err(NotRun::from)
                .and_then(|begun| begun)
                .and_then(|command| {
                    let result = guarded(|| command.wait());
                    end(&*command, &to);
                    Ok(result?.map_err(|e| in_words(&e))?)
                });
            let _ = to.send(Word::Checked(check, result));
        });
    }

    /// Closing waits for every command, and so does a new round of the same check. The
    /// user has to know for which.
    fn name_what_does_not_end(&self) {
        for (check, slot) in &self.checks {
            let mut slot = inside(slot);
            if slot.told || slot.closed.is_none_or(|since| since.elapsed() < ENDS) {
                continue;
            }
            slot.told = true;
            let name = match &check.condition.checked_by {
                Checker::Command { program, .. } => program.as_str(),
                _ => "The command",
            };
            self.problem(CrewError::NotNow(format!(
                "{name} checked \"{}\" and does not end. openform waits for it. End it yourself if that takes too long.",
                check.condition.text
            )));
        }
    }

    /// Begins what waited for a folder that is free by now.
    fn check_waiting(&mut self) {
        if !self.waiting.is_empty() && !self.around.project(&mut |_| {}) {
            self.waiting.clear();
            self.close();
        }
        for check in std::mem::take(&mut self.waiting) {
            self.check(check);
        }
    }
}

/// Begins a command, unless nobody waits for it any more.
fn begin(
    crew: &Crew,
    around: &dyn Around,
    check: &Check,
    context: Context,
    slot: &Mutex<Slot>,
    words: &Sender<Word>,
) -> Result<Arc<dyn Command>, NotRun> {
    let copy = crew
        .to_check(&check.attempt, &check.condition, &check.seen)
        .map_err(|e| match e {
            CrewError::OutOfDate => NotRun::OutOfDate,
            e => NotRun::Because(e.to_string()),
        })?;
    if inside(slot).closed.is_some() {
        return Err(not_needed());
    }
    let command = around
        .command(&check.condition, &copy.folder, context)
        .map_err(|e| in_words(&e))?;
    let mut slot = inside(slot);
    if slot.closed.is_none() {
        slot.command = Some(command.clone());
        return Ok(command);
    }
    drop(slot);
    end(&*command, words);
    Err(not_needed())
}

fn not_needed() -> NotRun {
    NotRun::Because("It was not needed any more.".into())
}

fn inside(slot: &Mutex<Slot>) -> MutexGuard<'_, Slot> {
    slot.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Ends a command, or keeps it from beginning. It can take a while until it is gone.
fn close(slot: &Mutex<Slot>, words: &Sender<Word>) {
    let mut slot = inside(slot);
    slot.closed.get_or_insert_with(Instant::now);
    if let Some(command) = slot.command.take() {
        drop(slot);
        let words = words.clone();
        aside("crew-check-end", move || end(&*command, &words));
    }
}

fn end(command: &dyn Command, words: &Sender<Word>) {
    if let Err(why) = guarded(|| command.close()) {
        let _ = words.send(Word::Trouble(format!(
            "A command that checks work may still run. {why} End it yourself, or restart the computer."
        )));
    }
}

/// Whether the user chose to pay in this way. If not, why it may not work.
fn as_chosen(model: &Model, pays: Pays) -> Result<(), String> {
    let provider = &model.provider;
    match (pays, model.paid) {
        (Pays::Plan, _) | (_, Paid::Key) => Ok(()),
        (Pays::Key, Paid::Plan) => Err(format!(
            "You chose to use {provider} on your plan, but it would use a paid key now. No prompt is sent to it. Sign in to it with your plan, or allow the paid key for this work."
        )),
        (Pays::NotKnown, Paid::Plan) => Err(format!(
            "You chose to use {provider} on a plan, but openform cannot tell whether it would use a paid key. No prompt is sent to it. Allow it as a paid key, with a limit if you want one, or choose another."
        )),
    }
}

fn turn(ended: TurnEnded, said: String) -> Turn {
    let refusal = ended.problem.as_ref().and_then(|problem| {
        let why = match problem.kind {
            ProblemKind::UsageLimit => Refused::Limit { resets: None },
            ProblemKind::SignInNeeded => Refused::Key,
            _ => return None,
        };
        let said = problem.message.clone();
        Some(Refusal { why, said })
    });
    Turn {
        outcome: ended.outcome,
        said,
        problem: ended.problem.map(|problem| problem.message),
        refusal,
        // On a plan that is as it should be. With a key, all that was set aside counts.
        cost: Cost::Unknown {
            reason: "The program did not say what it cost.".into(),
        },
        tokens: Tokens::default(),
    }
}

fn in_words(e: &CommandError) -> String {
    format!("{} {}", e.message, e.next_step)
}

const MISTAKE: &str = "openform made a mistake.";

/// Whatever comes from outside can break, and then somebody has to hear of it. Nothing
/// that `act` was changing may be used afterwards, unless it says itself that it can.
fn guarded<T>(act: impl FnOnce() -> T) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(act)).map_err(|_| MISTAKE.into())
}

/// The same, for what can fail anyway.
fn asked<T>(act: impl FnOnce() -> Result<T, CommandError>) -> Result<T, CommandError> {
    guarded(act).unwrap_or_else(|message| {
        Err(CommandError {
            code: ErrorCode::Internal,
            message,
            next_step: "Try again, and report it if it happens again.".into(),
            conflicts: vec![],
        })
    })
}

/// Does something that can take long. When the computer gives no more threads, it is
/// done here and now, so that nothing is lost without a word.
fn aside(name: &str, job: impl FnOnce() + Send + 'static) {
    let job = Arc::new(Mutex::new(Some(job)));
    let theirs = job.clone();
    let take = |job: &Mutex<Option<_>>| job.lock().unwrap_or_else(PoisonError::into_inner).take();
    let started = thread::Builder::new().name(name.into()).spawn(move || {
        if let Some(job) = take(&theirs) {
            job();
        }
    });
    if started.is_err()
        && let Some(job) = take(&job)
    {
        job();
    }
}
