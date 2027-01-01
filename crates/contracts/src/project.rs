//! What a project folder holds. The folder is the source of truth for all of it.
//!
//! ```text
//! desk-arm/
//!   openform.json          Manifest
//!   brief.md               the product in the user's words
//!   dossier.json           Dossier: the product written up to be read, if there is one
//!   parts/<id>.json        Part
//!   materials/<id>.json    Material
//!   requirements/<id>.json Requirement
//!   tasks/<id>.json        Task
//!   instances/<id>.json    Instance: one real piece of a part, and its place
//!   joints/<id>.json       Joint
//!   wires/<id>.json        Wire
//!   friction/<id>.json     FrictionPair
//!   simulations/<id>.json  Simulation: a saved run of the digital twin
//!   artifacts/<id>.json    Artifact: a result, its newest version and the sources of that
//!   .openform/             lock, unfinished saves and backups
//! ```
//!
//! Anything else in the folder belongs to the user and is never touched.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::artifact::{Artifact, ArtifactKind, BadArtifact, SourceRef};
use crate::assembly::{
    Actuator, Instance, Joint, Motion, Pin, PinAt, Setting, SharedLimit, Wire, unit_length,
};
use crate::id::{
    ArtifactId, InstanceId, JointId, MaterialId, PartId, PinId, ProjectId, RequirementId, TaskId,
};
use crate::kinds::{Discipline, Point, TaskState};
use crate::material::{FrictionPair, MassProperties, Material};
use crate::record::RecordChange;
use crate::run::Budget;
use crate::simulation::Simulation;
use crate::value::{Quantity, Unit};

/// Goes up whenever a saved file changes shape. Each step up needs an upgrade
/// and a frozen example in `tests/fixtures/projects/`.
pub const PROJECT_SCHEMA_VERSION: u32 = 4;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Manifest {
    pub schema_version: u32,
    pub id: ProjectId,
    pub name: String,
    #[ts(type = "string")]
    pub created_at: jiff::Timestamp,
    /// Which way is up in the product's own space, as a unit vector. Gravity pulls
    /// the other way. A new project has [0, 0, 1], as most CAD programs do.
    pub up: Point,
    /// A product of software alone, which shows no CAD or hardware.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub software: bool,
    /// The folder held the user's own files before openform. openform then never deletes it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub theirs: bool,
}

/// The lists are in order of id, because each item is a file of its own. Ids
/// made by openform sort by when they were made.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Project {
    pub manifest: Manifest,
    /// Markdown.
    pub brief: String,
    /// The product written up to be read. Absent until someone has made it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub dossier: Option<Dossier>,
    pub parts: Vec<Part>,
    pub materials: Vec<Material>,
    pub requirements: Vec<Requirement>,
    pub tasks: Vec<Task>,
    pub instances: Vec<Instance>,
    pub joints: Vec<Joint>,
    pub wires: Vec<Wire>,
    pub friction: Vec<FrictionPair>,
    pub simulations: Vec<Simulation>,
    pub artifacts: Vec<Artifact>,
}

/// What the product is meant to be, in parts that can be read one at a time.
/// All of it is someone's proposal. What has been designed is in the other records,
/// and nothing here says that anything was checked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Dossier {
    /// The product in a few words.
    pub tagline: String,
    pub summary: String,
    /// Directions it could take.
    pub concepts: Vec<Concept>,
    /// What it is made of, in the large.
    pub areas: Vec<Area>,
    pub constraints: Vec<String>,
    /// What was taken to be so without anyone saying it.
    pub assumptions: Vec<String>,
    pub questions: Vec<String>,
    /// Where a requirement or a limit shows elsewhere in the project.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<DossierLink>>", optional)]
    pub links: Vec<DossierLink>,
    /// Who wrote it, in words to show.
    pub by: String,
}

/// What one requirement or limit is about. Without one, openform links nothing:
/// it never guesses from the words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct DossierLink {
    /// The words of the requirement or limit. Changed words lose the link.
    pub of: String,
    /// The names of the parts it is about.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub parts: Vec<String>,
    /// The other places where it shows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<DossierPlace>>", optional)]
    pub also: Vec<DossierPlace>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum DossierPlace {
    Buy,
    Circuit,
    Code,
}

