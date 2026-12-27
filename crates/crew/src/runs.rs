//! The runs of every open project, as the screen asks for them: start, pause, resume,
//! stop, and how it stands.
//!
//! What the user did not choose is refused with words, before anything begins. A run
//! that could never send a prompt would only stand there.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Source};
use openform_contracts::id::{ProjectId, RunId};
use openform_contracts::kinds::{Asker, ChangedBy};
use openform_contracts::project::PassCondition;
use openform_contracts::run::{self, NewRun, Paid, RunNow, RunState, WorkModel};
use openform_core::ProjectStore;

use crate::budget::Day;
use crate::crew::{Crew, Events, Plan, Recovered};
use crate::error::CrewError;
use crate::models::{Approved, Model, Most, Rate, Rule};
use crate::runner::{Around, Command, Programs, Runner};
use crate::{Limits, room};

/// More agents than this at once is taken for a slip of the finger.
const AT_ONCE: u32 = 20;

/// openform, as far as the crews need it. No call may come back into [`Runs`].
pub trait Openform: Send + Sync + 'static {
    /// Lets this change an open project. False when it is not open, and then `act` was
    /// not called.
    fn project(&self, id: &ProjectId, act: &mut dyn FnMut(&mut ProjectStore)) -> bool;

    /// The history of an open project. Nothing may happen that it cannot record.
    fn history(&self, id: &ProjectId) -> Result<Arc<dyn Events>, CommandError>;

    /// See [`Around::command`]. The context names the project.
    fn command(
        &self,
        condition: &PassCondition,
        folder: &std::path::Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError>;

    /// Shows this to the user, beside the project's crew.
    fn problem(&self, id: &ProjectId, problem: CrewError);

    /// What the user allows for a day, over every project.
    fn day(&self) -> Option<Day> {
        None
    }

    /// See [`crate::Drive::memory_free`].
    fn memory_free(&self) -> Option<u64> {
        room::memory_free()
    }
}

/// Holds the crew of each open project, and its run.
pub struct Runs {
    /// openform's own folder on this computer.
    data: PathBuf,
    source: Source,
    openform: Arc<dyn Openform>,
    programs: Arc<dyn Programs>,
    open: Mutex<HashMap<ProjectId, Open>>,
}

struct Open {
    crew: Arc<Crew>,
    run: Option<(RunId, Runner)>,
}

impl Runs {
    pub fn new(
        data: PathBuf,
        source: Source,
        openform: Arc<dyn Openform>,
        programs: Arc<dyn Programs>,
    ) -> Self {
        Self {
            data,
            source,
            openform,
            programs,
            open: Mutex::default(),
        }
    }

    /// Call it when a project was opened for writing. It puts right what a crash left,
    /// and says what the user should know of that. A project that is only looked at
    /// has no crew.
    pub fn opened(&self, id: &ProjectId) -> Result<Recovered, CommandError> {
        let mut open = self.hold();
        if open.contains_key(id) {
            return Ok(Recovered::default());
        }
        let (crew, recovered) = self.crew(id)?;
        let crew = Arc::new(crew);
        open.insert(id.clone(), Open { crew, run: None });
        Ok(recovered)
    }

    /// Ends every agent of this project, and returns when their programs are gone. Call
    /// it before the project closes, and without holding it.
    pub fn close(&self, id: &ProjectId) {
        let closed = self.hold().remove(id);
        // Its runner still needs the project, and other projects need not wait.
        drop(closed);
    }

    /// The same for all of them, when openform closes.
    pub fn close_all(&self) {
        let all = std::mem::take(&mut *self.hold());
        // At once, because each can take some seconds.
        std::thread::scope(|scope| {
            for (_, one) in all {
                scope.spawn(move || drop(one));
            }
        });
    }

