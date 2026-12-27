//! One thing in a project, and a change to it.
//!
//! The screen never sends a whole project back, because an old copy of one part
//! would overwrite an agent's newer work. It sends the records it changed, each
//! with the revision it started from.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{MaterialId, PartId, RequirementId, TaskId};
use crate::material::Material;
use crate::project::{Part, Requirement, Task};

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
    Part(Part),
    Material(Material),
    Requirement(Requirement),
    Task(Task),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(tag = "record", content = "id", rename_all = "snake_case")]
pub enum RecordRef {
    Name,
    Brief,
    Part(PartId),
    Material(MaterialId),
    Requirement(RequirementId),
    Task(TaskId),
}

impl ProjectRecord {
    pub fn reference(&self) -> RecordRef {
        match self {
            Self::Name(_) => RecordRef::Name,
            Self::Brief(_) => RecordRef::Brief,
            Self::Part(x) => RecordRef::Part(x.id.clone()),
            Self::Material(x) => RecordRef::Material(x.id.clone()),
            Self::Requirement(x) => RecordRef::Requirement(x.id.clone()),
            Self::Task(x) => RecordRef::Task(x.id.clone()),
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
