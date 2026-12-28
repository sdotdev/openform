//! What an edit may not do, whoever asks for it.
//!
//! This holds for edits that come through the core. An agent with a program that
//! writes to the project folder itself is kept out by its own copy of the folder.

use std::collections::BTreeMap;

use openform_contracts::artifact::{Artifact, ArtifactVersion, Tool};
use openform_contracts::id::PartId;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::{Geometry, MassProperties};
use openform_contracts::project::{Part, Project, Task};
use openform_contracts::record::{Edit, ProjectRecord, RecordField, RecordRef, Revision};
use openform_contracts::value::Quantity;
use serde_json::Value as Json;

use crate::error::ProjectError;
use crate::files::fingerprint;
use crate::folder;
use crate::mass;

/// Stops an agent from making its own test easier. See `Task::done_when`.
pub fn keep_goals(edit: &Edit, before: Option<&ProjectRecord>) -> Result<(), ProjectError> {
    let refused = match edit.target() {
        RecordRef::Requirement(_) => Some("change what the product must do"),
        // Reviewers judge the work against these words.
        RecordRef::Brief | RecordRef::Dossier => Some("change the brief"),
        RecordRef::Task(_) => {
            // Its title is only a label. Everything else is what was asked.
            let asked = |task: &Task| Task {
                title: String::new(),
                ..task.clone()
            };
            let same = match (edit, before) {
                (Edit::Write { record, .. }, Some(ProjectRecord::Task(old))) => {
                    matches!(&**record, ProjectRecord::Task(new) if asked(new) == asked(old))
                }
                _ => false,
            };
            (!same).then_some("add or remove a task, or change what it asks for")
        }
        _ => None,
    };
    refused.map_or(Ok(()), |what| Err(ProjectError::NotForAgents(what)))
}

/// Results are history, so only the user may throw them away.
pub fn keep_results(target: &RecordRef, by: &ChangedBy) -> Result<(), ProjectError> {
    match (target, by) {
        (RecordRef::Artifact(_), ChangedBy::Agent { .. } | ChangedBy::Outside) => {
            Err(ProjectError::NotForAgents("remove a result"))
        }
        _ => Ok(()),
    }
}

/// A result as it may be saved, and the versions that became older ones by it.
#[derive(Debug, Clone)]
pub struct Added {
    pub result: Artifact,
    /// From old to new. The first one was the newest until now.
    pub older: Vec<ArtifactVersion>,
    /// How many versions are new.
    pub new: usize,
}

/// Lets versions be added to a result, never changed, and says who made the new ones
/// and when. `between` are those after `before` and before the newest, from old to new.
/// Whoever calls this has made sure that they follow each other. `past` reads those
/// before `before`, and is asked only when they matter.
pub fn add_versions(
    new: &Artifact,
    between: Vec<ArtifactVersion>,
    before: Option<&Artifact>,
    past: impl Fn() -> Result<Vec<ArtifactVersion>, ProjectError>,
    by: &ChangedBy,
    now: jiff::Timestamp,
) -> Result<Added, ProjectError> {
    let bad = |why: String| Err(ProjectError::Invalid(why));
    let old = before.map(|b| &b.latest);
    let mut added = between;
    if old != Some(&new.latest) {
        added.push(new.latest.clone());
    }
    let changed = || {
        bad(format!(
            "it changes an earlier version of \"{}\", and those are kept as they were",
            new.name
        ))
    };
    let next = old.map_or(1, |o| o.version + 1);
    for (version, next) in added.iter().zip(next..) {
        if version.version != next {
            return changed();
        }
    }
    let unknown = *by == ChangedBy::Outside;
    let agent = unknown || matches!(by, ChangedBy::Agent { .. });
    if let Some(before) = before {
        if before.kind != new.kind {
            return bad(format!(
                "\"{}\" is already a result of another kind",
                before.name
            ));
        }
        let its_own = || {
            let is_its = |v: &ArtifactVersion| !unknown && v.made_by == *by;
            Ok::<_, ProjectError>(is_its(&before.latest) && past()?.iter().all(is_its))
        };
        if agent && (&before.name, &before.about) != (&new.name, &new.about) && !its_own()? {
            return Err(ProjectError::NotForAgents(
                "change the name of a result that others worked on too, or what it is about",
            ));
        }
    }
    for version in &added {
        if let Some(older) = version.restored_from {
            let same = |v: &ArtifactVersion| {
                v.version == older
                    && (&v.files, &v.sources, &v.tool)
                        == (&version.files, &version.sources, &version.tool)
            };
            if !old.into_iter().chain(&added).any(same) && !past()?.iter().any(same) {
                return bad(format!(
                    "version {} of \"{}\" is no copy of version {older}, though it says so",
                    version.version, new.name
                ));
            }
        } else if agent && version.tool.as_ref().is_some_and(looks_like_ours) {
            return Err(ProjectError::NotForAgents(
                "name a tool that looks like one of openform's own, or that has other than plain letters in its name",
            ));
        }
    }
    let count = added.len();
    let mut all: Vec<ArtifactVersion> = Vec::new();
    all.extend(old.cloned());
    for mut version in added {
        version.follows = all.last().map(revision_of_version).transpose()?;
        version.made_by = by.clone();
        if !unknown {
            version.made_at = now;
        }
        all.push(version);
    }
    let mut result = new.clone();
    if let Some(latest) = all.pop() {
        result.latest = latest;
    }
    Ok(Added {
        result,
        older: all,
        new: count,
    })
}

