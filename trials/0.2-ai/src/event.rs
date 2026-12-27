//! The proposed shared shape. docs/findings/0.2-event-shape.md explains it.

use serde::{Deserialize, Serialize};
use serde_json::Value;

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
        /// A short label. Built from `details` when they say what will happen, and only
        /// otherwise taken from the agent, whose own words can be wrong or misleading.
        title: String,
        /// What is really being allowed. The app must show this next to the buttons.
        details: Box<ApprovalDetails>,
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
    /// A message we understood but did not act on. For diagnostics, once per method and reason.
    Ignored {
        method: String,
        reason: IgnoredReason,
    },
    /// A message we do not understand. Shown in diagnostics, never dropped silently.
    Unknown {
        method: String,
    },
}

/// Everything a person needs to see before they allow something. Empty fields were not
/// given by the agent, which is not the same as "nothing to worry about".
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ApprovalDetails {
    /// The exact command, never shortened.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// The folder it runs in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// The agent's own explanation. A claim, not a fact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Network addresses it wants to reach, such as "https://example.com".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub hosts: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<FileDetail>,
    /// Access that goes beyond this one action, such as writing anywhere under a folder.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub extra_access: Vec<String>,
    /// The agent's request, untouched, for a "show everything" view.
    pub raw: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileDetail {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IgnoredReason {
    /// It belongs to another session, such as a helper the agent started itself.
    OtherSession,
    /// It belongs to a turn that is not the current one.
    OtherTurn,
    /// It repeats something that already finished.
    AlreadyFinished,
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
