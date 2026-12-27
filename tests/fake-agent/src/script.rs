//! What a script holds. Scripts are the JSON files in `scripts/`, built into the
//! program, and say both what the agent does and what openform should make of it.

use std::collections::BTreeMap;

use openform_contracts::kinds::{ApprovalOutcome, ProblemKind, ToolOutcome, TurnOutcome};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Protocol {
    Codex,
    Acp,
}

/// What the person at openform does while the script runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UserAction {
    /// Nothing but sending the prompt.
    Wait,
    /// Allows every approval.
    Allow,
    /// Refuses every approval.
    Refuse,
    /// Presses Stop at the first approval, or once work has begun.
    Stop,
    /// Allows every approval, then presses Stop once the command has begun,
    /// which the script shows by writing `begun.txt`.
    AllowThenStop,
}

/// What openform should report when the script has run. The agent's own words
/// may differ: see `agent_lies`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expect {
    /// Absent when the turn never ends by itself.
    #[serde(default)]
    pub turn: Option<TurnOutcome>,
    /// By the script's tool id.
    #[serde(default)]
    pub tools: BTreeMap<String, ToolOutcome>,
    #[serde(default)]
    pub approvals: Vec<ApprovalOutcome>,
    /// The kind of the problem openform should show, if any.
    #[serde(default)]
    pub problem: Option<ProblemKind>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OnStop {
    /// Ends the turn and says it was stopped.
    #[default]
    Honest,
    /// Says the cut-off work completed, and the turn too, as OpenCode can.
    ClaimsCompleted,
    /// Takes no notice, as OpenCode does while it retries after a usage limit.
    Ignored,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Script {
    /// The file's name, set when it is loaded.
    #[serde(skip)]
    pub name: String,
    pub about: String,
    /// Absent when both protocols can play it.
    #[serde(default)]
    pub only: Option<Protocol>,
    #[serde(default)]
    pub on_stop: OnStop,
    /// The wire says something openform must not believe.
    #[serde(default)]
    pub agent_lies: bool,
    pub steps: Vec<Step>,
    pub expect: BTreeMap<UserAction, Expect>,
}

impl Script {
    pub fn plays_on(&self, protocol: Protocol) -> bool {
        self.only.is_none_or(|only| only == protocol)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    Once,
    Session,
    Refuse,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "do", deny_unknown_fields)]
pub enum Step {
    /// Streams a reply, one piece at a time.
    Say {
        pieces: Vec<String>,
        /// Sends the pieces this many times over.
        #[serde(default = "one")]
        times: u32,
        #[serde(default)]
        gap_ms: u64,
    },
    Think {
        pieces: Vec<String>,
    },
    /// Says what was said in the session's first prompt, which only a session
    /// that was really kept can do.
    Recall,
    Tool(Box<ToolStep>),
    /// The model declines to go on. ACP only.
    ModelRefuses,
    /// Ends the turn because the usage limit is reached.
    UsageLimit {
        resets_in_s: u64,
    },
    /// Ends the turn with an error.
    Fail {
        message: String,
    },
    Sleep {
        ms: u64,
    },
    /// Says nothing more, for ever.
    Silence,
    /// The program ends at once, without a word.
    Die {
        code: i32,
    },
    /// Something wrong on the wire.
    Bad {
        what: Bad,
    },
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Bad {
    /// A line that is not JSON.
    NotJson,
    /// Half a message, and then the program ends.
    HalfALine,
    /// A notification of a kind nobody knows.
    UnknownNotification,
    /// A question of a kind nobody knows, which must still be answered.
    UnknownRequest,
    /// A reply in a session that is not ours.
    OtherSession,
    /// A question from a session that is not ours.
    OtherSessionApproval,
    /// A reply to a request openform never made.
    ReplyToNothing,
    /// An approval that cannot be read.
    UnreadableApproval,
    /// The last tool's end, sent once more.
    RepeatedToolEnd,
    /// The turn ends with a word openform does not know.
    UnknownTurnEnd,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolKindName {
    Command,
    Edit,
    Network,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolStep {
    pub id: String,
    pub kind: ToolKindName,
    /// What it is said to run, the file it edits, or the host it reaches. It is
    /// only shown. Nothing is ever passed to a shell.
    pub target: String,
    /// The agent's explanation.
    #[serde(default)]
    pub reason: Option<String>,
    /// Asks first. Without it the tool just runs.
    #[serde(default)]
    pub ask: bool,
    /// What the agent offers. All three when left out.
    #[serde(default)]
    pub choices: Option<Vec<Choice>>,
    /// Written when the tool runs, inside the session's folder, so a test can
    /// tell whether it really ran.
    #[serde(default)]
    pub writes: Option<String>,
    #[serde(default)]
    pub output: Option<String>,
    /// How long it keeps running.
    #[serde(default)]
    pub runs_ms: u64,
    /// A real program that the tool starts.
    #[serde(default)]
    pub child: Option<Child>,
    /// The program ends while the question is open, this long after asking.
    #[serde(default)]
    pub die_while_asking_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Child {
    /// Written by the child when its time is up, inside the session's folder.
    pub writes: String,
    pub after_ms: u64,
    /// Stopping the turn, or ending the agent, leaves it running.
    #[serde(default)]
    pub survives_stop: bool,
}

macro_rules! built_in {
    ($($name:literal),* $(,)?) => {
        const BUILT_IN: &[(&str, &str)] = &[$(($name, include_str!(concat!("../scripts/", $name, ".json")))),*];
    };
}

built_in!(
    "reply",
    "think",
    "count",
    "approve",
    "edit",
    "network",
    "two_tools",
    "unasked",
    "narrow_choices",
    "running_command",
    "stop_leaves_command",
    "stop_claims_completed",
    "stop_ignored",
    "silence",
    "usage_limit",
    "failure",
    "model_refuses",
    "crash",
    "crash_waiting",
    "half_a_line",
    "not_json",
    "unknown_messages",
    "other_session",
    "reply_to_nothing",
    "unreadable_approval",
    "repeated_messages",
    "unknown_turn_end",
    "huge_reply",
    "recall",
);

/// The script a session runs when the prompt names none.
pub const DEFAULT: &str = "reply";

/// Every built-in script, for tests that must pass them all.
pub fn all() -> Result<Vec<Script>, serde_json::Error> {
    BUILT_IN
        .iter()
        .map(|(name, text)| parse(name, text))
        .collect()
}

pub fn named(name: &str) -> Option<Result<Script, serde_json::Error>> {
    BUILT_IN
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(name, text)| parse(name, text))
}

pub fn parse(name: &str, text: &str) -> Result<Script, serde_json::Error> {
    let mut script: Script = serde_json::from_str(text)?;
    script.name = name.into();
    Ok(script)
}

/// The script a prompt asks for, written anywhere in it as `fake:name`.
pub fn asked_for(prompt: &str) -> Option<&str> {
    let rest = prompt.split_once("fake:")?.1;
    let end = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
        .unwrap_or(rest.len());
    (end > 0).then(|| &rest[..end])
}
