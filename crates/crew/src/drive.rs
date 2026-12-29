//! Keeps a run going by itself: it hands out tasks, asks agents to do them, takes
//! their work in and merges it.
//!
//! It starts no program and sends nothing. It says what to do next ([`Do`]), and
//! whoever does it says what came of it ([`News`]). So the same rules drive the
//! real connections, a test, and every order in which things can go wrong.

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

use openform_contracts::id::{AgentId, AttemptId, ReservationId, RunId, TaskId};
use openform_contracts::kinds::{
    AgentJoined, Asker, Body, ChangedBy, Discipline, TaskState, Tier, TurnOutcome,
};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::run::{AttemptState, Cost, Money, Tokens};
use openform_core::{ProjectError, ProjectStore};

use crate::budget::Day;
use crate::crew::{Crew, Cut};
use crate::error::CrewError;
use crate::propose;
use crate::room::{self, in_mb};
use crate::{Doing, Model, Most, Outcome, Prepared, Refusal, RunState};

/// How often an agent may put right what it handed in, before the user is asked.
const TRIES: u32 = 3;
/// How often a task's program may fail to start, before the user is asked.
const STARTS: u32 = 3;

/// What has to be done now. Each is asked for once, except [`Do::ReadLog`].
#[derive(Debug, Clone, PartialEq)]
pub enum Do {
    /// Start this agent's program in the folder, and open a session with the model.
    /// Then say [`News::Opened`], or [`News::Ended`] when it does not start.
    Open {
        attempt: AttemptId,
        agent: AgentId,
        model: Model,
        folder: PathBuf,
    },
    /// Send this. It is written down already that it was sent, so never send it
    /// twice.
    Prompt {
        attempt: AttemptId,
        /// Say it again with what came of it.
        prompt: ReservationId,
        text: String,
    },
    /// End the program and everything it started, and only then say
    /// [`News::Ended`].
    End { attempt: AttemptId, why: String },
    /// Run the command that this condition names, in the folder that
    /// [`Crew::to_check`] makes for it just before. The user is asked first, as for
    /// any command. Then say [`News::Checked`], with the same `seen`.
    Check {
        attempt: AttemptId,
        condition: PassCondition,
        /// What exactly is checked.
        seen: String,
    },
    /// This agent is silent. If its program keeps a log, pass on what it wrote since
    /// the prompt began, as [`News::Log`].
    ReadLog { attempt: AttemptId },
}

/// What happened.
#[derive(Debug, Clone, PartialEq)]
pub enum News {
    Opened,
    /// The prompt certainly did not leave, and why.
    NotSent {
        prompt: ReservationId,
        why: String,
    },
    /// The program did something. See [`Doing::of`].
    Heard(Doing),
    /// Which model does the work, as the provider says.
    Uses {
        provider: String,
        name: Option<String>,
    },
    /// What the prompt has cost so far.
    SoFar {
        money: Option<Money>,
        tokens: Tokens,
    },
    /// This prompt is over. It can be said again, and only its cost counts then.
    Turn {
        prompt: ReservationId,
        turn: Turn,
    },
    /// The program has really ended, and why, in words for the user.
    Ended(String),
    Log(String),
    Checked {
        condition: PassCondition,
        seen: String,
        passed: bool,
        evidence: String,
    },
    /// This command could not be run at all, and why, which says nothing about the
    /// work. The user is told, and it is looked at again after [`News::Settled`].
    NotChecked {
        condition: PassCondition,
        seen: String,
        why: String,
    },
    /// The work or the project changed before this command could begin, so it is all
    /// looked at again.
    OutOfDate {
        condition: PassCondition,
        seen: String,
    },
    /// This agent may not begin, and why: the user said no to its program, or it is not
    /// certain that it is paid for in the way that they chose. It is not tried again by
    /// itself.
    MayNot(String),
    /// The user settled something about this work: a conflict, a condition that only a
    /// person can judge, a file that other programs obey, or one that was left out.
    Settled,
}

/// How a prompt went.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub outcome: TurnOutcome,
    /// The last thing that the agent said, or nothing.
    pub said: String,
    /// What went wrong, in words for the user.
    pub problem: Option<String>,
    /// When the provider takes no more work.
    pub refusal: Option<Refusal>,
    pub cost: Cost,
    pub tokens: Tokens,
}

impl Doing {
    /// What an event of an agent's program says about it.
    pub fn of(body: &Body) -> Self {
        match body {
            Body::ToolStarted(_) | Body::ToolRenamed(_) | Body::ToolOutput(_) => Self::Tool,
            Body::ApprovalRequested(_) => Self::Asking,
            _ => Self::Working,
        }
    }
}

/// What to do, and what openform could not do.
#[derive(Debug, Default)]
pub struct Step {
    pub todo: Vec<Do>,
    /// Show these to the user. The run goes on with the rest.
    pub problems: Vec<CrewError>,
}

#[derive(Debug, Clone, PartialEq)]
enum After {
    /// It handed its work in, or is over already.
    Nothing,
    Cut(Cut, String),
    /// With the time when the provider said so.
    Refused(Refusal, jiff::Timestamp),
    /// Its model takes no work, or may do none, for this reason.
    MoveOn(String),
}

#[derive(Debug, Clone, PartialEq)]
enum Phase {
    Opening,
    /// The text waits until a prompt may leave again.
    Ready(String),
    Asked,
    /// It says that it is done, and its work was not taken in yet.
    Worked {
        said: String,
        /// Whether it may not be asked again.
        last: bool,
        /// How often the disk or the history was in the way of it.
        failed: u32,
    },
    Ending(After),
    /// Its program is gone, and that is not written down yet.
    Gone(After),
}

