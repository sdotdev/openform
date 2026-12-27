//! What the screen can ask for, and what it gets back.
//!
//! Every command has a time limit. When no reply comes in time, the screen says
//! so, and may send the same `command_id` again: the core runs it once and
//! gives the first answer again.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::event::StreamId;
use crate::id::{AgentId, CommandId, ProjectId, RunId, SessionId, TurnId};
use crate::kinds::Decision;
use crate::project::{OpenedProject, Project};
use crate::stream::Batch;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Request {
    pub command_id: CommandId,
    #[serde(flatten)]
    pub command: Command,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "command", content = "args", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Command {
    /// The version, and whether the core is up.
    About,

    CreateProject {
        folder: String,
        name: String,
    },
    OpenProject {
        folder: String,
    },
    SaveProject {
        project: Box<Project>,
    },
    /// Gives a copied project its own id, so that it starts its own history.
    MakeIndependent {
        project_id: ProjectId,
    },
    CloseProject {
        project_id: ProjectId,
    },

    /// Reads saved events after a `sequence`, at the start or after a gap.
    ReadEvents {
        stream: StreamId,
        #[ts(type = "number")]
        after: u64,
    },

    Connect {
        provider: String,
    },
    StartSession {
        project_id: ProjectId,
        provider: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        run_id: Option<RunId>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        agent_id: Option<AgentId>,
    },
    ResumeSession {
        project_id: ProjectId,
        session_id: SessionId,
    },
    Prompt {
        project_id: ProjectId,
        session_id: SessionId,
        text: String,
    },
    /// `request` is unique only within its session and turn, so all three are sent.
    Answer {
        project_id: ProjectId,
        session_id: SessionId,
        turn_id: TurnId,
        request: String,
        decision: Decision,
    },
    Stop {
        project_id: ProjectId,
        session_id: SessionId,
    },
}

impl Command {
    /// How long the screen waits for the reply. Long work, such as a turn,
    /// replies as soon as it has begun and reports the rest as events.
    pub fn time_limit_ms(&self) -> u32 {
        match self {
            Self::About => 5_000,
            // Programs can be slow to start the first time.
            Self::Connect { .. } | Self::StartSession { .. } | Self::ResumeSession { .. } => 60_000,
            // An upgrade copies the project first.
            Self::OpenProject { .. } => 60_000,
            // openform ends a program that has not stopped after 10 seconds.
            Self::Stop { .. } => 20_000,
            _ => 15_000,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Reply {
    pub command_id: CommandId,
    #[serde(flatten)]
    pub result: CommandResult,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum CommandResult {
    Done { answer: Answer },
    Failed { error: CommandError },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "answer", content = "value", rename_all = "snake_case")]
pub enum Answer {
    /// It worked, and there is nothing more to say.
    Done,
    About(About),
    Project(Box<OpenedProject>),
    Events(Batch),
    Session(SessionId),
    Turn(TurnId),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct About {
    pub version: String,
    pub project_schema: u32,
    pub event_schema: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct CommandError {
    pub code: ErrorCode,
    /// What happened, in plain words.
    pub message: String,
    /// What the user can do about it.
    pub next_step: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// Made by the screen, when the time limit passes.
    NoReply,
    NotSupported,
    NotFound,
    AlreadyExists,
    NotAProject,
    Damaged,
    ReadOnly,
    /// A file changed on disk after it was opened here.
    ChangedOutside,
    DiskFull,
    NotAllowed,
    Invalid,
    Internal,
}
