//! Everything that can happen.
//!
//! Three rules hold for every stream, and package 1.2 keeps them after a crash:
//!
//! 1. A tool that started ends, and an approval that opened closes, before
//!    their turn ends.
//! 2. Each prompt has exactly one `turn.started` and one `turn.ended`.
//! 3. Each run has exactly one `run.started` and one `run.ended`, and everything it
//!    began has ended before it does. Only the core sends these two.
//! 4. Model thinking is never an event. It exists only as a
//!    [`Preview`](crate::stream::Preview), which is never saved.

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use ts_rs::TS;

use crate::artifact::{ArtifactRef, SourceAt};
use crate::id::{
    AgentId, ApprovalId, AttemptId, ConflictId, DrawingId, PartId, SessionId, SetAsideId, TaskId,
};
use crate::record::{RecordChange, RecordRef};
use crate::run::{AttemptState, Cost, MergeConflict, Resolution, Tokens};
use crate::show::Show;

/// An envelope field that a kind can require.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    ProjectId,
    RunId,
    TaskId,
    AttemptId,
    AgentId,
    SessionId,
    TurnId,
}

const APP: &[Field] = &[];
const PROJECT: &[Field] = &[Field::ProjectId];
const SESSION: &[Field] = &[Field::ProjectId, Field::SessionId];
const TURN: &[Field] = &[Field::ProjectId, Field::SessionId, Field::TurnId];
const RUN: &[Field] = &[Field::ProjectId, Field::RunId];
const CREW: &[Field] = &[Field::ProjectId, Field::RunId, Field::AgentId];
/// A task can wait without an agent, so its own state does not name one.
const TASK: &[Field] = &[Field::ProjectId, Field::RunId, Field::TaskId];
const ATTEMPT: &[Field] = &[
    Field::ProjectId,
    Field::RunId,
    Field::TaskId,
    Field::AttemptId,
    Field::AgentId,
];