    pub fn start(&self, id: &ProjectId, new: NewRun) -> Result<RunNow, CommandError> {
        let (approved, rates) = asked(&new)?;
        let mut open = self.hold();
        let one = open.get_mut(id).ok_or_else(no_crew)?;
        if let Some(now) = one.now()?
            && now.state != RunState::Ended
        {
            return Err(refused(
                ErrorCode::AlreadyExists,
                "A run is already going in this project.",
                "Stop it first, or let it finish.",
            ));
        }
        let limits = Limits {
            at_once: new.at_once.unwrap_or(Limits::default().at_once),
            ..Limits::default()
        };
        let plan = Plan {
            name: new.name,
            by: Asker::User,
            budget: new.budget,
            limits,
            without_cap: new.without_cap,
            allowed: new.allowed,
        };
        let crew = one.crew.clone();
        let run = self.with(id, |project| {
            crew.approve(project, &approved, &ChangedBy::User)?;
            for (model, rate) in &rates {
                crew.set_rate(model, rate.as_ref(), &ChangedBy::User)?;
            }
            crew.start_run(project, plan, jiff::Timestamp::now())
        })?;
        if let Err(e) = self.carry_out(id, one, &run) {
            // Otherwise it would stand in the way of the next one.
            crew.stop(&run)?;
            self.with(id, |project| {
                crew.end_run(project, &run, jiff::Timestamp::now())
            })?;
            return Err(e);
        }
        one.now()?.ok_or_else(no_run)
    }

    pub fn pause(&self, id: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        self.change(id, run, |crew| crew.pause(run))
    }

    pub fn resume(&self, id: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        self.change(id, run, |crew| crew.resume(run))
    }

    pub fn stop(&self, id: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        self.change(id, run, |crew| crew.stop(run).map(drop))
    }

    /// The run that goes on, if there is one.
    pub fn read(&self, id: &ProjectId) -> Result<Option<RunNow>, CommandError> {
        let mut open = self.hold();
        // A project that is only looked at has no run either.
        let Some(one) = open.get_mut(id) else {
            return Ok(None);
        };
        let now = one.now()?;
        Ok(now.filter(|now| now.state != RunState::Ended))
    }

    fn change(
        &self,
        id: &ProjectId,
        run: &RunId,
        act: impl FnOnce(&Crew) -> Result<(), CrewError>,
    ) -> Result<RunNow, CommandError> {
        let mut open = self.hold();
        let one = open.get_mut(id).ok_or_else(no_crew)?;
        match &one.run {
            Some((now, _)) if now == run => {}
            _ => return Err(no_run()),
        }
        act(&one.crew)?;
        let ended = one.now()?.is_none_or(|now| now.state == RunState::Ended);
        match &one.run {
            // Nobody would carry it out, or end it.
            Some((_, runner)) if runner.is_over() && !ended => self.carry_out(id, one, run)?,
            Some((_, runner)) => runner.changed(),
            None => {}
        }
        one.now()?.ok_or_else(no_run)
    }

    fn carry_out(&self, id: &ProjectId, one: &mut Open, run: &RunId) -> Result<(), CommandError> {
        let around = Arc::new(Beside {
            id: id.clone(),
            openform: self.openform.clone(),
        });
        let runner = Runner::start(
            one.crew.clone(),
            run.clone(),
            // No program says beforehand how many tokens a prompt can take.
            Most::default(),
            self.programs.clone(),
            around,
        )?;
        one.run = Some((run.clone(), runner));
        Ok(())
    }

    fn crew(&self, id: &ProjectId) -> Result<(Crew, Recovered), CommandError> {
        let history = self.openform.history(id)?;
        let mut history = Some(history);
        self.with(id, |project| {
            let now = jiff::Timestamp::now();
            let history = history.take().ok_or(CrewError::Unknown("history"))?;
            Crew::open(&self.data, project, self.source, history, now)
        })
    }

    fn with<T>(
        &self,
        id: &ProjectId,
        act: impl FnOnce(&mut ProjectStore) -> Result<T, CrewError>,
    ) -> Result<T, CommandError> {
        let (mut act, mut result) = (Some(act), None);
        self.openform.project(id, &mut |project| {
            if let Some(act) = act.take() {
                result = Some(act(project));
            }
        });
        Ok(result.ok_or_else(no_crew)??)
    }

    fn hold(&self) -> MutexGuard<'_, HashMap<ProjectId, Open>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Open {
    fn now(&self) -> Result<Option<RunNow>, CommandError> {
        let Some((run, _)) = &self.run else {
            return Ok(None);
        };
        let row = self.crew.run(run)?;
        let used = self.crew.used(run)?;
        Ok(Some(RunNow {
            run_id: run.clone(),
            state: row.state,
            budget: row.budget,
            used: run::Used {
                money: used.money,
                tokens: used.tokens,
                prompts: used.prompts,
                cost_unknown: used.cost_unknown,
            },
        }))
    }
}

/// openform, beside the run of one project.
struct Beside {
    id: ProjectId,
    openform: Arc<dyn Openform>,
}

