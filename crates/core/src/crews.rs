//! The place of the crews beside the core. `openform-crew` is built on the core, so the
//! core cannot call it by name. Whoever puts the app together joins the two.

use std::sync::Arc;

use openform_contracts::command::CommandError;
use openform_contracts::id::{AttemptId, ProjectId, RunId, TaskId};
use openform_contracts::record::RecordChange;
use openform_contracts::run::{NewRun, RunNow, TaskChoice, Work, WorkDecision};

use crate::history::Stream;

/// What the user asks of the crews. The core calls none of these while it holds a
/// project, so each of them can use the core.
pub trait Crews: Send + Sync {
    /// These projects are open for changes now, each with its history. Whatever works in
    /// another one, or with another history, has to end before this returns.
    fn now_open(&self, projects: Vec<(ProjectId, Arc<Stream>)>);

    /// Ends all work in this project, and returns when nothing of it is left. The
    /// project is still open, so that the work can be kept.
    fn close(&self, project: &ProjectId);

    /// The same for all projects, because openform closes. Nothing begins after this.
    fn close_all(&self);

    /// What a crew has changed in this project and not yet told its history, such as when
    /// openform was cut short in between. The core asks this while it holds the project,
    /// so this must not use the core and must wait for nothing.
    fn untold(&self, project: &ProjectId) -> Vec<RecordChange>;

    fn start(&self, project: &ProjectId, run: NewRun) -> Result<RunNow, CommandError>;
    fn pause(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError>;
    fn resume(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError>;
    fn stop(&self, project: &ProjectId, run: &RunId) -> Result<RunNow, CommandError>;

    /// The run that goes on in this project, if there is one.
    fn read(&self, project: &ProjectId) -> Result<Option<RunNow>, CommandError>;

    fn work(&self, project: &ProjectId, attempt: &AttemptId) -> Result<Work, CommandError>;
    fn decide_work(
        &self,
        project: &ProjectId,
        attempt: &AttemptId,
        decision: WorkDecision,
    ) -> Result<(), CommandError>;
    fn decide_task(
        &self,
        project: &ProjectId,
        task: &TaskId,
        choice: TaskChoice,
    ) -> Result<(), CommandError>;
}