/// Declares each kind once: its name, its payload, and the ids it needs.
macro_rules! kinds {
    ($($(#[$doc:meta])* $name:literal $variant:ident($payload:ty) needs $needs:ident $($app:ident)?;)+) => {
        #[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
        #[serde(tag = "kind", content = "payload")]
        pub enum Body {
            $($(#[$doc])* #[serde(rename = $name)] $variant($payload),)+
        }

        impl Body {
            /// Every kind, with the ids it always needs. [`Body::needs`] adds
            /// those that depend on the payload.
            pub const KINDS: &[(&str, &[Field])] = &[$(($name, $needs)),+];

            pub fn kind(&self) -> &'static str {
                match self { $(Self::$variant(_) => $name,)+ }
            }

            pub fn needs(&self) -> &'static [Field] {
                match self {
                    // An agent asks from inside a turn. openform asks from anywhere.
                    Self::ApprovalRequested(ApprovalRequested { asked_by: ApprovalAsker::Agent, .. })
                    | Self::ApprovalClosed(ApprovalClosed { asked_by: ApprovalAsker::Agent, .. }) => TURN,
                    $(Self::$variant(_) => $needs,)+
                }
            }

            /// True for kinds that no agent or provider can cause by itself.
            pub fn is_core_only(&self) -> bool {
                matches!(self, Self::RunStarted(_) | Self::RunEnded(_))
            }

            /// True for kinds that never belong to one project.
            pub fn is_app_only(&self) -> bool {
                match self { $(Self::$variant(_) => kinds!(@app $($app)?),)+ }
            }
        }
    };
    (@app) => { false };
    (@app app_only) => { true };
}

kinds! {
    // Connections and accounts.
    "connection.opened" ConnectionOpened(ConnectionOpened) needs APP app_only;
    "connection.closed" ConnectionClosed(ConnectionClosed) needs APP app_only;
    "account.changed" AccountChanged(AccountChanged) needs APP app_only;
    /// How much of a plan is used, only as its program reported it.
    "usage.reported" UsageReported(UsageReported) needs APP app_only;
    /// The models that a program offers for the user's account, as it listed them.
    "models.listed" ModelsListed(ModelsListed) needs APP app_only;
    /// What `read_connections` gives for it is no longer the same.
    "connection.changed" ConnectionChanged(ConnectionChanged) needs APP app_only;

    // One conversation with an agent program.
    "session.ready" SessionReady(SessionReady) needs SESSION;
    "turn.started" TurnStarted(TurnStarted) needs TURN;
    "turn.ended" TurnEnded(TurnEnded) needs TURN;
    /// The user's words that the program took while the turn ran.
    "turn.added" TurnAdded(TurnAdded) needs TURN;
    /// openform picked the model for this request, because the user named none.
    "model.picked" ModelPicked(ModelPicked) needs TURN;
    /// A piece of the agent's answer, joined from many small ones.
    "reply.text" ReplyText(ReplyText) needs TURN;
    "tool.started" ToolStarted(ToolStarted) needs TURN;
    /// The provider learned a better label after the tool started.
    "tool.renamed" ToolRenamed(ToolRenamed) needs TURN;
    "tool.output" ToolOutput(ToolOutput) needs TURN;
    "tool.ended" ToolEnded(ToolEnded) needs TURN;
    /// The agent's own list of steps. Each one takes the place of the last.
    "plan.updated" PlanUpdated(PlanUpdated) needs TURN;

    /// A question for the user. From an agent it also needs a session and a turn.
    "approval.requested" ApprovalRequested(ApprovalRequested) needs APP;
    "approval.closed" ApprovalClosed(ApprovalClosed) needs APP;

    /// Records in the project folder changed. Sent after they are safely saved.
    "project.changed" ProjectChanged(ProjectChanged) needs PROJECT;

    // The crew.
    "run.started" RunStarted(RunStarted) needs RUN;
    "run.ended" RunEnded(RunEnded) needs RUN;
    "agent.joined" AgentJoined(AgentJoined) needs CREW;
    /// An agent holds the task from here until `attempt.ended`.
    "attempt.started" AttemptStarted(AttemptStarted) needs ATTEMPT;
    "attempt.ended" AttemptEnded(AttemptEnded) needs ATTEMPT;
    "task.state" TaskChanged(TaskChanged) needs TASK;
    /// Said to the crew or the user, unlike `reply.text`, which answers a prompt.
    "message.public" MessagePublic(MessagePublic) needs CREW;
    "handoff.sent" HandoffSent(HandoffSent) needs CREW;
    "cursor.pointed" CursorPointed(CursorPointed) needs CREW;
    "cursor.left" CursorLeft(CursorLeft) needs CREW;
    "drawing.added" DrawingAdded(DrawingAdded) needs CREW;
    "drawing.removed" DrawingRemoved(DrawingRemoved) needs CREW;

    // Bringing the work together.
    "merge.finished" MergeFinished(MergeFinished) needs ATTEMPT;
    /// Waits for the user. Both sides are kept until `merge.resolved`.
    "merge.conflicted" MergeConflicted(MergeConflict) needs ATTEMPT;
    "merge.resolved" MergeResolved(MergeResolved) needs ATTEMPT;

    // Results.
    "changes.set_aside" ChangesSetAside(ChangesSetAside) needs PROJECT;
    "artifact.published" ArtifactPublished(ArtifactPublished) needs PROJECT;
    "test.recorded" TestRecorded(TestRecorded) needs PROJECT;

    // Trouble. These go to the project's stream when they name a project.
    "problem.reported" ProblemReported(ProblemReported) needs APP;
    /// A provider message we understood and left out. Once per name and reason.
    "provider.ignored" ProviderIgnored(ProviderIgnored) needs APP;
    /// A provider message we do not understand. Shown as unknown, never dropped.
    "provider.unknown" ProviderUnknown(ProviderUnknown) needs APP;
}

// The agent's plan -----------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct PlanUpdated {
    pub steps: Vec<PlanStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct PlanStep {
    pub text: String,
    pub state: StepState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Later,
    Now,
    Done,
}

// Connections and accounts ---------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionOpened {
    /// The connection's short name, such as "codex" or "opencode".
    pub provider: String,
    pub program: String,
    /// Absent when the program does not say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub can_resume: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ConnectionClosed {
    pub provider: String,
    pub reason: CloseReason,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CloseReason {
    /// openform or the user closed it.
    Closed,
    /// The program ended by itself.
    ProgramEnded,
    /// openform ended a program that did not stop when asked.
    Ended,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct UsageReported {
    pub provider: String,
    /// The plan's name, as the program gives it, such as "plus".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// Only the windows in this report. One that is not named has not changed.
    pub windows: Vec<PlanWindow>,
}

/// A stretch of time in which a plan allows so much.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct PlanWindow {
    /// "5 hours", "week" or "month".
    pub name: String,
    /// From 0 to 100. Absent: not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub used_percent: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "string")]
    pub resets: Option<jiff::Timestamp>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct AccountChanged {
    pub provider: String,
    pub status: AccountStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    SignedIn,
    SignedOut,
    /// Set up in a way that needs no sign-in.
    NotNeeded,
    /// The program has no way to tell us.
    NotReported,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ConnectionChanged {
    pub provider: String,
}

// Sessions -------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct SessionReady {
    pub provider: String,
    pub resumed: bool,
    /// The program began anew, and openform gives it what was said before with the
    /// next request.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub given_earlier: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct TurnStarted {
    /// What was asked, so that history reads as a conversation.
    pub prompt: String,
    pub asked_by: Asker,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct TurnAdded {
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ModelsListed {
    pub provider: String,
    pub models: Vec<OfferedModel>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct OfferedModel {
    /// What the program takes.
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ModelPicked {
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub effort: Option<String>,
    pub size: WorkSize,
}

/// How much thought a request seems to ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum WorkSize {
    Quick,
    Normal,
    Hard,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "who", rename_all = "snake_case")]
pub enum Asker {
    User,
    /// The lead or another agent, by its id.
    Agent {
        agent_id: AgentId,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct TurnEnded {
    pub outcome: TurnOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
    /// Added by openform on the next start, because it closed in the middle.
    #[serde(default)]
    pub interrupted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    Completed,
    /// A person pressed Stop.
    Stopped,
    /// The model declined to go on. Not the same as a refused approval.
    ModelRefused,
    Failed,
}

/// `first_piece` to `last_piece` are the previews this text replaces.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ReplyText {
    /// One continuous stretch of text. Unique within the turn.
    pub block: String,
    pub first_piece: u32,
    pub last_piece: u32,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ToolKind {
    Command,
    Edit,
    Read,
    /// A look through the project's own files.
    Search,
    /// A search of the web, or a page fetched from it.
    Web,
    Other,
}

/// `call` is unique only within its session and turn, so keep all three.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ToolStarted {
    pub call: String,
    pub tool: ToolKind,
    pub label: String,
    /// The part it is working on, when it is known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part_id: Option<PartId>,
    /// The helper that took this step, when the lead sent one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ToolRenamed {
    pub call: String,
    pub label: String,
}

/// Pieces are counted as in [`ReplyText`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ToolOutput {
    pub call: String,
    pub first_piece: u32,
    pub last_piece: u32,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ToolEnded {
    pub call: String,
    pub outcome: ToolOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// Files it changed. Absent when the agent did not say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileChange>>,
    #[serde(default)]
    pub interrupted: bool,
    /// What openform's tool `show` was asked to bring on screen, when it went well.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show: Option<Show>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ToolOutcome {
    Completed,
    /// A person said no, so it did not run.
    Refused,
    /// A person pressed Stop. It may or may not have finished its work.
    Stopped,
    /// Its approval was withdrawn before anyone answered, so it did not run.
    Withdrawn,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct FileChange {
    /// As the agent said it. It can be anywhere, so never open it without a check.
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
    /// The size of a diff that was too long to keep. The screen says so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub left_out_bytes: Option<u64>,
}

// Approvals ------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ApprovalRequested {
    /// Made by openform. The provider's own name for it stays in the adapter.
    pub approval_id: ApprovalId,
    pub asked_by: ApprovalAsker,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call: Option<String>,
    /// A short label, built from `details` when they say enough.
    pub title: String,
    pub details: ApprovalDetails,
    /// Only what can really be done. Any other answer is rejected.
    pub choices: Vec<Decision>,
    /// What `allow_for_run` would cover. Present exactly when it is a choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub for_run: Option<RunLimits>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalAsker {
    /// openform itself, before a download, a file write or a board flash.
    Openform,
    /// The agent whose session and turn the event names.
    Agent,
}

/// A standing yes, for one run only. openform allows an action by itself only
/// when [`RunLimits::cover`] says so, and asks for everything else.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct RunLimits {
    pub allows: Action,
    /// How many times. Absent means until the run ends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub times: Option<u32>,
}

/// Every action names exactly what it acts on. An empty list allows nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    /// These commands and no others, because a command can do anything.
    RunCommand {
        commands: Vec<ExactCommand>,
    },
    /// Anywhere inside these folders.
    WriteFiles {
        folders: Vec<String>,
    },
    UseNetwork {
        hosts: Vec<String>,
    },
    /// Such as a serial port, with the board's own number.
    UseDevice {
        devices: Vec<String>,
    },
    /// Fetch programs that openform then runs.
    Install {
        programs: Vec<ExactProgram>,
    },
    /// Only ever for a run: the same agent program with the same arguments, in each
    /// work copy that openform makes for the run. It is for starting it, and for
    /// nothing that the agent does afterwards. Which folders are work copies is known
    /// to openform's gate alone, so [`RunLimits::cover`] never says yes to this one.
    StartAgents {
        program: String,
        /// The agent's own folder is written as `<its own folder>`.
        arguments: Vec<String>,
        /// The folder that holds the copies.
        inside: String,
        at_once: u32,
        /// What each of them may use, for the user to read, such as "your plan".
        pays: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ExactCommand {
    /// The full path of the program, so that a changed PATH cannot swap it.
    pub program: String,
    pub arguments: Vec<String>,
    pub folder: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ExactProgram {
    pub name: String,
    pub version: String,
    pub sha256: String,
}

impl RunLimits {
    /// Whether this yes covers all of `wanted`, after `used` earlier times.
    ///
    /// Resolve links and short names in the paths first. This compares names.
    pub fn cover(&self, wanted: &Action, used: u32) -> bool {
        fn all<T: PartialEq>(wanted: &[T], allowed: &[T]) -> bool {
            !wanted.is_empty() && wanted.iter().all(|w| allowed.contains(w))
        }
        let named = match (&self.allows, wanted) {
            (Action::RunCommand { commands: a }, Action::RunCommand { commands: w }) => all(w, a),
            (Action::UseNetwork { hosts: a }, Action::UseNetwork { hosts: w }) => all(w, a),
            (Action::UseDevice { devices: a }, Action::UseDevice { devices: w }) => all(w, a),
            (Action::Install { programs: a }, Action::Install { programs: w }) => all(w, a),
            (Action::WriteFiles { folders: a }, Action::WriteFiles { folders: w }) => {
                !w.is_empty() && w.iter().all(|w| a.iter().any(|a| inside(w, a)))
            }
            _ => false,
        };
        named && self.times.is_none_or(|times| used < times)
    }
}

/// Whether `path` is `folder` or is somewhere in it.
fn inside(path: &str, folder: &str) -> bool {
    use std::path::{Component, Path};
    let (path, folder) = (Path::new(path), Path::new(folder));
    let plain = |p: &Path| !p.components().any(|c| matches!(c, Component::ParentDir));
    // Only a full path says where it is.
    folder.is_absolute() && plain(path) && plain(folder) && path.starts_with(folder)
}

/// What is really being allowed.
///
/// An absent field means the agent did not say, and is shown as "not stated".
/// An empty list means it said there are none.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ApprovalDetails {
    /// What would happen, as one plain sentence without commands or whole paths.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// Why openform's check did not let it through by itself, as one sentence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why_asked: Option<String>,
    /// It could not be undone, or it leaves this computer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub danger: Option<bool>,
    /// The exact command, never shortened. A command too long to keep whole is
    /// refused, because nobody could check it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// The agent's own explanation. A claim, not a fact.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosts: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileChange>>,
    /// Access beyond this one action, such as writing anywhere in a folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_access: Option<Vec<String>>,
    /// The whole request, for a "show everything" view, with secrets removed.
    /// Null when it was too large, or when openform itself asks.
    #[ts(type = "unknown")]
    pub raw: Json,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub raw_left_out_bytes: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Decision {
    AllowOnce,
    /// The agent program itself remembers this one, for as long as it runs.
    AllowForSession,
    /// openform remembers this one, within [`RunLimits`].
    AllowForRun,
    Refuse,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ApprovalClosed {
    pub approval_id: ApprovalId,
    pub asked_by: ApprovalAsker,
    pub outcome: ApprovalOutcome,
    /// The answer that was given. Absent when nobody answered.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<Decision>,
    #[serde(default)]
    pub interrupted: bool,
    /// openform gave the yes by itself, because what was asked is ordinary work in
    /// the project and the user's setting allows that. Nobody pressed anything.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub by_rule: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalOutcome {
    Allowed,
    Refused,
    /// The turn ended or was stopped before anyone answered.
    Withdrawn,
}

// The crew -------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Discipline {
    Lead,
    Mechanical,
    Electronics,
    Firmware,
    Software,
    Brand,
    Packaging,
    Tester,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Tier {
    Lead,
    /// Leads one discipline.
    Discipline,
    Helper,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct RunStarted {
    /// A few words for a list of runs, such as "Build the desk arm".
    pub name: String,
    pub started_by: Asker,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct RunEnded {
    /// Never `model_refused`, which is about one turn.
    pub outcome: TurnOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
    /// Added by openform on the next start, because it closed in the middle.
    #[serde(default)]
    pub interrupted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct AgentJoined {
    pub name: String,
    pub discipline: Discipline,
    pub tier: Tier,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reports_to: Option<AgentId>,
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct AttemptStarted {
    /// As it was then, because the task can be renamed later.
    pub title: String,
    pub from: Asker,
    /// The attempt whose agent asked for this helper.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub helps: Option<AttemptId>,
    /// The interrupted attempt it carries on from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub continues: Option<AttemptId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct AttemptEnded {
    /// Never `running`.
    pub state: AttemptState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub cost: Cost,
    pub tokens: Tokens,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct MergeFinished {
    pub files: Vec<FileChange>,
    pub changes: Vec<RecordChange>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct MergeResolved {
    pub conflict_id: ConflictId,
    pub resolution: Resolution,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct TaskChanged {
    pub state: TaskState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default)]
    pub waits_for: Vec<TaskId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum TaskState {
    Queued,
    Running,
    Blocked,
    AwaitingApproval,
    /// Its agent died after a prompt was sent. The user chooses to continue,
    /// restart or drop it, because work may have been done and paid for.
    Interrupted,
    Submitted,
    Accepted,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct MessagePublic {
    pub text: String,
    /// Absent when it is for everyone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<Asker>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct HandoffSent {
    pub to: AgentId,
    pub artifact: ArtifactRef,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct CursorPointed {
    pub part_id: PartId,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
pub struct CursorLeft {}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct DrawingAdded {
    pub drawing_id: DrawingId,
    pub drawing: Drawing,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct DrawingRemoved {
    pub drawing_ids: Vec<DrawingId>,
}

/// Millimetres, in the part's own space, so a drawing stays put as the view turns.
pub type Point = [f64; 3];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Drawing {
    pub part_id: PartId,
    pub shape: DrawingShape,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default)]
    pub tone: Tone,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DrawingShape {
    Outline,
    Circle { at: Point },
    Measure { from: Point, to: Point },
    Arrow { from: Point, to: Point },
    Stroke { points: Vec<Point> },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Tone {
    /// The author's own colour.
    #[default]
    Agent,
    Problem,
    Good,
}

// Results --------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ProjectChanged {
    pub by: ChangedBy,
    pub changes: Vec<RecordChange>,
    /// The sessions that were open when files changed from outside. It does not say
    /// that one of them did it.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<SessionId>>", optional)]
    pub during: Vec<SessionId>,
}

/// Files that changed while an agent was at work said something that openform did
/// not take over. The user can still take it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ChangesSetAside {
    pub items: Vec<SetAsideItem>,
    /// Changes that were not taken over and not kept either, because what is kept
    /// had reached its limit.
    #[serde(default)]
    pub not_kept: u32,
    pub during: Vec<SessionId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct SetAsideItem {
    pub id: SetAsideId,
    pub target: RecordRef,
    pub why: NotTaken,
}

/// Why a change was not taken over as it was written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum NotTaken {
    /// It changes what was asked for: the brief, a requirement or a task.
    Goals,
    /// Figures in it said that they came from the user, from openform or from a
    /// maker. The rest of it was taken, with those marked as from outside.
    Figures,
    /// It removes a result, changes an earlier version of one, or says that
    /// openform made it.
    Result,
    /// Without what was not taken, the rest does not fit together.
    DoesNotFit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "who", rename_all = "snake_case")]
pub enum ChangedBy {
    User,
    Agent {
        agent_id: AgentId,
    },
    /// openform itself, such as when it works out a volume again.
    Openform,
    /// Another program, or a person with a text editor.
    Outside,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ArtifactPublished {
    pub artifact: ArtifactRef,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct TestRecorded {
    pub name: String,
    pub passed: bool,
    /// What was seen, with the command or file that shows it.
    pub evidence: String,
    /// Exactly what was tested. The result says nothing about any other version.
    pub tested: Vec<SourceAt>,
    /// The command that openform ran. Absent when a person or an agent judged it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// The fingerprint of the project that the command ran on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

// Trouble --------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Problem {
    pub kind: ProblemKind,
    /// Plain words for the user: what happened, and what to do.
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ProblemKind {
    SignInNeeded,
    UsageLimit,
    Overloaded,
    Network,
    ContextFull,
    /// The other program broke the rules of its own protocol.
    Protocol,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ProblemReported {
    pub problem: Problem,
    pub retrying: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ProviderIgnored {
    pub provider: String,
    pub name: String,
    pub reason: IgnoredReason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum IgnoredReason {
    /// It belongs to another session, such as a helper the agent started itself.
    OtherSession,
    OtherTurn,
    /// It repeats something that already finished.
    AlreadyFinished,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct ProviderUnknown {
    pub provider: String,
    pub name: String,
    /// What came with it, after secrets are removed.
    #[ts(type = "unknown")]
    pub details: Json,
}
