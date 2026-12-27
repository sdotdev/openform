//! What a project folder holds. The folder is the source of truth for all of it.
//!
//! ```text
//! desk-arm/
//!   openform.json          Manifest
//!   brief.md               the product in the user's words
//!   parts/<id>.json        Part
//!   materials/<id>.json    Material
//!   requirements/<id>.json Requirement
//!   tasks/<id>.json        Task
//!   .openform/             lock, unfinished saves and backups
//! ```
//!
//! Anything else in the folder belongs to the user and is never touched.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{MaterialId, PartId, ProjectId, RequirementId, TaskId};
use crate::kinds::TaskState;
use crate::material::{MassProperties, Material};
use crate::record::RecordChange;

/// Goes up whenever a saved file changes shape. Each step up needs an upgrade
/// and a frozen example in `tests/fixtures/projects/`.
pub const PROJECT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Manifest {
    pub schema_version: u32,
    pub id: ProjectId,
    pub name: String,
    #[ts(type = "string")]
    pub created_at: jiff::Timestamp,
}

/// The lists are in order of id, because each item is a file of its own. Ids
/// made by openform sort by when they were made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Project {
    pub manifest: Manifest,
    /// Markdown.
    pub brief: String,
    pub parts: Vec<Part>,
    pub materials: Vec<Material>,
    pub requirements: Vec<Requirement>,
    pub tasks: Vec<Task>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Part {
    pub id: PartId,
    pub name: String,
    /// How many the product uses.
    pub count: u32,
    pub mass: MassProperties,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Requirement {
    pub id: RequirementId,
    pub text: String,
    pub priority: Priority,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Must,
    Should,
    Could,
}

/// Package 2.0 adds the task graph, attempts and budgets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Task {
    pub id: TaskId,
    pub title: String,
    pub detail: String,
    pub state: TaskState,
    pub waits_for: Vec<TaskId>,
    pub requirements: Vec<RequirementId>,
}

/// A project as the screen gets it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct OpenedProject {
    pub project: Project,
    /// The revision of every record, to send back with a change.
    pub revisions: Vec<RecordChange>,
    pub folder: String,
    pub access: Access,
    /// Things the user should be told, in order.
    pub notices: Vec<Notice>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum Access {
    ReadWrite,
    ReadOnly { why: ReadOnlyReason },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "reason", rename_all = "snake_case")]
pub enum ReadOnlyReason {
    /// Another openform window is using it.
    OpenElsewhere,
    /// A newer openform made it. Saving here could lose what this one cannot read.
    NewerVersion { found: u32, known: u32 },
    /// A file holds something this openform does not know. Saving would lose it.
    UnknownField { file: String, field: String },
    /// The last save could not be put in place, because `file` cannot be replaced.
    /// The project is shown with that save in it.
    Unfinished { file: String, why: String },
    /// The folder or the disk does not allow writing.
    NotAllowed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "notice", rename_all = "snake_case")]
pub enum Notice {
    /// The last save was cut short, and has now been finished.
    SaveFinished,
    Upgraded {
        from: u32,
        to: u32,
        backup: String,
    },
    /// The same project is also at `other`. Offer a new id, so that their
    /// histories stay apart.
    Copied {
        other: String,
    },
    Moved {
        from: String,
    },
    /// A file that is not in what was opened, and why. It is still on the disk.
    LeftOut {
        file: String,
        why: String,
    },
    /// Someone changed `file` while a save was unfinished. The save was finished,
    /// and their version is at `kept_at`.
    KeptAside {
        file: String,
        kept_at: String,
    },
    /// openform could not tell whether this project is a copy.
    CopyCheckFailed {
        why: String,
    },
}

impl Project {
    pub fn sort(&mut self) {
        self.parts.sort_by(|a, b| a.id.cmp(&b.id));
        self.materials.sort_by(|a, b| a.id.cmp(&b.id));
        self.requirements.sort_by(|a, b| a.id.cmp(&b.id));
        self.tasks.sort_by(|a, b| a.id.cmp(&b.id));
    }

    /// Looks for anything that would not survive a save, or that points nowhere.
    pub fn check(&self) -> Result<(), BadProject> {
        fn unique<'a, T: Ord + std::fmt::Display + 'a>(
            ids: impl Iterator<Item = &'a T>,
        ) -> Result<(), BadProject> {
            // Some systems treat "Base" and "base" as the same file.
            let mut seen = std::collections::BTreeSet::new();
            for id in ids {
                if !seen.insert(id.to_string().to_ascii_lowercase()) {
                    return Err(BadProject::SameId(id.to_string()));
                }
            }
            Ok(())
        }
        if self.manifest.name.trim().is_empty() {
            return Err(BadProject::NoName);
        }
        unique(self.parts.iter().map(|p| &p.id))?;
        unique(self.materials.iter().map(|m| &m.id))?;
        unique(self.requirements.iter().map(|r| &r.id))?;
        unique(self.tasks.iter().map(|t| &t.id))?;

        for material in &self.materials {
            for (property, readings) in &material.properties {
                for reading in readings {
                    property
                        .check(&reading.value)
                        .map_err(|why| BadProject::Value {
                            item: material.name.clone(),
                            why,
                        })?;
                }
            }
        }
        for part in &self.parts {
            if part.count == 0 {
                return Err(BadProject::NoPieces(part.name.clone()));
            }
            part.mass.check().map_err(|why| BadProject::Value {
                item: part.name.clone(),
                why,
            })?;
            if let MassProperties::Calculated { material_id, .. } = &part.mass {
                self.find_material(material_id)
                    .ok_or_else(|| BadProject::NoMaterial {
                        part: part.name.clone(),
                        material: material_id.clone(),
                    })?;
            }
        }
        for task in &self.tasks {
            for other in &task.waits_for {
                if !self.tasks.iter().any(|t| t.id == *other) {
                    return Err(BadProject::NoTask {
                        task: task.title.clone(),
                        missing: other.clone(),
                    });
                }
            }
            for needed in &task.requirements {
                if !self.requirements.iter().any(|r| r.id == *needed) {
                    return Err(BadProject::NoRequirement {
                        task: task.title.clone(),
                        missing: needed.clone(),
                    });
                }
            }
        }
        Ok(())
    }

    pub fn find_material(&self, id: &MaterialId) -> Option<&Material> {
        self.materials.iter().find(|m| m.id == *id)
    }
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum BadProject {
    #[error("the project has no name")]
    NoName,
    #[error("two items share the id \"{0}\"")]
    SameId(String),
    #[error("the product uses none of \"{0}\". Remove the part, or say how many there are")]
    NoPieces(String),
    #[error("{item}: {why}")]
    Value {
        item: String,
        why: crate::value::BadValue,
    },
    #[error("the part \"{part}\" uses a material that is not in the project ({material})")]
    NoMaterial { part: String, material: MaterialId },
    #[error("the task \"{task}\" waits for a task that does not exist ({missing})")]
    NoTask { task: String, missing: TaskId },
    #[error("the task \"{task}\" names a requirement that does not exist ({missing})")]
    NoRequirement {
        task: String,
        missing: RequirementId,
    },
}
