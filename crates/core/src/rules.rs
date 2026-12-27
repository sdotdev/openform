//! What an edit may not do, whoever asks for it.
//!
//! This holds for edits that come through the core. An agent with a program that
//! writes to the project folder itself is kept out by its own copy of the folder.

use std::collections::BTreeMap;

use openform_contracts::artifact::Artifact;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::MassProperties;
use openform_contracts::project::{Part, Project, Task};
use openform_contracts::record::{Edit, ProjectRecord, RecordField, RecordRef, Revision};
use serde_json::Value as Json;

use crate::error::ProjectError;
use crate::files::fingerprint;
use crate::folder;
use crate::mass;

/// Stops an agent from making its own test easier. See `Task::done_when`.
pub fn keep_goals(edit: &Edit, before: Option<&ProjectRecord>) -> Result<(), ProjectError> {
    let refused = match edit.target() {
        RecordRef::Requirement(_) => Some("change what the product must do"),
        RecordRef::Task(_) => {
            // The words may be made clearer. Everything else is what was asked.
            let asked = |task: &Task| Task {
                title: String::new(),
                detail: String::new(),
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
        (RecordRef::Artifact(_), ChangedBy::Agent { .. }) => {
            Err(ProjectError::NotForAgents("remove a result"))
        }
        _ => Ok(()),
    }
}

/// Lets versions be added, never changed, and says who made the new ones.
pub fn add_versions(
    new: &mut Artifact,
    before: Option<&ProjectRecord>,
    by: &ChangedBy,
) -> Result<(), ProjectError> {
    let old = match before {
        Some(ProjectRecord::Artifact(old)) => old.versions.as_slice(),
        _ => &[],
    };
    if !new.versions.starts_with(old) {
        return Err(ProjectError::Invalid(format!(
            "it changes an earlier version of \"{}\", and those are kept as they were",
            new.name
        )));
    }
    for version in &mut new.versions[old.len()..] {
        version.made_by = by.clone();
    }
    Ok(())
}

/// Marks figures with who really brought them.
///
/// A figure keeps its evidence only when it was there before, in the same place
/// and unchanged. An agent that wrote "user" would otherwise be believed, and so
/// would anyone who wrote "openform".
pub fn sign(
    record: &ProjectRecord,
    before: Option<&ProjectRecord>,
    by: &ChangedBy,
) -> Result<ProjectRecord, ProjectError> {
    let bad = |e: serde_json::Error| ProjectError::Invalid(e.to_string());
    let mut new = serde_json::to_value(record).map_err(bad)?;
    let old = before.map(serde_json::to_value).transpose().map_err(bad)?;
    sign_all(&mut new, old.as_ref().unwrap_or(&Json::Null), by);
    serde_json::from_value(new).map_err(bad)
}

fn sign_all(new: &mut Json, old: &Json, by: &ChangedBy) {
    if new == old {
        return;
    }
    match new {
        Json::Object(fields) => {
            if let Some(Json::Object(evidence)) = fields.get_mut("evidence") {
                match by {
                    ChangedBy::Agent { .. } => {
                        evidence.insert("supplied_by".into(), "agent".into());
                        evidence.remove("confirmed_by_user");
                    }
                    ChangedBy::User if evidence.get("supplied_by") == Some(&"openform".into()) => {
                        evidence.insert("supplied_by".into(), "user".into());
                    }
                    ChangedBy::User | ChangedBy::Openform | ChangedBy::Outside => {}
                }
            }
            for (name, value) in fields {
                sign_all(value, &old[name.as_str()], by);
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
                sign_all(item, same.unwrap_or(&Json::Null), by);
            }
        }
        _ => {}
    }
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
            if !old.contains(mass) {
                stamps.push((at, n, mass::made_for(new, part, mass.uses_density())));
            }
        }
    }
    for (at, n, stamp) in stamps {
        if let MassProperties::Calculated { masses, .. } = &mut new.parts[at].mass {
            masses[n].made_for = stamp;
        }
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
