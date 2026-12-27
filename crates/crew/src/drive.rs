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
    Prompt { attempt: AttemptId, text: String },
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
    /// The prompt certainly did not leave.
    NotSent(String),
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
    Turn(Turn),
    /// The program has really ended, and why, in words for the user.
    Ended(String),
    Log(String),
    Checked {
        condition: PassCondition,
        seen: String,
        passed: bool,
        evidence: String,
    },
    /// The user settled something about this work: a conflict, a condition that only a
    /// person can judge, a file that other programs obey, or one that was left out.
    Settled,
}

/// How a prompt went.
#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub outcome: TurnOutcome,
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
    Refused(Refusal),
    MoveOn,
}

#[derive(Debug, Clone, PartialEq)]
enum Phase {
    Opening,
    /// The text waits until a prompt may leave again.
    Ready(String),
    Asked,
    Ending(After),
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
}

#[derive(Debug, PartialEq)]
enum Merging {
    /// Look at it in this step.
    Try,
    /// These commands run, each on exactly this. The user, or a check, has the next
    /// word.
    Waits(Vec<(PassCondition, String)>),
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
}

impl Drive {
    /// Takes a run over. Work that was handed in earlier and never merged, as before
    /// a crash, is looked at as well.
    pub fn new(crew: &Crew, run: RunId, most: Most) -> Result<Self, CrewError> {
        let merging = crew
            .attempts()?
            .into_iter()
            .filter(|r| r.attempt.state == AttemptState::Submitted && r.attempt.helps.is_none())
            .map(|r| (r.attempt.id, Merging::Try))
            .collect();
        Ok(Self {
            run,
            most,
            seats: BTreeMap::new(),
            hands: BTreeMap::new(),
            merging,
            failed_starts: BTreeMap::new(),
        })
    }

