//! The crew of one project: runs, attempts, leases and prompts. How work comes
//! back is in `work.rs`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{
    AgentId, AttemptId, EventId, ProjectId, ReservationId, RunId, TaskId,
};
use openform_contracts::kinds::{
    Asker, AttemptEnded, AttemptStarted, Body, ChangedBy, Problem, ProblemKind, ProblemReported,
    ProjectChanged, RunEnded, RunStarted, TaskChanged, TaskState, TurnOutcome,
};
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Access, Notice, Task};
use openform_contracts::record::{Edit, ProjectRecord, RecordChange, RecordRef};
use openform_contracts::run::{
    Attempt, AttemptState, Budget, Cost, Lease, Money, Reservation, ReservationState, Tokens,
};
use openform_core::history::Stream;
use openform_core::{ProjectError, ProjectStore};

use crate::book::{Agreed, AttemptRow, Book, Limits, Page, RunRow, Step, Use, UseState, event};
use crate::budget::{Day, Price, Reached, Used, total};
use crate::choice::Talk;
use crate::error::CrewError;
use crate::fit;
use crate::graph;
use crate::models::{Model, Most, Wait, believed, in_words, more, price};
use crate::tree::Store;
use crate::{Paid, RunState};
pub use openform_contracts::run::TaskChoice as Choice;
use openform_core::leave_out::{LeftOut, Rules};

/// Where the events go. In openform this is the project's history.
///
/// - An event with an id that it already has is passed over, because after a crash
///   the same one can come again.
/// - It ends by itself what a crash left open: attempts and runs that started and
///   did not end. The crew adds no second ending for those. One that was handed in
///   just before the crash is ended once more, with what is true.
pub trait Events: Send + Sync {
    fn add(&self, events: Vec<Draft>) -> Result<(), String>;
}

/// Only the crew hands these in. An agent's words are wrapped by [`Crew::report`],
/// which lets three kinds through.
impl Events for Stream {
    fn add(&self, events: Vec<Draft>) -> Result<(), String> {
        self.add_as_core(events)
            .map(drop)
            .map_err(|e| e.to_string())
    }
}

/// Everything about one project's crew. Share it by reference. Methods that reach
/// the project take it as well, so only one of them runs at a time.
pub struct Crew {
    pub(crate) book: Book,
    pub(crate) project: ProjectId,
    /// openform's own folder for this project's crew.
    pub(crate) folder: PathBuf,
    /// The user's project.
    pub(crate) root: PathBuf,
    pub(crate) store: Store,
    pub(crate) source: Source,
    events: Arc<dyn Events>,
    /// Held while files are copied, compared or tidied.
    files: Mutex<()>,
    /// What the core said about the project while the crew changed it.
    notices: Mutex<Vec<Notice>>,
    /// Agents with a prompt under way, and when each was last heard. Not kept,
    /// because no prompt outlives openform.
    pub(crate) talk: Mutex<BTreeMap<AttemptId, Talk>>,
    /// When [`Crew::look_after`] last looked.
    looked: Mutex<Option<jiff::Timestamp>>,
}

/// What was found when the crew was opened.
#[derive(Debug, Default, PartialEq)]
pub struct Recovered {
    /// Attempts that a crash cut short. Their work is kept.
    pub interrupted: Vec<AttemptId>,
    /// Merges that a crash cut short, and that are now complete.
    pub merged: Vec<AttemptId>,
    /// Copies that no note speaks of. They are left alone. Tell the user.
    pub strays: Vec<PathBuf>,
    /// What could not be put right, in words. The work is still in its copy.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    /// A few words, such as "Build the desk arm".
    pub name: String,
    pub by: Asker,
    pub budget: Budget,
    pub limits: Limits,
    /// The user agreed to paid prompts without a limit on money. Never assume it.
    pub without_cap: bool,
    /// Files that the user lets agents see although they look like secrets, or are
    /// ignored.
    pub allowed: Vec<ProjectPath>,
    /// Only these tasks. Empty means all.
    pub only: Vec<TaskId>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Ready {
    pub tasks: Vec<TaskId>,
    /// Tasks that nothing holds up but their models.
    pub waiting: Vec<Waiting>,
    /// How many agents may still join in now.
    pub free: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Waiting {
    pub task: TaskId,
    pub wait: Wait,
}

/// An attempt that has begun, with everything its agent needs.
#[derive(Debug, Clone, PartialEq)]
pub struct Begun {
    pub attempt: Attempt,
    pub lease: Lease,
    /// The agent works here, and nowhere else.
    pub folder: PathBuf,
    /// What is not in the copy. Show it to the user.
    pub left_out: Vec<LeftOut>,
    /// What to tell its agent first, when it goes on from another attempt. The user
    /// sees the same text.
    pub handover: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Allowed {
    /// Pass it back when the prompt is over.
    pub prompt: ReservationId,
    /// Send it to this one, and to no other.
    pub model: Model,
}

/// Why an attempt is over without its work being handed in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cut {
    /// The user stopped it.
    Stopped,
    Failed,
    /// Its program ended, or went silent.
    Interrupted,
}

/// An attempt whose program must be ended now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EndNow {
    pub attempt: AttemptId,
    pub why: String,
}

impl Crew {
    /// Opens the notes on a project's crew, and puts right what a crash left. The
    /// programs of an earlier openform must have been ended before.
    ///
    /// `data` is openform's own folder. The project must be open for writing, which
    /// also makes sure that no other window runs a crew on it.
    pub fn open(
        data: &Path,
        project: &mut ProjectStore,
        source: Source,
        events: Arc<dyn Events>,
        now: jiff::Timestamp,
    ) -> Result<(Self, Recovered), CrewError> {
        if let Access::ReadOnly { why } = project.view(vec![]).access {
            return Err(ProjectError::ReadOnly(why).into());
        }
        let id = project.project().manifest.id.clone();
        let all = data.join("crew");
        let folder = all.join(id.as_str());
        let crew = Self {
            book: Book::open(&all.join("crew.sqlite"))?,
            store: Store::new(folder.join("kept"))?,
            project: id,
            folder,
            root: project.root().to_owned(),
            source,
            events,
            files: Mutex::default(),
            notices: Mutex::default(),
            talk: Mutex::default(),
            looked: Mutex::default(),
        };
        let recovered = crew.recover(project, now)?;
        Ok((crew, recovered))
    }

    /// Whether agents ever worked on this project, on this computer.
    pub(crate) fn is_there(data: &Path, project: &ProjectId) -> bool {
        data.join("crew").join(project.as_str()).is_dir()
    }

    pub(crate) fn hold_files(&self) -> MutexGuard<'_, ()> {
        self.files.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What the user should be told about the project itself. Each is given once.
    pub fn untold(&self) -> Vec<Notice> {
        let mut notices = self.notices.lock().unwrap_or_else(PoisonError::into_inner);
        std::mem::take(&mut notices)
    }

    pub(crate) fn note(&self, notices: Vec<Notice>) {
        let mut all = self.notices.lock().unwrap_or_else(PoisonError::into_inner);
        all.extend(notices);
    }