/// One direction the product could take, with a rough sketch of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Concept {
    pub name: String,
    pub idea: String,
    /// An SVG drawing, or nothing. It is only ever shown as a picture.
    pub sketch: String,
}

/// One area of the product, such as its base or its electronics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Area {
    pub name: String,
    pub what: String,
    /// The names of the parts that make it up. How far it is, is worked out from these.
    pub parts: Vec<String>,
    /// What still has to be decided about it, or nothing.
    pub open: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Part {
    pub id: PartId,
    pub name: String,
    /// How many the product uses. There may be fewer instances, because nobody
    /// places every screw, but never more.
    pub count: u32,
    pub mass: MassProperties,
    pub pins: Vec<Pin>,
    /// Pins that are one inside the part, such as the GND pins of a board, or a
    /// row of a breadboard. Not those that a switch joins only now and then.
    pub joined_pins: Vec<Vec<PinId>>,
    pub shared_limits: Vec<SharedLimit>,
    /// Other values that its twin model reads, such as `resistance` or `address`.
    /// `packages/twin` says which names each model reads. One that is missing is
    /// unknown.
    pub settings: BTreeMap<String, Setting>,
    /// What others touch, for friction. Absent when it is the material the part is
    /// made of. A bought part has none of its own, so there it is then unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface: Option<MaterialId>,
    /// Only for something that moves by itself, such as a servo.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actuator: Option<Actuator>,
    /// The name of the model that `packages/twin` runs for it, such as "uno-r3".
    /// Absent when the twin only shows it. The ids of `pins` must be the ones the
    /// model lists. The twin reports one that is missing, and never guesses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub twin_model: Option<String>,
    /// How it behaves in a run, written by an AI for this project. The twin runs
    /// it in a sandbox, and ignores it when `twin_model` names a model of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub behaviour: Option<Behaviour>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct Behaviour {
    /// The web address of the datasheet that the code and its tests are built from.
    pub datasheet: String,
    /// JavaScript, one line an item. `packages/twin/src/parts/made.ts` says what it may use.
    pub code: Vec<String>,
    /// Tests against the figures of the datasheet, in the form that `made.ts` reads.
    #[ts(type = "Array<unknown>")]
    pub tests: Vec<serde_json::Value>,
    /// Its I2C address and pins, when it talks on a bus.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub i2c: Option<BehaviourI2c>,
    /// Its SPI pins, when it listens on them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub spi: Option<BehaviourSpi>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct BehaviourI2c {
    pub address: u8,
    pub data: String,
    pub clock: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct BehaviourSpi {
    pub data: String,
    pub clock: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub select: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Requirement {
    pub id: RequirementId,
    pub text: String,
    pub priority: Priority,
    /// The pages that back it up.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<RequirementSource>>", optional)]
    pub sources: Vec<RequirementSource>,
}

/// A page that backs up a requirement, and the day it was looked at. A page can
/// change, so the day is part of what was seen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct RequirementSource {
    /// Always `https`.
    pub url: String,
    pub title: String,
    #[ts(type = "string")]
    pub seen: jiff::civil::Date,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    Must,
    Should,
    Could,
}

/// Something to be done. Together, `waits_for` makes the tasks a graph with no
/// rings. Who does it is not here: see [`Attempt`](crate::run::Attempt).
///
/// This file and the events can differ after a crash. This file is right, and
/// the core then adds a `task.changed` event that says what it repaired.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Task {
    pub id: TaskId,
    pub title: String,
    pub detail: String,
    pub state: TaskState,
    pub waits_for: Vec<TaskId>,
    pub requirements: Vec<RequirementId>,
    /// Who it is for, when that is known before anyone takes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub discipline: Option<Discipline>,
    /// All of these must hold before its work is merged.
    ///
    /// Only the user and the lead agent may change what a task asks for: this
    /// list, the budget, the requirements and the state. An agent could otherwise
    /// make its own test easier and pass. The core refuses it.
    pub done_when: Vec<PassCondition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget: Option<Budget>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PassCondition {
    /// In plain words, such as "The lid clears the arm by 1 mm".
    pub text: String,
    pub checked_by: Checker,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "by", rename_all = "snake_case")]
