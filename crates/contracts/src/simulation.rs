//! A run of the digital twin, saved so that it can be repeated.
//!
//! The same run, on the same version of the twin, gives the same result. The
//! result is an [`Artifact`](crate::artifact::Artifact) that names this record as
//! a source, so changing the run marks the result as out of date.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::artifact::ArtifactRef;
use crate::id::{InstanceId, JointId, SimulationId};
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "input", rename_all = "snake_case")]
pub enum Input {
    Press {
        instance_id: InstanceId,
    },
    LetGo {
        instance_id: InstanceId,
    },
    Dial {
        instance_id: InstanceId,
        /// From 0 to 1 of its whole turn.
        share: f64,
    },
    /// Someone moves it by hand.
    MoveJoint {
        joint: JointAt,
    },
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
            Input::Press { instance_id }
            | Input::LetGo { instance_id }
            | Input::Dial { instance_id, .. }
            | Input::Serial { instance_id, .. }
            | Input::JoinWifi { instance_id, .. }
            | Input::WebRequest { instance_id, .. } => Some(instance_id),
            Input::MoveJoint { .. } => None,
        });
        self.boards.iter().map(|b| &b.instance_id).chain(used)
    }
}
