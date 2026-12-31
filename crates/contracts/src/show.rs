//! What an agent can ask openform to show on screen. It only changes what is in
//! view (and which by-hand tools are out): nothing here runs a command, saves, or presses anything that would.
//! The tool server reads it from the agent, and the screen gets it with the
//! tool's end.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{InstanceId, MaterialId, WireId};

/// One thing, or several at once. What is left out stays as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default, deny_unknown_fields)]
#[ts(optional_fields)]
pub struct Show {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<ShowView>,
    /// Picks and lights one piece in the 3D model.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub piece: Option<InstanceId>,
    /// Frames the whole product again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fit: Option<bool>,
    /// Turns the model, in degrees. Positive goes to the right.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_degrees: Option<i16>,
    /// Looks from higher, in degrees. Negative looks from lower.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tip_degrees: Option<i16>,
    /// Steps of zoom. Positive comes closer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zoom: Option<i8>,
    /// How far the pieces are moved apart, 0 to 100. 0 puts them together.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explode: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cut: Option<ShowCut>,
    /// Moves joints, by name or id, to degrees or mm from as drawn. Only to see it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub joints: Option<BTreeMap<String, i16>>,
    /// Lights all that is joined to this wire in the circuit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wire: Option<WireId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub material: Option<MaterialId>,
    /// The simulated run under the model.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run: Option<ShowRun>,
    /// Fields that the user said they are, or are no longer, an expert in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expert: Option<BTreeMap<ShowExpert, bool>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ShowExpert {
    Cad,
    Code,
    Electronics,
    Design,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ShowView {
    Brief,
    Model,
    Materials,
    Circuit,
    Files,
    Parts,
    Buy,
    Guide,
    Team,
}

impl Show {
    /// Whether every number is one that the screen can act on.
    pub fn in_range(&self) -> bool {
        let within = |n: Option<i16>, most: u16| n.is_none_or(|n| n.unsigned_abs() <= most);
        within(self.turn_degrees, 360)
            && within(self.tip_degrees, 90)
            && within(self.zoom.map(i16::from), 10)
            && self.explode.is_none_or(|n| n <= 100)
            && self.cut.is_none_or(|cut| cut.at <= 100)
            && self
                .joints
                .iter()
                .flatten()
                .all(|(_, to)| to.unsigned_abs() <= 360)
    }
}

/// Cuts the picture open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(optional_fields)]
pub struct ShowCut {
    pub across: CutAcross,
    /// How far along, 0 to 100.
    pub at: u8,
    /// Keeps the other side.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other_side: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CutAcross {
    Width,
    Height,
    Depth,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ShowRun {
    Play,
    Pause,
    Reset,
}