    fn recover(
        &self,
        project: &mut ProjectStore,
        now: jiff::Timestamp,
    ) -> Result<Recovered, CrewError> {
        let mut found = Recovered::default();
        // Whatever is wrong with one attempt, the user has to get at the others.
        let problem = |what: &str, e: CrewError| format!("{what}: {e} {}", e.next_step());
        let mut problems = Vec::new();
        let (rows, runs, unsent) = self.book.read(|page| {
            Ok((
                page.attempts(&self.project)?,
                page.runs(&self.project)?,
                page.unsent(&self.project)?,
            ))
        })?;
        // What the history never heard of, it cannot end.
        let unsaid = |is: &dyn Fn(&Context, &Body) -> bool| {
            unsent.iter().any(|step| {
                matches!(step, Step::Event { event } if event.known().is_some_and(|b| is(&event.context, b)))
            })
        };
        match self.strays(&rows) {
            Ok(strays) => found.strays = strays,
            Err(e) => problems.push(problem("The agents' copies", e)),
        }
        if let Err(e) = self.remove_trials() {
            problems.push(problem("Old checks", e));
        }
        for mut row in rows {
            let title = row.title.clone();
            let id = row.attempt.id.clone();
            let working = row.attempt.state == AttemptState::Running;
            if working && row.base.is_none() && row.attempt.helps.is_none() {
                // Its copy was never finished, and no agent has seen it.
                let forgotten = self
                    .remove_copy(&id)
                    .and_then(|()| self.book.change(|page| page.forget_attempt(&id)));
                if let Err(e) = forgotten {
                    problems.push(problem(&title, e));
                }
                continue;
            }
            if working {
                let said = !unsaid(&|context, body| {
                    matches!(body, Body::AttemptStarted(_))
                        && context.attempt_id.as_ref() == Some(&id)
                });
                let why = "openform closed before this finished.";
                if let Err(e) = self.keep_work(&mut row) {
                    problems.push(problem(&title, e));
                }
                let cut = self.book.change(|page| {
                    self.settle_open(page, &id, "openform closed before the cost was known.")?;
                    row.passed.clear();
                    self.cut_short(page, row, Cut::Interrupted, why, now, !said)
                });
                match cut {
                    Ok(()) => found.interrupted.push(id),
                    Err(e) => problems.push(problem(&title, e)),
                }
            } else if row.plan.is_some() && row.attempt.state == AttemptState::Submitted {
                // Another that was finished just now may have changed it.
                let finished = match self.attempt(&id) {
                    Ok(row) if row.plan.is_none() => {
                        problems.push(format!(
                            "{title}: other work was merged first, so this one is not merged yet. Merge it again."
                        ));
                        continue;
                    }
                    row => row.and_then(|row| self.finish_merge(project, row, now)),
                };
                match finished {
                    Ok(true) => found.merged.push(id),
                    // It is compared with the project again before it is merged.
                    Ok(false) => {}
                    Err(e) => problems.push(problem(&title, e)),
                }
            } else if !row.has_copy
                && let Err(e) = self.remove_copy(&id)
            {
                problems.push(problem(&title, e));
            }
        }
        for mut run in runs {
            if run.state == RunState::Ended {
                continue;
            }
            let said = !unsaid(&|context, body| {
                matches!(body, Body::RunStarted(_)) && context.run_id.as_ref() == Some(&run.id)
            });
            run.state = RunState::Ended;
            let ended = self.book.change(|page| {
                page.save_run(&self.project, &run)?;
                if said {
                    return Ok(());
                }
                let body = Body::RunEnded(RunEnded {
                    outcome: TurnOutcome::Failed,
                    problem: None,
                    interrupted: true,
                });
                self.say(page, self.about_run(&run.id), body, now)
            });
            if let Err(e) = ended {
                problems.push(problem("The last run", e));
            }
        }
        // It stays written down, and goes out with the next thing that happens.
        if let Err(e) = self.deliver(project) {
            problems.push(problem("The history", e));
        }
        if found.strays.is_empty() && problems.is_empty() {
            let _files = self.hold_files();
            if let Err(e) = self.tidy() {
                problems.push(problem("Files that nobody needs", e));
            }
        }
        found.problems = problems;
        Ok(found)
    }

    // Saying what happened ---------------------------------------------------

    pub(crate) fn about_run(&self, run: &RunId) -> Context {
        Context {
            project_id: Some(self.project.clone()),
            run_id: Some(run.clone()),
            ..Context::default()
        }
    }

    pub(crate) fn about(&self, attempt: &Attempt) -> Context {
        Context {
            task_id: Some(attempt.task_id.clone()),
            attempt_id: Some(attempt.id.clone()),
            agent_id: Some(attempt.agent_id.clone()),
            ..self.about_run(&attempt.run_id)
        }
    }

    /// Writes an event down, to be sent after everything before it.
    pub(crate) fn say(
        &self,
        page: &Page,
        context: Context,
        body: Body,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let (body, shorter) = fit::fit(body)?;
        let kind = body.kind();
        let tell = |context: &Context, body: Body| {
            let event = event(Draft::new(self.source, now, context.clone(), body));
            page.send(&self.project, &Step::Event { event })
        };
        tell(&context, body)?;
        if shorter {
            let problem = Problem {
                kind: ProblemKind::Other,
                message: format!(
                    "The history does not list everything in this {kind}, because it was too long. The work itself is complete."
                ),
            };
            let retrying = false;
            let body = Body::ProblemReported(ProblemReported { problem, retrying });
            tell(&context, body)?;
        }
        Ok(())
    }

    /// The same for a task's new state. It goes into the project folder first.
    pub(crate) fn set_task(
        &self,
        page: &Page,
        run: &RunId,
        task: &TaskId,
        to: (TaskState, Option<String>),
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.change_task(page, run, task, to, false, now)
    }

    fn change_task(
        &self,
        page: &Page,
        run: &RunId,
        task: &TaskId,
        (state, reason): (TaskState, Option<String>),
        by_user: bool,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let context = Context {
            task_id: Some(task.clone()),
            ..self.about_run(run)
        };
        let body = Body::TaskChanged(TaskChanged {
            state,
            reason,
            waits_for: vec![],
        });
        let (body, _) = fit::fit(body)?;
        let step = Step::Task {
            task: task.clone(),
            state,
            by_user,
            event: event(Draft::new(self.source, now, context, body)),
            changed: EventId::new(),
            to: None,
        };
        page.send(&self.project, &step)
    }

    /// Sends what was written down: task states to the project folder, and events
    /// to the history. When something is in the way it stays written down, and the
    /// next call goes on from there.
    pub fn deliver(&self, project: &mut ProjectStore) -> Result<(), CrewError> {
        while let Some((n, step)) = self.book.read(|page| page.next_step(&self.project))? {
            let mut drafts = match &step {
                Step::Event { event } => vec![draft((**event).clone())?],
                Step::Task { .. } => self.deliver_task(project, n, step)?,
            };
            if !drafts.is_empty() {
                // What this change has covered would be lost otherwise.
                let covered = project.covered();
                if !covered.is_empty() {
                    drafts.insert(0, self.by_others(project, covered));
                }
                self.events.add(drafts).map_err(CrewError::History)?;
                project.covered_is_told();
            }
            crate::disk::step();
            self.book.change(|page| page.sent(n))?;
        }
        Ok(())
    }

    fn by_others(&self, project: &ProjectStore, changes: Vec<RecordChange>) -> Draft {
        let context = Context {
            project_id: Some(self.project.clone()),
            ..Context::default()
        };
        let body = Body::ProjectChanged(ProjectChanged {
            by: ChangedBy::Outside,
            changes,
            during: project.during(),
        });
        Draft::new(self.source, jiff::Timestamp::now(), context, body)
    }

    /// What is changed in the project, or about to be, and not yet in the history.
    pub(crate) fn untold_changes(&self) -> Result<Vec<RecordChange>, CrewError> {
        untold(&self.book, &self.store, &self.project)
    }

    /// Call it whenever this is done with the project, so that openform does not take what
    /// waits for somebody else's work.
    pub(crate) fn say_what_waits(&self, project: &mut ProjectStore) {
        // When it cannot be read, what was said before still holds.
        if let Ok(changes) = self.untold_changes() {
            project.crew_tells(changes);
        }
    }

    /// The same for a project whose crew is not open.
    pub(crate) fn untold_in(
        data: &Path,
        project: &ProjectId,
    ) -> Result<Vec<RecordChange>, CrewError> {
        if !Self::is_there(data, project) {
            return Ok(vec![]);
        }
        let all = data.join("crew");
        let store = Store::new(all.join(project.as_str()).join("kept"))?;
        untold(&Book::open(&all.join("crew.sqlite"))?, &store, project)
    }