pub enum Checker {
    /// Passes when it ends with 0. It is a request like any other: the user is
    /// asked before openform runs it, because a project can come from anyone.
    Command {
        program: String,
        arguments: Vec<String>,
    },
    /// Another agent, never the one that did the work.
    Reviewer,
    User,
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
    /// `file` held something that openform did not put there. That is at `kept_at`
    /// now, and what was saved is in its place.
    KeptAside {
        file: String,
        kept_at: String,
    },
    /// A result is saved, but its readable copy at `file` could not be made yet, so
    /// an older one or none is there. openform tries again with every save, and when
    /// the project is opened.
    CopyLate {
        file: String,
        why: String,
    },
    /// openform could not tell whether this project is a copy.
    CopyCheckFailed {
        why: String,
    },
    /// The project's history was damaged. openform kept the damaged file at
    /// `kept_at` and saved what it could read, so the history may be incomplete.
    HistoryRepaired {
        kept_at: String,
        #[ts(type = "number")]
        saved: u64,
        /// At least this many events are missing. Zero means that nobody knows.
        #[ts(type = "number")]
        lost: u64,
    },
    /// openform ended while something was running. It is closed now, and nothing
    /// was sent again. The events that closed it say `interrupted: true`.
    WorkInterrupted,
    /// So many changes were made while an agent was at work and not taken over.
    /// `list_set_aside` shows them, and the user can still take each. So many more were
    /// `not_kept`, because what is kept had reached its limit.
    SetAside {
        count: u32,
        not_kept: u32,
    },
    /// A commit that openform makes by itself could not be made. The project's own files
    /// are not affected.
    NotInGit {
        why: String,
        next_step: String,
    },
    /// The history cannot be read or added to at the moment. The project's own
    /// files are not affected, and openform keeps trying. `why` also says what to do.
    HistoryFailed {
        why: String,
    },
}

/// Refuses things that need each other in a ring, and names one ring.
///
/// A need that is not in `all` is left to others to judge.
fn no_ring<'a, T: Ord + 'a>(
    all: impl Iterator<Item = (&'a T, &'a str, Vec<T>)>,
) -> Result<(), BadProject> {
    let all: Vec<_> = all.collect();
    let place: BTreeMap<&T, usize> = all.iter().enumerate().map(|(n, x)| (x.0, n)).collect();
    let needs: Vec<Vec<usize>> = all
        .iter()
        .map(|(_, _, needs)| needs.iter().filter_map(|n| place.get(n).copied()).collect())
        .collect();
    let mut needed_by = vec![Vec::new(); all.len()];
    let mut waiting: Vec<usize> = needs.iter().map(Vec::len).collect();
    for (at, needs) in needs.iter().enumerate() {
        for need in needs {
            needed_by[*need].push(at);
        }
    }
    // Take away what waits for nothing, and then what waited only for that.
    let mut free: Vec<usize> = (0..all.len()).filter(|n| waiting[*n] == 0).collect();
    while let Some(done) = free.pop() {
        for at in &needed_by[done] {
            waiting[*at] -= 1;
            if waiting[*at] == 0 {
                free.push(*at);
            }
        }
    }
    let Some(start) = waiting.iter().position(|n| *n > 0) else {
        return Ok(());
    };
    // Everything left waits for something left, so this walk ends in a ring.
    let next = |at: usize| needs[at].iter().copied().find(|n| waiting[*n] > 0);
    let mut path = vec![start];
    while let Some(at) = path.last().and_then(|at| next(*at)) {
        if let Some(from) = path.iter().position(|n| *n == at) {
            path.drain(..from);
            path.push(at);
            break;
        }
        path.push(at);
    }
    let names: Vec<&str> = path.iter().map(|n| all[*n].1).collect();
    Err(BadProject::Ring(names.join(" → ")))
}

impl Project {
    pub fn sort(&mut self) {
        self.parts.sort_by(|a, b| a.id.cmp(&b.id));
        self.materials.sort_by(|a, b| a.id.cmp(&b.id));
        self.requirements.sort_by(|a, b| a.id.cmp(&b.id));
        self.tasks.sort_by(|a, b| a.id.cmp(&b.id));
        self.instances.sort_by(|a, b| a.id.cmp(&b.id));
        self.joints.sort_by(|a, b| a.id.cmp(&b.id));
        self.wires.sort_by(|a, b| a.id.cmp(&b.id));
        self.friction.sort_by(|a, b| a.id.cmp(&b.id));
        self.simulations.sort_by(|a, b| a.id.cmp(&b.id));
        self.artifacts.sort_by(|a, b| a.id.cmp(&b.id));
    }

