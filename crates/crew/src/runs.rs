//! The runs of every open project, as the screen asks for them: start, pause, resume,
//! stop, and how it stands.
//!
//! What the user did not choose is refused with words, before anything begins. A run
//! that could never send a prompt would only stand there.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::{Duration, Instant};

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::{Context, Source};
use openform_contracts::id::{AttemptId, ProjectId, RunId, TaskId};
use openform_contracts::kinds::{Asker, ChangedBy};
use openform_contracts::project::{Notice, PassCondition};
use openform_contracts::record::RecordChange;
use openform_contracts::run::{
    self, NewRun, Paid, RunNow, RunState, TaskChoice, Work, WorkDecision, WorkModel,
};
use openform_core::history::Stream;
use openform_core::{Crews, ProjectStore};

use crate::budget::Day;
use crate::crew::{Crew, Events, Plan, Recovered};
use crate::error::CrewError;
use crate::models::{Approved, Model, Most, Rate, Rule};
use crate::runner::{Around, Command, Programs, Runner};
use crate::{Limits, room};

/// More agents than this at once is taken for a slip of the finger.
const AT_ONCE: u32 = 20;
/// Longer names of runs and models than this are a mistake.
const LONGEST_NAME: usize = 200;
/// How long openform waits at its end for a project where something else still happens.
const PATIENCE: Duration = Duration::from_secs(1);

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

    /// Shows these with the project, because they are about its files.
    fn notices(&self, id: &ProjectId, notices: Vec<Notice>);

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
    /// Only ever held for a moment, and never while anything waits. Closing openform and
    /// the other projects must not wait for one of them.
    all: Mutex<All>,
}

#[derive(Default)]
struct All {
    /// The projects that are open for changes.
    open: HashMap<ProjectId, Arc<Place>>,
    /// openform closes, so nothing begins any more.
    closed: bool,
}

/// One open project.
#[derive(Default)]
struct Place {
    /// Absent in a test without a core.
    history: Option<Arc<Stream>>,
    /// It closes, so nothing begins in it any more. Said before the lock is asked for,
    /// because whoever holds it may be waiting.
    closed: AtomicBool,
    /// One thing after the other happens in one project.
    inside: Mutex<Inside>,
}

#[derive(Default)]
struct Inside {
    /// Opened when there is something for it to do.
    crew: Option<Arc<Crew>>,
    run: Option<(RunId, Runner)>,
}