    fn deliver_task(
        &self,
        project: &mut ProjectStore,
        n: i64,
        mut step: Step,
    ) -> Result<Vec<Draft>, CrewError> {
        let Step::Task {
            task: id,
            state,
            by_user,
            event,
            changed,
            to,
        } = &mut step
        else {
            return Ok(vec![]);
        };
        let (id, state, by_user) = (id.clone(), *state, *by_user);
        let (mut said, changed) = (draft((**event).clone())?, changed.clone());
        let target = RecordRef::Task(id);
        let read = project.read(std::slice::from_ref(&target))?;
        self.note(read.notices);
        // The user may have removed the task. That it was worked on still happened.
        let Some(now) = read.records.into_iter().next() else {
            return Ok(vec![said]);
        };
        let ProjectRecord::Task(mut task) = now.record else {
            return Ok(vec![said]);
        };
        // Whoever dropped it has to say so before it comes back.
        if task.state == TaskState::Cancelled && !by_user {
            return Ok(vec![]);
        }
        if let Body::TaskChanged(body) = &mut said.body {
            body.waits_for = graph::missing(&project.project().tasks, &task);
        }
        let mut drafts = Vec::new();
        let context = Context {
            agent_id: None,
            ..said.context.clone()
        };
        let revision = if task.state == state {
            // Done before a crash, and maybe changed by somebody else since. Otherwise
            // it was so already, and nobody changed it.
            to.clone()
        } else {
            task.state = state;
            let record = ProjectRecord::Task(task);
            *to = Some(openform_core::revision(&record)?);
            self.book.change(|page| page.step_does(n, &step))?;
            let edit = Edit::Write {
                record: Box::new(record),
                based_on: Some(now.revision),
            };
            let done = project.change(&[edit], &ChangedBy::Openform)?;
            self.note(done.notices);
            if !done.outside.is_empty() {
                drafts.push(Draft {
                    context: context.clone(),
                    timestamp: said.timestamp,
                    ..self.by_others(project, done.outside)
                });
            }
            done.changes.into_iter().next().and_then(|c| c.revision)
        };
        if revision.is_some() {
            let body = Body::ProjectChanged(ProjectChanged {
                by: ChangedBy::Openform,
                changes: vec![RecordChange { target, revision }],
                during: vec![],
            });
            drafts.push(Draft {
                event_id: changed,
                ..Draft::new(said.source, said.timestamp, context, body)
            });
        }
        drafts.push(said);
        Ok(drafts)
    }

    // Runs -------------------------------------------------------------------

    pub fn start_run(
        &self,
        project: &mut ProjectStore,
        plan: Plan,
        now: jiff::Timestamp,
    ) -> Result<RunId, CrewError> {
        if plan.budget.is_zero() {
            return Err(CrewError::NotNow(
                "A limit of nothing would stop the run before it starts.".into(),
            ));
        }
        no_cap_and_cap(plan.without_cap, &plan.budget)?;
        let tasks = &project.project().tasks;
        if !plan.only.iter().all(|id| tasks.iter().any(|t| t.id == *id)) {
            return Err(CrewError::Unknown("task"));
        }
        let mut run = RunRow {
            id: RunId::new(),
            state: RunState::Going,
            budget: plan.budget,
            limits: plan.limits,
            without_cap: plan.without_cap,
            allowed: plan.allowed,
            only: plan.only,
            ignored: Rules::of(&self.root).now()?,
            started_at: now,
            agreed: None,
        };
        self.book.change(|page| {
            run.agreed = Some(Agreed {
                models: page.approved(&self.project)?,
                at_once: run.limits.at_once,
            });
            let going = page.runs(&self.project)?;
            if going.iter().any(|r| r.state != RunState::Ended) {
                return Err(CrewError::NotNow(
                    "A run is already going in this project.".into(),
                ));
            }
            page.save_run(&self.project, &run)?;
            let body = Body::RunStarted(RunStarted {
                name: plan.name,
                started_by: plan.by,
            });
            self.say(page, self.about_run(&run.id), body, now)
        })?;
        if let Err(e) = self.deliver(project) {
            // Nobody would carry it out, and it would stand in the way of the next one.
            // That it began and ended reaches the history later.
            self.stop(&run.id)?;
            return match self.end_run(project, &run.id, now) {
                Err(other) if self.run(&run.id)?.state != RunState::Ended => Err(other),
                _ => Err(e),
            };
        }
        Ok(run.id)
    }

    pub fn run(&self, run: &RunId) -> Result<RunRow, CrewError> {
        self.book.read(|page| page.run(run))
    }

    /// Changes the limits of a run that is going. Only the user may ask for this, and
    /// `without_cap` only when they agreed to it.
    pub fn set_limits(
        &self,
        run: &RunId,
        budget: Budget,
        limits: Limits,
        without_cap: bool,
        by: &ChangedBy,
    ) -> Result<(), CrewError> {
        if matches!(by, ChangedBy::Agent { .. }) {
            return Err(CrewError::NotForAgents("change the limits of its own run"));
        }
        if without_cap && *by != ChangedBy::User {
            return Err(CrewError::NotForAgents(
                "agree to a run without a limit on money",
            ));
        }
        no_cap_and_cap(without_cap, &budget)?;
        self.book.change(|page| {
            let mut run = page.run(run)?;
            run.budget = budget;
            run.limits = limits;
            run.without_cap = without_cap;
            page.save_run(&self.project, &run)
        })
    }