    /// Whether an agent's program may still run. Until this is empty, openform must
    /// not say that the run is over.
    pub fn at_work(&self) -> impl Iterator<Item = &AttemptId> {
        self.hands.keys()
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
            News::Settled => {
                // Checks that still run have their say first.
                if let Some(merging) = self.merging.get_mut(id)
                    && *merging == Merging::Waits(vec![])
                {
                    *merging = Merging::Try;
                }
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
                }
            }
            News::NotSent(why) => {
                if let Some(prompt) = hand.prompt.take() {
                    crew.never_left(&prompt)?;
                }
                let after = After::Cut(Cut::Interrupted, why.clone());
                self.end(id, after, why, step);
            }
            News::Heard(doing) => crew.heard(id, doing, now),
            News::Uses { provider, name } => {
                if let Err(e) = crew.answered_by(project, id, &provider, name.as_deref()) {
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
            News::Turn(turn) => self.turn_over(project, crew, id, turn, day, now, step)?,
            News::Log(log) => {
                if let Some(refusal) = crew.limit_behind(project, id, &log, now)? {
                    let why = refusal.said.clone();
                    self.end(id, After::Refused(refusal), why, step);
                }
            }
            News::Ended(why) => self.ended(project, crew, id, why, now)?,
            News::Checked { .. } | News::Settled => {}
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn turn_over(
        &mut self,
        project: &mut ProjectStore,
        crew: &Crew,
        id: &AttemptId,
        turn: Turn,
        day: Option<&Day>,
        now: jiff::Timestamp,
        step: &mut Step,
    ) -> Result<(), CrewError> {
        let Some(hand) = self.hands.get_mut(id) else {
            return Ok(());
        };
        // Its cost counts, however it ended. The second word on a turn is the last.
        let Some(prompt) = hand.prompt.take() else {
            return Ok(());
        };
        let reached = crew.after_prompt(project, &prompt, turn.cost, turn.tokens, day, now)?;
        if hand.phase != Phase::Asked {
            return Ok(());
        }
        if let Some(refusal) = turn.refusal {
            let why = refusal.said.clone();
            self.end(id, After::Refused(refusal), why, step);
            return Ok(());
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
            return Ok(());
        }
        match crew.hand_in(project, id, now) {
            Ok(_) => {
                self.end(id, After::Nothing, "Its work is handed in.".into(), step);
            }
            Err(CrewError::LeaseOver) => {
                self.end(
                    id,
                    After::Nothing,
                    "It no longer holds its task.".into(),
                    step,
                );
            }
            // The work breaks a rule, and whoever made it can put that right.
            Err(e) if by_the_agent(&e) => {
                hand.refused += 1;
                let last = hand.refused >= TRIES || reached.is_some();
                if last {
                    let why = format!("Its work could not be taken in. {e}");
                    self.end(id, After::Cut(Cut::Failed, why.clone()), why, step);
                } else {
                    hand.phase = Phase::Ready(format!(
                        "openform could not take your work in, and nothing of it was used: {e}\n\nPut that right in your folder, and then end your turn again."
                    ));
                }
            }
            // The run is stopping. The next step ends the agent.
            Err(CrewError::NotNow(_)) => {}
            Err(e) => {
                let why = e.to_string();
                self.end(id, After::Cut(Cut::Interrupted, why.clone()), why, step);
                step.problems.push(e);
            }
        }
        Ok(())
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
        let Some(hand) = self.hands.remove(id) else {
            return Ok(());
        };
        let after = match hand.phase {
            Phase::Ending(after) => after,
            Phase::Opening => {
                let failed = self.failed_starts.entry(hand.task).or_default();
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
            Phase::Ready(_) | Phase::Asked => After::Cut(Cut::Interrupted, why),
        };
        match after {
            After::Nothing => {
                if crew.attempt(id)?.attempt.state == AttemptState::Submitted {
                    self.merging.insert(id.clone(), Merging::Try);
                }
                Ok(())
            }
            After::Cut(cut, why) => crew.cut(project, id, cut, &why, now),
            After::Refused(refusal) => crew.refused(project, id, refusal, now).map(drop),
            After::MoveOn => match crew.move_on(project, id, now) {
                // The model takes work again. The next step gives the task out anew.
                Err(CrewError::NotNow(why)) => crew.cut(project, id, Cut::Interrupted, &why, now),
                other => other.map(drop),
            },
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
        let Some(Merging::Waits(running)) = self.merging.get_mut(id) else {
            return Ok(());
        };
        let before = running.len();
        running.retain(|(c, of)| c != condition || of != seen);
        if running.len() == before {
            return Ok(());
        }
        let all = running.is_empty();
        let by = ChangedBy::Openform;
        match crew.checked(project, id, condition, seen, passed, &by, evidence, now) {
            // Something was put right meanwhile, so it is all looked at again.
            Err(CrewError::NotNow(_)) => {
                self.merging.insert(id.clone(), Merging::Try);
                return Ok(());
            }
            other => other?,
        }
        if passed {
            if all {
                self.merging.insert(id.clone(), Merging::Try);
            }
            return Ok(());
        }
        // The other checks of this work no longer matter.
        self.merging.remove(id);
        let task = crew.attempt(id)?.attempt.task_id;
        let returned = crew
            .attempts()?
            .iter()
            .filter(|r| r.attempt.run_id == self.run && r.attempt.task_id == task)
            .filter(|r| r.attempt.state == AttemptState::Rejected)
            .count() as u32;
        let why = format!("A check failed: {}. {evidence}", condition.text);
        // What a merge that was stopped had put into the project is told by the crew.
        crew.send_back(project, id, &why, returned + 1 < TRIES, now)
            .map(drop)
    }

    // What follows -----------------------------------------------------------

    /// Asks for the end of an agent's program, once.
    fn end(&mut self, id: &AttemptId, after: After, why: String, step: &mut Step) {
        let Some(hand) = self.hands.get_mut(id) else {
            return;
        };
        if matches!(hand.phase, Phase::Ending(_)) {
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
        for result in [
            self.stop_all(crew, step),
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
                    hand.prompt = Some(allowed.prompt);
                    hand.held = false;
                    step.todo.push(Do::Prompt { attempt: id, text });
                }
                Err(CrewError::ModelWaits(why)) => self.end(&id, After::MoveOn, why, step),
                Err(e @ CrewError::NotApproved(_)) => {
                    self.end(&id, After::MoveOn, e.to_string(), step);
                }
                Err(CrewError::LeaseOver) => {
                    let why = CrewError::LeaseOver.to_string();
                    self.end(&id, After::Nothing, why, step);
                }
                // Its own limit stops nobody else.
                Err(CrewError::OverBudget(what)) if what.ends_with("this task") => {
                    let why = CrewError::OverBudget(what).to_string();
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
        let ready: Vec<AttemptId> = self
            .merging
            .iter()
            .filter(|(_, merging)| **merging == Merging::Try)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ready {
            // Until it comes out, or the user does something, it is not tried again.
            self.merging.insert(id.clone(), Merging::Waits(vec![]));
            match crew.merge(project, &id, now) {
                Ok(Outcome::Merged) => {
                    self.merging.remove(&id);
                }
                Ok(Outcome::NotYet(Prepared::Conflicts(_))) => {}
                // Some of it can wait for the user's own yes. They see that when they
                // look at the work, and the checks need not wait for it.
                Ok(Outcome::NotYet(Prepared::Fits(fits))) => {
                    let commands: Vec<(PassCondition, String)> = fits
                        .unmet
                        .into_iter()
                        .filter(|c| matches!(c.checked_by, Checker::Command { .. }))
                        .map(|c| (c, fits.seen.clone()))
                        .collect();
                    for (condition, seen) in &commands {
                        step.todo.push(Do::Check {
                            attempt: id.clone(),
                            condition: condition.clone(),
                            seen: seen.clone(),
                        });
                    }
                    self.merging.insert(id, Merging::Waits(commands));
                }
                Err(CrewError::KeepsChanging(_)) => {
                    self.merging.insert(id, Merging::Try);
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
        let free = (ready.free as usize).min(programs);
        for task in ready.tasks.into_iter().take(free) {
            match self.give(project, crew, &task, now) {
                Ok(open) => step.todo.push(open),
                // Something changed since it was looked at. The next step sees it.
                Err(CrewError::NotNow(_) | CrewError::ModelWaits(_)) => {}
                Err(e) => step.problems.push(e),
            }
        }
        Ok(())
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
        let discipline = crew.task(project, task)?.discipline;
        // An agent has to have one. The lead's is the widest.
        let discipline = discipline.unwrap_or(Discipline::Lead);
        let agent = self.seat(project, crew, discipline, &model, now)?;
        let begun = crew.begin(project, &self.run, task, &agent, &model, Asker::User, now)?;
        let first = match &begun.handover {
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
        if !self.hands.is_empty() {
            return Ok(());
        }
        let over = match crew.run(&self.run)?.state {
            RunState::Stopping => true,
            RunState::Going => {
                self.merging.is_empty()
                    && project
                        .project()
                        .tasks
                        .iter()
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

/// Whether whoever made the work can put this right.
const fn by_the_agent(e: &CrewError) -> bool {
    match e {
        CrewError::NotForAgents(_) | CrewError::Link(_) => true,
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

const HOW_TO_WORK: &str = "
## How to work

- Work only in this folder. It is your own copy of the project, and other agents have theirs.
- The product is in openform.json, brief.md and one .json file for each part, wire, joint and so on. Keep their form and their ids.
- Do not commit, and do not change the task itself. openform takes what is in the folder when you end your turn.
- End your turn only when the task is done. If you cannot do it, say why.
";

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
        text += HOW_TO_WORK;
        Ok(text)
    }
}