/// Whether a tool goes by the name of openform's own.
pub fn is_ours(tool: &Tool) -> bool {
    tool.name.trim().to_lowercase().starts_with("openform")
}

/// Marks figures with who really brought them.
///
/// A figure keeps its evidence only when it was there before, in the same place
/// and unchanged, and still says the same about the same thing. An agent that wrote
/// "user" would otherwise be believed, and so would anyone who wrote "openform".
pub fn sign(
    record: &ProjectRecord,
    before: Option<&ProjectRecord>,
    by: &ChangedBy,
) -> Result<ProjectRecord, ProjectError> {
    let bad = |e: serde_json::Error| ProjectError::Invalid(e.to_string());
    let mut new = serde_json::to_value(record).map_err(bad)?;
    let old = before.map(serde_json::to_value).transpose().map_err(bad)?;
    sign_all(&mut new, old.as_ref().unwrap_or(&Json::Null), by, false);
    serde_json::from_value(new).map_err(bad)
}

/// Whether a tool could be taken for one of openform's own, also with a Cyrillic "o".
pub fn looks_like_ours(tool: &Tool) -> bool {
    let plain = |c: char| c == ' ' || c.is_ascii_graphic();
    !tool.name.chars().all(plain) || tool.name.to_lowercase().contains("openform")
}

/// Lets the figures of a part's shape stay openform's, when `is_measured` says that
/// its own tool worked out exactly those from the shape.
pub fn keep_measured(
    signed: &mut ProjectRecord,
    asked: &ProjectRecord,
    is_measured: impl FnOnce(&PartId, &Geometry) -> bool,
) {
    if let (ProjectRecord::Part(signed), ProjectRecord::Part(asked)) = (signed, asked)
        && let MassProperties::Calculated { geometry, .. } = &mut signed.mass
        && let MassProperties::Calculated {
            geometry: asked, ..
        } = &asked.mass
        && geometry != asked
        && is_measured(&signed.id, asked)
    {
        geometry.clone_from(asked);
    }
}

/// `moved` says that the figures here now describe something else.
fn sign_all(new: &mut Json, old: &Json, by: &ChangedBy, moved: bool) {
    if new == old {
        return;
    }
    let moved = moved || !says_the_same(new, old);
    let old = if moved { &Json::Null } else { old };
    match new {
        Json::Object(fields) => {
            if let Some(Json::Object(evidence)) = fields.get_mut("evidence") {
                match by {
                    ChangedBy::Agent { .. } => {
                        evidence.insert("supplied_by".into(), "agent".into());
                        evidence.remove("confirmed_by_user");
                        // The user need not name a source, but an agent must.
                        if moved && evidence.get("source").is_none_or(Json::is_null) {
                            evidence.insert("source".into(), MOVED.into());
                        }
                    }
                    ChangedBy::User if evidence.get("supplied_by") == Some(&"openform".into()) => {
                        evidence.insert("supplied_by".into(), "user".into());
                    }
                    // Made in the files while an agent was at work, by whoever it was.
                    ChangedBy::Outside => {
                        evidence.insert("supplied_by".into(), "outside".into());
                        evidence.remove("confirmed_by_user");
                        // Only the user need not name one.
                        if evidence.get("source").is_none_or(Json::is_null) {
                            evidence.insert("source".into(), OUTSIDE.into());
                        }
                    }
                    ChangedBy::User | ChangedBy::Openform => {}
                }
            }
            for (name, value) in fields {
                sign_all(value, &old[name.as_str()], by, moved);
            }
        }
        Json::Array(items) => {
            let before = old.as_array().map_or(&[][..], Vec::as_slice);
            for item in items {
                // A pin is the same one when its id is. Anything without an id is
                // either there as it was, or new.
                let same = before.iter().find(|b| *b == item).or_else(|| {
                    before
                        .iter()
                        .find(|b| !b["id"].is_null() && b["id"] == item["id"])
                });
                sign_all(item, same.unwrap_or(&Json::Null), by, moved);
            }
        }
        _ => {}
    }
}