    /// Lets the agents of a run see a file that is ignored or looks like a secret.
    /// Only the user may ask for this. It counts for copies that are made from now on.
    pub fn allow(&self, run: &RunId, path: ProjectPath, by: &ChangedBy) -> Result<(), CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("decide which files agents see"));
        }
        self.book.change(|page| {
            let mut run = page.run(run)?;
            if !run.allowed.contains(&path) {
                run.allowed.push(path);
            }
            page.save_run(&self.project, &run)
        })
    }

    /// Whether the user's yes to this run covers one more agent, beside this many. Ask it
    /// last, right before its program starts.
    pub fn agreed(
        &self,
        project: &ProjectStore,
        run: &RunId,
        task: &TaskId,
        model: &Model,
        beside: usize,
    ) -> Result<(), CrewError> {
        let work = self.task(project, task)?.discipline;
        let Some(yes) = self.run(run)?.agreed else {
            return Err(CrewError::NotAgreed("nothing is written down of it".into()));
        };
        if !yes.models.models(work).contains(model) {
            return Err(CrewError::NotAgreed(format!(
                "{model} was not among the agents for this work"
            )));
        }
        if beside >= yes.at_once as usize {
            return Err(CrewError::NotAgreed(format!(
                "it was for {} at the same time",
                yes.at_once
            )));
        }
        Ok(())
    }

    /// Lets every agent finish its step, and starts nothing new.
    pub fn pause(&self, run: &RunId) -> Result<(), CrewError> {
        self.turn(run, RunState::Going, RunState::Paused)
    }

    pub fn resume(&self, run: &RunId) -> Result<(), CrewError> {
        self.turn(run, RunState::Paused, RunState::Going)
    }

    fn turn(&self, run: &RunId, from: RunState, to: RunState) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut run = page.run(run)?;
            if run.state == to {
                return Ok(());
            }
            if run.state != from {
                return Err(CrewError::NotNow("This run is ending or over.".into()));
            }
            run.state = to;
            page.save_run(&self.project, &run)
        })
    }

    /// Ends a run early. From now on no prompt leaves and no work is handed in.
    ///
    /// The run is over only when every program really has ended. So end each of
    /// these, and then call [`Crew::cut`] for it.
    pub fn stop(&self, run: &RunId) -> Result<Vec<EndNow>, CrewError> {
        self.book.change(|page| {
            let mut run = page.run(run)?;
            if run.state != RunState::Ended {
                run.state = RunState::Stopping;
                page.save_run(&self.project, &run)?;
            }
            Ok(running(page, &run.id)?
                .into_iter()
                .map(|row| EndNow {
                    attempt: row.attempt.id,
                    why: "You stopped the run.".into(),
                })
                .collect())
        })
    }

    /// Ends a run once nobody works in it any more.
    pub fn end_run(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut run = page.run(run)?;
            if run.state == RunState::Ended {
                return Ok(());
            }
            if !running(page, &run.id)?.is_empty() {
                return Err(CrewError::NotNow("Agents are still working.".into()));
            }
            let outcome = if run.state == RunState::Stopping {
                TurnOutcome::Stopped
            } else {
                TurnOutcome::Completed
            };
            run.state = RunState::Ended;
            page.save_run(&self.project, &run)?;
            let body = Body::RunEnded(RunEnded {
                outcome,
                problem: None,
                interrupted: false,
            });
            self.say(page, self.about_run(&run.id), body, now)
        })?;
        self.deliver(project)
    }

    // Tasks and attempts -----------------------------------------------------

    /// Which tasks could start now. Tasks behind one that failed or was dropped are
    /// marked as blocked, with the reason.
    pub fn ready(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        now: jiff::Timestamp,
    ) -> Result<Ready, CrewError> {
        self.deliver(project)?;
        let read = project.read(&[])?;
        self.note(read.notices);
        self.let_go(project, run, now)?;
        let stuck = graph::stuck(&project.project().tasks);
        if !stuck.is_empty() {
            self.book.change(|page| {
                for (task, title) in stuck {
                    let reason = format!(
                        "It waits for \u{201C}{title}\u{201D}, which is not going to be done."
                    );
                    let state = (TaskState::Blocked, Some(reason));
                    self.set_task(page, run, &task, state, now)?;
                }
                Ok(())
            })?;
            self.deliver(project)?;
        }
        self.book.read(|page| {
            let run = page.run(run)?;
            let free = free(page, &run)?;
            let mut found = Ready {
                tasks: vec![],
                waiting: vec![],
                free,
            };
            if run.state == RunState::Going {
                let all = graph::ready(&project.project().tasks).into_iter();
                for task in all.filter(|task| run.does(task)) {
                    match self.first_model(page, project, &task, now)? {
                        Ok(_) => found.tasks.push(task),
                        Err(wait) => found.waiting.push(Waiting { task, wait }),
                    }
                }
            }
            Ok(found)
        })
    }

    /// Says why a task that could start has to wait. It stays in the queue.
    pub(crate) fn waits(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        task: &TaskId,
        why: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let state = (TaskState::Queued, Some(why.to_owned()));
        self.book
            .change(|page| self.set_task(page, run, task, state, now))?;
        self.deliver(project)
    }

    /// Finds tasks that say that somebody has them when nobody does. A task file can be
    /// gone for a moment, as when git changes the branch, and then come back as it was.
    fn let_go(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let left = self.book.read(|page| {
            let mut left = Vec::new();
            for task in &project.project().tasks {
                if self.nobody_has(page, task)? {
                    left.push(task.id.clone());
                }
            }
            Ok(left)
        })?;
        if left.is_empty() {
            return Ok(());
        }
        self.book.change(|page| {
            for task in left {
                let why = "Its file was gone for a while, and nobody works on it any more.";
                let state = (TaskState::Interrupted, Some(why.into()));
                self.set_task(page, run, &task, state, now)?;
            }
            Ok(())
        })?;
        self.deliver(project)
    }

    fn nobody_has(&self, page: &Page, task: &Task) -> Result<bool, CrewError> {
        if !matches!(task.state, TaskState::Running | TaskState::Submitted) {
            return Ok(false);
        }
        let rows = page.attempts_at(&self.project, &task.id)?;
        Ok(!rows.iter().any(|row| {
            row.attempt.helps.is_none()
                && matches!(
                    row.attempt.state,
                    AttemptState::Running | AttemptState::Submitted
                )
        }))
    }

    /// Gives a task to an agent, with a copy of the project to work in. `model` is
    /// the one that [`Crew::pick`] names.
    #[allow(clippy::too_many_arguments)]
    pub fn begin(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        task: &TaskId,
        agent: &AgentId,
        model: &Model,
        from: Asker,
        now: jiff::Timestamp,
    ) -> Result<Begun, CrewError> {
        let ready = self.ready(project, run, now)?;
        if let Some(waiting) = ready.waiting.into_iter().find(|w| w.task == *task) {
            return Err(CrewError::ModelWaits(waiting.wait.why));
        }
        if !ready.tasks.contains(task) {
            return Err(CrewError::NotNow(
                "This task cannot start now. It is taken, it waits for another, or the run is paused."
                    .into(),
            ));
        }
        let wanted = self.task(project, task)?;
        let (title, conditions) = (wanted.title, wanted.done_when);
        let (mut row, lease, continued) = self.book.change(|page| {
            let run = page.run(run)?;
            self.is_first(page, project, task, model, now)?;
            // Counted in the same transaction in which the attempt is added.
            if free(page, &run)? == 0 {
                return Err(CrewError::NotNow(format!(
                    "{} agents are working already, and that is the limit of this run.",
                    run.limits.at_once
                )));
            }
            let earlier = page.attempts(&self.project)?;
            let same = |row: &&AttemptRow| row.attempt.task_id == *task;
            if earlier
                .iter()
                .filter(same)
                .any(|row| row.attempt.state == AttemptState::Running)
            {
                return Err(CrewError::NotNow("Another agent holds this task.".into()));
            }
            let continued = earlier
                .into_iter()
                .rfind(|row| row.attempt.task_id == *task && row.attempt.helps.is_none())
                .filter(|row| row.carry_on && row.work.is_some());
            let attempt = Attempt {
                id: AttemptId::new(),
                run_id: run.id.clone(),
                task_id: task.clone(),
                agent_id: agent.clone(),
                helps: None,
                continues: continued.as_ref().map(|row| row.attempt.id.clone()),
                state: AttemptState::Running,
                prompt_sent: false,
                started_at: now,
                ended_at: None,
            };
            let number = page.lease(&self.project, task)?.map_or(0, |l| l.number) + 1;
            let lease = Lease {
                task_id: task.clone(),
                attempt_id: attempt.id.clone(),
                number,
                until: until(now, &run.limits),
            };
            let mut row = new_row(attempt, title, model);
            // An agent must not get other conditions by being cut short, so work that
            // goes on also goes on with the question about them.
            let before = continued.as_ref().and_then(|row| row.conditions.clone());
            row.conditions = before.or(Some(conditions));
            page.save_lease(&self.project, &lease)?;
            page.save_attempt(&self.project, &row)?;
            Ok((row, lease, continued))
        })?;
        if let Err(error) = self.make_copy(project, &mut row, continued.as_ref(), now) {
            // As if it had never been tried. If this fails as well, the next start
            // of openform does it.
            let id = &row.attempt.id;
            if self.remove_copy(id).is_ok() {
                let _ = self.book.change(|page| page.forget_attempt(id));
            }
            return Err(error);
        }
        if let Some(from) = &continued {
            self.hand_over(project, &mut row, from)?;
        }
        self.book.change(|page| {
            page.save_attempt(&self.project, &row)?;
            let body = Body::AttemptStarted(AttemptStarted {
                title: row.title.clone(),
                from,
                helps: None,
                continues: row.attempt.continues.clone(),
            });
            self.say(page, self.about(&row.attempt), body, now)?;
            if let (Some(from), Some(text)) = (&continued, &row.handover) {
                self.show_handover(page, &row, from, text, now)?;
            }
            self.set_task(page, run, task, (TaskState::Running, None), now)
        })?;
        self.deliver(project)?;
        Ok(Begun {
            folder: self.copy_folder(&row.attempt.id),
            attempt: row.attempt,
            lease,
            left_out: row.left_out,
            handover: row.handover,
        })
    }

    /// Adds a helper to an attempt. It works in the same copy, on the same task and
    /// the same budget, and what it does is handed in by the agent it helps.
    pub fn help(
        &self,
        project: &mut ProjectStore,
        parent: &AttemptId,
        agent: &AgentId,
        model: &Model,
        now: jiff::Timestamp,
    ) -> Result<Attempt, CrewError> {
        let helper = self.book.change(|page| {
            let row = self.holder(page, parent)?;
            if row.attempt.helps.is_some() {
                return Err(CrewError::NotNow(
                    "A helper cannot have helpers of its own.".into(),
                ));
            }
            let run = page.run(&row.attempt.run_id)?;
            if run.state != RunState::Going {
                return Err(CrewError::NotNow("This run is paused or ending.".into()));
            }
            self.is_first(page, project, &row.attempt.task_id, model, now)?;
            let helpers = helpers(page, &row)?.len() as u32;
            if helpers >= run.limits.helpers_each {
                return Err(CrewError::NotNow(format!(
                    "This agent has {helpers} helpers already, and that is the limit of this run.",
                )));
            }
            let attempt = Attempt {
                id: AttemptId::new(),
                agent_id: agent.clone(),
                helps: Some(parent.clone()),
                continues: None,
                state: AttemptState::Running,
                prompt_sent: false,
                started_at: now,
                ended_at: None,
                ..row.attempt.clone()
            };
            let helper = new_row(attempt, row.title, model);
            page.save_attempt(&self.project, &helper)?;
            let body = Body::AttemptStarted(AttemptStarted {
                title: helper.title,
                from: Asker::Agent {
                    agent_id: row.attempt.agent_id,
                },
                helps: Some(parent.clone()),
                continues: None,
            });
            self.say(page, self.about(&helper.attempt), body, now)?;
            Ok(helper.attempt)
        })?;
        self.deliver(project)?;
        Ok(helper)
    }

    /// Says that an agent is still at work. Call it well before the lease runs out,
    /// and only while its program runs.
    ///
    /// It still counts a moment too late. Only [`Crew::look_after`] takes a task
    /// away, and nobody else gets it before the program has ended.
    pub fn renew(&self, attempt: &AttemptId, now: jiff::Timestamp) -> Result<Lease, CrewError> {
        self.book.change(|page| {
            let mut row = self.holder(page, attempt)?;
            let run = page.run(&row.attempt.run_id)?;
            if std::mem::take(&mut row.waited) {
                page.save_attempt(&self.project, &row)?;
            }
            let task = &row.attempt.task_id;
            let mut lease = page
                .lease(&self.project, task)?
                .ok_or(CrewError::LeaseOver)?;
            lease.until = until(now, &run.limits);
            page.save_lease(&self.project, &lease)?;
            Ok(lease)
        })
    }

    /// The attempt, if it still holds its task. A helper holds it through the agent
    /// that it helps.
    pub(crate) fn holder(&self, page: &Page, id: &AttemptId) -> Result<AttemptRow, CrewError> {
        let row = page.attempt(id)?;
        if row.attempt.state != AttemptState::Running || row.given_up {
            return Err(CrewError::LeaseOver);
        }
        let holds = row.attempt.helps.as_ref().unwrap_or(id);
        let lease = page.lease(&self.project, &row.attempt.task_id)?;
        if lease.is_none_or(|l| l.attempt_id != *holds) {
            return Err(CrewError::LeaseOver);
        }
        if holds != id {
            self.holder(page, &holds.clone())?;
        }
        Ok(row)
    }

    /// Records what an agent does in public: that it joined, what it says to the
    /// crew, and what it hands to another. Its own work is recorded by the other
    /// methods, and what its program reports goes to the history directly.
    pub fn report(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        agent: &AgentId,
        body: Body,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        if !matches!(
            body,
            Body::AgentJoined(_) | Body::MessagePublic(_) | Body::HandoffSent(_)
        ) {
            return Err(CrewError::NotForAgents("report this by itself"));
        }
        self.book.change(|page| {
            if page.run(run)?.state == RunState::Ended {
                return Err(CrewError::NotNow("This run is over.".into()));
            }
            let context = Context {
                agent_id: Some(agent.clone()),
                ..self.about_run(run)
            };
            if let Body::MessagePublic(message) = &body {
                self.note_said(page, run, agent, &message.text)?;
            }
            self.say(page, context, body, now)
        })?;
        self.deliver(project)
    }

    // Prompts ----------------------------------------------------------------

    /// Asks whether a prompt may leave, and sets aside the most it may cost. Send
    /// it only after this returns, and only to the model that it names. It is then on
    /// the disk that it was sent, so after a crash nobody sends it again.
    ///
    /// A prompt under way can still pass a limit, because openform decides only when
    /// one starts. [`Crew::spending`] says so to the user.
    pub fn before_prompt(
        &self,
        project: &ProjectStore,
        attempt: &AttemptId,
        most: Most,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Allowed, CrewError> {
        let id = ReservationId::new();
        let model = self.book.change(|page| {
            let mut row = self.holder(page, attempt)?;
            let run = page.run(&row.attempt.run_id)?;
            match run.state {
                RunState::Going => {}
                RunState::Paused => return Err(CrewError::NotNow("The run is paused.".into())),
                _ => return Err(CrewError::NotNow("The run is ending.".into())),
            }
            let model = row.model.clone().ok_or(CrewError::Unknown("model"))?;
            self.wanted(project, &row.attempt.task_id)?;
            self.may_ask(page, project, &row.attempt.task_id, &model, now)?;
            let price = price(&model, page.rate(&model)?.as_ref(), most);
            let tokens = most.tokens();
            let budget = self.wanted(project, &row.attempt.task_id)?.budget;
            self.time_left(page, &run, &row, budget.as_ref(), now)?;
            self.fits(page, project, &row, &model, &price, most, day)?;
            let reservation = match &price {
                Price::AtMost { money } => {
                    Some(self.set_aside(id.as_str(), &row, money.clone(), now)?)
                }
                Price::Included | Price::Unknown => None,
            };
            let one = Use {
                reservation,
                attempt: attempt.clone(),
                run: run.id,
                state: UseState::Held,
                held_tokens: tokens,
                cost: matches!(price, Price::Included).then_some(Cost::Included),
                tokens: Tokens::default(),
                model: model.clone(),
                most,
                so_far: vec![],
            };
            let task = &row.attempt.task_id;
            page.save_use(id.as_str(), &self.project, task, now, &one)?;
            if !row.attempt.prompt_sent {
                row.attempt.prompt_sent = true;
                page.save_attempt(&self.project, &row)?;
            }
            // What a helper asked for is asked for the agent that it helps. That
            // decides whether the task may start again by itself.
            if let Some(parent) = &row.attempt.helps {
                let mut parent = page.attempt(parent)?;
                parent.attempt.prompt_sent = true;
                page.save_attempt(&self.project, &parent)?;
            }
            Ok(model)
        })?;
        self.listen(attempt, now);
        Ok(Allowed { prompt: id, model })
    }

    /// Whether a prompt of this price fits every limit on it.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn fits(
        &self,
        page: &Page,
        project: &ProjectStore,
        row: &AttemptRow,
        model: &Model,
        price: &Price,
        most: Most,
        day: Option<&Day>,
    ) -> Result<(), CrewError> {
        let run = page.run(&row.attempt.run_id)?;
        if model.paid == Paid::Key && !run.without_cap && run.budget.money.is_none() {
            return Err(CrewError::NotNow(
                "This prompt costs money, and this run has no limit on it. Set one, or agree to a run without."
                    .into(),
            ));
        }
        let tokens = most.tokens();
        page.used_by_run(&run.id)?
            .allow(&run.budget, "this run", price, tokens)?;
        let task = &row.attempt.task_id;
        if let Some(budget) = &self.task(project, task)?.budget {
            let used = page.used_by_task(&self.project, task)?;
            // Whatever is in the way here is in nobody else's.
            used.allow(budget, "this task", price, tokens)
                .map_err(|e| CrewError::TaskLimit {
                    why: e.to_string(),
                    passes: used.only_set_aside(budget, price, tokens),
                })?;
        }
        if let Some(day) = day {
            page.used_since(day.began)?
                .allow(&day.budget, "today", price, tokens)?;
        }
        Ok(())
    }

    pub(crate) fn set_aside(
        &self,
        prompt: &str,
        row: &AttemptRow,
        money: Money,
        now: jiff::Timestamp,
    ) -> Result<Reservation, CrewError> {
        Ok(Reservation {
            id: prompt
                .parse()
                .map_err(|_| CrewError::Damaged("a prompt".into()))?,
            project_id: self.project.clone(),
            run_id: row.attempt.run_id.clone(),
            attempt_id: row.attempt.id.clone(),
            held: money,
            state: ReservationState::Held,
            made_at: now,
        })
    }

    /// Notes what a prompt cost, as the provider reported it. Says which limit is
    /// reached by now, if one is. The agent must then be stopped.
    ///
    /// It can come late, and it can come again. The last report counts, once.
    pub fn after_prompt(
        &self,
        project: &ProjectStore,
        prompt: &ReservationId,
        cost: Cost,
        tokens: Tokens,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Option<Reached>, CrewError> {
        let (attempt, quiet, reached) = self.book.change(|page| {
            let mut one = page.use_of(prompt.as_str())?;
            let cost = believed(cost, &one.model, page.rate(&one.model)?.as_ref(), &tokens);
            // Told a second time, it cannot have used less than was said before.
            let cost = match (one.state, one.cost.take()) {
                (UseState::Settled, Some(before)) => more(before, cost),
                _ => cost,
            };
            one.state = UseState::Settled;
            one.tokens = Tokens {
                input: one.tokens.input.max(tokens.input),
                output: one.tokens.output.max(tokens.output),
            };
            if let Some(reservation) = &mut one.reservation {
                reservation.state = ReservationState::Settled { cost: cost.clone() };
            }
            one.cost = Some(cost);
            let reached = self.count_again(page, project, prompt, &one, day, now)?;
            // A report can come again while the next prompt is under way.
            let mut open = page.uses_under_way()?.into_iter();
            let quiet = !open.any(|(_, other)| other.attempt == one.attempt);
            Ok((one.attempt, quiet, reached))
        })?;
        if quiet {
            self.stop_listening(&attempt);
        }
        Ok(reached)
    }

    /// Notes what a prompt under way has cost so far. Says which limit is reached,
    /// and then the agent must be stopped, although the prompt is not over.
    pub fn during_prompt(
        &self,
        project: &ProjectStore,
        prompt: &ReservationId,
        so_far: Option<Money>,
        tokens: Tokens,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Option<Reached>, CrewError> {
        self.book.change(|page| {
            let mut one = page.use_of(prompt.as_str())?;
            if one.state != UseState::Held {
                return Ok(None);
            }
            if let Some(money) = so_far {
                match one.so_far.iter_mut().find(|m| m.currency == money.currency) {
                    // It cannot become less.
                    Some(m) => m.millionths = m.millionths.max(money.millionths),
                    None => one.so_far.push(money),
                }
            }
            one.tokens = Tokens {
                input: one.tokens.input.max(tokens.input),
                output: one.tokens.output.max(tokens.output),
            };
            self.count_again(page, project, prompt, &one, day, now)
        })
    }

    /// Saves what a prompt used, and says which limit that reaches. Money above the
    /// limit of the run is put into the history.
    fn count_again(
        &self,
        page: &Page,
        project: &ProjectStore,
        prompt: &ReservationId,
        one: &Use,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Option<Reached>, CrewError> {
        let run = page.run(&one.run)?;
        let over = |page: &Page| -> Result<u64, CrewError> {
            let over = page.used_by_run(&run.id)?.reported.over(&run.budget);
            Ok(over.map_or(0, |m| m.millionths))
        };
        let before = over(page)?;
        page.change_use(prompt.as_str(), one)?;
        let used = page.used_by_run(&run.id)?.reported;
        if let Some(money) = used.over(&run.budget)
            && money.millionths > before
        {
            let problem = Problem {
                kind: ProblemKind::Other,
                message: format!(
                    "This run is {} over its limit on money, because a prompt that was under way cost more than expected. No new prompt starts. Raise the limit to go on.",
                    in_words(&money)
                ),
            };
            let body = Body::ProblemReported(ProblemReported {
                problem,
                retrying: false,
            });
            self.say(page, self.about_run(&run.id), body, now)?;
        }
        // A limit on prompts keeps the next one back. This one was let through.
        let stops = |budget: &Budget| Budget {
            prompts: budget.prompts.filter(|_| one.state != UseState::Held),
            ..budget.clone()
        };
        if let Some(reached) = used.reached(&stops(&run.budget), "this run") {
            return Ok(Some(reached));
        }
        let task = page.attempt(&one.attempt)?.attempt.task_id;
        // The user may have removed the task by now.
        if let Some(budget) = self.task(project, &task).ok().and_then(|t| t.budget) {
            let used = page.used_by_task(&self.project, &task)?.reported;
            if let Some(reached) = used.reached(&stops(&budget), "this task") {
                return Ok(Some(reached));
            }
        }
        Ok(match day {
            Some(day) => page
                .used_since(day.began)?
                .reported
                .reached(&stops(&day.budget), "today"),
            None => None,
        })
    }

    /// Gives back what was set aside for a prompt that certainly never left.
    pub fn never_left(&self, prompt: &ReservationId) -> Result<(), CrewError> {
        let attempt = self.book.change(|page| {
            let mut one = page.use_of(prompt.as_str())?;
            if one.state != UseState::Held {
                return Err(CrewError::NotNow("This prompt is over already.".into()));
            }
            one.state = UseState::Released;
            if let Some(reservation) = &mut one.reservation {
                reservation.state = ReservationState::Released;
            }
            page.change_use(prompt.as_str(), &one)?;
            Ok(one.attempt)
        })?;
        self.stop_listening(&attempt);
        Ok(())
    }

    /// What a run has used so far.
    pub fn used(&self, run: &RunId) -> Result<Used, CrewError> {
        self.book.read(|page| Ok(page.used_by_run(run)?.all))
    }

    /// Minutes of a run are minutes on the clock. Those of a task are the minutes
    /// that somebody worked on it.
    fn time_left(
        &self,
        page: &Page,
        run: &RunRow,
        row: &AttemptRow,
        task_budget: Option<&Budget>,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let over = |minutes: Option<u32>, seconds: i64| {
            minutes.is_some_and(|m| seconds >= i64::from(m) * 60)
        };
        if over(run.budget.minutes, seconds(run.started_at, now)) {
            return Err(CrewError::OverBudget("the time of this run".into()));
        }
        if let Some(minutes) = task_budget.and_then(|b| b.minutes) {
            let worked = page
                .attempts(&self.project)?
                .iter()
                .map(|r| &r.attempt)
                .filter(|a| a.task_id == row.attempt.task_id && a.helps.is_none())
                .map(|a| seconds(a.started_at, a.ended_at.unwrap_or(now)))
                .sum();
            if over(Some(minutes), worked) {
                return Err(CrewError::TaskLimit {
                    why: "It reached the limit for the time of this task.".into(),
                    passes: false,
                });
            }
        }
        Ok(())
    }

    /// Counts prompts that nobody saw the end of in full.
    pub(crate) fn settle_open(
        &self,
        page: &Page,
        attempt: &AttemptId,
        why: &str,
    ) -> Result<(), CrewError> {
        for (id, mut one) in page.open_uses(attempt)? {
            one.state = UseState::Settled;
            if one.cost.is_none() {
                let cost = Cost::Unknown { reason: why.into() };
                if let Some(reservation) = &mut one.reservation {
                    reservation.state = ReservationState::Settled { cost: cost.clone() };
                }
                one.cost = Some(cost);
            }
            page.change_use(&id, &one)?;
        }
        Ok(())
    }

    // Endings ----------------------------------------------------------------

    /// Finds attempts that must end: the lease ran out, or the time is up. Call it
    /// every few seconds.
    ///
    /// End the program of each, and only then call [`Crew::cut`] for it. Until that,
    /// it is given back every time, and nobody else gets its task. When the lease ran
    /// out, nothing that the agent does from now on counts.
    pub fn look_after(
        &self,
        project: &ProjectStore,
        now: jiff::Timestamp,
    ) -> Result<Vec<EndNow>, CrewError> {
        let mut looked = self.looked.lock().unwrap_or_else(PoisonError::into_inner);
        let last = looked.replace(now);
        drop(looked);
        // All of them, or an error that says that none could be looked at.
        self.book.change(|page| {
            let mut end = Vec::new();
            for mut row in page.attempts(&self.project)? {
                if row.attempt.state != AttemptState::Running || row.attempt.helps.is_some() {
                    continue;
                }
                let run = page.run(&row.attempt.run_id)?;
                if !row.given_up {
                    let lease = page.lease(&self.project, &row.attempt.task_id)?;
                    let lease = lease.filter(|l| l.attempt_id == row.attempt.id);
                    let held = match lease {
                        Some(l) if l.until > now => true,
                        // Nobody looked for a while, as when the computer slept. The
                        // agent slept too, so it has time to answer first.
                        Some(mut l)
                            if !row.waited
                                && last.is_some_and(|last| {
                                    let gap = seconds(last, now).unsigned_abs();
                                    l.until > last && gap >= run.limits.lease.as_secs() / 2
                                }) =>
                        {
                            l.until = until(now, &run.limits);
                            page.save_lease(&self.project, &l)?;
                            row.waited = true;
                            page.save_attempt(&self.project, &row)?;
                            true
                        }
                        _ => false,
                    };
                    if !held {
                        row.given_up = true;
                        page.save_attempt(&self.project, &row)?;
                    }
                }
                let why = if row.given_up {
                    "It stopped answering.".to_owned()
                } else {
                    let task = self.task(project, &row.attempt.task_id).ok();
                    let budget = task.as_ref().and_then(|t| t.budget.as_ref());
                    match self.time_left(page, &run, &row, budget, now) {
                        Err(CrewError::OverBudget(what)) => {
                            format!("It reached the limit for {what}.")
                        }
                        Err(CrewError::TaskLimit { why, .. }) => why,
                        Err(e) => return Err(e),
                        Ok(()) => continue,
                    }
                };
                let helpers = helpers(page, &row)?.into_iter().map(|h| h.attempt.id);
                let all = std::iter::once(row.attempt.id).chain(helpers);
                end.extend(all.map(|attempt| EndNow {
                    attempt,
                    why: why.clone(),
                }));
            }
            Ok(end)
        })
    }

    /// Notes that an attempt is over without handing anything in. Its program must
    /// have ended. Its work so far is kept, and its helpers end with it.
    ///
    /// When its work could not be saved, this says so, and it is over all the same.
    /// The work is then still in its copy.
    pub fn cut(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        cut: Cut,
        why: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let row = self.book.read(|page| page.attempt(attempt))?;
        if row.attempt.state == AttemptState::Running {
            self.end_attempt(project, row, cut, why, now, false)?;
        }
        Ok(())
    }

    /// Gives every attempt that ended by this: itself, and its helpers. With
    /// `go_on`, the next attempt goes on from its work without asking the user.
    pub(crate) fn end_attempt(
        &self,
        project: &mut ProjectStore,
        mut row: AttemptRow,
        cut: Cut,
        why: &str,
        now: jiff::Timestamp,
        go_on: bool,
    ) -> Result<Vec<AttemptId>, CrewError> {
        let id = row.attempt.id.clone();
        // From here on nothing it hands in is taken, even while its work is saved.
        row.given_up = true;
        self.book.change(|page| {
            let mut now = page.attempt(&id)?;
            now.given_up = true;
            page.save_attempt(&self.project, &now)
        })?;
        let kept = self.keep_work(&mut row);
        let mut ended = vec![id.clone()];
        self.book.change(|page| {
            for helper in helpers(page, &row)? {
                let id = helper.attempt.id.clone();
                self.settle_open(page, &id, "It was cut short.")?;
                self.cut_short(page, helper, cut, why, now, true)?;
                self.stop_listening(&id);
                ended.push(id);
            }
            self.settle_open(page, &id, "It was cut short.")?;
            // `before_prompt` may have been first.
            row.attempt.prompt_sent |= page.attempt(&id)?.attempt.prompt_sent;
            // Only if nothing of it is missing.
            row.carry_on = go_on && kept.is_ok() && row.work.is_some();
            self.cut_short(page, row, cut, why, now, true)
        })?;
        self.stop_listening(&id);
        self.deliver(project)?;
        kept?;
        Ok(ended)
    }

    /// Writes down that an attempt was cut short, and what becomes of its task.
    /// `tell` is false when the history says so by itself.
    fn cut_short(
        &self,
        page: &Page,
        mut row: AttemptRow,
        cut: Cut,
        why: &str,
        now: jiff::Timestamp,
        tell: bool,
    ) -> Result<(), CrewError> {
        let attempt = &mut row.attempt;
        let (state, task) = match cut {
            Cut::Stopped => (AttemptState::Stopped, TaskState::Interrupted),
            Cut::Failed => (AttemptState::Failed, TaskState::Failed),
            // Nothing was asked of any model, so nothing can be done or paid twice.
            Cut::Interrupted if !attempt.prompt_sent || row.carry_on => {
                (AttemptState::Interrupted, TaskState::Queued)
            }
            Cut::Interrupted => (AttemptState::Interrupted, TaskState::Interrupted),
        };
        // It had not begun yet to go on from an earlier attempt, so the next one does.
        if task == TaskState::Queued && attempt.continues.is_some() {
            row.carry_on = row.work.is_some();
        }
        attempt.state = state;
        attempt.ended_at = Some(now);
        row.ended_because = Some(why.into());
        page.save_attempt(&self.project, &row)?;
        if tell {
            self.say_ended(page, &row, Some(why.into()), now)?;
        }
        let attempt = &row.attempt;
        if attempt.helps.is_none() {
            let state = (task, Some(why.into()));
            self.set_task(page, &attempt.run_id, &attempt.task_id, state, now)?;
        }
        Ok(())
    }

    pub(crate) fn say_ended(
        &self,
        page: &Page,
        row: &AttemptRow,
        reason: Option<String>,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let attempt = &row.attempt;
        let uses = page.uses_of_attempt(&attempt.id)?;
        let (cost, tokens) = total(&uses);
        let body = Body::AttemptEnded(AttemptEnded {
            state: attempt.state,
            reason,
            cost,
            tokens,
        });
        self.say(page, self.about(attempt), body, now)
    }

    /// Notes that a helper has finished. What it did is in the copy of the agent it
    /// helps.
    pub fn helper_done(
        &self,
        project: &mut ProjectStore,
        helper: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut row = self.holder(page, helper)?;
            if row.attempt.helps.is_none() {
                return Err(CrewError::NotNow("This is not a helper.".into()));
            }
            self.settle_open(page, helper, "It was not reported.")?;
            self.stop_listening(helper);
            row.attempt.state = AttemptState::Submitted;
            row.attempt.ended_at = Some(now);
            page.save_attempt(&self.project, &row)?;
            self.say_ended(page, &row, None, now)
        })?;
        self.deliver(project)
    }

    /// What the user wants to do with a task that was cut short, failed or was
    /// dropped. Nothing of it happens by itself.
    pub fn choose(
        &self,
        project: &mut ProjectStore,
        task: &TaskId,
        choice: Choice,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.deliver(project)?;
        let known = self.task(project, task)?;
        let state = known.state;
        let open = matches!(
            state,
            TaskState::Interrupted | TaskState::Failed | TaskState::Cancelled
        ) || self.book.read(|page| self.nobody_has(page, &known))?;
        if !open
            && !(choice == Choice::Drop && matches!(state, TaskState::Queued | TaskState::Blocked))
        {
            return Err(CrewError::NotNow(
                "This task is being worked on, or is done already.".into(),
            ));
        }
        self.book.change(|page| {
            let last = page
                .attempts(&self.project)?
                .into_iter()
                .rfind(|row| row.attempt.task_id == *task && row.attempt.helps.is_none());
            let run = match &last {
                Some(row) => row.attempt.run_id.clone(),
                None => {
                    page.runs(&self.project)?
                        .pop()
                        .ok_or(CrewError::Unknown("run"))?
                        .id
                }
            };
            if choice == Choice::Continue && last.as_ref().is_none_or(|row| row.work.is_none()) {
                return Err(CrewError::NotNow(
                    "Nothing was saved of the last attempt. Restart the task instead.".into(),
                ));
            }
            if let Some(mut row) = last {
                row.carry_on = choice == Choice::Continue;
                page.save_attempt(&self.project, &row)?;
            }
            let to = if choice == Choice::Drop {
                TaskState::Cancelled
            } else {
                TaskState::Queued
            };
            self.change_task(page, &run, task, (to, None), true, now)?;
            if to == TaskState::Queued {
                let mut tasks = project.project().tasks.clone();
                for t in tasks.iter_mut().filter(|t| t.id == *task) {
                    t.state = to;
                }
                for behind in graph::freed(&tasks, task) {
                    self.set_task(page, &run, &behind, (TaskState::Queued, None), now)?;
                }
            }
            Ok(())
        })?;
        self.deliver(project)
    }

    // Looking ----------------------------------------------------------------

    pub(crate) fn task(&self, project: &ProjectStore, id: &TaskId) -> Result<Task, CrewError> {
        let tasks = &project.project().tasks;
        tasks
            .iter()
            .find(|t| t.id == *id)
            .cloned()
            .ok_or(CrewError::Unknown("task"))
    }

    /// The agents of a run that hold a task, each with why it must not go on if the user
    /// dropped the task or no longer allows its model.
    pub(crate) fn at_work(
        &self,
        project: &ProjectStore,
        run: &RunId,
    ) -> Result<Vec<(AttemptId, Option<CrewError>)>, CrewError> {
        self.book.read(|page| {
            let approved = page.approved(&self.project)?;
            let rows = running(page, run)?.into_iter();
            let agents = rows.filter(|r| r.attempt.helps.is_none());
            Ok(agents
                .map(|row| {
                    let why = match (self.wanted(project, &row.attempt.task_id), &row.model) {
                        (Err(e), _) => Some(e),
                        (Ok(task), Some(model))
                            if !approved.models(task.discipline).contains(model) =>
                        {
                            Some(CrewError::NotApproved(model.to_string()))
                        }
                        _ => None,
                    };
                    (row.attempt.id, why)
                })
                .collect())
        })
    }

    /// Whether handed in work is nothing, with no condition that could show that the
    /// task is done.
    pub(crate) fn nothing_done(
        &self,
        project: &ProjectStore,
        attempt: &AttemptId,
    ) -> Result<bool, CrewError> {
        let row = self.attempt(attempt)?;
        Ok(row.nothing_done
            && self
                .wanted(project, &row.attempt.task_id)
                .is_ok_and(|task| task.done_when.is_empty()))
    }

    /// The task, if there is still somebody who wants it done.
    pub(crate) fn wanted(&self, project: &ProjectStore, id: &TaskId) -> Result<Task, CrewError> {
        match self.task(project, id) {
            Ok(task) if task.state != TaskState::Cancelled => Ok(task),
            _ => Err(CrewError::Dropped),
        }
    }

    pub fn attempt(&self, id: &AttemptId) -> Result<AttemptRow, CrewError> {
        self.book.read(|page| page.attempt(id))
    }

    /// Every attempt in this project, the oldest first.
    pub fn attempts(&self) -> Result<Vec<AttemptRow>, CrewError> {
        self.book.read(|page| page.attempts(&self.project))
    }
}