impl Place {
    fn hold(&self) -> MutexGuard<'_, Inside> {
        self.inside.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ask this after everything that can take long.
    fn still_open(&self) -> Result<(), CommandError> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(no_crew());
        }
        Ok(())
    }

    /// Ends every agent, and returns when their programs are gone. Without `patience`
    /// it waits for whatever else happens in the project first. Otherwise that may find
    /// out for itself later, and begins nothing then.
    fn end(&self, patience: Option<Duration>) {
        self.closed.store(true, Ordering::SeqCst);
        let begun = Instant::now();
        let mut inside = loop {
            match self.inside.try_lock() {
                Ok(inside) => break inside,
                Err(TryLockError::Poisoned(inside)) => break inside.into_inner(),
                Err(TryLockError::WouldBlock) if patience.is_some_and(|p| begun.elapsed() > p) => {
                    return;
                }
                Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(5)),
            }
        };
        let ended = std::mem::take(&mut *inside);
        drop(inside);
        drop(ended);
    }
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
            all: Mutex::default(),
        }
    }

    /// Call it when a project was opened for writing. It puts right what a crash left,
    /// and says what the user should know of that. A project that is only looked at
    /// has no crew.
    pub fn opened(&self, id: &ProjectId) -> Result<Recovered, CommandError> {
        let place = {
            let mut all = self.hold();
            if all.closed {
                return Err(no_crew());
            }
            all.open.entry(id.clone()).or_default().clone()
        };
        let opened = self.open(&place, &mut place.hold(), id);
        opened.map(|(_, recovered)| recovered)
    }

    #[cfg(test)]
    pub(crate) fn crew_of(&self, id: &ProjectId) -> Arc<Crew> {
        let place = self.place(id).unwrap();
        self.open(&place, &mut place.hold(), id).unwrap().0
    }

    fn open(
        &self,
        place: &Place,
        inside: &mut Inside,
        id: &ProjectId,
    ) -> Result<(Arc<Crew>, Recovered), CommandError> {
        place.still_open()?;
        if let Some(crew) = &inside.crew {
            return Ok((crew.clone(), Recovered::default()));
        }
        let (crew, recovered) = self.crew(id)?;
        self.openform.notices(id, crew.untold());
        let crew = Arc::new(crew);
        inside.crew = Some(crew.clone());
        Ok((crew, recovered))
    }

    /// Opens the crew of a project, and tells the user what a crash left.
    fn open_and_say(
        &self,
        place: &Place,
        inside: &mut Inside,
        id: &ProjectId,
    ) -> Result<Arc<Crew>, CommandError> {
        let (crew, found) = self.open(place, inside, id)?;
        for problem in found.problems {
            self.openform.problem(id, CrewError::NotNow(problem));
        }
        if !found.strays.is_empty() {
            let strays: Vec<_> = found
                .strays
                .iter()
                .map(|s| s.display().to_string())
                .collect();
            self.openform.problem(
                id,
                CrewError::NotNow(format!(
                    "openform found copies of the project that belong to no work it knows of, and left them alone: {}.",
                    strays.join(", ")
                )),
            );
        }
        Ok(crew)
    }

    /// Ends every agent of this project, and returns when their programs are gone. Call
    /// it before the project closes, and without holding it.
    pub fn close(&self, id: &ProjectId) {
        let closed = self.hold().open.remove(id);
        // Its runner still needs the project, and other projects need not wait.
        if let Some(place) = closed {
            place.end(None);
        }
    }

    /// The same for all of them, when openform closes. Nothing begins after this.
    pub fn close_all(&self) {
        let open = {
            let mut all = self.hold();
            all.closed = true;
            std::mem::take(&mut all.open)
        };
        end(open.into_values().collect(), Some(PATIENCE));
    }

    pub fn start(&self, id: &ProjectId, new: NewRun) -> Result<RunNow, CommandError> {
        let (approved, rates) = asked(&new, &*self.programs)?;
        let place = self.place(id)?;
        let mut inside = place.hold();
        let crew = self.open_and_say(&place, &mut inside, id)?;
        if let Some(now) = inside.now()?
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
            only: new.only,
        };
        let run = self.with(id, &crew, |project| {
            crew.approve(project, &approved, &ChangedBy::User)?;
            for (model, rate) in &rates {
                crew.set_rate(model, rate.as_ref(), &ChangedBy::User)?;
            }
            crew.start_run(project, plan, jiff::Timestamp::now())
        })?;
        // Whoever opens the project next puts an end to the run.
        place.still_open()?;
        if let Err(e) = self.carry_out(id, &crew, &mut inside, &run) {
            // Otherwise it would stand in the way of the next one.
            crew.stop(&run)?;
            self.with(id, &crew, |project| {
                crew.end_run(project, &run, jiff::Timestamp::now())
            })?;
            return Err(e);
        }
        inside.now()?.ok_or_else(no_run)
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
        // A project that is only looked at has no run either.
        let Ok(place) = self.place(id) else {
            return Ok(None);
        };
        let now = place.hold().now()?;
        Ok(now.filter(|now| now.state != RunState::Ended))
    }

    /// The work of one attempt, of this run or an earlier one.
    pub fn work(&self, id: &ProjectId, attempt: &AttemptId) -> Result<Work, CommandError> {
        let place = self.place(id)?;
        let crew = self.open_and_say(&place, &mut place.hold(), id)?;
        self.with(id, &crew, |project| {
            crew.work(project, attempt, jiff::Timestamp::now())
        })
    }

    pub fn decide_work(
        &self,
        id: &ProjectId,
        attempt: &AttemptId,
        decision: WorkDecision,
    ) -> Result<(), CommandError> {
        let place = self.place(id)?;
        let mut inside = place.hold();
        let crew = self.open_and_say(&place, &mut inside, id)?;
        let task = crew
            .attempt(attempt)
            .map_err(CommandError::from)?
            .attempt
            .task_id;
        let for_others = inside.goes_on()?.is_some() && !inside.does(&task)?;
        if decision == WorkDecision::CheckAgain && for_others {
            return Err(refused(
                ErrorCode::Invalid,
                "The run that goes on now is only for other tasks, such as planning. It does not check this work.",
                "Wait until it ends, and start work again. That checks this work first.",
            ));
        }
        if decision == WorkDecision::CheckAgain && inside.goes_on()?.is_none() {
            return Err(refused(
                ErrorCode::Invalid,
                "No run goes on, so nothing can be checked now.",
                "Start a run. It checks this work first.",
            ));
        }
        let now = jiff::Timestamp::now();
        let stays = self.with(id, &crew, |project| {
            crew.settle(project, attempt, decision, now)
        })?;
        if !stays.is_empty() {
            let why = format!(
                "This was changed after the merge, so it stays in your project: {}. Look at it yourself.",
                stays.join(", ")
            );
            self.openform.problem(id, CrewError::NotNow(why));
        }
        // Asked again, because the run can have ended just before the decision was written
        // down. Afterwards it sees the decision before it ends.
        match inside.goes_on()? {
            Some(runner) if inside.does(&task)? => {
                runner.settled(attempt.clone());
                runner.changed();
                Ok(())
            }
            _ => self.with(id, &crew, |project| {
                crew.merge_if_open(project, attempt, now)
            }),
        }
    }

    pub fn decide_task(
        &self,
        id: &ProjectId,
        task: &TaskId,
        choice: TaskChoice,
    ) -> Result<(), CommandError> {
        let place = self.place(id)?;
        let mut inside = place.hold();
        let crew = self.open_and_say(&place, &mut inside, id)?;
        self.with(id, &crew, |project| {
            crew.choose(project, task, choice, jiff::Timestamp::now())
        })?;
        if let Some((_, runner)) = &inside.run {
            runner.changed();
        }
        Ok(())
    }

    fn change(
        &self,
        id: &ProjectId,
        run: &RunId,
        act: impl FnOnce(&Crew) -> Result<(), CrewError>,
    ) -> Result<RunNow, CommandError> {
        let place = self.place(id)?;
        let mut inside = place.hold();
        place.still_open()?;
        let crew = inside.crew.clone().ok_or_else(no_run)?;
        match &inside.run {
            Some((now, _)) if now == run => {}
            _ => return Err(no_run()),
        }
        act(&crew)?;
        let ended = inside.now()?.is_none_or(|now| now.state == RunState::Ended);
        match &inside.run {
            // Nobody would carry it out, or end it.
            Some((_, runner)) if runner.is_over() && !ended => {
                self.carry_out(id, &crew, &mut inside, run)?;
            }
            Some((_, runner)) => runner.changed(),
            None => {}
        }
        inside.now()?.ok_or_else(no_run)
    }

    fn carry_out(
        &self,
        id: &ProjectId,
        crew: &Arc<Crew>,
        inside: &mut Inside,
        run: &RunId,
    ) -> Result<(), CommandError> {
        let around = Arc::new(Beside {
            id: id.clone(),
            crew: crew.clone(),
            openform: self.openform.clone(),
        });
        let runner = Runner::start(
            crew.clone(),
            run.clone(),
            // No program says beforehand how many tokens a prompt can take.
            Most::default(),
            self.programs.clone(),
            around,
        )?;
        inside.run = Some((run.clone(), runner));
        Ok(())
    }

    fn crew(&self, id: &ProjectId) -> Result<(Crew, Recovered), CommandError> {
        let mut history = Some(self.openform.history(id)?);
        within(&*self.openform, id, |project| {
            let now = jiff::Timestamp::now();
            let history = history.take().ok_or(CrewError::Unknown("history"))?;
            let (crew, recovered) = Crew::open(&self.data, project, self.source, history, now)?;
            crew.say_what_waits(project);
            Ok((crew, recovered))
        })
    }

    fn with<T>(
        &self,
        id: &ProjectId,
        crew: &Crew,
        act: impl FnOnce(&mut ProjectStore) -> Result<T, CrewError>,
    ) -> Result<T, CommandError> {
        within(&*self.openform, id, |project| {
            let result = act(project);
            crew.say_what_waits(project);
            result
        })
    }

    fn place(&self, id: &ProjectId) -> Result<Arc<Place>, CommandError> {
        self.hold().open.get(id).cloned().ok_or_else(no_crew)
    }

    fn hold(&self) -> MutexGuard<'_, All> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn within<T>(
    openform: &dyn Openform,
    id: &ProjectId,
    act: impl FnOnce(&mut ProjectStore) -> Result<T, CrewError>,
) -> Result<T, CommandError> {
    let (mut act, mut result) = (Some(act), None);
    openform.project(id, &mut |project| {
        if let Some(act) = act.take() {
            result = Some(act(project));
        }
    });
    Ok(result.ok_or_else(no_crew)??)
}

