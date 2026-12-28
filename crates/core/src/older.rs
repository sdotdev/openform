//! The versions of a result that are not the newest, each in a file that never changes.
//!
//! The record of a result holds its newest version, and that one says which revision
//! the one before it has, and so on down to the first. So these files need not be read
//! until somebody asks, and one that was changed shows when it is.

use std::path::Path;

use openform_contracts::artifact::{Artifact, ArtifactVersion};
use openform_contracts::id::ArtifactId;
use openform_contracts::record::Revision;

use crate::error::ProjectError;
use crate::folder::{self, Files};
use crate::{journal, rules};

pub const OLDER: &str = "artifacts/older";

pub fn path(id: &ArtifactId, version: u32) -> String {
    format!("{OLDER}/{id}/{version}.json")
}

/// Whose version is at a path, and which.
pub fn at(path: &str) -> Option<(ArtifactId, u32)> {
    let rest = path.strip_prefix(OLDER)?.strip_prefix('/')?;
    let (id, file) = rest.split_once('/')?;
    let number = file.strip_suffix(".json")?;
    let version = number.parse().ok()?;
    // No other way to write a number, such as "007" or "+7".
    (version > 0 && format!("{version}") == number).then_some((id.parse().ok()?, version))
}

/// The versions before the newest one of a result, from new to old. It ends with an
/// error where one is missing, or is not the one that was saved.
pub struct Older<'a> {
    pub root: &'a Path,
    /// Those that are not in the folder, because an old project cannot be changed.
    pub unfiled: &'a Files,
    id: ArtifactId,
    name: String,
    next: u32,
    /// Absent when the next one is not to be looked at, because there is none.
    revision: Option<Revision>,
}

impl<'a> Older<'a> {
    pub fn of(root: &'a Path, unfiled: &'a Files, artifact: &Artifact) -> Self {
        Self {
            root,
            unfiled,
            id: artifact.id.clone(),
            name: artifact.name.clone(),
            next: artifact.latest.version.saturating_sub(1),
            revision: artifact.latest.follows.clone(),
        }
    }

    /// One version of which the revision is known.
    pub fn one(
        root: &'a Path,
        unfiled: &'a Files,
        artifact: &Artifact,
        version: u32,
        revision: Revision,
    ) -> Result<ArtifactVersion, ProjectError> {
        let mut all = Self::of(root, unfiled, artifact);
        (all.next, all.revision) = (version, Some(revision.clone()));
        all.read(&revision)
    }

    fn read(&self, revision: &Revision) -> Result<ArtifactVersion, ProjectError> {
        let path = path(&self.id, self.next);
        let bad = |what: &str| {
            ProjectError::damaged(
                &path,
                format!(
                    "version {} of \"{}\" {what}. The rest of the project is not affected. If you keep it in git or have a backup, take this file from there",
                    self.next, self.name
                ),
            )
        };
        let decode = |bytes: &[u8]| -> Result<ArtifactVersion, ProjectError> {
            let found: ArtifactVersion = folder::decode_one(&path, bytes)?;
            // Its newest version may be the only one that was looked at until now.
            if found.version != self.next
                || rules::revision_of_version(&found)? != *revision
                || found.check().is_err()
            {
                return Err(bad("is not one that openform saved"));
            }
            Ok(found)
        };
        let there = match folder::read_file(self.root, &path)? {
            Some(bytes) => match decode(&bytes) {
                Ok(found) => return Ok(found),
                wrong => wrong,
            },
            None => Err(bad("is missing")),
        };
        // A save that is not in place yet brings it, or takes the place of what is there.
        let brought = match self.unfiled.get(&path) {
            Some(bytes) => Some(bytes.clone()),
            None => journal::brings(self.root, &path)?,
        };
        brought.map_or(there, |bytes| decode(&bytes))
    }
}

impl Iterator for Older<'_> {
    type Item = Result<ArtifactVersion, ProjectError>;

    fn next(&mut self) -> Option<Self::Item> {
        let revision = self.revision.take().filter(|_| self.next > 0)?;
        let found = self.read(&revision);
        if let Ok(version) = &found {
            self.revision.clone_from(&version.follows);
            self.next -= 1;
        }
        Some(found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_path_that_openform_would_write_is_a_version() {
        let it = |path: &str| at(path).map(|(id, version)| (id.to_string(), version));
        assert_eq!(it("artifacts/older/doc/12.json"), Some(("doc".into(), 12)));
        for not in ["0", "012", "+12", "12.0", "notes", "a/12", ""] {
            assert_eq!(
                it(&format!("artifacts/older/doc/{not}.json")),
                None,
                "{not}"
            );
        }
        for not in ["artifacts/older/12.json", "artifacts/doc.json"] {
            assert_eq!(it(not), None, "{not}");
        }
    }
}