fn draft(event: openform_contracts::event::Event) -> Result<Draft, CrewError> {
    let body = event
        .known()
        .cloned()
        .ok_or_else(|| CrewError::Damaged("an event that was not sent yet".into()))?;
    Ok(Draft {
        event_id: event.event_id,
        timestamp: event.timestamp,
        source: event.source,
        context: event.context,
        body,
    })
}

fn new_row(attempt: Attempt, title: String, model: &Model) -> AttemptRow {
    AttemptRow {
        attempt,
        title,
        base: None,
        work: None,
        left_out: vec![],
        vetted: None,
        decided: vec![],
        carry_on: false,
        passed: vec![],
        plan: None,
        placed: None,
        prepared: None,
        withheld: vec![],
        made: vec![],
        made_records: vec![],
        agreed: vec![],
        unwanted: vec![],
        waited: false,
        given_up: false,
        has_copy: false,
        model: Some(model.clone()),
        ended_because: None,
        refused: false,
        given: None,
        nothing_done: false,
        conditions: None,
        proposal: None,
        proposed: vec![],
        said: vec![],
        results: vec![],
        handover: None,
    }
}

pub(crate) fn running(page: &Page, run: &RunId) -> Result<Vec<AttemptRow>, CrewError> {
    let mut rows = page.attempts_of(run)?;
    rows.retain(|r| r.attempt.state == AttemptState::Running);
    Ok(rows)
}