#[derive(Debug)]
struct Hand {
    task: TaskId,
    phase: Phase,
    /// What to say first.
    first: String,
    prompt: Option<ReservationId>,
    /// How often its work was refused.
    refused: u32,
    /// The user knows that a limit holds its prompt back.
    held: bool,
    /// The user knows that its end could not be written down.
    told: bool,
    /// When its program began to grow, as far as anybody can tell.
    began: jiff::Timestamp,
    /// The memory that its program takes.
    takes: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Look {
    /// In this step.
    Now,
    /// The same, after the disk or the history was in the way. The user knows that.
    Again,
    /// The user, or a check, has the next word.
    Later,
}

/// Work that was handed in and is not in the project yet.
#[derive(Debug)]
struct Merging {
    look: Look,
    /// These commands run, each on exactly this.
    checks: Vec<(PassCondition, String)>,
    /// These could not run, each on exactly this. As long as one of them counts, the
    /// user has the next word, however the others come out. Other work, or the same in
    /// a project that changed, begins a new round.
    not_run: Vec<(PassCondition, String)>,
    /// What had to be so for the task when this was looked at last.
    conditions: Option<Vec<PassCondition>>,
}

impl Merging {
    const fn new() -> Self {
        Self {
            look: Look::Now,
            checks: vec![],
            not_run: vec![],
            conditions: None,
        }
    }
}

struct Seat {
    discipline: Discipline,
    model: Model,
}

/// One run that openform keeps going.
pub struct Drive {
    run: RunId,
    /// The most that a prompt may use, set aside before each.
    most: Most,
    seats: BTreeMap<AgentId, Seat>,
    hands: BTreeMap<AttemptId, Hand>,
    merging: BTreeMap<AttemptId, Merging>,
    failed_starts: BTreeMap<TaskId, u32>,
    /// The memory that the computer has left, in bytes.
    free: Option<u64>,
    /// Tasks that wait for memory, which the user knows.
    short: BTreeSet<TaskId>,
    /// Commands that check work and are not gone yet.
    commands: usize,
    /// openform closes, so nothing begins any more.
    closing: bool,
}

impl Drive {
    /// Takes a run over. Work that was handed in earlier and never merged, as before
    /// a crash, is looked at as well. No agent's program of this run may run by now.
    pub fn new(crew: &Crew, run: RunId, most: Most) -> Result<Self, CrewError> {
        let row = crew.run(&run)?;
        let merging = crew
            .attempts()?
            .into_iter()
            .filter(|r| r.attempt.state == AttemptState::Submitted && r.attempt.helps.is_none())
            .filter(|r| row.does(&r.attempt.task_id))
            .map(|r| (r.attempt.id, Merging::new()))
            .collect();
        Ok(Self {
            run,
            most,
            seats: BTreeMap::new(),
            hands: BTreeMap::new(),
            merging,
            failed_starts: BTreeMap::new(),
            free: None,
            short: BTreeSet::new(),
            commands: 0,
            closing: false,
        })
    }

    /// Say this before each step: how much memory programs can still take without any
    /// other having to give some back. When nobody can tell, nothing waits for it.
    pub const fn memory_free(&mut self, bytes: Option<u64>) {
        self.free = bytes;
    }

    /// Say this before each step too: how many commands of checks still run, or wait for
    /// the user. The run does not end before them.
    pub const fn commands_out(&mut self, commands: usize) {
        self.commands = commands;
    }

    /// Whether an agent's program may still run. Until this is empty, openform must
    /// not say that the run is over.
    pub fn at_work(&self) -> impl Iterator<Item = &AttemptId> {
        let runs = |hand: &Hand| !matches!(hand.phase, Phase::Gone(_));
        let hands = self.hands.iter().filter(move |(_, hand)| runs(hand));
        hands.map(|(id, _)| id)
    }

