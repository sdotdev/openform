//! A run of the digital twin, saved so that it can be repeated.
//!
//! The same run, on the same version of the twin, gives the same result. The
//! result is an [`Artifact`](crate::artifact::Artifact) that names this record as
//! a source, so changing the run marks the result as out of date.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::artifact::ArtifactRef;
use crate::id::{InstanceId, JointId, RequirementId, SimulationId};
use crate::kinds::Point;
use crate::value::BadValue;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Simulation {
    pub id: SimulationId,
    pub name: String,
    /// What each board runs. A product can have several, or none.
    pub boards: Vec<LoadedBoard>,
    /// Joints that are not listed start at zero, or at their nearest limit.
    pub start: Vec<JointAt>,
    /// Only when it differs from the product's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub up: Option<Point>,
    pub contact: Contact,
    /// In order of time.
    pub inputs: Vec<TimedInput>,
    pub seconds: f64,
    /// What a requirement needs to be seen in this run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<Check>>", optional)]
    pub checks: Vec<Check>,
}

/// One thing that must be so at a moment of the run, for a requirement to be met.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Check {
    pub requirement_id: RequirementId,
    pub at_seconds: f64,
    /// The piece that is read. Without it, `contains` is looked for in what the board has printed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<InstanceId>,
    /// Which part of the piece's reading, such as `lit`, `hz` or `rows`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub equals: Option<Seen>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contains: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Seen {
    Flag(bool),
    Number(f64),
    Words(String),
}

impl Check {
    /// A check that cannot fail would pass a requirement unseen, so it is refused.
    fn says_something(&self) -> bool {
        let words = self.contains.as_ref().is_none_or(|w| !w.is_empty());
        let numbers = self.min.into_iter().chain(self.max).all(f64::is_finite);
        let expects = self.equals.is_some() || self.min.is_some() || self.max.is_some();
        words
            && numbers
            && match (&self.instance_id, &self.field) {
                (Some(_), Some(_)) => expects || self.contains.is_some(),
                (None, None) => !expects && self.contains.is_some(),
                _ => false,
            }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct LoadedBoard {
    pub instance_id: InstanceId,
    /// A result of kind `firmware` with exactly one file, which is what the build
    /// made: a `.hex` file for an Uno. The twin runs it, and compiles nothing.
    pub firmware: ArtifactRef,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct JointAt {
    pub joint_id: JointId,
    /// In degrees or mm, as the joint.
    pub position: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Contact {
    /// Pieces stop where they touch.
    Blocks,
    /// They pass through each other, and the result says where.
    IsReported,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct TimedInput {
    pub at_seconds: f64,
    pub input: Input,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum StickAxis {
    X,
    Y,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "input", rename_all = "snake_case")]
pub enum Input {
    Press {
        instance_id: InstanceId,
        /// Which key of a part that has many, such as `5` on a keypad.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        key: Option<String>,
    },
    LetGo {
        instance_id: InstanceId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        key: Option<String>,
    },
    Dial {
        instance_id: InstanceId,
        /// From 0 to 1 of its whole turn.
        share: f64,
        /// Which of a joystick's two directions. Without it, both.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        axis: Option<StickAxis>,
    },
    /// A test weight is put on a piece, or taken off with 0. It stays until the next.
    Weigh { instance_id: InstanceId, grams: f64 },
    /// Someone moves it by hand.
    MoveJoint { joint: JointAt },
    /// Text that arrives at a board from the computer.
    Serial {
        instance_id: InstanceId,
        text: String,
    },
    /// A person types the password of the board's own Wi-Fi network into a phone.
    JoinWifi {
        instance_id: InstanceId,
        password: String,
    },
    /// The phone on that network asks the board's web server.
    WebRequest {
        instance_id: InstanceId,
        method: WebMethod,
        /// The address after the board's own, such as `/led?on=1`.
        path: String,
        /// The fields of a form that is posted. Empty with `get`.
        body: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "UPPERCASE")]
pub enum WebMethod {
    Get,
    Post,
}

impl Simulation {
    /// Checks the numbers. [`Project::check`](crate::project::Project::check) looks
    /// at the names.
    pub fn check(&self) -> Result<(), BadValue> {
        if !self.seconds.is_finite() || self.seconds <= 0.0 {
            return Err(BadValue::NotPositive(self.seconds));
        }
        if let Some(up) = &self.up {
            crate::assembly::unit_length(up)?;
        }
        let mut before = 0.0;
        for TimedInput { at_seconds, input } in &self.inputs {
            if !(before..=self.seconds).contains(at_seconds) {
                return Err(BadValue::Impossible {
                    number: *at_seconds,
                    low: before,
                    high: self.seconds,
                });
            }
            before = *at_seconds;
            if let Input::Weigh { grams, .. } = input
                && !(grams.is_finite() && *grams >= 0.0)
            {
                return Err(BadValue::NotANumber(*grams));
            }
            if let Input::Dial { share, .. } = input
                && !(0.0..=1.0).contains(share)
            {
                return Err(BadValue::Impossible {
                    number: *share,
                    low: 0.0,
                    high: 1.0,
                });
            }
        }
        for check in &self.checks {
            if !(0.0..=self.seconds).contains(&check.at_seconds) {
                return Err(BadValue::Impossible {
                    number: check.at_seconds,
                    low: 0.0,
                    high: self.seconds,
                });
            }
            if !check.says_something() {
                return Err(BadValue::EmptyCheck);
            }
        }
        for JointAt { position, .. } in self.joints() {
            if !position.is_finite() {
                return Err(BadValue::NotANumber(*position));
            }
        }
        Ok(())
    }

    /// Every joint it names.
    pub fn joints(&self) -> impl Iterator<Item = &JointAt> {
        let moved = self.inputs.iter().filter_map(|i| match &i.input {
            Input::MoveJoint { joint } => Some(joint),
            _ => None,
        });
        self.start.iter().chain(moved)
    }

    /// Every piece it names.
    pub fn instances(&self) -> impl Iterator<Item = &InstanceId> {
        let used = self.inputs.iter().filter_map(|i| match &i.input {
            Input::Press { instance_id, .. }
            | Input::LetGo { instance_id, .. }
            | Input::Dial { instance_id, .. }
            | Input::Weigh { instance_id, .. }
            | Input::Serial { instance_id, .. }
            | Input::JoinWifi { instance_id, .. }
            | Input::WebRequest { instance_id, .. } => Some(instance_id),
            Input::MoveJoint { .. } => None,
        });
        let read = self.checks.iter().filter_map(|c| c.instance_id.as_ref());
        self.boards
            .iter()
            .map(|b| &b.instance_id)
            .chain(used)
            .chain(read)
    }
}
