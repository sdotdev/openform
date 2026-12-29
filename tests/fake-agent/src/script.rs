//! What a script holds. Scripts are the JSON files in `scripts/`, built into the
//! program, and say both what the agent does and what openform should make of it.

use std::collections::BTreeMap;

use openform_contracts::kinds::{
    ApprovalOutcome, IgnoredReason, ProblemKind, ToolOutcome, TurnOutcome,
};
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
    /// What still arrives after Stop, before the turn ends: only `say` and
    /// `tool`. openform must allow nothing that is asked here.
    #[serde(default)]
    pub after_stop: Vec<Step>,
    pub expect: BTreeMap<UserAction, Expect>,
}

impl Script {
    pub fn plays_on(&self, protocol: Protocol) -> bool {
        self.only.is_none_or(|only| only == protocol)
    }

    /// The reply openform should show, to the letter. Absent where it depends on
    /// timing or on what was said before.
    pub fn reply(&self, protocol: Protocol, action: UserAction) -> Option<String> {
        if matches!(action, UserAction::Stop | UserAction::AllowThenStop) {
            return None;
        }
        let mut reply = String::new();
        for step in &self.steps {
            match step {
                Step::Say { pieces, times, .. } => {
                    for _ in 0..*times {
                        reply.extend(pieces.iter().map(String::as_str));
                    }
                }
                // openform stops an agent that runs a tool unasked.
                Step::Tool(t) if !t.ask => return None,
                Step::Bad {
                    what: Bad::OtherSession,
                } => return None,
                Step::Tool(_) if action == UserAction::Wait => break,
                // OpenCode ends the turn at a refusal.
                Step::Tool(_) if action == UserAction::Refuse && protocol == Protocol::Acp => break,
                Step::Bad {
                    what: Bad::SplitLine,
                } => reply.push_str(SPLIT),
                Step::Bad {
                    what: Bad::HalfALine | Bad::UnknownTurnEnd,
                }
                | Step::ModelRefuses
                | Step::UsageLimit { .. }
                | Step::Fail { .. }
                | Step::Silence
                | Step::Die { .. } => break,
                Step::Recall | Step::ReadSkill => return None,
                Step::Tool(_) | Step::Think { .. } | Step::Sleep { .. } | Step::Bad { .. } => {}
            }
        }
        Some(reply)
    }

    /// The tools openform should put to the person, in order. Each carries what
    /// the approval must show: the target, the reason and the choices.
    pub fn asked(&self, action: UserAction) -> Vec<&ToolStep> {
        let count = self.expect.get(&action).map_or(0, |e| e.approvals.len());
        // What is asked after Stop is cancelled without being shown.
        self.steps
            .iter()
            .filter_map(|step| match step {
                Step::Tool(tool) if tool.ask => Some(&**tool),
                _ => None,
            })
            .take(count)
            .collect()
    }

    /// The messages openform does not understand, by name. Each is reported as
    /// unknown and never dropped. A line that cannot be read is `NOT_JSON`.
    pub fn unknown(&self, protocol: Protocol) -> Vec<&'static str> {
        self.bad()
            .filter_map(|what| match (what, protocol) {
                (Bad::UnknownNotification, Protocol::Codex) => Some("fake/unheardOf"),
                (Bad::UnknownNotification, Protocol::Acp) => Some("session/update unheard_of"),
                (Bad::UnknownRequest, Protocol::Codex) => Some("fake/unheardOfRequest"),
                (Bad::UnknownRequest, Protocol::Acp) => Some("fake/unheard_of_request"),
                (Bad::LeftRunning | Bad::StillRunning, Protocol::Acp) => {
                    Some("_x.ai/task_backgrounded")
                }
                (Bad::NotJson | Bad::InvalidUtf8 | Bad::HalfALine, _) => Some(NOT_JSON),
                _ => None,
            })
            .collect()
    }

    /// The messages openform understands and leaves out, by method and why,
    /// each pair once. A reply to nothing is not one: it is a problem.
    pub fn ignored(&self, protocol: Protocol) -> Vec<(&'static str, IgnoredReason)> {
        use IgnoredReason::AlreadyFinished;
        let mut ignored = vec![];
        for what in self.bad() {
            let one = match (what, protocol) {
                (Bad::RepeatedToolEnd, Protocol::Codex) => ("item/completed", AlreadyFinished),
                // ACP has no method for a tool's end alone, so this is trial 0.2's name.
                (Bad::RepeatedToolEnd, Protocol::Acp) => ("tool call", AlreadyFinished),
                _ => continue,
            };
            if !ignored.contains(&one) {
                ignored.push(one);
            }
        }
        ignored
    }

    fn bad(&self) -> impl Iterator<Item = Bad> {
        self.steps.iter().filter_map(|step| match step {
            Step::Bad { what } => Some(*what),
            _ => None,
        })
    }
}

/// The name trial 0.2 gives a line that is not JSON.
pub const NOT_JSON: &str = "openform/not-json";

/// What the `split_line` message says.
pub const SPLIT: &str = " in two halves";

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
        /// Sends them all as one message, on one line.
        #[serde(default)]
        join: bool,
    },
    Think {
        pieces: Vec<String>,
    },
    /// Says what was said in the session's first prompt, which only a session
    /// that was really kept can do.
    Recall,
    /// Asks openform's tool server which skills there are, says their names, and
    /// reads the last one out. ACP only.
    ReadSkill,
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
    /// A line that is not UTF-8.
    InvalidUtf8,
    /// A piece of the reply, its line written in two parts with a pause.
    SplitLine,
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
    /// Grok Build's notices about a command that goes on after its turn, and about the
    /// turn that begins when it ends. ACP only.
    LeftRunning,
    /// The first of these notices alone: the command never ends.
    StillRunning,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolKindName {
    Command,
    Edit,
    Network,
    /// A look through local files.
    Search,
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
    "invalid_utf8",
    "split_line",
    "huge_line",
    "stop_trailing",
    "unknown_messages",
    "other_session",
    "reply_to_nothing",
    "unreadable_approval",
    "repeated_messages",
    "unknown_turn_end",
    "huge_reply",
    "recall",
    "read_skill",
    "ready",
    "left_running",
    "still_running",
    "offers",
    "offers_local",
    "design",
    "clash",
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
