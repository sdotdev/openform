//! Results, and what each was made from.
//!
//! # Where the files are
//!
//! Every file of every version is kept once, at `artifacts/files/<sha256>`. It is
//! written and flushed there before the version that names it is saved, so a crash
//! can leave a spare file, but never a version without its contents. Whoever reads
//! one checks it against its SHA-256. Clean-up removes only what no version names.
//!
//! The current version is also at its readable path, for the user and their tools.
//! An edit there does not touch what is kept.
//!
//! # Out of date
//!
//! Whether a result is out of date is never saved. It is worked out by comparing
//! the fingerprints of its sources with what is there now, so changing a source
//! back clears it by itself.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::ArtifactId;
use crate::kinds::ChangedBy;
use crate::obeyed;
use crate::path::ProjectPath;
use crate::record::{RecordField, RecordRef, Revision};

/// A result, such as a drawing, and every version of it.
///
/// Versions are only ever added, and the core refuses a change to an older one.
/// Restoring one adds a copy of it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Artifact {
    pub id: ArtifactId,
    pub name: String,
    pub kind: ArtifactKind,
    /// The one record it describes, as a shape does a part. The record does not
    /// point back, because each would then make the other out of date.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<RecordRef>,
    /// Numbered 1, 2, 3. The last is the current one.
    pub versions: Vec<ArtifactVersion>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ArtifactKind {
    /// The solid shape of a part.
    Shape,
    Sketch,
    Firmware,
    PartsList,
    Mass,
    Motion,
    TestReport,
    Image,
    Cost,
    Packaging,
    Document,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ArtifactVersion {
    pub version: u32,
    #[ts(type = "string")]
    pub made_at: jiff::Timestamp,
    /// Filled in by the core.
    pub made_by: ChangedBy,
    /// Absent when a person made it by hand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<Tool>,
    /// Everything that would change it. Two versions made from the same sources
    /// with the same tool are expected to be the same.
    pub sources: Vec<SourceAt>,
    pub files: Vec<StoredFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restored_from: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Tool {
    pub name: String,
    pub version: String,
}

/// A source, as it was when it was used.
///
/// The revision of a record comes from the fields named, or from all of it. That
/// of a file is its SHA-256. That of an artifact is the SHA-256 of the SHA-256s of
/// its files, in order, with a new line after each.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SourceAt {
    pub source: SourceRef,
    pub revision: Revision,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(tag = "from", rename_all = "snake_case")]
pub enum SourceRef {
    Record {
        target: RecordRef,
        /// Only what was used, so that renaming a part does not make its weight
        /// out of date. All of it when empty.
        fields: Vec<RecordField>,
    },
    /// The revision covers the files of the version used, not its number, so a
    /// result that comes out the same again changes nothing after it.
    Artifact { artifact_id: ArtifactId },
    /// Any other file in the project folder, such as a sketch's `.ino`.
    File { path: ProjectPath },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct StoredFile {
    /// Where the current version can be found under a readable name.
    pub path: ProjectPath,
    #[ts(type = "number")]
    pub bytes: u64,
    pub sha256: String,
}

/// One version of a result, by name. For events and handoffs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ArtifactRef {
    pub artifact_id: ArtifactId,
    pub version: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BadArtifact {
    #[error("its versions must be numbered 1, 2, 3 and so on, and there must be at least one")]
    Versions,
    #[error("version {0} says it restores a version that came later")]
    Restored(u32),
    #[error("version {version} names the field {field}, which its source does not have")]
    Field { version: u32, field: String },
    #[error("version {0} must name another artifact as an artifact, not as a record")]
    ArtifactAsRecord(u32),
    #[error("\"{0}\" is not a SHA-256, which is 64 of the letters 0 to 9 and a to f")]
    Fingerprint(String),
    #[error("version {0} names the same source twice")]
    SameSource(u32),
    #[error("\"{0}\" is where openform keeps its own records. Choose another place for this file")]
    RecordPath(ProjectPath),
    #[error("nobody may save a result at \"{path}\". {why} Choose another place for this file")]
    Obeyed {
        path: ProjectPath,
        why: &'static str,
    },
    #[error("version {version} has two files at {path}")]
    SamePath { version: u32, path: ProjectPath },
}

impl Artifact {
    pub fn check(&self) -> Result<(), BadArtifact> {
        if self.versions.is_empty() {
            return Err(BadArtifact::Versions);
        }
        for (version, expected) in self.versions.iter().zip(1..) {
            if version.version != expected {
                return Err(BadArtifact::Versions);
            }
            if version
                .restored_from
                .is_some_and(|n| n == 0 || n >= expected)
            {
                return Err(BadArtifact::Restored(expected));
            }
            let mut seen = std::collections::BTreeSet::new();
            for SourceAt { source, .. } in &version.sources {
                if !seen.insert(source) {
                    return Err(BadArtifact::SameSource(expected));
                }
                if let SourceRef::Record { target, fields } = source {
                    if matches!(target, RecordRef::Artifact(_)) {
                        return Err(BadArtifact::ArtifactAsRecord(expected));
                    }
                    if let Some(field) = fields.iter().find(|f| !target.fields().contains(f)) {
                        return Err(BadArtifact::Field {
                            version: expected,
                            field: field.name(),
                        });
                    }
                }
            }
            let mut paths = std::collections::BTreeSet::new();
            for StoredFile { path, sha256, .. } in &version.files {
                if path.is_a_records() {
                    return Err(BadArtifact::RecordPath(path.clone()));
                }
                if let Some(why) = obeyed::why(path.as_str()) {
                    return Err(BadArtifact::Obeyed {
                        path: path.clone(),
                        why,
                    });
                }
                if !paths.insert(path.folded()) {
                    return Err(BadArtifact::SamePath {
                        version: expected,
                        path: path.clone(),
                    });
                }
                let digit = |b: u8| b.is_ascii_digit() || (b'a'..=b'f').contains(&b);
                if sha256.len() != 64 || !sha256.bytes().all(digit) {
                    return Err(BadArtifact::Fingerprint(sha256.clone()));
                }
            }
        }
        Ok(())
    }

    pub fn current(&self) -> Option<&ArtifactVersion> {
        self.versions.last()
    }
}
