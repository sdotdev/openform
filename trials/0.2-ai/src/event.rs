//! The proposed shared shape. docs/findings/0.2-event-shape.md explains it.

use serde::{Deserialize, Serialize};

/// What openform asks an agent to do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Command {
    /// Say hello and learn what the program can do.
    Connect,
    Start {
        cwd: String,
        model: Option<String>,
    },
    Resume {
        cwd: String,
        session: String,
    },
    Prompt {
        text: String,
    },
    Answer {
        request: String,
        decision: Decision,
    },
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    Allow,
    AllowForSession,
    Refuse,
}

/// What openform is told. The same for every provider.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    Connected {
        program: String,
        version: String,
        can_resume: bool,
    },
    Account {
        status: AccountStatus,
    },
    SessionReady {
        session: String,
        resumed: bool,
        model: Option<String>,
    },
    TurnStarted,
    Text {
        delta: String,
    },
    Thinking {
        delta: String,
    },
    ToolStarted {
        tool: String,
        kind: ToolKind,
        title: String,
    },
    /// Replaces the title when the provider only knows it later.
    ToolRenamed {
        tool: String,
        title: String,
    },
    ToolOutput {
        tool: String,
        delta: String,
    },
    ToolEnded {
        tool: String,
        status: ToolStatus,
    },
    ApprovalRequested {
        request: String,
        tool: String,
        title: String,
        choices: Vec<Decision>,
    },
    ApprovalClosed {
        request: String,
        outcome: ApprovalOutcome,
    },
    TurnEnded {
        outcome: TurnOutcome,
        problem: Option<Problem>,
    },
    /// Something went wrong outside a turn, or the provider is retrying.
    Problem {
        problem: Problem,
        retrying: bool,
    },
    /// A message we do not understand. Shown in diagnostics, never dropped silently.
    Unknown {
        method: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    SignedIn,
    SignedOut,
    /// The program is set up in a way that needs no sign-in.
    NotNeeded,
    /// The protocol has no way to tell us.
    NotReported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolKind {
    Command,
    Edit,
    Read,
    Search,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolStatus {
    Done,
    Failed,
    Refused,
    /// It ended after the person pressed stop. It may or may not have finished its work.
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalOutcome {
    Allowed,
    Refused,
    /// The turn ended or was stopped before anyone answered.
    Withdrawn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    Completed,
    Stopped,
    /// The model declined to continue. Not the same as a refused approval.
    ModelRefused,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Problem {
    pub kind: ProblemKind,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProblemKind {
    SignInNeeded,
    UsageLimit,
    Overloaded,
    Network,
    ContextFull,
    Protocol,
    Other,
}