    /// Looks for anything that would not survive a save, or that points nowhere.
    pub fn check(&self) -> Result<(), BadProject> {
        fn unique<'a, T: Ord + std::fmt::Display + 'a>(
            ids: impl Iterator<Item = &'a T>,
        ) -> Result<(), BadProject> {
            // Some systems treat "Base" and "base" as the same file.
            let mut seen = BTreeSet::new();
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
        unit_length(&self.manifest.up).map_err(|why| BadProject::Value {
            item: "Which way is up".into(),
            why,
        })?;
        unique(self.parts.iter().map(|p| &p.id))?;
        unique(self.materials.iter().map(|m| &m.id))?;
        unique(self.requirements.iter().map(|r| &r.id))?;
        unique(self.tasks.iter().map(|t| &t.id))?;
        unique(self.instances.iter().map(|x| &x.id))?;
        unique(self.joints.iter().map(|x| &x.id))?;
        unique(self.wires.iter().map(|x| &x.id))?;
        unique(self.friction.iter().map(|x| &x.id))?;
        unique(self.simulations.iter().map(|x| &x.id))?;
        unique(self.artifacts.iter().map(|x| &x.id))?;

        for material in &self.materials {
            for (property, readings) in &material.properties {
                for reading in readings {
                    reading.check(*property).map_err(|why| BadProject::Value {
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
        self.check_assembly()?;
        self.check_materials()?;
        self.check_tasks()?;
        let mut paths = BTreeMap::new();
        for artifact in &self.artifacts {
            artifact.check().map_err(|why| BadProject::Artifact {
                name: artifact.name.clone(),
                why,
            })?;
            // Only the current version is at its path.
            for file in &artifact.latest.files {
                if let Some(other) = paths.insert(file.path.folded(), &artifact.name) {
                    return Err(BadProject::SamePath {
                        path: file.path.to_string(),
                        one: other.clone(),
                        two: artifact.name.clone(),
                    });
                }
            }
        }
        for (path, artifact) in &paths {
            let above = path.match_indices('/').map(|(end, _)| &path[..end]);
            if let Some((above, other)) = above.filter_map(|p| paths.get_key_value(p)).next() {
                return Err(BadProject::PathInPath {
                    path: path.clone(),
                    one: (*artifact).clone(),
                    above: above.clone(),
                    two: (*other).clone(),
                });
            }
        }
        for simulation in &self.simulations {
            self.check_simulation(simulation)?;
        }
        self.check_artifacts()
    }

    /// Which result each readable file belongs to, by the folded path.
    pub fn makers(&self) -> BTreeMap<String, &Artifact> {
        let files = |a: &'_ Artifact| -> Vec<String> {
            let files = &a.latest.files;
            files.iter().map(|f| f.path.folded()).collect()
        };
        self.artifacts
            .iter()
            .flat_map(|a| files(a).into_iter().map(move |path| (path, a)))
            .collect()
    }

    fn check_simulation(&self, simulation: &Simulation) -> Result<(), BadProject> {
        let name = || simulation.name.clone();
        simulation
            .check()
            .map_err(|why| BadProject::Value { item: name(), why })?;
        for instance in simulation.instances() {
            self.part_of(instance, &simulation.name)?;
        }
        for check in &simulation.checks {
            if !self
                .requirements
                .iter()
                .any(|r| r.id == check.requirement_id)
            {
                return Err(BadProject::NoRequirement {
                    task: name(),
                    missing: check.requirement_id.clone(),
                });
            }
        }
        for used in simulation.joints() {
            if !self.joints.iter().any(|j| j.id == used.joint_id) {
                return Err(BadProject::NoJoint {
                    user: name(),
                    missing: used.joint_id.clone(),
                });
            }
        }
        for board in &simulation.boards {
            let firmware = &board.firmware;
            let artifact = self.artifacts.iter().find(|a| a.id == firmware.artifact_id);
            let has_it = |a: &&Artifact| (1..=a.latest.version).contains(&firmware.version);
            let Some(artifact) = artifact.filter(has_it) else {
                return Err(BadProject::NoArtifact {
                    user: name(),
                    missing: firmware.artifact_id.clone(),
                    version: firmware.version,
                });
            };
            // An older version was looked at when it was the newest.
            let is_latest = artifact.latest.version == firmware.version;
            if artifact.kind != ArtifactKind::Firmware
                || (is_latest && artifact.latest.files.len() != 1)
            {
                return Err(BadProject::NotFirmware {
                    user: name(),
                    artifact: artifact.name.clone(),
                });
            }
        }
        Ok(())
    }

    /// Refuses results that wait for each other. Only what each is made from now
    /// counts, because an older version cannot be made again. A file that another
    /// result puts in the folder stands for that result. A result may name its own
    /// file, as a sketch does that the user edits by hand.
    fn check_artifacts(&self) -> Result<(), BadProject> {
        let makers = self.makers();
        let sources = |a: &Artifact| {
            let used = &a.latest.sources;
            used.iter()
                .filter_map(|s| match &s.source {
                    SourceRef::Artifact { artifact_id } => Some(artifact_id.clone()),
                    SourceRef::File { path } => makers
                        .get(&path.folded())
                        .map(|maker| maker.id.clone())
                        .filter(|id| *id != a.id),
                    SourceRef::Record { .. } => None,
                })
                .collect::<Vec<_>>()
        };
        no_ring(
            self.artifacts
                .iter()
                .map(|a| (&a.id, a.name.as_str(), sources(a))),
        )
    }

    fn check_assembly(&self) -> Result<(), BadProject> {
        let bad = |item: &str| {
            let item = item.to_owned();
            move |why| BadProject::Value { item, why }
        };
        for part in &self.parts {
            let mut pins = BTreeSet::new();
            for pin in &part.pins {
                pin.check()
                    .map_err(bad(&format!("{}, pin {}", part.name, pin.label)))?;
                if !pins.insert(&pin.id) {
                    return Err(BadProject::SameId(pin.id.to_string()));
                }
            }
            let mut joined = BTreeSet::new();
            for pin in part.joined_pins.iter().flatten() {
                if !pins.contains(pin) || !joined.insert(pin) {
                    return Err(BadProject::JoinedPin {
                        part: part.name.clone(),
                        pin: pin.to_string(),
                    });
                }
            }
            for limit in &part.shared_limits {
                limit
                    .max_amps
                    .check_not_negative(Unit::Ampere)
                    .map_err(bad(&format!("{}, {}", part.name, limit.name)))?;
                if let Some(pin) = limit.pins.iter().find(|p| !pins.contains(p)) {
                    return Err(BadProject::LimitedPin {
                        part: part.name.clone(),
                        pin: pin.to_string(),
                    });
                }
            }
            for (name, setting) in &part.settings {
                if let Setting::Measured { value } = setting {
                    let unit = match value {
                        Quantity::Known { unit, .. } => *unit,
                        Quantity::Unknown { .. } => Unit::Ratio,
                    };
                    value
                        .check(unit)
                        .map_err(bad(&format!("{}, {name}", part.name)))?;
                }
            }
            if let Some(material) = &part.surface
                && self.find_material(material).is_none()
            {
                return Err(BadProject::NoMaterial {
                    part: part.name.clone(),
                    material: material.clone(),
                });
            }
            if let Some(actuator) = &part.actuator {
                actuator.check().map_err(bad(&part.name))?;
            }
            let pieces = self
                .instances
                .iter()
                .filter(|i| i.part_id == part.id)
                .count();
            if pieces > part.count as usize {
                return Err(BadProject::TooManyPieces {
                    part: part.name.clone(),
                    pieces,
                    count: part.count,
                });
            }
        }
        for instance in &self.instances {
            instance.place.check().map_err(bad(&instance.name))?;
            self.part_of(&instance.id, &instance.name)?;
        }
        for instance in &self.instances {
            let Some(strung) = &instance.strung else {
                continue;
            };
            let bad_line = || BadProject::BadLine(instance.name.clone());
            if strung.path.len() < 2 {
                return Err(bad_line());
            }
            for tie in &strung.path {
                let piece = self.instances.iter().find(|i| i.id == tie.instance_id);
                let tied = piece.is_some_and(|i| i.strung.is_none());
                if !tied || !tie.at_mm.iter().all(|n| n.is_finite()) {
                    return Err(bad_line());
                }
            }
            let joint = |id| self.joints.iter().any(|j| &j.id == id);
            if strung.winds.as_ref().is_some_and(|w| {
                !joint(&w.joint_id) || !(w.radius_mm > 0.0 && w.radius_mm.is_finite())
            }) || strung
                .lets_go
                .as_ref()
                .is_some_and(|at| !joint(&at.joint_id) || !at.position.is_finite())
            {
                return Err(bad_line());
            }
        }
        let mut parents = BTreeMap::new();
        for joint in &self.joints {
            joint.check().map_err(bad(&joint.name))?;
            self.part_of(&joint.parent, &joint.name)?;
            self.part_of(&joint.child, &joint.name)?;
            if let Some(drive) = &joint.driven_by
                && self.part_of(&drive.motor, &joint.name)?.actuator.is_none()
            {
                return Err(BadProject::NotAMotor {
                    joint: joint.name.clone(),
                    instance: drive.motor.clone(),
                });
            }
            if parents.insert(&joint.child, &joint.parent).is_some() {
                return Err(BadProject::TwoParents(joint.child.clone()));
            }
        }
        for joint in &self.joints {
            let Some(follows) = &joint.follows else {
                continue;
            };
            let moves = |j: &Joint| !matches!(j.moves, Motion::Fixed);
            let good = follows.ratio.is_finite()
                && follows.ratio != 0.0
                && joint.driven_by.is_none()
                && moves(joint)
                && self
                    .joints
                    .iter()
                    .any(|j| j.id == follows.joint && moves(j));
            if !good {
                return Err(BadProject::BadCoupling(joint.name.clone()));
            }
        }
        for joint in &self.joints {
            let mut at = joint;
            for _ in &self.joints {
                let Some(follows) = &at.follows else { break };
                if let Some(next) = self.joints.iter().find(|j| j.id == follows.joint) {
                    at = next;
                }
            }
            if at.follows.is_some() {
                return Err(BadProject::BadCoupling(joint.name.clone()));
            }
        }
        no_ring(self.instances.iter().map(|i| {
            let parent = parents.get(&i.id).map(|p| (*p).clone());
            (&i.id, i.name.as_str(), parent.into_iter().collect())
        }))?;
        // The place of a piece on a joint is given by the joint already.
        if let Some(both) = self
            .instances
            .iter()
            .find(|i| i.held && parents.contains_key(&i.id))
        {
            return Err(BadProject::HeldByTwo(both.id.clone()));
        }
        for wire in &self.wires {
            let name = format!("wire {}", wire.id);
            for PinAt {
                instance_id,
                pin_id,
            } in [&wire.from, &wire.to]
            {
                if !self
                    .part_of(instance_id, &name)?
                    .pins
                    .iter()
                    .any(|p| p.id == *pin_id)
                {
                    return Err(BadProject::NoPin {
                        wire: wire.id.to_string(),
                        instance: instance_id.clone(),
                        pin: pin_id.to_string(),
                    });
                }
            }
            if wire.from == wire.to {
                return Err(BadProject::WireToItself(wire.id.to_string()));
            }
        }
        Ok(())
    }

    /// The part that an instance is a piece of. `user` is what named it.
    fn part_of(&self, instance: &InstanceId, user: &str) -> Result<&Part, BadProject> {
        let found = self.instances.iter().find(|i| i.id == *instance);
        let found = found.ok_or_else(|| BadProject::NoInstance {
            user: user.into(),
            missing: instance.clone(),
        })?;
        let part = self.parts.iter().find(|p| p.id == found.part_id);
        part.ok_or_else(|| BadProject::NoPart {
            instance: found.name.clone(),
            part: found.part_id.clone(),
        })
    }

    fn check_materials(&self) -> Result<(), BadProject> {
        no_ring(
            self.materials
                .iter()
                .map(|m| (&m.id, m.name.as_str(), m.based_on.iter().cloned().collect())),
        )?;
        let mut pairs = BTreeSet::new();
        for pair in &self.friction {
            pair.check().map_err(|why| BadProject::Value {
                item: format!("friction {}", pair.id),
                why,
            })?;
            let [a, b] = &pair.materials;
            for id in [a, b] {
                if self.find_material(id).is_none() {
                    return Err(BadProject::NoMaterial {
                        part: format!("friction {}", pair.id),
                        material: id.clone(),
                    });
                }
            }
            // The order of the two means nothing.
            if a == b || !pairs.insert((a.min(b), a.max(b))) {
                return Err(BadProject::SamePair(pair.id.to_string()));
            }
        }
        Ok(())
    }

    fn check_tasks(&self) -> Result<(), BadProject> {
        for task in &self.tasks {
            if task.budget.as_ref().is_some_and(Budget::is_zero) {
                return Err(BadProject::EmptyBudget(task.title.clone()));
            }
        }
        no_ring(
            self.tasks
                .iter()
                .map(|t| (&t.id, t.title.as_str(), t.waits_for.clone())),
        )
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
    #[error(
        "\"{one}\" and \"{two}\" both say that {path} is theirs. Give one of them another path"
    )]
    SamePath {
        path: String,
        one: String,
        two: String,
    },
    #[error(
        "\"{one}\" would put a file at {path}, but \"{two}\" has a file at {above}, so that is no folder"
    )]
    PathInPath {
        path: String,
        one: String,
        above: String,
        two: String,
    },
    #[error("the product uses none of \"{0}\". Remove the part, or say how many there are")]
    NoPieces(String),
    #[error(
        "\"{0}\" is strung wrongly: \"path\" needs two or more spots on pieces that are not strung themselves, and \"winds\" and \"lets_go\" need a joint of the project, with a radius above zero"
    )]
    BadLine(String),
    #[error("{item}: {why}")]
    Value {
        item: String,
        why: crate::value::BadValue,
    },
    #[error("the part \"{part}\" uses a material that is not in the project ({material})")]
    NoMaterial { part: String, material: MaterialId },
    #[error("\"{user}\" names a piece that is not in the project ({missing})")]
    NoInstance { user: String, missing: InstanceId },
    #[error("\"{instance}\" is a piece of a part that is not in the project ({part})")]
    NoPart { instance: String, part: PartId },
    #[error("there are {pieces} pieces of \"{part}\", but the product uses {count}")]
    TooManyPieces {
        part: String,
        pieces: usize,
        count: u32,
    },
    #[error("the joint \"{joint}\" is driven by {instance}, which has no motor")]
    NotAMotor { joint: String, instance: InstanceId },
    #[error("{0} hangs from two joints, and can hang from only one")]
    TwoParents(InstanceId),
    #[error(
        "the joint \"{0}\" is geared wrongly: \"follows\" needs another moving joint, a ratio that is not zero, no motor of its own and no ring"
    )]
    BadCoupling(String),
    #[error("these need each other in a ring: {0}")]
    Ring(String),
    #[error("wire {wire} goes to pin {pin} of {instance}, which has no such pin")]
    NoPin {
        wire: String,
        instance: InstanceId,
        pin: String,
    },
    #[error("\"{part}\" joins the pin {pin}, which it does not have or joins twice")]
    JoinedPin { part: String, pin: String },
    #[error("a limit of \"{part}\" names the pin {pin}, which it does not have")]
    LimitedPin { part: String, pin: String },
    #[error(
        "{0} is held still, and also hangs from a joint. Hold the first piece of the chain instead"
    )]
    HeldByTwo(InstanceId),
    #[error("\"{user}\" names a joint that is not in the project ({missing})")]
    NoJoint { user: String, missing: JointId },
    #[error("\"{user}\" uses version {version} of a result that is not in the project ({missing})")]
    NoArtifact {
        user: String,
        missing: ArtifactId,
        version: u32,
    },
    #[error("\"{user}\" can run only a build with exactly one file, and \"{artifact}\" is not one")]
    NotFirmware { user: String, artifact: String },
    #[error("wire {0} starts and ends at the same pin")]
    WireToItself(String),
    #[error("friction {0} must name two different materials, and each pair only once")]
    SamePair(String),
    #[error("the budget of \"{0}\" allows nothing")]
    EmptyBudget(String),
    #[error("{name}: {why}")]
    Artifact { name: String, why: BadArtifact },
    #[error("the task \"{task}\" waits for a task that does not exist ({missing})")]
    NoTask { task: String, missing: TaskId },
    #[error("\"{task}\" names a requirement that does not exist ({missing})")]
    NoRequirement {
        task: String,
        missing: RequirementId,
    },
}
