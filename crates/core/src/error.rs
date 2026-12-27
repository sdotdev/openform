use std::io;

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::project::{BadProject, ReadOnlyReason};
use openform_contracts::record::Conflict;

/// Why something could not be done to a project. Each one says what happened,
/// and [`ProjectError::next_step`] what to do about it.
#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    #[error("There is no folder at {0}.")]
    NoFolder(String),
    #[error("{0} is not an openform project.")]
    NotAProject(String),
    #[error("{0} already holds part of a project.")]
    AlreadyExists(String),
    #[error("{file} could not be read: {why}")]
    Damaged { file: String, why: String },
    #[error("{file} holds \"{field}\", which this openform does not know.")]
    UnknownField { file: String, field: String },
    #[error("{0} is a link to somewhere else, and openform does not follow links in a project.")]
    Link(String),
    #[error(
        "This project was made by a newer openform (format {found}, and this one reads up to {known})."
    )]
    Newer { found: u32, known: u32 },
    #[error("This project is open for reading only{}.", because(.0))]
    ReadOnly(ReadOnlyReason),
    #[error("Someone else changed this first.")]
    Conflict(Vec<Conflict>),
    /// Such as a version of a result.
    #[error("{0}.")]
    Missing(String),
    #[error("That change cannot be saved: {0}.")]
    Invalid(String),
    #[error("An agent may not {0}.")]
    NotForAgents(&'static str),
    #[error("Another window kept changing this project while it was being read.")]
    Busy,
    /// The change is safe in the journal, but a file could not be replaced.
    #[error("Your change is saved, but {file} could not be updated yet: {why}")]
    NotInPlace { file: String, why: io::Error },
    #[error("{file} could not be used: {why}")]
    Disk { file: String, why: io::Error },
}

impl From<BadProject> for ProjectError {
    fn from(bad: BadProject) -> Self {
        Self::Invalid(bad.to_string())
    }
}

impl ProjectError {
    pub(crate) fn damaged(file: impl Into<String>, why: impl ToString) -> Self {
        Self::Damaged {
            file: file.into(),
            why: why.to_string(),
        }
    }

    fn code(&self) -> ErrorCode {
        match self {
            Self::NoFolder(_) | Self::Missing(_) => ErrorCode::NotFound,
            Self::NotAProject(_) => ErrorCode::NotAProject,
            Self::AlreadyExists(_) => ErrorCode::AlreadyExists,
            Self::Damaged { .. } | Self::UnknownField { .. } | Self::Link(_) => ErrorCode::Damaged,
            Self::Newer { .. } | Self::ReadOnly(_) => ErrorCode::ReadOnly,
            Self::Conflict(_) => ErrorCode::Conflict,
            Self::Invalid(_) => ErrorCode::Invalid,
            Self::NotForAgents(_) => ErrorCode::NotAllowed,
            Self::Busy => ErrorCode::Internal,
            Self::NotInPlace { why, .. } | Self::Disk { why, .. } => match why.kind() {
                io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => ErrorCode::DiskFull,
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                    ErrorCode::NotAllowed
                }
                io::ErrorKind::NotFound => ErrorCode::NotFound,
                _ => ErrorCode::Internal,
            },
        }
    }

    /// Why a readable copy could not be made, and what to do, for the user.
    pub(crate) fn while_copying(&self) -> String {
        match self {
            Self::Disk { why, .. } => match self.code() {
                ErrorCode::DiskFull => "The disk is full. Free some space on it.".into(),
                _ => format!("{why}. Close any program that is using it."),
            },
            // The save itself was not refused, so this says only why.
            Self::Invalid(why) => format!("openform cannot put it there, because {why}."),
            other => format!("{other} {}", other.next_step()),
        }
    }

    pub fn next_step(&self) -> &'static str {
        match self {
            Self::NoFolder(_) => {
                "Check that the folder has not been moved, and that its drive is connected."
            }
            Self::NotAProject(_) => {
                "Choose a folder that has an openform.json file in it, or create a new project."
            }
            Self::AlreadyExists(_) => "Open it instead, or choose an empty folder.",
            Self::Damaged { .. } => {
                "Correct that file in a text editor, or bring back an older copy of it, then open the project again."
            }
            Self::UnknownField { .. } | Self::ReadOnly(ReadOnlyReason::UnknownField { .. }) => {
                "Saving would lose it. Update openform, or take it out of that file in a text editor, then open the project again."
            }
            Self::ReadOnly(ReadOnlyReason::Unfinished { .. }) => {
                "Close any program that is using that file, then open the project again."
            }
            Self::Link(_) => "Replace the link with the real file or folder, then try again.",
            Self::Newer { .. } | Self::ReadOnly(ReadOnlyReason::NewerVersion { .. }) => {
                "Update openform to change this project."
            }
            Self::ReadOnly(ReadOnlyReason::OpenElsewhere) => {
                "Close the project in the other window, then open it here again."
            }
            Self::ReadOnly(ReadOnlyReason::NotAllowed) => {
                "Copy the project to a folder you can change, and open it there."
            }
            Self::Conflict(_) => "Compare your change with what is there now, then save it again.",
            Self::Missing(_) => "It may have been removed. Choose another one.",
            Self::Invalid(_) => "Correct it and save again. Nothing was changed.",
            Self::NotForAgents(_) => "Ask the user, or the lead agent, to make this change.",
            Self::Busy => "Try again.",
            Self::NotInPlace { .. } => {
                "Close any program that is using that file. openform finishes the change the next time you save or open the project."
            }
            Self::Disk { .. } => match self.code() {
                ErrorCode::DiskFull => {
                    "Free some space on the disk, then try again. The project is as it was."
                }
                ErrorCode::NotAllowed => {
                    "Check that you may change this folder, and that no other program is using it. The project is as it was."
                }
                _ => "Check that the disk is connected, then try again.",
            },
        }
    }
}

impl From<ProjectError> for CommandError {
    fn from(error: ProjectError) -> Self {
        Self {
            code: error.code(),
            message: error.to_string(),
            next_step: error.next_step().into(),
            conflicts: match error {
                ProjectError::Conflict(conflicts) => conflicts,
                _ => vec![],
            },
        }
    }
}

/// Names the file that an [`io::Error`] was about, which it does not do itself.
pub(crate) trait At<T> {
    fn at(self, file: impl AsRef<std::path::Path>) -> Result<T, ProjectError>;
}

impl<T> At<T> for io::Result<T> {
    fn at(self, file: impl AsRef<std::path::Path>) -> Result<T, ProjectError> {
        self.map_err(|why| ProjectError::Disk {
            file: file.as_ref().display().to_string(),
            why,
        })
    }
}

fn because(why: &ReadOnlyReason) -> String {
    match why {
        ReadOnlyReason::UnknownField { file, field } => {
            format!(", because {file} holds \"{field}\", which this openform does not know")
        }
        ReadOnlyReason::Unfinished { file, why } => {
            format!(", because the last save could not put {file} in place: {why}")
        }
        _ => String::new(),
    }
}
