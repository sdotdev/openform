//! The steps to put a product together.
//!
//! Each step is `steps/<id>.json` in the project folder, which an agent or the
//! user writes and openform only reads. What the user ticked, noted and took a
//! picture of is theirs: openform keeps it outside the project, where no agent
//! works. `docs/decisions/0050-the-build-guide.md` says why.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{InstanceId, PartId, WireId};

/// Parts that are no piece of their own, such as screws, and how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct StepPart {
    pub part_id: PartId,
    pub count: u32,
}

/// One thing to do on a computer. The screen shows it being done.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "do", rename_all = "snake_case", deny_unknown_fields)]
pub enum ScreenAction {
    /// Press a button, named as it is written on it.
    Click { on: String },
    /// Copy this text.
    Copy { text: String },
    /// Paste what was copied into the named place.
    Paste { into: String },
    /// Press keys together, such as `["Ctrl", "S"]`.
    Press { keys: Vec<String> },
    /// Type this text.
    Type { text: String },
}

/// Work by hand that the screen acts out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "do", rename_all = "snake_case", deny_unknown_fields)]
pub enum HandAction {
    /// Cut the step's wires to length: `cm` is how long to cut each, where you can tell from the design.
    Cut {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cm: Option<u16>,
    },
    /// Take the insulation off the ends of the step's wires.
    Strip,
    /// Solder the step's wire to its pin on this piece.
    Solder { at: InstanceId },
    /// Cover the bare joints.
    Cover,
    /// Plug the cable from the computer into this piece.
    Plug { into: InstanceId },
    /// Take that cable out again.
    Unplug { from: InstanceId },
    /// Try it: what the user presses and then sees.
    Test,
}

/// What `steps/<id>.json` holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct Step {
    /// At most 80 characters.
    pub title: String,
    /// What to do, in one sentence. At most 240 characters.
    pub instruction: String,
    /// More words, as Markdown, shown folded. At most 4000 characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub more: Option<String>,
    /// The ids of the steps that must be done first.
    #[serde(default)]
    pub after: Vec<String>,
    /// The pieces that this step puts in.
    #[serde(default)]
    pub pieces: Vec<InstanceId>,
    /// The wires that this step connects.
    #[serde(default)]
    pub wires: Vec<WireId>,
    #[serde(default)]
    pub parts: Vec<StepPart>,
    /// Done on a breadboard, to try it before soldering. openform lays the breadboard out.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(optional, as = "Option<bool>")]
    pub breadboard: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<HandAction>,
    /// What this step does on a computer, in order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub computer: Vec<ScreenAction>,
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caution: Option<String>,
    /// What you should see before going on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<String>,
}

/// One step, with what openform adds and what the user keeps for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct GuideStep {
    pub id: String,
    pub step: Step,
    /// What the step's file is now. A tick gives it back, so that it is of the words the user saw.
    pub revision: String,
    /// openform's own warnings, whatever the step's writer said.
    pub cautions: Vec<String>,
    pub done: bool,
    /// The step is not the one that was ticked.
    pub changed: bool,
    pub note: String,
    /// Which photo the step has. Absent when it has none. Ask `read_step_photo` for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
}

/// What `read_guide` and `mark_step` answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Guide {
    /// In the order to do them.
    pub steps: Vec<GuideStep>,
    /// Where the steps and the product do not fit, in sentences. Not a finding
    /// that the steps are otherwise right or safe.
    pub gaps: Vec<String>,
}
