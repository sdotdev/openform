//! Reading what results hold. The rules are in [`openform_contracts::artifact`].

use std::fs;

use openform_contracts::artifact::{
    Artifact, ArtifactKind, ArtifactRef, ArtifactVersion, BadSolid, PartShape, SOLIDS, ShapeRead,
    Solids, StoredFile,
};
use openform_contracts::id::{ArtifactId, PartId};
use openform_contracts::path::ProjectPath;
use openform_contracts::project::Project;
use openform_contracts::record::RecordRef;
use sha2::{Digest, Sha256};

use super::ProjectStore;
use crate::error::{At, ProjectError};
use crate::folder::{self, locate};

const FILES: &str = "artifacts/files";
/// The most that one file of a result may hold.
const LONGEST: u64 = 256 * 1024 * 1024;

fn sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn kept(sha256: &str) -> String {
    format!("{FILES}/{sha256}")
}

fn find<'a>(project: &'a Project, id: &ArtifactId) -> Result<&'a Artifact, ProjectError> {
    let found = project.artifacts.iter().find(|a| a.id == *id);
    found.ok_or_else(|| ProjectError::Missing(format!("There is no result \"{id}\"")))
}

fn find_version<'a>(
    project: &'a Project,
    at: &ArtifactRef,
) -> Result<&'a ArtifactVersion, ProjectError> {
    let artifact = find(project, &at.artifact_id)?;
    let found = artifact.versions.iter().find(|v| v.version == at.version);
    found.ok_or_else(|| {
        ProjectError::Missing(format!(
            "\"{}\" has no version {}",
            artifact.name, at.version
        ))
    })
}

impl ProjectStore {
    /// The contents of one file of one version.
    pub fn read_result(
        &mut self,
        at: &ArtifactRef,
        path: &ProjectPath,
    ) -> Result<Vec<u8>, ProjectError> {
        self.catch_up(false)?;
        let version = find_version(&self.project, at)?;
        let file = version.files.iter().find(|f| f.path == *path);
        let file =
            file.ok_or_else(|| ProjectError::Missing(format!("That version has no file {path}")))?;
        self.read_kept(file)
    }

    /// The shape of every part that has one, in the order of the parts. One that
    /// cannot be used does not hide the others.
    pub fn read_shapes(&mut self) -> Result<Vec<PartShape>, ProjectError> {
        self.catch_up(false)?;
        let parts = self.project.parts.iter();
        Ok(parts.filter_map(|p| self.shape_of(&p.id)).collect())
    }

    fn shape_of(&self, part_id: &PartId) -> Option<PartShape> {
        let about = Some(RecordRef::Part(part_id.clone()));
        let all = self.project.artifacts.iter();
        let ours = all.filter(|a| a.kind == ArtifactKind::Shape && a.about == about);
        // The user's own CAD file is one too, without solids.
        let (made, own) = ours.partition::<Vec<_>, _>(|a| solids_in(a).next().is_some());
        let read = match (&made[..], own.first()) {
            ([], None) => return None,
            ([], Some(own)) => Err(format!(
                "Nothing has been made from \"{}\" yet that can be drawn. Make its shape first.",
                own.name
            )),
            ([one], _) => self.solids_of(one),
            ([one, two, ..], _) => Err(format!(
                "Both \"{}\" and \"{}\" are its shape. Remove one of them.",
                one.name, two.name
            )),
        };
        Some(PartShape {
            part_id: part_id.clone(),
            shape: match read {
                Ok((result, Solids { solids, off, .. })) => ShapeRead::Done {
                    result,
                    solids,
                    off,
                },
                Err(why) => ShapeRead::Failed { why },
            },
        })
    }

    /// Fails with a sentence for the user.
    fn solids_of(&self, artifact: &Artifact) -> Result<(ArtifactRef, Solids), String> {
        let name = &artifact.name;
        let mut files = solids_in(artifact);
        let (Some((version, file)), None) = (files.next(), files.next()) else {
            return Err(format!(
                "\"{name}\" must have one file whose name ends in {SOLIDS}. Make the shape again."
            ));
        };
        let damaged = |why: String| ProjectError::damaged(file.path.as_str(), why).to_string();
        let bytes = self.read_kept(file).map_err(|e| e.to_string())?;
        let read: Solids = folder::parse(&bytes).map_err(|e| damaged(e.to_string()))?;
        match read.check() {
            // Nothing is damaged. Whoever made it says why it could not be done.
            Err(BadSolid::None(Some(why))) => return Err(why),
            checked => checked.map_err(|e| damaged(e.to_string()))?,
        }
        let at = ArtifactRef {
            artifact_id: artifact.id.clone(),
            version: version.version,
        };
        Ok((at, read))
    }

    fn read_kept(&self, file: &StoredFile) -> Result<Vec<u8>, ProjectError> {
        let name = kept(&file.sha256);
        let gone = || {
            ProjectError::damaged(
                &name,
                format!("it holds {}, and is missing or changed", file.path),
            )
        };
        if !folder::no_link(&self.root, &name)? {
            return Err(gone());
        }
        let at = locate(&self.root, &name);
        let found = fs::metadata(&at).at(&name)?;
        // Looked at first, so that a wrong one is not read whole.
        if !found.is_file() || found.len() != file.bytes || file.bytes > LONGEST {
            return Err(gone());
        }
        let bytes = fs::read(&at).at(&name)?;
        if sha256(&bytes) == file.sha256 {
            Ok(bytes)
        } else {
            Err(gone())
        }
    }
}

/// The files with solids in the current version.
fn solids_in(artifact: &Artifact) -> impl Iterator<Item = (&ArtifactVersion, &StoredFile)> {
    artifact.versions.last().into_iter().flat_map(|version| {
        let files = version.files.iter();
        let solids = files.filter(|f| f.path.as_str().ends_with(SOLIDS));
        solids.map(move |file| (version, file))
    })
}