    /// Takes in what happened to one attempt, and says what follows.
    pub fn tell(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        attempt: &AttemptId,
        news: News,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Step {
        let mut step = Step::default();
        if let Err(e) = self.take(project, crew, attempt, news, day, now, &mut step) {
            step.problems.push(e);
        }
        self.go_on(project, crew, day, now, &mut step);
        step
    }

    /// Call it every few seconds, and after the user changed anything about the run.
    pub fn tick(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Step {
        let mut step = Step::default();
        self.watch(project, crew, now, &mut step)
            .unwrap_or_else(|e| step.problems.push(e));
        self.go_on(project, crew, day, now, &mut step);
        step
    }

    /// Stops one agent, because the user said so. The run goes on.
    pub fn stop_agent(&mut self, attempt: &AttemptId) -> Step {
        let mut step = Step::default();
        let why = "You stopped it.".to_owned();
        self.end(
            attempt,
            After::Cut(Cut::Stopped, why.clone()),
            why,
            &mut step,
        );
        step
    }

    /// Ends every agent because openform or the project closes. What they did so far is
    /// kept, and from now on nothing begins, is sent or is merged. The run itself is
    /// not over.
    pub fn close(&mut self) -> Step {
        self.closing = true;
        let mut step = Step::default();
        let all: Vec<AttemptId> = self.hands.keys().cloned().collect();
        for id in all {
            let why = "openform closed.".to_owned();
            self.end(
                &id,
                After::Cut(Cut::Interrupted, why.clone()),
                why,
                &mut step,
            );
        }
        step
    }

    /// Whether the outcome of this command still matters. If not, end it.
    pub fn awaits(&self, attempt: &AttemptId, condition: &PassCondition, seen: &str) -> bool {
        !self.closing
            && self.merging.get(attempt).is_some_and(|merging| {
                let mut all = merging.checks.iter();
                all.any(|(c, of)| c == condition && of == seen)
            })
    }

    // What happened ----------------------------------------------------------

    #[allow(clippy::too_many_arguments)]
    fn take(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        news: News,
        day: Option<&Day>,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        match news {
            News::Checked {
                condition,
                seen,
                passed,
                evidence,
            } => {
                let result = (passed, evidence.as_str());
                return self.checked(project, crew, id, &condition, &seen, result, now);
            }
            News::NotChecked {
                condition,
                seen,
                why,
            } => {
                let Some(merging) = self.merging.get_mut(id) else {
                    return Ok(());
                };
                let before = merging.checks.len();
                merging
                    .checks
                    .retain(|(c, of)| *c != condition || *of != seen);
                if merging.checks.len() == before {
                    return Ok(());
                }
                if !self.closing {
                    let why = format!("\"{}\" was not checked. {why}", condition.text);
                    step.problems.push(CrewError::NotNow(why));
                }
                merging.not_run.push((condition, seen));
                return Ok(());
            }
            News::OutOfDate { condition, seen } => {
                if let Some(merging) = self.merging.get_mut(id) {
                    let check = (condition, seen);
                    if merging.checks.contains(&check) {
                        merging.checks.retain(|one| *one != check);
                        merging.look = Look::Now;
                    }
                }
                return Ok(());
            }
            News::Settled => {
                if let Some(merging) = self.merging.get_mut(id) {
                    merging.not_run.clear();
                    // Checks that still run have their say first.
                    if merging.checks.is_empty() {
                        merging.look = Look::Now;
                    }
                }
                return Ok(());
            }
            News::Turn { prompt, turn } => {
                self.turn_over(project, crew, id, &prompt, turn, day, now, step);
                return Ok(());
            }
            _ => {}
        }
        // Word from a program that is gone changes nothing.
        let Some(hand) = self.hands.get_mut(id) else {
            return Ok(());
        };
        match news {
            News::Opened => {
                if hand.phase == Phase::Opening {
                    self.failed_starts.remove(&hand.task);
                    hand.phase = Phase::Ready(hand.first.clone());
                    // Until now it waited for the user's yes, or for its program.
                    hand.began = now;
                }
            }
            News::NotSent { prompt, why } => {
                if hand.prompt.as_ref() != Some(&prompt) {
                    return Ok(());
                }
                hand.prompt = None;
                if let Err(e) = crew.never_left(&prompt) {
                    step.problems.push(e);
                }
                let after = After::Cut(Cut::Interrupted, why.clone());
                self.end(id, after, why, step);
            }
            News::MayNot(why) => {
                self.end(id, After::Cut(Cut::Failed, why.clone()), why, step);
            }
            News::Heard(doing) => crew.heard(id, doing, now),
            News::Uses { provider, name } => {
                let name = name.as_deref();
                if let Err(e) = crew.answered_by(project, id, &provider, name, day, now) {
                    let why = e.to_string();
                    self.end(id, After::Cut(Cut::Failed, why.clone()), why, step);
                }
            }
            News::SoFar { money, tokens } => {
                let Some(prompt) = &hand.prompt else {
                    return Ok(());
                };
                if let Some(reached) =
                    crew.during_prompt(project, prompt, money, tokens, day, now)?
                {
                    let why = format!("It reached the limit for {}.", reached.what);
                    self.end(id, After::Cut(Cut::Interrupted, why.clone()), why, step);
                }
            }
            News::Log(log) => {
                if let Some(refusal) = crew.limit_behind(project, id, &log, now)? {
                    let why = refusal.said.clone();
                    self.end(id, After::Refused(refusal, now), why, step);
                }
            }
            News::Ended(why) => self.ended(project, crew, id, why, now)?,
            News::Turn { .. }
            | News::Checked { .. }
            | News::NotChecked { .. }
            | News::OutOfDate { .. }
            | News::Settled => {}
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn turn_over(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        prompt: &ReservationId,
        turn: Turn,
        day: Option<&Day>,
        now: jiff::Timestamp,
        step: &mut Step,
    ) {
        // Its cost counts, however it ended and however late it comes. If that cannot
        // be written down, the most that it can be stays set aside.
        let reached = crew
            .after_prompt(project, prompt, turn.cost, turn.tokens, day, now)
            .unwrap_or_else(|e| {
                step.problems.push(e);
                None
            });
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        if hand.prompt.as_ref() != Some(prompt) {
            return;
        }
        hand.prompt = None;
        if hand.phase != Phase::Asked {
            return;
        }
        if let Some(refusal) = turn.refusal {
            let why = refusal.said.clone();
            self.end(id, After::Refused(refusal, now), why, step);
            return;
        }
        let cut = match turn.outcome {
            TurnOutcome::Completed => None,
            TurnOutcome::Stopped => Some((Cut::Stopped, "You stopped it.")),
            TurnOutcome::ModelRefused => Some((Cut::Failed, "The model declined to go on.")),
            TurnOutcome::Failed => Some((Cut::Failed, "Its turn failed.")),
        };
        if let Some((cut, why)) = cut {
            let why = turn.problem.unwrap_or_else(|| why.into());
            self.end(id, After::Cut(cut, why.clone()), why, step);
            return;
        }
        hand.phase = Phase::Worked {
            said: turn.said,
            last: reached.is_some(),
            failed: 0,
        };
    }

    /// Takes in what agents say is done.
    fn take_in(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        now: jiff::Timestamp,
        step: &mut Step,
    ) {
        let worked: Vec<(AttemptId, String, bool)> = self
            .hands
            .iter()
            .filter_map(|(id, hand)| match &hand.phase {
                Phase::Worked { said, last, .. } => Some((id.clone(), said.clone(), *last)),
                _ => None,
            })
            .collect();
        for (id, said, last) in worked {
            let (after, why) = match crew.take_in(project, &id, &said, now) {
                Ok(_) => (After::Nothing, "Its work is handed in.".to_owned()),
                Err(e @ CrewError::LeaseOver) => (After::Nothing, e.to_string()),
                Err(CrewError::Dropped) => (dropped(), DROPPED.into()),
                // The work breaks a rule, and whoever made it can put that right.
                Err(e) if by_the_agent(&e) => {
                    let Some(hand) = self.hands.get_mut(&id) else {
                        continue;
                    };
                    hand.refused += 1;
                    if hand.refused < TRIES && !last {
                        hand.phase = Phase::Ready(format!(
                            "openform could not take your work in, and nothing of it was used: {e}\n\nPut that right in your folder, and then end your turn again."
                        ));
                        continue;
                    }
                    let why = format!("Its work could not be taken in. {e}");
                    (After::Cut(Cut::Failed, why.clone()), why)
                }
                // Its helpers still work, or the run is stopping. It is tried again in
                // every step until its work is in or somebody ends it.
                Err(CrewError::NotNow(_)) => continue,
                Err(e) => {
                    // What is in the way for a moment must not cost the agent its work.
                    if by_the_disk(&e)
                        && let Some(Hand {
                            phase: Phase::Worked { failed, .. },
                            ..
                        }) = self.hands.get_mut(&id)
                    {
                        *failed += 1;
                        if *failed < TRIES {
                            if *failed == 1 {
                                step.problems.push(e);
                            }
                            continue;
                        }
                    }
                    let why = e.to_string();
                    step.problems.push(e);
                    (After::Cut(Cut::Interrupted, why.clone()), why)
                }
            };
            self.end(&id, after, why, step);
        }
    }

    /// The program is gone, so what was decided about its work can be done.
    fn ended(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        why: String,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let Some(hand) = self.hands.get_mut(id) else {
            return Ok(());
        };
        let after = match &hand.phase {
            Phase::Gone(_) => return Ok(()),
            Phase::Ending(after) => after.clone(),
            Phase::Opening => {
                let failed = self.failed_starts.entry(hand.task.clone()).or_default();
                *failed += 1;
                // Otherwise it would start for ever.
                let cut = if *failed >= STARTS {
                    *failed = 0;
                    Cut::Failed
                } else {
                    Cut::Interrupted
                };
                After::Cut(cut, why)
            }
            Phase::Ready(_) | Phase::Asked | Phase::Worked { .. } => {
                After::Cut(Cut::Interrupted, why)
            }
        };
        hand.phase = Phase::Gone(after);
        self.write_end(project, crew, id, now)
    }

    /// Writes down how an attempt ended. Its hand stays until that is done, as nobody
    /// says a second time that its program is gone.
    fn write_end(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let Some(Phase::Gone(after)) = self.hands.get(id).map(|hand| hand.phase.clone()) else {
            return Ok(());
        };
        let written = match after {
            After::Nothing => Ok(()),
            After::Cut(cut, why) => crew.cut(project, id, cut, &why, now),
            After::Refused(refusal, came) => {
                crew.refused(project, id, refusal, came, now).map(drop)
            }
            // Also when the model takes work again by now, because nothing is lost.
            After::MoveOn(why) => crew.leave(project, id, &why, now).map(drop),
        };
        let written = written.and_then(|()| {
            // It no longer held its task, so nothing of the above was for it.
            let why = CrewError::LeaseOver.to_string();
            crew.cut(project, id, Cut::Interrupted, &why, now)
        });
        match crew.attempt(id).map(|row| row.attempt) {
            Ok(attempt) if attempt.state != AttemptState::Running => {
                self.hands.remove(id);
                if attempt.state == AttemptState::Submitted && attempt.helps.is_none() {
                    self.merging.insert(id.clone(), Merging::new());
                }
                written
            }
            now => {
                let known = self
                    .hands
                    .get_mut(id)
                    .is_some_and(|hand| std::mem::replace(&mut hand.told, true));
                if known {
                    return Ok(());
                }
                written.and(now.map(drop))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn checked(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        condition: &PassCondition,
        seen: &str,
        (passed, evidence): (bool, &str),
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let Some(merging) = self.merging.get_mut(id) else {
            return Ok(());
        };
        let before = merging.checks.len();
        merging
            .checks
            .retain(|(c, of)| c != condition || of != seen);
        if merging.checks.len() == before {
            return Ok(());
        }
        let all = merging.checks.is_empty() && merging.not_run.is_empty();
        let by = ChangedBy::Openform;
        if let Err(e) = crew.checked(project, id, condition, seen, passed, &by, evidence, now) {
            // Something was put right meanwhile, or this could not be written down. So
            // it is all looked at again, with what is known by now.
            merging.look = Look::Now;
            return match e {
                CrewError::NotNow(_) | CrewError::OutOfDate => Ok(()),
                e => Err(e),
            };
        }
        if passed {
            if all {
                merging.look = Look::Now;
            }
            return Ok(());
        }
        // The other checks of this work no longer matter. If it cannot be sent back
        // now, it is looked at again.
        merging.look = Look::Now;
        let task = crew.attempt(id)?.attempt.task_id;
        let returned = crew
            .attempts()?
            .iter()
            .filter(|r| r.attempt.run_id == self.run && r.attempt.task_id == task)
            .filter(|r| r.attempt.state == AttemptState::Rejected)
            .count() as u32;
        let why = format!("A check failed: {}. {evidence}", condition.text);
        // What a merge that was stopped had put into the project is told by the crew.
        let sent = crew.send_back(project, id, &why, returned + 1 < TRIES, now);
        // It may be back although not everything about it could be told.
        if crew.attempt(id)?.attempt.state != AttemptState::Submitted {
            self.merging.remove(id);
        }
        sent.map(drop)
    }

    // What follows -----------------------------------------------------------

    /// Asks for the end of an agent's program, once.
    fn end(&mut self, id: &AttemptId, after: After, why: String, step: &mut Step) {
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        if matches!(hand.phase, Phase::Ending(_) | Phase::Gone(_)) {
            return;
        }
        hand.phase = Phase::Ending(after);
        step.todo.push(Do::End {
            attempt: id.clone(),
            why,
        });
    }

    fn watch(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        // Their programs run, so they hold their tasks, also when the computer slept
        // for longer than a lease.
        for id in self.hands.keys() {
            match crew.renew(id, now) {
                // Its end is under way.
                Ok(_) | Err(CrewError::LeaseOver) => {}
                Err(e) => return Err(e),
            }
        }
        for end in crew.look_after(project, now)? {
            let row = crew.attempt(&end.attempt)?.attempt;
            let after = match (row.state, row.prompt_sent) {
                (AttemptState::Running, true) => After::Cut(Cut::Interrupted, end.why.clone()),
                // Interrupted, it would go back to the queue and start again at once,
                // unless nothing starts any more.
                (AttemptState::Running, false) if !self.late(crew, now)? => {
                    After::Cut(Cut::Failed, end.why.clone())
                }
                (AttemptState::Running, false) => After::Cut(Cut::Interrupted, end.why.clone()),
                _ => After::Nothing,
            };
            self.end(&end.attempt, after, end.why, step);
        }
        for (id, why) in crew.at_work(project, &self.run)? {
            let after = match &why {
                // It never got a program, because its start could not be written down.
                _ if !self.hands.contains_key(&id) => {
                    let why = "It could not be started.";
                    crew.cut(project, &id, Cut::Interrupted, why, now)?;
                    continue;
                }
                Some(CrewError::Dropped) => dropped(),
                Some(why) => After::MoveOn(why.to_string()),
                None => continue,
            };
            let why = why.map_or_else(String::new, |why| why.to_string());
            self.end(&id, after, why, step);
        }
        for silent in crew.silent(project, now)? {
            if self.hands.contains_key(&silent.attempt) {
                step.todo.push(Do::ReadLog {
                    attempt: silent.attempt,
                });
            }
        }
        Ok(())
    }

    fn go_on(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        day: Option<&Day>,
        now: jiff::Timestamp,
        step: &mut Step,
    ) {
        let gone: Vec<AttemptId> = self.hands.keys().cloned().collect();
        for id in gone {
            if let Err(e) = self.write_end(project, crew, &id, now) {
                step.problems.push(e);
            }
        }
        if let Err(e) = self.stop_all(crew, step) {
            step.problems.push(e);
        }
        self.take_in(project, crew, now, step);
        if self.closing {
            return;
        }
        for result in [
            self.ask(project, crew, day, now, step),
            self.merge(project, crew, now, step),
            self.start(project, crew, now, step),
            self.finish(project, crew, now),
        ] {
            if let Err(e) = result {
                step.problems.push(e);
            }
        }
    }

    fn stop_all(&mut self, crew: &Crew, step: &mut Step) -> Result<(), CrewError> {
        if crew.run(&self.run)?.state != RunState::Stopping {
            return Ok(());
        }
        let all: Vec<AttemptId> = self.hands.keys().cloned().collect();
        for id in all {
            let why = "You stopped the run.".to_owned();
            self.end(&id, After::Cut(Cut::Stopped, why.clone()), why, step);
        }
        Ok(())
    }

    /// Sends what waits to be sent, as far as the limits let it.
    fn ask(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        day: Option<&Day>,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        let state = crew.run(&self.run)?.state;
        if state != RunState::Going {
            return Ok(());
        }
        let ready: Vec<AttemptId> = self
            .hands
            .iter()
            .filter(|(_, hand)| matches!(hand.phase, Phase::Ready(_)))
            .map(|(id, _)| id.clone())
            .collect();
        for id in ready {
            match crew.before_prompt(project, &id, self.most, day, now) {
                Ok(allowed) => {
                    let Some(hand) = self.hands.get_mut(&id) else {
                        continue;
                    };
                    let Phase::Ready(text) = std::mem::replace(&mut hand.phase, Phase::Asked)
                    else {
                        continue;
                    };
                    hand.prompt = Some(allowed.prompt.clone());
                    hand.held = false;
                    step.todo.push(Do::Prompt {
                        attempt: id,
                        prompt: allowed.prompt,
                        text,
                    });
                }
                Err(e @ (CrewError::ModelWaits(_) | CrewError::NotApproved(_))) => {
                    self.end(&id, After::MoveOn(e.to_string()), e.to_string(), step);
                }
                Err(CrewError::Dropped) => self.end(&id, dropped(), DROPPED.into(), step),
                Err(CrewError::LeaseOver) => {
                    let why = CrewError::LeaseOver.to_string();
                    self.end(&id, After::Nothing, why, step);
                }
                // Its own limit stops nobody else.
                Err(CrewError::TaskLimit { passes: true, .. }) => {}
                Err(CrewError::TaskLimit { why, .. }) => {
                    self.end(&id, After::Cut(Cut::Failed, why.clone()), why, step);
                }
                // It waits, and goes on when the user raises the limit or a new day
                // begins. Nothing of its work is lost meanwhile.
                Err(e @ (CrewError::OverBudget(_) | CrewError::NotNow(_))) => {
                    if let Some(hand) = self.hands.get_mut(&id)
                        && !std::mem::replace(&mut hand.held, true)
                    {
                        step.problems.push(e);
                    }
                }
                Err(e) => {
                    let why = e.to_string();
                    self.end(&id, After::Cut(Cut::Interrupted, why.clone()), why, step);
                    step.problems.push(e);
                }
            }
        }
        Ok(())
    }

    /// Puts work into the project that nothing stands in the way of.
    fn merge(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        if crew.run(&self.run)?.state != RunState::Going {
            return Ok(());
        }
        // The user can turn work down as well.
        let rows = crew.attempts()?;
        self.merging.retain(|id, _| {
            rows.iter()
                .any(|r| r.attempt.id == *id && r.attempt.state == AttemptState::Submitted)
        });
        let of = |id: &AttemptId| rows.iter().find(|r| r.attempt.id == *id);
        let dropped = |id: &AttemptId| {
            of(id).is_some_and(|r| crew.wanted(project, &r.attempt.task_id).is_err())
        };
        let conditions = |id: &AttemptId| {
            let task = crew.wanted(project, &of(id)?.attempt.task_id).ok()?;
            Some(task.done_when)
        };
        for (id, merging) in &mut self.merging {
            // Such as when the user puts back what somebody else changed.
            let is_new = merging.conditions != conditions(id);
            if merging.look == Look::Later && (is_new || dropped(id)) {
                merging.look = Look::Now;
            }
            merging.conditions = conditions(id);
        }
        let ready: Vec<AttemptId> = self
            .merging
            .iter()
            .filter(|(_, merging)| merging.look != Look::Later)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ready {
            let Some(merging) = self.merging.get_mut(&id) else {
                continue;
            };
            // Until it comes out, or the user does something, it is not tried again.
            let look = std::mem::replace(&mut merging.look, Look::Later);
            let merged = match crew.nothing_done(project, &id) {
                Ok(true) => continue,
                Ok(false) => crew.merge(project, &id, now),
                Err(e) => Err(e),
            };
            let merged = match merged {
                // So that it is not merged either when the task comes back.
                Err(CrewError::Dropped) => crew
                    .send_back(project, &id, DROPPED, false, now)
                    .map(|_| None),
                merged => merged.map(Some),
            };
            match merged {
                Ok(Some(Outcome::Merged) | None) => {
                    self.merging.remove(&id);
                }
                Ok(Some(Outcome::NotYet(Prepared::Conflicts(_)))) => merging.checks.clear(),
                // Some of it can wait for the user's own yes. They see that when they
                // look at the work, and the checks need not wait for it.
                Ok(Some(Outcome::NotYet(Prepared::Fits(fits))))
                    if fits.conditions_before.is_some() =>
                {
                    merging.checks.clear();
                    let now = of(&id).and_then(|r| crew.wanted(project, &r.attempt.task_id).ok());
                    if let Some(now) = now {
                        step.problems.push(CrewError::Conditions {
                            title: now.title,
                            before: in_a_line(&fits.conditions_before.unwrap_or_default()),
                            now: in_a_line(&now.done_when),
                        });
                    }
                }
                Ok(Some(Outcome::NotYet(Prepared::Fits(fits)))) => {
                    let commands: Vec<(PassCondition, String)> = fits
                        .unmet
                        .into_iter()
                        .filter(|c| matches!(c.checked_by, Checker::Command { .. }))
                        .map(|c| (c, fits.seen.clone()))
                        .filter(|check| !merging.not_run.contains(check))
                        .collect();
                    merging.not_run.retain(|(_, of)| *of == fits.seen);
                    for check in &commands {
                        if merging.checks.contains(check) {
                            continue;
                        }
                        let (condition, seen) = check.clone();
                        step.todo.push(Do::Check {
                            attempt: id.clone(),
                            condition,
                            seen,
                        });
                    }
                    merging.checks = commands;
                }
                Err(CrewError::KeepsChanging(_)) => merging.look = Look::Now,
                Err(e) if by_the_disk(&e) => {
                    merging.look = Look::Again;
                    if look != Look::Again {
                        step.problems.push(e);
                    }
                }
                Err(e) => step.problems.push(e),
            }
        }
        Ok(())
    }

    /// Gives out every task that can start.
    fn start(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        let ready = crew.ready(project, &self.run, now)?;
        // One that a limit holds back says that the next would be held back too, and
        // a program that waits only takes up memory.
        if self.late(crew, now)? || self.hands.values().any(|h| h.held) {
            return Ok(());
        }
        let run = crew.run(&self.run)?;
        // A program that is still ending still takes up memory.
        let programs = (run.limits.at_once as usize).saturating_sub(self.hands.len());
        let mut free = (ready.free as usize).min(programs);
        self.short.retain(|task| ready.tasks.contains(task));
        for task in ready.tasks {
            if free == 0 {
                break;
            }
            match self.has_room(project, crew, &task, now) {
                Ok(true) => {}
                // A smaller one behind it may still fit.
                Ok(false) => continue,
                Err(e) => {
                    step.problems.push(e);
                    continue;
                }
            }
            match self.give(project, crew, &task, now) {
                Ok(open) => {
                    free -= 1;
                    self.short.remove(&task);
                    step.todo.push(open);
                }
                // Something changed since it was looked at. The next step sees it.
                Err(CrewError::NotNow(_) | CrewError::ModelWaits(_)) => {}
                Err(e) => step.problems.push(e),
            }
        }
        Ok(())
    }

    /// Whether the computer has the memory for one more agent, for this task. If not,
    /// the user is told once.
    fn has_room(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        task: &TaskId,
        now: jiff::Timestamp,
    ) -> Result<bool, CrewError> {
        let Some(free) = self.free else {
            return Ok(true);
        };
        let Ok(model) = crew.pick(project, task, now) else {
            // Whoever gives it out says what is wrong.
            return Ok(true);
        };
        // What has just started still grows, and one that waits for the user's yes has
        // not even begun to.
        let growing: u64 = self
            .hands
            .values()
            .filter(|h| {
                h.phase == Phase::Opening || now.as_second() - h.began.as_second() < room::GROWS
            })
            .map(|h| h.takes)
            .sum();
        // The first one starts also where little is left, or a small computer could do
        // nothing at all.
        let kept = if self.hands.is_empty() { 0 } else { room::KEPT };
        let takes = room::takes(&model.provider);
        let left = free.saturating_sub(growing);
        if left >= takes + kept {
            return Ok(true);
        }
        if !self.short.contains(task) {
            let others = if growing == 0 {
                String::new()
            } else {
                format!(
                    ", of which agents that have just started will take about {}",
                    in_mb(growing)
                )
            };
            let own = if kept == 0 {
                String::new()
            } else {
                format!(" openform keeps {} for its own work.", in_mb(kept))
            };
            let why = format!(
                "It waits for memory. An agent of {} takes about {}, and this computer has {} free{others}.{own} It starts by itself when there is enough. Closing other programs helps.",
                model.provider,
                in_mb(takes),
                in_mb(free),
            );
            crew.waits(project, &self.run, task, &why, now)?;
            self.short.insert(task.clone());
        }
        Ok(false)
    }

    /// Whether the time of the run is up.
    fn late(&self, crew: &Crew, now: jiff::Timestamp) -> Result<bool, CrewError> {
        let run = crew.run(&self.run)?;
        let minutes = (now.as_second() - run.started_at.as_second()) / 60;
        Ok(run.budget.minutes.is_some_and(|m| minutes >= i64::from(m)))
    }

    fn give(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        task: &TaskId,
        now: jiff::Timestamp,
    ) -> Result<Do, CrewError> {
        let model = crew.pick(project, task, now)?;
        let wanted = crew.task(project, task)?;
        let plans = propose::plans(&wanted);
        let discipline = wanted.discipline;
        // An agent has to have one. The lead's is the widest.
        let discipline = discipline.unwrap_or(Discipline::Lead);
        let agent = self.seat(project, crew, discipline, &model, now)?;
        let begun = crew.begin(project, &self.run, task, &agent, &model, Asker::User, now)?;
        let first = match &begun.handover {
            Some(text) if plans => {
                let before = crew.proposed_before(&begun.attempt.id)?;
                format!(
                    "{text}\n{}",
                    propose::how(project.project(), before.as_deref())
                )
            }
            Some(text) => format!("{text}\n{HOW_TO_WORK}"),
            None => crew.brief(project, task)?,
        };
        let hand = Hand {
            task: task.clone(),
            phase: Phase::Opening,
            first,
            prompt: None,
            refused: 0,
            held: false,
            told: false,
            began: now,
            takes: room::takes(&model.provider),
        };
        self.hands.insert(begun.attempt.id.clone(), hand);
        Ok(Do::Open {
            attempt: begun.attempt.id,
            agent,
            model,
            folder: begun.folder,
        })
    }

    /// An agent of this discipline and model that is free, or a new one.
    fn seat(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        discipline: Discipline,
        model: &Model,
        now: jiff::Timestamp,
    ) -> Result<AgentId, CrewError> {
        let mut busy = BTreeSet::new();
        for id in self.hands.keys() {
            busy.insert(crew.attempt(id)?.attempt.agent_id);
        }
        let same = |seat: &Seat| seat.discipline == discipline;
        if let Some((id, _)) = self
            .seats
            .iter()
            .find(|(id, s)| same(s) && s.model == *model && !busy.contains(*id))
        {
            return Ok(id.clone());
        }
        let number = self.seats.values().filter(|s| same(s)).count() + 1;
        let name = if number == 1 {
            word(discipline).to_owned()
        } else {
            format!("{} {number}", word(discipline))
        };
        let id = AgentId::new();
        let joined = Body::AgentJoined(AgentJoined {
            name,
            discipline,
            tier: Tier::Discipline,
            reports_to: None,
            provider: model.provider.clone(),
            model: model.name.clone(),
        });
        crew.report(project, &self.run, &id, joined, now)?;
        let seat = Seat {
            discipline,
            model: model.clone(),
        };
        self.seats.insert(id.clone(), seat);
        Ok(id)
    }

    /// Ends the run when it was stopped, or when every task is done or dropped. A
    /// run with a task that the user has to decide about stays open.
    fn finish(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        if !self.hands.is_empty() || self.commands > 0 {
            return Ok(());
        }
        let run = crew.run(&self.run)?;
        let over = match run.state {
            RunState::Stopping => true,
            RunState::Going => {
                self.merging.is_empty()
                    && project
                        .project()
                        .tasks
                        .iter()
                        .filter(|t| run.does(&t.id))
                        .all(|t| matches!(t.state, TaskState::Accepted | TaskState::Cancelled))
            }
            RunState::Paused | RunState::Ended => false,
        };
        if over {
            crew.end_run(project, &self.run, now)?;
        }
        Ok(())
    }
}

/// Each condition with its command, because that can be all that is different.
fn in_a_line(conditions: &[PassCondition]) -> String {
    if conditions.is_empty() {
        return "nothing.".into();
    }
    let each = conditions.iter().map(|c| match &c.checked_by {
        Checker::Command { program, arguments } => {
            let command: Vec<_> = std::iter::once(program).chain(arguments).cloned().collect();
            format!(
                "\u{201C}{}\u{201D}, checked by {}",
                c.text,
                command.join(" ")
            )
        }
        Checker::Reviewer => format!("\u{201C}{}\u{201D}, checked by a reviewer", c.text),
        Checker::User => format!("\u{201C}{}\u{201D}, judged by you", c.text),
    });
    format!("{}.", each.collect::<Vec<_>>().join("; "))
}

const DROPPED: &str = "You dropped this task.";

fn dropped() -> After {
    After::Cut(Cut::Stopped, DROPPED.into())
}

const fn word(discipline: Discipline) -> &'static str {
    match discipline {
        Discipline::Lead => "Lead",
        Discipline::Mechanical => "Mechanical",
        Discipline::Electronics => "Electronics",
        Discipline::Firmware => "Firmware",
        Discipline::Software => "Software",
        Discipline::Brand => "Brand",
        Discipline::Packaging => "Packaging",
        Discipline::Tester => "Tester",
    }
}

/// Whether the same can work a moment later, with nobody doing anything about it.
const fn by_the_disk(e: &CrewError) -> bool {
    matches!(
        e,
        CrewError::Notes(_) | CrewError::History(_) | CrewError::Disk { .. }
    )
}

/// Whether whoever made the work can put this right.
const fn by_the_agent(e: &CrewError) -> bool {
    match e {
        CrewError::NotForAgents(_) | CrewError::Link(_) | CrewError::Proposal(_) => true,
        CrewError::Project(e) => matches!(
            e,
            ProjectError::NotAProject(_)
                | ProjectError::Damaged { .. }
                | ProjectError::UnknownField { .. }
                | ProjectError::Link(_)
                | ProjectError::Newer { .. }
                | ProjectError::Invalid(_)
                | ProjectError::NotForAgents(_)
        ),
        _ => false,
    }
}

pub(crate) const HOW_TO_WORK: &str = r#"
## How to work

- openform is an app for designing a physical product together with its software. The user sees the files of this folder as tabs: requirements, parts, wiring, a 3D model and others.
- openform may give you tools of its own, listed as \"openform\". If you have them, read the skill \"records\" before you write a record and \"shapes\" before part code, run \"check\" before you end your turn, and test what you changed with \"wiring\", \"shape\", \"fit\" or \"run\".
- Never make up a figure or a test result. What you do not know is unknown, with the reason.
- Work only in this folder. It is your own copy of the project, and other agents have theirs.
- The product is in openform.json, brief.md and one .json file for each part, wire, joint and so on. Keep their form and their ids.
- When you are not sure of a measure, a rating or how something is done, look it up: in the maker's datasheet, in a library's own documentation, or in how others have done it. If you cannot, say what you assumed. Never write a guess down as a fact.
- Do not commit, and do not change the task itself. openform takes what is in the folder when you end your turn.
- End your turn only when the task is done. If you cannot do it, say why.
- A result is a file that you made for the user to see or use, such as a shape, a drawing or a report. Put a copy of it at artifacts/files/ under its SHA-256 as the name, in small letters and without an ending, and write artifacts/lid-shape.json, with a name that fits:

{ "id": "lid-shape", "name": "Lid", "kind": "shape", "latest": { "version": 1, "made_at": "2026-01-01T00:00:00Z", "made_by": { "who": "user" }, "sources": [], "files": [{ "path": "out/lid.stl", "bytes": 1234, "sha256": "its SHA-256" }] } }

  path is where the user finds it, so put nothing there yourself. kind is one of shape, sketch, firmware, parts_list, mass, motion, test_report, image, cost, packaging, document or other. openform fills in who made it and when. For a newer version of a result that exists, count version up by one and add "follows": "before" to latest.
"#;

impl Crew {
    /// What an agent is told of a task that nobody has begun.
    pub fn brief(&self, project: &ProjectStore, task: &TaskId) -> Result<String, CrewError> {
        let task = self.task(project, task)?;
        let product = project.project();
        let mut text = format!(
            "You are one of several agents who work on a product together. This task is yours.\n\n# {}\n",
            task.title
        );
        if !task.detail.trim().is_empty() {
            text += &format!("\n{}\n", task.detail.trim());
        }
        let mut part = |title: &str, lines: Vec<&str>| {
            if !lines.is_empty() {
                text += &format!("\n## {title}\n\n");
                for line in lines {
                    text += &format!("- {}\n", line.trim().replace('\n', "\n  "));
                }
            }
        };
        let conditions = task.done_when.iter().map(|c| c.text.as_str()).collect();
        part("Done when", conditions);
        let wanted = product.requirements.iter();
        let wanted = wanted.filter(|r| task.requirements.contains(&r.id));
        part("Requirements", wanted.map(|r| r.text.as_str()).collect());
        let mut handed = Vec::new();
        for id in &task.waits_for {
            let rows = self
                .book
                .read(|page| page.attempts_at(&product.manifest.id, id))?;
            let last = rows
                .iter()
                .find_map(|row| Some(format!("{}: {}", row.title, row.said.last()?)));
            handed.extend(last);
        }
        part(
            "What the agents before you said",
            handed.iter().map(String::as_str).collect(),
        );
        if propose::plans(&task) {
            text += &propose::how(product, None);
        } else {
            text += HOW_TO_WORK;
        }
        Ok(text)
    }
}