/// The source of a figure that the user gave without one.
const MOVED: &str = "The user's figure, from before an agent changed what it describes";

const OUTSIDE: &str = "None was given. It was changed in the files while an agent was at work";

/// Fields that no figure beside them depends on. A new field counts as one that
/// matters until it is added here, because the other way round nobody would notice.
const LABELS: &[&str] = &[
    "name",
    "label",
    "colour",
    "maker",
    "based_on",
    "count",
    "can",
    "joined_pins",
    "surface",
    "twin_model",
    "offset",
    // What a part is made of says nothing about its shape, and a mass carries
    // `made_for`.
    "material_id",
];

/// Whether the figures below still describe what they did: the same two materials,
/// the same axis, the same motor.
fn says_the_same(new: &Json, old: &Json) -> bool {
    let (Json::Object(new), Json::Object(old)) = (new, old) else {
        return true;
    };
    // Where a pulse puts a servo depends on how long the pulse is, and that is a
    // figure too.
    if new.get("control").is_some_and(Json::is_string) {
        return false;
    }
    fn plain(value: &Json) -> bool {
        match value {
            Json::Object(_) => false,
            // An empty list may be one of figures.
            Json::Array(items) => !items.is_empty() && items.iter().all(plain),
            _ => true,
        }
    }
    let matters = |fields: &serde_json::Map<String, Json>| -> BTreeMap<String, Json> {
        fields
            .iter()
            .filter(|(name, value)| plain(value) && !LABELS.contains(&name.as_str()))
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect()
    };
    // A figure's own number is not about anything below it.
    new.contains_key("evidence") || matters(new) == matters(old)
}

/// The revision of some fields of a record.
pub fn revision_of(
    record: &ProjectRecord,
    fields: &[RecordField],
) -> Result<Revision, ProjectError> {
    let whole = serde_json::to_value(record).map_err(|e| ProjectError::Invalid(e.to_string()))?;
    let mut picked = BTreeMap::new();
    for field in fields {
        let name = field.name();
        // An optional field that is absent is a state of its own.
        let value = whole["value"].get(&name).cloned().unwrap_or(Json::Null);
        picked.insert(name, sorted(value));
    }
    Ok(Revision(fingerprint(&folder::json(&picked)?)))
}

/// The revision of a version of a result, however its file is laid out.
pub fn revision_of_version(version: &ArtifactVersion) -> Result<Revision, ProjectError> {
    let whole = serde_json::to_value(version).map_err(|e| ProjectError::Invalid(e.to_string()))?;
    Ok(Revision(fingerprint(&folder::json(&sorted(whole))?)))
}

/// Says what each new mass was made for, once every edit is in.
pub fn date_masses(new: &mut Project, before: &Project) {
    let old_masses = |part: &Part| match before.parts.iter().find(|p| p.id == part.id) {
        Some(Part {
            mass: MassProperties::Calculated { masses, .. },
            ..
        }) => masses.clone(),
        _ => vec![],
    };
    let mut stamps = Vec::new();
    for (at, part) in new.parts.iter().enumerate() {
        let MassProperties::Calculated { masses, .. } = &part.mass else {
            continue;
        };
        let old = old_masses(part);
        for (n, mass) in masses.iter().enumerate() {
            // A better source for the same weighing is no new weighing. One that
            // comes without `made_for` is new, whatever the scales said.
            let stamp = match old.iter().find(|o| same_weighing(&o.mass, &mass.mass)) {
                Some(old) if !mass.made_for.0.is_empty() => old.made_for.clone(),
                _ => mass::made_for(new, part, mass.uses_density()),
            };
            stamps.push((at, n, stamp));
        }
    }
    for (at, n, stamp) in stamps {
        if let MassProperties::Calculated { masses, .. } = &mut new.parts[at].mass {
            masses[n].made_for = stamp;
        }
    }
}

/// Whether two masses are one: the same figure, got in the same way on the same day.
fn same_weighing(one: &Quantity, two: &Quantity) -> bool {
    match (one, two) {
        (
            Quantity::Known {
                number: a,
                unit: b,
                range: c,
                evidence: d,
            },
            Quantity::Known {
                number: w,
                unit: x,
                range: y,
                evidence: z,
            },
        ) => (a, b, c, d.obtained, d.date) == (w, x, y, z.obtained, z.date),
        _ => one == two,
    }
}

/// Puts names in order. A project keeps these revisions, so they cannot depend on
/// how one build of openform happens to order them.
pub fn sorted(value: Json) -> Json {
    match value {
        Json::Object(fields) => {
            let fields: BTreeMap<String, Json> = fields.into_iter().collect();
            Json::Object(fields.into_iter().map(|(k, v)| (k, sorted(v))).collect())
        }
        Json::Array(items) => Json::Array(items.into_iter().map(sorted).collect()),
        other => other,
    }
}