/// The core asks for the same as the tests here, in its own words.
impl Crews for Runs {
    fn now_open(&self, projects: Vec<(ProjectId, Arc<Stream>)>) {
        let now: HashMap<_, _> = projects.into_iter().collect();
        let gone: Vec<Arc<Place>> = {
            let mut all = self.hold();
            // A project that was closed and opened again has another history.
            let same = |id: &ProjectId, place: &Place| {
                let known = place.history.as_ref();
                now.get(id)
                    .is_some_and(|new| known.is_some_and(|known| Arc::ptr_eq(new, known)))
            };
            let gone = all.open.extract_if(|id, place| !same(id, place));
            gone.map(|(_, place)| place).collect()
        };
        // Nothing begins in these projects until their last work has ended.
        end(gone, None);
        for (id, history) in now {
            let place = {
                let mut all = self.hold();
                if all.closed {
                    return;
                }
                let new = || {
                    Arc::new(Place {
                        history: Some(history),
                        ..Place::default()
                    })
                };
                all.open.entry(id.clone()).or_insert_with(new).clone()
            };
            // Most projects never had a crew, and need nothing on the disk.
            if Crew::is_there(&self.data, &id)
                && let Err(e) = self.open_and_say(&place, &mut place.hold(), &id)
            {
                let why = format!(
                    "The agents of this project cannot work. {} {}",
                    e.message, e.next_step
                );
                self.openform.problem(&id, CrewError::NotNow(why));
            }
        }
    }