/// How many agents may still join. Helpers have a limit of their own.
fn free(page: &Page, run: &RunRow) -> Result<u32, CrewError> {
    let working = running(page, &run.id)?;
    let agents = working.iter().filter(|r| r.attempt.helps.is_none()).count();
    Ok(run.limits.at_once.saturating_sub(agents as u32))
}

pub(crate) fn helpers(page: &Page, row: &AttemptRow) -> Result<Vec<AttemptRow>, CrewError> {
    let mut rows = running(page, &row.attempt.run_id)?;
    rows.retain(|r| r.attempt.helps.as_ref() == Some(&row.attempt.id));
    Ok(rows)
}

fn no_cap_and_cap(without_cap: bool, budget: &Budget) -> Result<(), CrewError> {
    if without_cap && budget.money.is_some() {
        return Err(CrewError::NotNow(
            "A run has a limit on money, or it has none. It cannot be both.".into(),
        ));
    }
    Ok(())
}

fn seconds(from: jiff::Timestamp, to: jiff::Timestamp) -> i64 {
    to.as_second().saturating_sub(from.as_second()).max(0)
}

pub(crate) fn until(now: jiff::Timestamp, limits: &Limits) -> jiff::Timestamp {
    // Only at the end of time does this not fit.
    now.checked_add(limits.lease)
        .unwrap_or(jiff::Timestamp::MAX)
}

/// The changes in steps that wait, and those of a merge that did not come to its end.
fn untold(book: &Book, store: &Store, project: &ProjectId) -> Result<Vec<RecordChange>, CrewError> {
    let (steps, rows) = book.read(|page| Ok((page.unsent(project)?, page.attempts(project)?)))?;
    let mut all = Vec::new();
    for step in steps {
        match step {
            Step::Event { event } => {
                if let Some(Body::ProjectChanged(changed)) = event.known() {
                    all.extend(changed.changes.iter().cloned());
                }
            }
            Step::Task { task, to, .. } => all.extend(to.map(|to| RecordChange {
                target: RecordRef::Task(task),
                revision: Some(to),
            })),
        }
    }
    for sha in rows.iter().filter_map(|row| row.plan.as_ref()) {
        all.extend(crate::work::planned_changes(store, sha)?);
    }
    Ok(all)
}
