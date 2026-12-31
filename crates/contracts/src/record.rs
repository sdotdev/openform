//! One thing in a project, and a change to it.
//!
//! The screen never sends a whole project back, because an old copy of one part
//! would overwrite an agent's newer work. It sends the records it changed, each
//! with the revision it started from.

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use ts_rs::TS;

use crate::artifact::Artifact;
use crate::assembly::{Instance, Joint, Wire};
use crate::id::{
    ArtifactId, FrictionId, InstanceId, JointId, MaterialId, PartId, RequirementId, SimulationId,
    TaskId, WireId,
};
use crate::kinds::Point;
use crate::material::{FrictionPair, Material};
use crate::project::{Dossier, Part, Requirement, Task};
use crate::simulation::Simulation;

/// The contents of a record, as a short fingerprint. Two records with the same
/// contents have the same revision, whoever wrote them.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(transparent)]
pub struct Revision(pub String);

/// Everything in a project that can change. The project's id, start date and
/// schema version are not here, so no command can alter them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "record", content = "value", rename_all = "snake_case")]
pub enum ProjectRecord {
    /// The project's own name.
    Name(String),
    /// Markdown.
    Brief(String),
    Dossier(Dossier),
    /// See `Manifest::up`.
    Up(Point),
    /// See `Manifest::software`.
    Software(bool),
    Part(Part),
    Material(Material),
    Requirement(Requirement),
    Task(Task),
    Instance(Instance),
    Joint(Joint),
    Wire(Wire),
    Friction(FrictionPair),
    Simulation(Simulation),
    Artifact(Artifact),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(tag = "record", content = "id", rename_all = "snake_case")]
pub enum RecordRef {
    Name,
    Brief,
    Dossier,
    Up,
    Software,
    Part(PartId),
    Material(MaterialId),
    Requirement(RequirementId),
    Task(TaskId),
    Instance(InstanceId),
    Joint(JointId),
    Wire(WireId),
    Friction(FrictionId),
    Simulation(SimulationId),
    Artifact(ArtifactId),
}

impl ProjectRecord {
    pub fn reference(&self) -> RecordRef {
        match self {
            Self::Name(_) => RecordRef::Name,
            Self::Brief(_) => RecordRef::Brief,
            Self::Dossier(_) => RecordRef::Dossier,
            Self::Up(_) => RecordRef::Up,
            Self::Software(_) => RecordRef::Software,
            Self::Part(x) => RecordRef::Part(x.id.clone()),
            Self::Material(x) => RecordRef::Material(x.id.clone()),
            Self::Requirement(x) => RecordRef::Requirement(x.id.clone()),
            Self::Task(x) => RecordRef::Task(x.id.clone()),
            Self::Instance(x) => RecordRef::Instance(x.id.clone()),
            Self::Joint(x) => RecordRef::Joint(x.id.clone()),
            Self::Wire(x) => RecordRef::Wire(x.id.clone()),
            Self::Friction(x) => RecordRef::Friction(x.id.clone()),
            Self::Simulation(x) => RecordRef::Simulation(x.id.clone()),
            Self::Artifact(x) => RecordRef::Artifact(x.id.clone()),
        }
    }
}

/// One step of a change. A change is a list of these, and either all of them
/// happen or none do.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "edit", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Edit {
    Write {
        record: Box<ProjectRecord>,
        /// The revision it was made from. Absent for a new record.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        based_on: Option<Revision>,
    },
    Remove {
        target: RecordRef,
        based_on: Revision,
    },
}

impl Edit {
    pub fn target(&self) -> RecordRef {
        match self {
            Self::Write { record, .. } => record.reference(),
            Self::Remove { target, .. } => target.clone(),
        }
    }

    pub fn based_on(&self) -> Option<&Revision> {
        match self {
            Self::Write { based_on, .. } => based_on.as_ref(),
            Self::Remove { based_on, .. } => Some(based_on),
        }
    }
}

/// A record that is now at a new revision, or gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct RecordChange {
    pub target: RecordRef,
    /// Absent when the record was removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<Revision>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct CurrentRecord {
    pub record: ProjectRecord,
    pub revision: Revision,
}

/// Why a change was refused: someone else changed the same record first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Conflict {
    pub target: RecordRef,
    /// What is there now. Absent when it was removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub now: Option<Box<CurrentRecord>>,
}

/// A field that a result can be made from. The name is the one in the file.
///
/// Only fields that say something about the product are here. A name is not.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum RecordField {
    Count,
    Mass,
    Pins,
    JoinedPins,
    Actuator,
    SharedLimits,
    Settings,
    Surface,
    TwinModel,
    PartId,
    Place,
    Held,
    Parent,
    Child,
    Moves,
    DrivenBy,
    From,
    To,
    Properties,
}

impl RecordField {
    /// As it is written in the file.
    pub fn name(self) -> String {
        match serde_json::to_value(self) {
            Ok(Json::String(name)) => name,
            _ => String::new(),
        }
    }
}

impl RecordRef {
    /// The fields of this record that a result can name as its source.
    pub fn fields(&self) -> &'static [RecordField] {
        use RecordField as F;
        match self {
            Self::Part(_) => &[
                F::Count,
                F::Mass,
                F::Pins,
                F::JoinedPins,
                F::Actuator,
                F::SharedLimits,
                F::Settings,
                F::Surface,
                F::TwinModel,
            ],
            Self::Instance(_) => &[F::PartId, F::Place, F::Held],
            Self::Joint(_) => &[F::Parent, F::Child, F::Moves, F::DrivenBy],
            Self::Wire(_) => &[F::From, F::To],
            Self::Material(_) => &[F::Properties],
            Self::Name
            | Self::Brief
            | Self::Dossier
            | Self::Requirement(_)
            | Self::Task(_)
            | Self::Friction(_)
            | Self::Simulation(_)
            | Self::Up
            | Self::Software
            | Self::Artifact(_) => &[],
        }
    }
}
