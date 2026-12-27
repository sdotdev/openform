use std::io;

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::event::BadEvent;
use rusqlite::ErrorCode as Sqlite;

/// Why the history could not be read or added to.
///
/// It can be copied, because one failure may have to be told to several callers
/// whose events were being saved together.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum HistoryError {
    #[error("The history is damaged: {0}.")]
    Damaged(String),
    #[error("The history is damaged, and another openform window is using it.")]
    DamagedInUse,
    #[error("The disk is full, so the history could not be saved.")]
    DiskFull,
    #[error("Another program is using the history, and did not let go of it.")]
    Busy,
    #[error("openform is not allowed to use its history: {0}.")]
    NotAllowed(String),
    #[error(
        "This history was made by a newer openform (format {found}, and this one reads {known})."
    )]
    Newer { found: i64, known: i64 },
    #[error("This history is open for reading only.")]
    ReadOnly,
    #[error("This history was closed.")]
    Closed,
    #[error("That cannot be added to the history: {0}.")]
    Invalid(String),
    #[error("Too much text is waiting to be saved: {0}")]
    TooMuchWaiting(Box<HistoryError>),
    /// Something came late, such as the output of a command that an agent left
    /// running. It was not saved and not shown.
    #[error("That turn has already ended, so nothing can be added to it.")]
    TurnEnded,
    /// A repair gives entries new numbers, so an old number means nothing.
    #[error("The history does not go as far as entry {0}. It was repaired since.")]
    StartAgain(u64),
    #[error("The history could not be used: {0}.")]
    Other(String),
}

impl HistoryError {
    fn code(&self) -> ErrorCode {
        match self {
            Self::Damaged(_) | Self::DamagedInUse => ErrorCode::Damaged,
            Self::DiskFull => ErrorCode::DiskFull,
            Self::NotAllowed(_) => ErrorCode::NotAllowed,
            Self::Newer { .. } | Self::ReadOnly => ErrorCode::ReadOnly,
            Self::Closed => ErrorCode::NotFound,
            Self::Invalid(_) | Self::TurnEnded | Self::StartAgain(_) => ErrorCode::Invalid,
            Self::TooMuchWaiting(why) => why.code(),
            Self::Busy | Self::Other(_) => ErrorCode::Internal,
        }
    }

    pub fn next_step(&self) -> &'static str {
        match self {
            Self::Damaged(_) => {
                "Close the project and open it again. openform then keeps the damaged file and saves what it can still read."
            }
            Self::DamagedInUse => {
                "Close every other openform window, then open the project again so that it can be repaired."
            }
            Self::DiskFull => {
                "Free some space on the disk, then try again. What was saved before is safe."
            }
            Self::Busy => {
                "Close any backup, sync or database program that may be using openform's data folder, then try again."
            }
            Self::NotAllowed(_) => {
                "Check that you may change openform's data folder, then try again."
            }
            Self::Newer { .. } => "Update openform to use this history.",
            Self::ReadOnly => "Close the project in the other window, then open it here again.",
            Self::Closed => "Open the project, then try again.",
            Self::Invalid(_) => "This is a fault in openform. Nothing was saved.",
            Self::TurnEnded => "Nothing. What was saved before is safe.",
            Self::StartAgain(_) => "Read it again from the start.",
            Self::TooMuchWaiting(why) => why.next_step(),
            Self::Other(_) => "Check that the disk is connected, then try again.",
        }
    }
}

impl From<HistoryError> for CommandError {
    fn from(error: HistoryError) -> Self {
        Self {
            code: error.code(),
            message: error.to_string(),
            next_step: error.next_step().into(),
            conflicts: vec![],
        }
    }
}

impl From<rusqlite::Error> for HistoryError {
    fn from(error: rusqlite::Error) -> Self {
        let why = error.to_string();
        match error.sqlite_error_code() {
            Some(Sqlite::DatabaseCorrupt | Sqlite::NotADatabase) => Self::Damaged(why),
            Some(Sqlite::DiskFull) => Self::DiskFull,
            Some(Sqlite::DatabaseBusy | Sqlite::DatabaseLocked) => Self::Busy,
            Some(Sqlite::ReadOnly | Sqlite::CannotOpen | Sqlite::PermissionDenied) => {
                Self::NotAllowed(why)
            }
            _ => Self::Other(why),
        }
    }
}

impl From<io::Error> for HistoryError {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::DiskFull,
            io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                Self::NotAllowed(error.to_string())
            }
            _ => Self::Other(error.to_string()),
        }
    }
}

impl From<BadEvent> for HistoryError {
    fn from(error: BadEvent) -> Self {
        Self::Invalid(error.to_string())
    }
}