    fn close(&self, project: &ProjectId) {
        Self::close(self, project);
    }

    fn close_all(&self) {
        Self::close_all(self);
    }

    fn untold(&self, project: &ProjectId) -> Vec<RecordChange> {
        // Whatever cannot be read is told twice then, which is better than never.
        Crew::untold_in(&self.data, project).unwrap_or_default()
    }

    fn start(&self, project: &ProjectId, run: NewRun) -> Result<RunNow, CommandError> {
        Self::start(self, project, run)
    }

    fn pause(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        Self::pause(self, project, run)
    }

    fn resume(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        Self::resume(self, project, run)
    }

    fn stop(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError> {
        Self::stop(self, project, run)
    }

    fn read(&self, project: &ProjectId) -> Result<Option<RunNow>, CommandError> {
        Self::read(self, project)
    }

    fn work(&self, project: &ProjectId, attempt: &AttemptId) -> Result<Work, CommandError> {
        Self::work(self, project, attempt)
    }

    fn decide_work(
        &self,
        project: &ProjectId,
        attempt: &AttemptId,
        decision: WorkDecision,
    ) -> Result<(), CommandError> {
        Self::decide_work(self, project, attempt, decision)
    }

    fn decide_task(
        &self,
        project: &ProjectId,
        task: &TaskId,
        choice: TaskChoice,
    ) -> Result<(), CommandError> {
        Self::decide_task(self, project, task, choice)
    }
}

/// Ends all agents of these projects at once, because each can take some seconds.
fn end(open: Vec<Arc<Place>>, patience: Option<Duration>) {
    std::thread::scope(|scope| {
        for one in &open {
            scope.spawn(move || one.end(patience));
        }
    });
}

impl Inside {
    /// The runner, for as long as its run has not ended. After that it only leaves.
    fn goes_on(&self) -> Result<Option<&Runner>, CommandError> {
        let ended = self.now()?.is_none_or(|now| now.state == RunState::Ended);
        let runner = self.run.as_ref().map(|(_, runner)| runner);
        Ok(runner.filter(|runner| !ended && !runner.is_over()))
    }

