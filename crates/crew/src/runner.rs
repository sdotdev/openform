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
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::Context;
use openform_contracts::id::{AgentId, AttemptId, ReservationId, RunId, TurnId};
use openform_contracts::kinds::{Body, ProblemKind, TurnEnded};
use openform_contracts::project::PassCondition;
use openform_contracts::run::{Cost, Tokens};
use openform_core::ProjectStore;

use crate::budget::Day;
use crate::crew::Crew;
use crate::drive::{Do, Drive, News, Step, Turn};
use crate::error::CrewError;
use crate::{Doing, Model, Most, Paid, Refusal, Refused, RunState};

/// How often the drive looks around when nothing happens.
const TICK: Duration = Duration::from_secs(3);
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
}

/// How a program pays for its work, as far as openform can know.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pays {
    Plan,
    Key,
    /// The user set it up in the program itself, which does not say.
    NotKnown,
}

/// Hears each event of one program after the history has it, in order. It returns at
/// once.
pub type Heard = Arc<dyn Fn(&Body) + Send + Sync>;

/// Starts the programs of agents.
pub trait Programs: Send + Sync + 'static {
    /// Begins to start it and returns at once. The user is asked first, where the gate
    /// says so. Everything about it goes to `heard`, until after its
    /// `connection.closed`.
    fn open(&self, seat: Seat, heard: Heard) -> Result<Arc<dyn Program>, CommandError>;
}

/// One agent's program. Any thread can call it, also while another one waits in it.
pub trait Program: Send + Sync {
    /// Waits until a prompt may be sent, or says why none ever may. A start that the
    /// user did not allow is [`ErrorCode::NotAllowed`]. Returns when it is closed
    /// meanwhile.
    ///
    /// It is asked again before every prompt and after every word on the account,
    /// because the user can sign in to something else in the middle. So it says how the
    /// next prompt would be paid for, and not how the first one was.
    fn ready(&self) -> Result<Pays, CommandError>;

    /// Returns when the prompt is recorded and on its way. An error means that it
    /// certainly did not leave.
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

    /// Ends it, or takes back the question whether it may run.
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
    thread: Mutex<Option<JoinHandle<()>>>,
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
        let work = Work {
            crew,
            run,
            drive,
            programs,
            around,
            words: words.clone(),
            hands: BTreeMap::new(),
            checks: vec![],
            told: BTreeSet::new(),
            closing: false,
        };
        let thread = thread::Builder::new()
            .name("crew".into())
            .spawn(move || work.go(&came))
            .map_err(|e| CrewError::NotNow(format!("The run could not begin. {e}")))?;
        Ok(Self {
            words,
            thread: Mutex::new(Some(thread)),
        })
    }

    /// The user changed something: paused, stopped or resumed the run, raised a limit,
    /// or decided about a task. Without this it is seen a few seconds later.
    pub fn changed(&self) {
        self.say(Word::Changed);
    }

    /// The user settled something about this work. See [`News::Settled`].
    pub fn settled(&self, attempt: AttemptId) {
        self.say(Word::Settled(attempt));
    }

    /// Stops one agent, because the user said so. The run goes on.
    pub fn stop_agent(&self, attempt: AttemptId) {
        self.say(Word::Stop(attempt));
    }

    /// Whether the run is over, or this was closed. No program of it runs then.
    pub fn is_over(&self) -> bool {
        self.thread().as_ref().is_none_or(JoinHandle::is_finished)
    }

    /// Ends every program and returns when they are gone. The run is not over, and
    /// another runner can take it up as long as this [`Crew`] is open. Do this before
    /// the project closes, and never while the project is held, or from what
    /// [`Around`] and [`Programs`] do.
    pub fn close(&self) {
        self.say(Word::Close);
        // Held until it has ended, so that a second caller waits for that too.
        if let Some(thread) = self.thread().take() {
            let _ = thread.join();
        }
    }

    /// A run that is over listens to nobody, and that is right.
    fn say(&self, word: Word) {
        let _ = self.words.send(word);
    }

    fn thread(&self) -> MutexGuard<'_, Option<JoinHandle<()>>> {
        self.thread.lock().unwrap_or_else(PoisonError::into_inner)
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
    Heard(AttemptId, Event),
    NotSent(AttemptId, ReservationId, String),
    Log(AttemptId, ReservationId, String),
    /// Its program is gone.
    Gone(AttemptId, String),
    Checked(Check, Result<(bool, String), String>),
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
    TurnEnded(TurnEnded),
    /// The program ended, for this reason.
    Closed(String),
}