impl Around for Beside {
    fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        self.openform.project(&self.id, act)
    }

    fn command(
        &self,
        condition: &PassCondition,
        folder: &std::path::Path,
        context: Context,
    ) -> Result<Arc<dyn Command>, CommandError> {
        self.openform.command(condition, folder, context)
    }

    fn problem(&self, problem: CrewError) {
        self.openform.problem(&self.id, problem);
    }

    fn day(&self) -> Option<Day> {
        self.openform.day()
    }

    fn memory_free(&self) -> Option<u64> {
        self.openform.memory_free()
    }
}

/// What a key may cost for each prompt, for every model that the user named.
type Rates = Vec<(Model, Option<Rate>)>;

/// Reads what the user agreed to, and refuses what could never work or was not chosen.
fn asked(new: &NewRun) -> Result<(Approved, Rates), CommandError> {
    let invalid = |message: &str, next: &str| Err(refused(ErrorCode::Invalid, message, next));
    if new.models.iter().all(|rule| rule.models.is_empty()) {
        return invalid(
            "No agent may do any of the work.",
            "Choose at least one agent for this run.",
        );
    }
    let at_once = new.at_once.unwrap_or(1);
    if at_once == 0 || at_once > AT_ONCE {
        return invalid(
            &format!("{at_once} agents cannot work at once."),
            &format!("Choose a number from 1 to {AT_ONCE}."),
        );
    }
    if new.budget.tokens.is_some() {
        return invalid(
            "openform cannot keep to a limit on tokens yet, because no agent says beforehand how many it will use.",
            "Set a limit on prompts, minutes or money instead.",
        );
    }
    let mut rates = Rates::new();
    let mut rules = Vec::new();
    for rule in &new.models {
        if rules.iter().any(|r: &Rule| r.work == rule.discipline) {
            return invalid(
                "The same kind of work is there twice, with different agents.",
                "Name the agents for each kind of work once.",
            );
        }
        let mut models = Vec::new();
        for one in &rule.models {
            let model = Model {
                provider: one.provider.clone(),
                name: one.model.clone(),
                paid: one.paid,
            };
            let rate = rate(one, &model, new)?;
            match rates.iter().find(|(known, _)| *known == model) {
                Some((_, known)) if *known != rate => {
                    return invalid(
                        &format!("{model} has two different prices."),
                        "Give it the same one everywhere.",
                    );
                }
                Some(_) => {}
                None if model.paid == Paid::Key => rates.push((model.clone(), rate)),
                None => {}
            }
            if !models.contains(&model) {
                models.push(model);
            }
        }
        rules.push(Rule {
            work: rule.discipline,
            models,
        });
    }
    if !rates.is_empty() && new.budget.money.is_none() && !new.without_cap {
        return invalid(
            "An agent with a paid key needs a limit on money.",
            "Set a limit, or agree to go on without one.",
        );
    }
    Ok((Approved(rules), rates))
}

fn rate(one: &WorkModel, model: &Model, new: &NewRun) -> Result<Option<Rate>, CommandError> {
    let Some(at_most) = one.most_per_prompt.clone() else {
        if one.paid == Paid::Key && new.budget.money.is_some() {
            return Err(refused(
                ErrorCode::Invalid,
                &format!(
                    "Nobody knows what one prompt to {model} can cost, so a limit on money cannot be kept."
                ),
                "Say what one prompt may cost at the most.",
            ));
        }
        return Ok(None);
    };
    if one.paid == Paid::Plan {
        return Err(refused(
            ErrorCode::Invalid,
            &format!("{model} has no price for each prompt."),
            "Remove the price, or choose the paid key.",
        ));
    }
    let limit = new.budget.money.as_ref();
    if at_most.millionths == 0
        || limit
            .is_some_and(|m| m.currency != at_most.currency || m.millionths < at_most.millionths)
    {
        return Err(refused(
            ErrorCode::Invalid,
            &format!("With this price, no prompt to {model} fits into the limit."),
            "Use the same currency for both, a price above nothing, and a limit that holds at least one prompt.",
        ));
    }
    Ok(Some(Rate::Prompt { at_most }))
}

fn refused(code: ErrorCode, message: &str, next: &str) -> CommandError {
    CommandError {
        code,
        message: message.into(),
        next_step: next.into(),
        conflicts: vec![],
    }
}

fn no_crew() -> CommandError {
    refused(
        ErrorCode::NotFound,
        "This project is not open for changes, so agents cannot work on it.",
        "Open the project again. If another window has it, close that one first.",
    )
}

fn no_run() -> CommandError {
    refused(ErrorCode::NotFound, "This run is over.", "Start a new one.")
}
