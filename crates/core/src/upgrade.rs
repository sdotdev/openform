//! Brings an older project up to the current format, one version at a time.
//!
//! To change the format: raise `PROJECT_SCHEMA_VERSION`, add a [`Step`] here,
//! and freeze an example of the old format in `tests/fixtures/projects/`.

use openform_contracts::project::PROJECT_SCHEMA_VERSION;
use serde_json::Value as Json;

use crate::error::ProjectError;
use crate::folder::{self, Files, MANIFEST};

/// Changes the files of version `from` into those of `from + 1`. It works on
/// plain JSON, because the types of the old version no longer exist. The new
/// `schema_version` is written afterwards, so a step need not.
#[derive(Clone, Copy)]
pub struct Step {
    pub from: u32,
    pub run: fn(&mut Files) -> Result<(), ProjectError>,
}

/// Version 1 is the first, so there is nothing to upgrade from yet.
pub const STEPS: &[Step] = &[];

pub fn run(steps: &[Step], files: &mut Files, found: u32) -> Result<(), ProjectError> {
    for from in found..PROJECT_SCHEMA_VERSION {
        let step = steps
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

/// Changes one JSON file.
pub fn edit(
    files: &mut Files,
    path: &str,
    change: impl FnOnce(&mut Json),
) -> Result<(), ProjectError> {
    let bytes = files
        .get(path)
        .ok_or_else(|| ProjectError::damaged(path, "it is missing"))?;
    let mut value: Json =
        serde_json::from_slice(bytes).map_err(|e| ProjectError::damaged(path, e))?;
    change(&mut value);
    files.insert(path.into(), folder::json(&value)?);
    Ok(())
}