    /// Whether the run is for this task. One for planning is for no other.
    fn does(&self, task: &TaskId) -> Result<bool, CommandError> {
        let (Some((run, _)), Some(crew)) = (&self.run, &self.crew) else {
            return Ok(false);
        };
        Ok(crew.run(run)?.does(task))
    }

    fn now(&self) -> Result<Option<RunNow>, CommandError> {
        let (Some((run, _)), Some(crew)) = (&self.run, &self.crew) else {
            return Ok(None);
        };
        let row = crew.run(run)?;
        let used = crew.used(run)?;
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
    crew: Arc<Crew>,
    openform: Arc<dyn Openform>,
}

impl Around for Beside {
    fn project(&self, act: &mut dyn FnMut(&mut ProjectStore)) -> bool {
        let open = self.openform.project(&self.id, &mut |project| {
            act(project);
            self.crew.say_what_waits(project);
        });
        // The project gives each of them once.
        let notices = self.crew.untold();
        if !notices.is_empty() {
            self.openform.notices(&self.id, notices);
        }
        open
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
fn asked(new: &NewRun, programs: &dyn Programs) -> Result<(Approved, Rates), CommandError> {
    let invalid = |message: &str, next: &str| Err(refused(ErrorCode::Invalid, message, next));
    let too_long = |text: &str| text.chars().count() > LONGEST_NAME;
    if new.name.trim().is_empty() || too_long(&new.name) || new.name.contains(char::is_control) {
        return invalid(
            "This run has no usable name.",
            &format!("Give it a name of one line, with at most {LONGEST_NAME} letters."),
        );
    }
    for model in new.models.iter().flat_map(|rule| &rule.models) {
        if !programs.knows(&model.provider) {
            return invalid(
                "openform does not know one of the agents that were chosen.",
                "Choose an agent from the list.",
            );
        }
        // It goes to the agent's program as an argument.
        let usable = |name: &str| {
            !name.trim().is_empty()
                && !too_long(name)
                && !name.starts_with('-')
                && !name.contains(char::is_control)
        };
        if !model.model.as_deref().is_none_or(usable) {
            return invalid(
                &format!("This is not the name of a model for {}.", model.provider),
                "Write it as the maker does, or leave it empty for the usual one.",
            );
        }
    }
    let money = new.budget.money.iter();
    let prices = new.models.iter().flat_map(|rule| &rule.models);
    let mut all = money.chain(prices.filter_map(|m| m.most_per_prompt.as_ref()));
    let code = |name: &str| name.len() == 3 && name.bytes().all(|b| b.is_ascii_uppercase());
    if !all.all(|money| code(&money.currency)) {
        return invalid(
            "One of the limits is in no known money.",
            "Name it by its three letters, such as USD.",
        );
    }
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
            auto: rule.auto,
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

pub(crate) fn refused(code: ErrorCode, message: &str, next: &str) -> CommandError {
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
