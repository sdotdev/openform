//! Brings an older project up to the current format, one version at a time.
//!
//! To change the format: raise `PROJECT_SCHEMA_VERSION`, add a [`Step`] here,
//! and freeze an example of the old format in `tests/fixtures/projects/`.

use openform_contracts::id::ArtifactId;
use openform_contracts::project::PROJECT_SCHEMA_VERSION;
use openform_contracts::record::Revision;
use serde_json::{Value as Json, json};

use crate::error::ProjectError;
use crate::folder::{self, Files, MANIFEST};
use crate::{older, rules};

/// Changes the files of version `from` into those of `from + 1`. It works on
/// plain JSON, because the types of the old version no longer exist. The new
/// `schema_version` is written afterwards, so a step need not.
struct Step {
    from: u32,
    run: fn(&mut Files) -> Result<(), ProjectError>,
}

const STEPS: &[Step] = &[
    Step {
        from: 1,
        run: from_1,
    },
    Step {
        from: 2,
        run: from_2,
    },
    Step {
        from: 3,
        run: from_3,
    },
];

/// Version 2 added pins, joints, wires, results and the terms of a task.
fn from_1(files: &mut Files) -> Result<(), ProjectError> {
    each(files, "parts/", |part| {
        part["pins"] = json!([]);
        part["joined_pins"] = json!([]);
        part["shared_limits"] = json!([]);
        part["settings"] = json!({});
        if part["mass"]["from"] == "calculated" {
            part["mass"]["masses"] = json!([]);
            // Anything else here is damage, and reading it afterwards says so.
            if let Some(geometry) = part["mass"]["geometry"].as_object_mut() {
                let unknown =
                    json!({ "state": "unknown", "reason": "It has not been worked out yet." });
                geometry.insert("volume_inertia".into(), unknown);
            }
        }
    })?;
    // Nothing had a place yet, so nothing is turned by this.
    edit(files, MANIFEST, |manifest| {
        manifest["up"] = json!([0.0, 0.0, 1.0])
    })?;
    each(files, "tasks/", |task| task["done_when"] = json!([]))
}

/// Version 3 keeps the newest version of a result in its record, and gives each older
/// one a file of its own. It reads them as today's type, because each needs the
/// revision of the one before it. A version 4 that changes that type must keep a copy.
fn from_2(files: &mut Files) -> Result<(), ProjectError> {
    let paths = files.keys().filter(|p| p.starts_with("artifacts/"));
    let paths: Vec<String> = paths.cloned().collect();
    for path in paths {
        let mut versions = Vec::new();
        edit(files, &path, |result| {
            if let Some(Json::Array(all)) = result.get_mut("versions").map(Json::take) {
                versions = all;
            }
        })?;
        let bad = |e: serde_json::Error| ProjectError::damaged(&path, e);
        let id = path
            .trim_start_matches("artifacts/")
            .trim_end_matches(".json");
        let id: ArtifactId = id.parse().map_err(|e| ProjectError::damaged(&path, e))?;
        let mut follows: Option<Revision> = None;
        let mut latest = None;
        for (mut version, number) in versions.into_iter().zip(1..) {
            if version["version"] != json!(number) {
                let why = "its versions are not numbered 1, 2, 3 and so on";
                return Err(ProjectError::damaged(&path, why));
            }
            if let (Some(fields), Some(revision)) = (version.as_object_mut(), &follows) {
                fields.insert("follows".into(), json!(revision));
            }
            let read = serde_json::from_value(version.clone()).map_err(bad)?;
            follows = Some(rules::revision_of_version(&read)?);
            if let Some((number, older)) = latest.replace((number, version)) {
                files.insert(older::path(&id, number), folder::json(&older)?);
            }
        }
        let Some((_, latest)) = latest else {
            return Err(ProjectError::damaged(&path, "it has no versions"));
        };
        edit(files, &path, |result| {
            if let Some(fields) = result.as_object_mut() {
                fields.remove("versions");
                fields.insert("latest".into(), latest);
            }
        })?;
    }
    Ok(())
}

/// Version 4 added `software` to the manifest. Without it a project has hardware,
/// as every older one did.
fn from_3(_: &mut Files) -> Result<(), ProjectError> {
    Ok(())
}

pub fn run(files: &mut Files, found: u32) -> Result<(), ProjectError> {
    for from in found..PROJECT_SCHEMA_VERSION {
        let step = STEPS
            .iter()
            .find(|s| s.from == from)
            .ok_or_else(|| ProjectError::damaged(MANIFEST, format!("there is no format {from}")))?;
        (step.run)(files)?;
        edit(files, MANIFEST, |manifest| {
            manifest["schema_version"] = Json::from(from + 1)
        })?;
    }
    Ok(())
}

/// Changes every file of one list.
fn each(files: &mut Files, list: &str, change: fn(&mut Json)) -> Result<(), ProjectError> {
    let paths: Vec<String> = files
        .keys()
        .filter(|p| p.starts_with(list))
        .cloned()
        .collect();
    paths.iter().try_for_each(|path| edit(files, path, change))
}

/// Changes one JSON file. One that does not hold an object is damaged.
fn edit(files: &mut Files, path: &str, change: impl FnOnce(&mut Json)) -> Result<(), ProjectError> {
    let bytes = files
        .get(path)
        .ok_or_else(|| ProjectError::damaged(path, "it is missing"))?;
    // Two values with one name would become one here, and nobody would hear of it.
    folder::no_repeats(bytes).map_err(|e| ProjectError::damaged(path, e))?;
    let mut value: Json = folder::parse(bytes).map_err(|e| ProjectError::damaged(path, e))?;
    if !value.is_object() {
        return Err(ProjectError::damaged(path, "it does not hold a record"));
    }
    change(&mut value);
    files.insert(path.into(), folder::json(&value)?);
    Ok(())
}