impl Event {
    fn of(body: &Body) -> Self {
        match body {
            Body::ReplyText(piece) => Self::Text(piece.block.clone(), piece.text.clone()),
            Body::SessionReady(ready) => Self::Uses(ready.provider.clone(), ready.model.clone()),
            Body::AccountChanged(_) => Self::Account,
            Body::TurnEnded(ended) => Self::TurnEnded(ended.clone()),
            Body::ConnectionClosed(closed) => Self::Closed(closed.problem.as_ref().map_or_else(
                || "Its program ended.".to_owned(),
                |problem| problem.message.clone(),
            )),
            body => Self::Doing(Doing::of(body)),
        }
    }
}

/// One program, from the moment it is asked for until it is gone.
struct Hand {
    /// Absent when it could not even begin.
    program: Option<Arc<dyn Program>>,
    model: Model,
    /// The prompt that it works on, and since when.
    prompt: Option<(ReservationId, jiff::Timestamp)>,
    /// The last stretch of text, and its name.
    said: (String, String),
    /// It was ready once.
    open: bool,
    ending: bool,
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
    closed: bool,
    command: Option<Arc<dyn Command>>,
}

struct Work {
    crew: Arc<Crew>,
    run: RunId,
    drive: Drive,
    programs: Arc<dyn Programs>,
    around: Arc<dyn Around>,
    words: Sender<Word>,
    hands: BTreeMap<AttemptId, Hand>,
    checks: Vec<(Check, Arc<Mutex<Slot>>)>,
    /// What went wrong in the last step.
    told: BTreeSet<String>,
    closing: bool,
}

