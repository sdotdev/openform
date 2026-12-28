use std::io;
use std::path::Path;

use openform_contracts::command::{CommandError, ErrorCode};
use openform_core::ProjectError;

/// Why the crew could not do something. Each one says what happened, and
/// [`CrewError::next_step`] what to do about it.
#[derive(Debug, thiserror::Error)]
pub enum CrewError {
    #[error(transparent)]
    Project(#[from] ProjectError),
    #[error("{file} could not be used: {why}")]
    Disk { file: String, why: io::Error },
    #[error("openform's notes on the crew could not be used: {0}")]
    Notes(#[from] rusqlite::Error),
    #[error("openform's notes on the crew were written by a newer openform.")]
    NewerNotes,
    #[error("What openform kept of {0} is damaged.")]
    Damaged(String),
    #[error("The history could not be written: {0}")]
    History(String),
    #[error("{0} kept changing while openform read it.")]
    KeepsChanging(String),
    #[error("{0} is a link to somewhere else, and openform does not write through links.")]
    Link(String),
    /// Nothing is wrong, but it cannot be done now.
    #[error("{0}")]
    NotNow(String),
    #[error("The work or the project has changed since this was looked at.")]
    OutOfDate,
    #[error("There is no such {0}.")]
    Unknown(&'static str),
    /// The agent no longer holds its task, so nothing more is taken from it.
    #[error("This agent no longer holds its task.")]
    LeaseOver,
    #[error("This would go over the limit for {0}.")]
    OverBudget(String),
    /// Something about one task's own limit, which is in nobody else's way.
    #[error("{why}")]
    TaskLimit {
        why: String,
        /// Another prompt for the same task has set the rest aside, and may give some of
        /// it back.
        passes: bool,
    },
    #[error("This task was dropped or removed.")]
    Dropped,
    /// The user did not choose this model for this work.
    #[error("Nobody approved {0} for this work.")]
    NotApproved(String),
    /// The user said yes to this run for something else.
    #[error("Your yes to this run does not cover this agent: {0}. It was not started.")]
    NotAgreed(String),
    /// The model takes no work now.
    #[error("{0}")]
    ModelWaits(String),
    /// Somebody changed how a task is judged while an agent worked on it.
    #[error(
        "What has to be so for \u{201C}{title}\u{201D} was changed while an agent worked on it, so its work is not in your project yet. Before: {before} Now: {now}"
    )]
    Conditions {
        title: String,
        before: String,
        now: String,
    },
    /// A planning agent wrote something that openform cannot make tasks of.
    #[error("{0}")]
    Proposal(String),
    #[error("An agent may not {0}.")]
    NotForAgents(&'static str),
}

impl CrewError {
    fn code(&self) -> ErrorCode {
        match self {
            Self::Project(_) => ErrorCode::Internal,
            Self::Disk { why, .. } => match why.kind() {
                io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => ErrorCode::DiskFull,
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                    ErrorCode::NotAllowed
                }
                io::ErrorKind::NotFound => ErrorCode::NotFound,
                _ => ErrorCode::Internal,
            },
            Self::Notes(_) | Self::History(_) | Self::KeepsChanging(_) => ErrorCode::Internal,
            Self::NewerNotes => ErrorCode::ReadOnly,
            Self::Damaged(_) | Self::Link(_) => ErrorCode::Damaged,
            Self::Unknown(_) => ErrorCode::NotFound,
            Self::NotNow(_)
            | Self::OutOfDate
            | Self::Conditions { .. }
            | Self::ModelWaits(_)
            | Self::Proposal(_) => ErrorCode::Invalid,
            Self::LeaseOver
            | Self::Dropped
            | Self::OverBudget(_)
            | Self::TaskLimit { .. }
            | Self::NotApproved(_)
            | Self::NotAgreed(_)
            | Self::NotForAgents(_) => ErrorCode::NotAllowed,
        }
    }

    pub fn next_step(&self) -> &'static str {
        match self {
            Self::Project(e) => e.next_step(),
            Self::Disk { .. } => match self.code() {
                ErrorCode::DiskFull => {
                    "Free some space on the disk, then try again. Finished work is still saved."
                }
                ErrorCode::NotAllowed => {
                    "Check that you may change this folder, and that no other program is using it."
                }
                _ => "Check that the disk is connected, then try again.",
            },
            Self::Notes(_) | Self::History(_) => {
                "Close other openform windows, then try again. The agents' work is still on this computer."
            }
            Self::NewerNotes => "Update openform.",
            Self::Damaged(_) => {
                "Look at the agent's own copy, and take from it what you need by hand."
            }
            Self::KeepsChanging(_) => {
                "Let the program that is writing there finish, then try again."
            }
            Self::Link(_) => "Replace the link with the real file or folder, then try again.",
            Self::NotNow(_) => "Wait for that, or change the plan, then try again.",
            Self::OutOfDate => "Look at it again.",
            Self::Conditions { .. } => {
                "If it was not you, put them back in the task, and the run goes on. Otherwise look at the work and agree to the new ones."
            }
            Self::Unknown(_) => "It may have been removed. Look at the list again.",
            Self::LeaseOver => {
                "Its work is kept. Choose whether to continue, restart or drop the task."
            }
            Self::OverBudget(_) => "Raise the limit, or leave the rest of the work.",
            Self::TaskLimit { .. } => {
                "Change the limit of this task, or leave the rest of its work."
            }
            Self::Dropped => "Restart the task if you want it after all. Its work so far is kept.",
            Self::NotApproved(_) => "Choose the models for this kind of work, then try again.",
            Self::NotAgreed(_) => {
                "Stop this run, and start it again with the agents that you want."
            }
            Self::ModelWaits(_) => "Wait for that, or approve another model for this kind of work.",
            Self::Proposal(_) => "Put the file right, then end your turn again.",
            Self::NotForAgents(_) => "Ask the user to decide.",
        }
    }
}

impl From<CrewError> for CommandError {
    fn from(error: CrewError) -> Self {
        match error {
            CrewError::Project(error) => error.into(),
            error => Self {
                code: error.code(),
                message: error.to_string(),
                next_step: error.next_step().into(),
                conflicts: vec![],
            },
        }
    }
}

/// Names the file that an [`io::Error`] was about, which it does not do itself.
pub(crate) trait At<T> {
    fn at(self, file: impl AsRef<Path>) -> Result<T, CrewError>;
}

impl<T> At<T> for io::Result<T> {
    fn at(self, file: impl AsRef<Path>) -> Result<T, CrewError> {
        self.map_err(|why| CrewError::Disk {
            file: file.as_ref().display().to_string(),
            why,
        })
    }
}
