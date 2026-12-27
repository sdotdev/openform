//! The bookkeeping of a crew at work.
//!
//! What should be done, the [`Task`](crate::project::Task)s, is part of the
//! project and saved in its folder. What was tried, by whom and at what cost is
//! history. It is saved with the events, on one computer, and never in the
//! project folder.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::artifact::StoredFile;
use crate::id::{AgentId, AttemptId, ConflictId, ProjectId, ReservationId, RunId, TaskId};
use crate::kinds::{ChangedBy, Discipline};
use crate::path::ProjectPath;
use crate::record::{CurrentRecord, RecordRef};

/// One try at a task by one agent. A restart is a new attempt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Attempt {
    pub id: AttemptId,
    pub run_id: RunId,
    pub task_id: TaskId,
    pub agent_id: AgentId,
    /// The agent whose helper this is. Its cost counts against that agent too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub helps: Option<AttemptId>,
    /// The interrupted attempt it carries on from, when the user chose that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub continues: Option<AttemptId>,
    pub state: AttemptState,
    /// Saved before the first prompt leaves. After a crash, a task returns to the
    /// queue by itself only when this is false. Otherwise work may have been done
    /// and paid for, and the user decides.
    pub prompt_sent: bool,
    #[ts(type = "string")]
    pub started_at: jiff::Timestamp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "string")]
    pub ended_at: Option<jiff::Timestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AttemptState {
    Running,
    /// Done, says the agent. Its checks have not all passed yet.
    Submitted,
    /// Checked, and merged into the project.
    Merged,
    /// A check or the user turned it down.
    Rejected,
    /// The agent or openform died, or the lease ran out. The work is kept.
    Interrupted,
    /// The user stopped it.
    Stopped,
    Failed,
}

/// The right to work on a task until `until`.
///
/// `number` goes up with every lease on the same task. Work is taken only from
/// the holder of the highest number, so an agent that was thought dead cannot
/// hand in work after someone else took over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Lease {
    pub task_id: TaskId,
    pub attempt_id: AttemptId,
    #[ts(type = "number")]
    pub number: u64,
    #[ts(type = "string")]
    pub until: jiff::Timestamp,
}

// Money ----------------------------------------------------------------------

/// What may be used. Whatever is absent has no limit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Budget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub money: Option<Money>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompts: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minutes: Option<u32>,
}

/// In whole millionths, because fractions of a cent add up wrongly otherwise.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Money {
    #[ts(type = "number")]
    pub millionths: u64,
    /// Such as "USD". Two currencies are never added.
    pub currency: String,
}

/// What something cost. Unknown is never counted as nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Cost {
    /// As the provider reported it.
    Known {
        money: Money,
    },
    /// Paid for by a plan with no price for each use.
    Included,
    Unknown {
        reason: String,
    },
}

/// What the provider counted. A count it does not give is absent, never zero.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Tokens {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub input: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub output: Option<u64>,
}

/// Money set aside before a prompt leaves, so that agents who start together
/// cannot spend the same money twice.
///
/// Saved in the app's own database, not in one project's, because the limit for a
/// day covers every project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Reservation {
    pub id: ReservationId,
    pub project_id: ProjectId,
    pub run_id: RunId,
    pub attempt_id: AttemptId,
    /// The most it is expected to cost.
    pub held: Money,
    pub state: ReservationState,
    #[ts(type = "string")]
    pub made_at: jiff::Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum ReservationState {
    /// Counts in full.
    Held,
    /// Counts as what it cost, or still in full when the cost is unknown.
    Settled { cost: Cost },
    /// The prompt never left, so it counts as nothing.
    Released,
}

// Merging --------------------------------------------------------------------

/// Two changes to the same thing. openform shows both and never picks one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct MergeConflict {
    pub id: ConflictId,
    pub attempt_id: AttemptId,
    pub at: ConflictAt,
    /// What both started from. Gone when both added it.
    pub base: Side,
    /// What the project holds now.
    pub project: Side,
    /// What the attempt made of it.
    pub attempt: Side,
    /// Absent while it waits for the user.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved: Option<Resolution>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "at", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum ConflictAt {
    /// A part, a requirement and so on.
    Record {
        target: RecordRef,
        /// The one pin of a part, or the one field, when it is that narrow.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        field: Option<String>,
    },
    /// Lines of a text file, counted from 1 in the project's version.
    Text {
        path: ProjectPath,
        first_line: u32,
        last_line: u32,
    },
    /// A file that is not text, such as a picture.
    File { path: ProjectPath },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "side", rename_all = "snake_case")]
pub enum Side {
    Record { now: Box<CurrentRecord> },
    Text { text: String },
    File { file: StoredFile },
    Gone,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Resolution {
    pub kept: Kept,
    pub by: ChangedBy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Kept {
    Project,
    Attempt,
    /// Something new, written from both.
    Neither,
}

impl Budget {
    /// Whether a budget allows nothing at all, which is surely a mistake.
    pub fn is_zero(&self) -> bool {
        self.money.as_ref().is_some_and(|m| m.millionths == 0)
            || self.tokens == Some(0)
            || self.prompts == Some(0)
            || self.minutes == Some(0)
    }
}

/// What the user agrees to when they start a run. Nothing here has a default that costs
/// money: whatever they did not choose is refused, and never guessed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct NewRun {
    /// A few words, such as "Build the desk arm".
    pub name: String,
    /// Who may do the work. A discipline without an entry of its own goes by the entry
    /// that names none, and without that one nobody does its tasks.
    pub models: Vec<ModelsFor>,
    pub budget: Budget,
    /// The user agreed to a paid key without a limit on money. Without this, such a run
    /// does not start.
    #[serde(default)]
    pub without_cap: bool,
    /// How many agents work at once. Absent means three.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at_once: Option<u32>,
    /// Files that agents may see although they look like secrets, or are ignored.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<ProjectPath>>")]
    pub allowed: Vec<ProjectPath>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ModelsFor {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discipline: Option<Discipline>,
    /// The first choice first. The next one takes over when a limit is reached.
    pub models: Vec<WorkModel>,
}

/// One way to have work done. The same model on a plan and with a paid key are two of
/// them, because a yes to one is no yes to the other.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct WorkModel {
    /// The connection's short name, such as "codex".
    pub provider: String,
    /// Absent for whatever the provider picks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub paid: Paid,
    /// With a key: the most that one prompt may cost, as the user says. Without it, a
    /// limit on money lets no prompt leave, because nobody knows what to set aside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub most_per_prompt: Option<Money>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Paid {
    /// By the month, or not at all, so that a prompt has no price of its own.
    Plan,
    /// Through a key, where every prompt costs money. Also when openform cannot tell.
    Key,
}

/// A run as it is now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct RunNow {
    pub run_id: RunId,
    pub state: RunState,
    pub budget: Budget,
    pub used: Used,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum RunState {
    Going,
    /// Agents finish the turn that they are in, and nothing new starts.
    Paused,
    /// The user stopped it. It ends when every program has.
    Stopping,
    Ended,
}

/// What a run has used so far.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Used {
    /// In each currency by itself. A cost that nobody reported counts with all that was
    /// set aside for it.
    pub money: Vec<Money>,
    #[ts(type = "number")]
    pub tokens: u64,
    pub prompts: u32,
    /// Prompts whose cost nobody reported. Say so beside the sum.
    pub cost_unknown: u32,
}