impl Work {
    fn go(mut self, came: &Receiver<Word>) {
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
                next = Instant::now() + TICK;
            }
        }
        // Nobody waits for them any more.
        for (_, slot) in std::mem::take(&mut self.checks) {
            close(slot);
        }
    }

    /// Whether nothing is left to do, for ever or until somebody takes the run up again.
    fn over(&self) -> bool {
        let ended = || {
            let run = self.crew.run(&self.run);
            run.is_ok_and(|run| run.state == RunState::Ended)
        };
        self.hands.is_empty() && (self.closing || ended())
    }

    fn take(&mut self, word: Word) {
        match word {
            Word::Ready(id, ready) => self.ready(&id, ready),
            Word::MayNot(id, why) => self.tell(&id, News::MayNot(why)),
            Word::Heard(id, event) => self.heard(&id, event),
            Word::NotSent(id, prompt, why) => {
                if self.done_with(&id, Some(&prompt)).is_some() {
                    self.tell(&id, News::NotSent { prompt, why });
                }
            }
            Word::Log(id, prompt, log) => {
                // What it wrote about an earlier prompt says nothing about this one.
                let asked = self.hands.get(&id).and_then(|hand| hand.prompt.as_ref());
                if asked.is_some_and(|(now, _)| *now == prompt) {
                    self.tell(&id, News::Log(log));
                }
            }
            Word::Gone(id, why) => {
                self.hands.remove(&id);
                self.tell(&id, News::Ended(why));
            }
            Word::Checked(check, result) => {
                self.checks.retain(|(one, _)| *one != check);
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
                    Err(why) => News::NotChecked {
                        condition,
                        seen,
                        why,
                    },
                };
                self.tell(&attempt, news);
            }
            Word::Changed => self.tick(),
            Word::Settled(id) => self.tell(&id, News::Settled),
            Word::Stop(id) => {
                let step = self.drive.stop_agent(&id);
                self.act(step);
            }
            Word::Close => self.close(),
        }
    }

    // Steps of the drive -------------------------------------------------------

    fn tick(&mut self) {
        self.step(|drive, project, crew, day, now| drive.tick(project, crew, day, now));
    }

    fn tell(&mut self, id: &AttemptId, news: News) {
        self.step(move |drive, project, crew, day, now| {
            drive.tell(project, crew, id, news, day, now)
        });
    }

    fn step(
        &mut self,
        act: impl FnOnce(&mut Drive, &mut ProjectStore, &Crew, Option<&Day>, jiff::Timestamp) -> Step,
    ) {
        let (day, now) = (self.around.day(), self.around.now());
        self.drive.memory_free(self.around.memory_free());
        let (mut act, mut step) = (Some(act), None);
        let around = self.around.clone();
        around.project(&mut |project| {
            if let Some(act) = act.take() {
                let drive = &mut self.drive;
                step = Some(act(drive, project, &self.crew, day.as_ref(), now));
            }
        });
        match step {
            Some(step) => self.act(step),
            // The project closed first. What was not written down is put right when it
            // is opened again.
            None => self.close(),
        }
    }

    fn act(&mut self, step: Step) {
        // What stays wrong comes again with every step, and the user reads it once.
        let mut told = BTreeSet::new();
        for problem in step.problems {
            let text = problem.to_string();
            let known = self.told.contains(&text);
            if told.insert(text) && !known {
                self.around.problem(problem);
            }
        }
        self.told = told;
        for one in step.todo {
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
        let drive = &self.drive;
        for (check, slot) in &self.checks {
            if !drive.awaits(&check.attempt, &check.condition, &check.seen) {
                close(slot.clone());
            }
        }
    }

    fn close(&mut self) {
        if std::mem::replace(&mut self.closing, true) {
            return;
        }
        let step = self.drive.close();
        self.act(step);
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
        let heard: Heard = Arc::new(move |body: &Body| {
            let _ = words.send(Word::Heard(id.clone(), Event::of(body)));
        });
        let seat = Seat {
            model: model.clone(),
            folder,
            context,
        };
        let opened = self.programs.open(seat, heard);
        let mut hand = Hand {
            program: None,
            model,
            prompt: None,
            said: Default::default(),
            open: false,
            ending: false,
        };
        let words = self.words.clone();
        match opened {
            Ok(program) => {
                hand.program = Some(program.clone());
                self.hands.insert(attempt.clone(), hand);
                aside("crew-start", move || {
                    let _ = words.send(Word::Ready(attempt, program.ready()));
                });
            }
            // It takes the same way as one that fails later, after this step.
            Err(e) => {
                self.hands.insert(attempt.clone(), hand);
                let _ = words.send(Word::Ready(attempt, Err(e)));
            }
        }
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
        let news = match ready {
            Ok(pays) => match as_chosen(&hand.model, pays) {
                Ok(()) => {
                    hand.open = true;
                    News::Opened
                }
                Err(why) => News::MayNot(why),
            },
            Err(e) if e.code == ErrorCode::NotAllowed => News::MayNot(words(&e)),
            // What is left of it has to go first.
            Err(e) => {
                self.end(id, words(&e));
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
            if let Ok(pays) = program.ready()
                && let Err(why) = as_chosen(&model, pays)
            {
                let _ = words.send(Word::MayNot(id, why));
            }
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
        hand.said = Default::default();
        let (to, model) = (self.words.clone(), hand.model.clone());
        aside("crew-prompt", move || {
            let sent = match program.ready().map(|pays| as_chosen(&model, pays)) {
                Ok(Ok(())) => program.prompt(&text).map_err(|e| words(&e)),
                Ok(Err(why)) => Err(why),
                Err(e) => Err(words(&e)),
            };
            if let Err(why) = sent {
                let _ = to.send(Word::NotSent(id, prompt, why));
            }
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

    fn heard(&mut self, id: &AttemptId, event: Event) {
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
            Event::TurnEnded(ended) => {
                let said = std::mem::take(&mut hand.said.1);
                if let Some(prompt) = self.done_with(id, None) {
                    let turn = turn(ended, said);
                    self.tell(id, News::Turn { prompt, turn });
                }
            }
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
            if let Some(program) = program {
                program.close();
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
                if let Some(log) = program.log(since) {
                    let _ = words.send(Word::Log(id, prompt, log));
                }
            });
        }
    }

    // Commands -----------------------------------------------------------------

    fn check(&mut self, check: Check) {
        let slot = Arc::new(Mutex::new(Slot::default()));
        self.checks.push((check.clone(), slot.clone()));
        let (crew, around, to) = (self.crew.clone(), self.around.clone(), self.words.clone());
        let context = self.context(&check.attempt);
        aside("crew-check", move || {
            let result = run(&crew, &*around, &check, context, &slot);
            let _ = to.send(Word::Checked(check, result));
        });
    }
}

fn run(
    crew: &Crew,
    around: &dyn Around,
    check: &Check,
    context: Context,
    slot: &Mutex<Slot>,
) -> Result<(bool, String), String> {
    let copy = crew
        .to_check(&check.attempt, &check.condition, &check.seen)
        .map_err(|e| e.to_string())?;
    let lock = || slot.lock().unwrap_or_else(PoisonError::into_inner);
    let not_needed = || Err("It was not needed any more.".to_owned());
    if lock().closed {
        return not_needed();
    }
    let command = around
        .command(&check.condition, &copy.folder, context)
        .map_err(|e| words(&e))?;
    {
        let mut slot = lock();
        if slot.closed {
            drop(slot);
            command.close();
            return not_needed();
        }
        slot.command = Some(command.clone());
    }
    command.wait().map_err(|e| words(&e))
}

/// Ends a command, or keeps it from beginning. It can take a while until it is gone.
fn close(slot: Arc<Mutex<Slot>>) {
    let mut inside = slot.lock().unwrap_or_else(PoisonError::into_inner);
    inside.closed = true;
    if let Some(command) = inside.command.take() {
        drop(inside);
        aside("crew-check-end", move || command.close());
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

fn words(e: &CommandError) -> String {
    format!("{} {}", e.message, e.next_step)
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
