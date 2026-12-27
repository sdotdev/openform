//! The crew of one project: runs, attempts, leases and prompts. How work comes
//! back is in `work.rs`.

use std::collections::BTreeSet;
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
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::run::{
    Attempt, AttemptState, Budget, Cost, Lease, Reservation, ReservationState, Tokens,
};
use openform_core::history::Stream;
use openform_core::{ProjectError, ProjectStore};

use crate::book::{AttemptRow, Book, Limits, Page, RunRow, RunState, Step, Use, UseState, event};
use crate::budget::{Day, Price, Used, total};
use crate::error::CrewError;
use crate::fit;
use crate::graph;
use crate::leave_out::LeftOut;
use crate::tree::Store;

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
    /// Work that could not be read or saved, in words. It is still in its copy.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    /// A few words, such as "Build the desk arm".
    pub name: String,
    pub by: Asker,
    pub budget: Budget,
    pub limits: Limits,
    /// Files that the user lets agents see although they look like secrets.
    pub allowed: Vec<ProjectPath>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Ready {
    pub tasks: Vec<TaskId>,
    /// How many agents may still join in now.
    pub free: u32,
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
}

#[derive(Debug, Clone, PartialEq)]
pub struct Allowed {
    /// Pass it back when the prompt is over.
    pub prompt: ReservationId,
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

/// What the user wants to do with a task that did not end well.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choice {
    /// A new attempt goes on from the work so far.
    Continue,
    /// A new attempt starts from the project. The old work is kept.
    Restart,
    /// Nobody does it. The old work is kept until it is discarded.
    Drop,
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
        };
        let recovered = crew.recover(project, now)?;
        Ok((crew, recovered))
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
        found.strays = self.strays(&rows)?;
        for mut row in rows {
            let id = row.attempt.id.clone();
            let working = row.attempt.state == AttemptState::Running;
            if working && row.base.is_none() && row.attempt.helps.is_none() {
                // Its copy was never finished, and no agent has seen it.
                self.remove_copy(&id)?;
                self.book.change(|page| page.forget_attempt(&id))?;
                continue;
            }
            if working {
                let said = !unsaid(&|context, body| {
                    matches!(body, Body::AttemptStarted(_))
                        && context.attempt_id.as_ref() == Some(&id)
                });
                let why = "openform closed before this finished.";
                if let Err(problem) = self.keep_work(&mut row) {
                    found.problems.push(format!("{}: {problem}", row.title));
                }
                self.book.change(|page| {
                    self.settle_open(page, &id, "openform closed before the cost was known.")?;
                    row.passed.clear();
                    self.cut_short(page, row, Cut::Interrupted, why, now, !said)
                })?;
                found.interrupted.push(id);
            } else if row.plan.is_some() {
                if self.finish_merge(project, row, now)? {
                    found.merged.push(id);
                }
            } else if !row.has_copy {
                self.remove_copy(&id)?;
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
            self.book.change(|page| {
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
            })?;
        }
        self.deliver(project)?;
        if found.strays.is_empty() {
            let _files = self.hold_files();
            self.tidy()?;
        }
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
        (state, reason): (TaskState, Option<String>),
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
            event: event(Draft::new(self.source, now, context, body)),
            changed: EventId::new(),
        };
        page.send(&self.project, &step)
    }

    /// Sends what was written down: task states to the project folder, and events
    /// to the history. When something is in the way it stays written down, and the
    /// next call goes on from there.
    pub fn deliver(&self, project: &mut ProjectStore) -> Result<(), CrewError> {
        while let Some((n, step)) = self.book.read(|page| page.next_step(&self.project))? {
            let drafts = match step {
                Step::Event { event } => vec![draft(*event)?],
                Step::Task {
                    task,
                    state,
                    event,
                    changed,
                } => self.deliver_task(project, &task, state, draft(*event)?, changed)?,
            };
            self.events.add(drafts).map_err(CrewError::History)?;
            crate::disk::step();
            self.book.change(|page| page.sent(n))?;
        }
        Ok(())
    }

    fn deliver_task(
        &self,
        project: &mut ProjectStore,
        id: &TaskId,
        state: TaskState,
        mut said: Draft,
        changed: EventId,
    ) -> Result<Vec<Draft>, CrewError> {
        let target = RecordRef::Task(id.clone());
        let read = project.read(std::slice::from_ref(&target))?;
        self.note(read.notices);
        // The user may have removed the task. That it was worked on still happened.
        let Some(now) = read.records.into_iter().next() else {
            return Ok(vec![said]);
        };
        let ProjectRecord::Task(mut task) = now.record else {
            return Ok(vec![said]);
        };
        if let Body::TaskChanged(body) = &mut said.body {
            body.waits_for = graph::missing(&project.project().tasks, &task);
        }
        let mut drafts = Vec::new();
        let context = Context {
            agent_id: None,
            ..said.context.clone()
        };
        let mut revision = Some(now.revision.clone());
        if task.state != state {
            task.state = state;
            let edit = Edit::Write {
                record: Box::new(ProjectRecord::Task(task)),
                based_on: Some(now.revision),
            };
            let done = project.change(&[edit], &ChangedBy::Openform)?;
            self.note(done.notices);
            if !done.outside.is_empty() {
                let body = Body::ProjectChanged(ProjectChanged {
                    by: ChangedBy::Outside,
                    changes: done.outside,
                });
                drafts.push(Draft::new(
                    said.source,
                    said.timestamp,
                    context.clone(),
                    body,
                ));
            }
            revision = done.changes.into_iter().next().and_then(|c| c.revision);
        }
        let body = Body::ProjectChanged(ProjectChanged {
            by: ChangedBy::Openform,
            changes: vec![openform_contracts::record::RecordChange { target, revision }],
        });
        drafts.push(Draft {
            event_id: changed,
            ..Draft::new(said.source, said.timestamp, context, body)
        });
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
        let run = RunRow {
            id: RunId::new(),
            state: RunState::Going,
            budget: plan.budget,
            limits: plan.limits,
            allowed: plan.allowed,
            started_at: now,
        };
        self.book.change(|page| {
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
        self.deliver(project)?;
        Ok(run.id)
    }

    pub fn run(&self, run: &RunId) -> Result<RunRow, CrewError> {
        self.book.read(|page| page.run(run))
    }

    /// Changes the limits of a run that is going. Only the user may ask for this.
    pub fn set_limits(
        &self,
        run: &RunId,
        budget: Budget,
        limits: Limits,
        by: &ChangedBy,
    ) -> Result<(), CrewError> {
        if matches!(by, ChangedBy::Agent { .. }) {
            return Err(CrewError::NotForAgents("change the limits of its own run"));
        }
        self.book.change(|page| {
            let mut run = page.run(run)?;
            run.budget = budget;
            run.limits = limits;
            page.save_run(&self.project, &run)
        })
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
            let tasks = if run.state == RunState::Going {
                graph::ready(&project.project().tasks)
            } else {
                vec![]
            };
            Ok(Ready { tasks, free })
        })
    }

    /// Gives a task to an agent, with a copy of the project to work in.
    pub fn begin(
        &self,
        project: &mut ProjectStore,
        run: &RunId,
        task: &TaskId,
        agent: &AgentId,
        from: Asker,
        now: jiff::Timestamp,
    ) -> Result<Begun, CrewError> {
        let ready = self.ready(project, run, now)?;
        if !ready.tasks.contains(task) {
            return Err(CrewError::NotNow(
                "This task cannot start now. It is taken, it waits for another, or the run is paused."
                    .into(),
            ));
        }
        let title = self.task(project, task)?.title;
        let (mut row, lease, continued) = self.book.change(|page| {
            let run = page.run(run)?;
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
            let row = new_row(attempt, title);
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
        self.book.change(|page| {
            page.save_attempt(&self.project, &row)?;
            let body = Body::AttemptStarted(AttemptStarted {
                title: row.title.clone(),
                from,
                helps: None,
                continues: row.attempt.continues.clone(),
            });
            self.say(page, self.about(&row.attempt), body, now)?;
            self.set_task(page, run, task, (TaskState::Running, None), now)
        })?;
        self.deliver(project)?;
        Ok(Begun {
            folder: self.copy_folder(&row.attempt.id),
            attempt: row.attempt,
            lease,
            left_out: row.left_out,
        })
    }

    /// Adds a helper to an attempt. It works in the same copy, on the same task and
    /// the same budget, and what it does is handed in by the agent it helps.
    pub fn help(
        &self,
        project: &mut ProjectStore,
        parent: &AttemptId,
        agent: &AgentId,
        now: jiff::Timestamp,
    ) -> Result<Attempt, CrewError> {
        let helper = self.book.change(|page| {
            let row = self.holder(page, parent, now)?;
            if row.attempt.helps.is_some() {
                return Err(CrewError::NotNow(
                    "A helper cannot have helpers of its own.".into(),
                ));
            }
            let run = page.run(&row.attempt.run_id)?;
            if run.state != RunState::Going {
                return Err(CrewError::NotNow("This run is paused or ending.".into()));
            }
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
            let helper = new_row(attempt, row.title);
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
    pub fn renew(&self, attempt: &AttemptId, now: jiff::Timestamp) -> Result<Lease, CrewError> {
        self.book.change(|page| {
            let row = self.holder(page, attempt, now)?;
            let run = page.run(&row.attempt.run_id)?;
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
    pub(crate) fn holder(
        &self,
        page: &Page,
        id: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<AttemptRow, CrewError> {
        let row = page.attempt(id)?;
        if row.attempt.state != AttemptState::Running {
            return Err(CrewError::LeaseOver);
        }
        let holds = row.attempt.helps.as_ref().unwrap_or(id);
        let lease = page.lease(&self.project, &row.attempt.task_id)?;
        if lease.is_none_or(|l| l.attempt_id != *holds || l.until <= now) {
            return Err(CrewError::LeaseOver);
        }
        if holds != id {
            self.holder(page, &holds.clone(), now)?;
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
            self.say(page, context, body, now)
        })?;
        self.deliver(project)
    }

    // Prompts ----------------------------------------------------------------

    /// Asks whether a prompt may leave, and sets aside the most it may cost. Send
    /// it only after this returns. It is then on the disk that it was sent, so
    /// after a crash nobody sends it again.
    pub fn before_prompt(
        &self,
        project: &ProjectStore,
        attempt: &AttemptId,
        price: Price,
        tokens: Option<u64>,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Allowed, CrewError> {
        let id = ReservationId::new();
        self.book.change(|page| {
            let mut row = self.holder(page, attempt, now)?;
            let run = page.run(&row.attempt.run_id)?;
            match run.state {
                RunState::Going => {}
                RunState::Paused => return Err(CrewError::NotNow("The run is paused.".into())),
                _ => return Err(CrewError::NotNow("The run is ending.".into())),
            }
            let budget = self.task(project, &row.attempt.task_id)?.budget;
            self.time_left(page, &run, &row, budget.as_ref(), now)?;
            let uses = page.uses_of(&run.id)?;
            Used::count(&uses).allow(&run.budget, "this run", &price, tokens)?;
            if let Some(budget) = &budget {
                let task = self.uses_of_task(page, &row.attempt.task_id)?;
                Used::count(&task).allow(budget, "this task", &price, tokens)?;
            }
            if let Some(day) = day {
                let today = page.uses_since(day.began)?;
                Used::count(&today).allow(&day.budget, "today", &price, tokens)?;
            }
            let reservation = match &price {
                Price::AtMost { money } => Some(Reservation {
                    id: id.clone(),
                    project_id: self.project.clone(),
                    run_id: run.id.clone(),
                    attempt_id: attempt.clone(),
                    held: money.clone(),
                    state: ReservationState::Held,
                    made_at: now,
                }),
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
            };
            page.save_use(id.as_str(), &self.project, now, &one)?;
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
            Ok(())
        })?;
        Ok(Allowed { prompt: id })
    }

    /// Notes what a prompt cost, as the provider reported it. Says which limit is
    /// reached by now, if one is. The agent must then be stopped.
    pub fn after_prompt(
        &self,
        project: &ProjectStore,
        prompt: &ReservationId,
        cost: Cost,
        tokens: Tokens,
        day: Option<&Day>,
        now: jiff::Timestamp,
    ) -> Result<Option<String>, CrewError> {
        self.book.change(|page| {
            let mut one = page.use_of(prompt.as_str())?;
            // A late report corrects an earlier one, and is not a second cost.
            one.state = UseState::Settled;
            one.tokens = tokens;
            if let Some(reservation) = &mut one.reservation {
                reservation.state = ReservationState::Settled { cost: cost.clone() };
            }
            one.cost = Some(cost);
            page.save_use(prompt.as_str(), &self.project, now, &one)?;
            let run = page.run(&one.run)?;
            if let Some(what) =
                Used::count(&page.uses_of(&run.id)?).reached(&run.budget, "this run")
            {
                return Ok(Some(what));
            }
            let task = page.attempt(&one.attempt)?.attempt.task_id;
            // The user may have removed the task by now.
            if let Some(budget) = self.task(project, &task).ok().and_then(|t| t.budget) {
                let uses = self.uses_of_task(page, &task)?;
                if let Some(what) = Used::count(&uses).reached(&budget, "this task") {
                    return Ok(Some(what));
                }
            }
            Ok(match day {
                Some(day) => {
                    Used::count(&page.uses_since(day.began)?).reached(&day.budget, "today")
                }
                None => None,
            })
        })
    }

    /// Gives back what was set aside for a prompt that certainly never left.
    pub fn never_left(
        &self,
        prompt: &ReservationId,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.book.change(|page| {
            let mut one = page.use_of(prompt.as_str())?;
            if one.state != UseState::Held {
                return Err(CrewError::NotNow("This prompt is over already.".into()));
            }
            one.state = UseState::Released;
            if let Some(reservation) = &mut one.reservation {
                reservation.state = ReservationState::Released;
            }
            page.save_use(prompt.as_str(), &self.project, now, &one)
        })
    }

    /// What a run has used so far.
    pub fn used(&self, run: &RunId) -> Result<Used, CrewError> {
        self.book.read(|page| Ok(Used::count(&page.uses_of(run)?)))
    }

    fn uses_of_task(&self, page: &Page, task: &TaskId) -> Result<Vec<Use>, CrewError> {
        let mut found = Vec::new();
        let rows = page.attempts(&self.project)?;
        let mine: Vec<&AttemptRow> = rows.iter().filter(|r| r.attempt.task_id == *task).collect();
        let runs: BTreeSet<&RunId> = mine.iter().map(|r| &r.attempt.run_id).collect();
        for run in runs {
            let uses = page.uses_of(run)?;
            found.extend(
                uses.into_iter()
                    .filter(|u| mine.iter().any(|r| r.attempt.id == u.attempt)),
            );
        }
        Ok(found)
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
                return Err(CrewError::OverBudget("the time of this task".into()));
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
            page.save_use(&id, &self.project, jiff::Timestamp::UNIX_EPOCH, &one)?;
        }
        Ok(())
    }

    // Endings ----------------------------------------------------------------

    /// Finds attempts that must end: the lease ran out, or the time is up. Call it
    /// every few seconds.
    ///
    /// An attempt whose lease ran out is over when this returns, and nothing it
    /// does after that counts. Its program must be ended. The others go on until
    /// [`Crew::cut`] is called for them.
    pub fn look_after(
        &self,
        project: &mut ProjectStore,
        now: jiff::Timestamp,
    ) -> Result<Vec<EndNow>, CrewError> {
        let mut end = Vec::new();
        let rows = self.book.read(|page| page.attempts(&self.project))?;
        for row in rows {
            if row.attempt.state != AttemptState::Running || row.attempt.helps.is_some() {
                continue;
            }
            let id = row.attempt.id.clone();
            let held = self.book.read(|page| {
                let held = self.holder(page, &id, now).is_ok();
                let run = page.run(&row.attempt.run_id)?;
                let budget = self.task(project, &row.attempt.task_id).ok();
                let budget = budget.as_ref().and_then(|t| t.budget.as_ref());
                Ok(match self.time_left(page, &run, &row, budget, now) {
                    _ if !held => Err(true),
                    Err(CrewError::OverBudget(what)) => Ok(Some(what)),
                    Err(_) => Err(false),
                    Ok(()) => Ok(None),
                })
            })?;
            match held {
                Err(true) => {
                    let why = "It stopped answering.".to_owned();
                    let more = self.end_attempt(project, row, Cut::Interrupted, &why, now)?;
                    end.extend(more.into_iter().map(|attempt| EndNow {
                        attempt,
                        why: why.clone(),
                    }));
                }
                Ok(Some(what)) => end.push(EndNow {
                    attempt: id,
                    why: format!("It reached the limit for {what}."),
                }),
                _ => {}
            }
        }
        Ok(end)
    }

    /// Notes that an attempt is over without handing anything in. Its program must
    /// have ended. Its work so far is kept, and its helpers end with it.
    pub fn cut(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        cut: Cut,
        why: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let row = self.book.read(|page| page.attempt(attempt))?;
        // The lease may have run out a moment ago, and then it is over already.
        if row.attempt.state == AttemptState::Running {
            self.end_attempt(project, row, cut, why, now)?;
        }
        Ok(())
    }

    /// Gives every attempt that ended by this: itself, and its helpers.
    fn end_attempt(
        &self,
        project: &mut ProjectStore,
        mut row: AttemptRow,
        cut: Cut,
        why: &str,
        now: jiff::Timestamp,
    ) -> Result<Vec<AttemptId>, CrewError> {
        let id = row.attempt.id.clone();
        // From here on nothing it hands in is taken, even while its work is saved.
        self.book.change(|page| self.let_go(page, &row, now))?;
        let kept = self.keep_work(&mut row);
        let mut ended = vec![id.clone()];
        self.book.change(|page| {
            for helper in helpers(page, &row)? {
                let id = helper.attempt.id.clone();
                self.settle_open(page, &id, "It was cut short.")?;
                self.cut_short(page, helper, cut, why, now, true)?;
                ended.push(id);
            }
            self.settle_open(page, &id, "It was cut short.")?;
            // `before_prompt` may have been first.
            row.attempt.prompt_sent |= page.attempt(&id)?.attempt.prompt_sent;
            self.cut_short(page, row, cut, why, now, true)
        })?;
        self.deliver(project)?;
        kept?;
        Ok(ended)
    }

    /// Ends the lease now, if this attempt has it.
    fn let_go(&self, page: &Page, row: &AttemptRow, now: jiff::Timestamp) -> Result<(), CrewError> {
        if let Some(mut lease) = page.lease(&self.project, &row.attempt.task_id)?
            && lease.attempt_id == row.attempt.id
            && lease.until > now
        {
            lease.until = now;
            page.save_lease(&self.project, &lease)?;
        }
        Ok(())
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
            Cut::Interrupted if !attempt.prompt_sent => {
                (AttemptState::Interrupted, TaskState::Queued)
            }
            Cut::Interrupted => (AttemptState::Interrupted, TaskState::Interrupted),
        };
        // It had not begun yet to go on from an earlier attempt, so the next one does.
        if task == TaskState::Queued && attempt.continues.is_some() {
            row.carry_on = row.work.is_some();
        }
        let attempt = &mut row.attempt;
        attempt.state = state;
        attempt.ended_at = Some(now);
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
        let uses: Vec<Use> = page
            .uses_of(&attempt.run_id)?
            .into_iter()
            .filter(|u| u.attempt == attempt.id)
            .collect();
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
            let mut row = self.holder(page, helper, now)?;
            if row.attempt.helps.is_none() {
                return Err(CrewError::NotNow("This is not a helper.".into()));
            }
            self.settle_open(page, helper, "It was not reported.")?;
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
        let state = self.task(project, task)?.state;
        let open = matches!(
            state,
            TaskState::Interrupted | TaskState::Failed | TaskState::Cancelled
        );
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
            self.set_task(page, &run, task, (to, None), now)?;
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

fn new_row(attempt: Attempt, title: String) -> AttemptRow {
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
        has_copy: false,
    }
}

fn running(page: &Page, run: &RunId) -> Result<Vec<AttemptRow>, CrewError> {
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

fn seconds(from: jiff::Timestamp, to: jiff::Timestamp) -> i64 {
    to.as_second().saturating_sub(from.as_second()).max(0)
}

fn until(now: jiff::Timestamp, limits: &Limits) -> jiff::Timestamp {
    // Only at the end of time does this not fit.
    now.checked_add(limits.lease)
        .unwrap_or(jiff::Timestamp::MAX)
}
