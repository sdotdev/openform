//! Brings an older project up to the current format, one version at a time.
//!
//! To change the format: raise `PROJECT_SCHEMA_VERSION`, add a [`Step`] here,
//! and freeze an example of the old format in `tests/fixtures/projects/`.

use openform_contracts::project::PROJECT_SCHEMA_VERSION;
use serde_json::{Value as Json, json};

use crate::error::ProjectError;
use crate::folder::{self, Files, MANIFEST};

/// Changes the files of version `from` into those of `from + 1`. It works on
/// plain JSON, because the types of the old version no longer exist. The new
/// `schema_version` is written afterwards, so a step need not.
struct Step {
    from: u32,
    run: fn(&mut Files) -> Result<(), ProjectError>,
}

const STEPS: &[Step] = &[Step {
    from: 1,
    run: from_1,
}];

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
    let mut value: Json = folder::parse(bytes).map_err(|e| ProjectError::damaged(path, e))?;
    if !value.is_object() {
        return Err(ProjectError::damaged(path, "it does not hold a record"));
    }
    change(&mut value);
    files.insert(path.into(), folder::json(&value)?);
    Ok(())
}
