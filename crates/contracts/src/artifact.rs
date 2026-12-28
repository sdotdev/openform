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

use crate::id::{ArtifactId, PartId};
use crate::kinds::ChangedBy;
use crate::obeyed;
use crate::path::ProjectPath;
use crate::record::{RecordField, RecordRef, Revision};

/// A result, such as a drawing, as it is now.
///
/// Versions are only ever added, and the core refuses a change to an older one.
/// Restoring one adds a copy of it. The older ones are in files of their own, one for
/// each at `artifacts/older/<id>/<number>.json`, and are read when asked for.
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
    /// The current version. They are numbered 1, 2, 3, so this also says how many
    /// there are.
    pub latest: ArtifactVersion,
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
    /// Filled in by the core, like `made_at`.
    pub made_by: ChangedBy,
    /// Absent when a person made it by hand. A name that begins with "openform" is
    /// one of openform's own. From an agent the core refuses any that has it in it, or
    /// that has other than plain letters, digits and signs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<Tool>,
    /// Everything that would change it. Two versions made from the same sources
    /// with the same tool are expected to be the same.
    pub sources: Vec<SourceAt>,
    pub files: Vec<StoredFile>,
    /// The version that this one is a copy of, with the same files, sources and tool.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restored_from: Option<u32>,
    /// The revision of the version before this one, so that a change to an older one
    /// shows. Only the first has none. The core fills it in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follows: Option<Revision>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Tool {
    pub name: String,
    pub version: String,
}

/// A source, as it was when it was used.
///
/// The revision of a record comes from the fields named, or from all of it. That
/// of a file is its SHA-256. That of an artifact is the SHA-256 of a line for each
/// of its files, in order: its SHA-256, a space, its path, and a new line. So two
/// files that change places count as a change.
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

/// Something that was made, to be saved as the next version of a result. A result
/// that does not exist yet begins with it. When the current version has the same
/// files, sources and tool, nothing is saved, unless it is a test report: testing
/// again is a new test.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct NewResult {
    pub id: ArtifactId,
    pub name: String,
    /// It never changes after the first version.
    pub kind: ArtifactKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<RecordRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<Tool>,
    /// As `look_up_sources` gave them **before** the work began. When something
    /// changes while the work goes on, the result is then out of date at once.
    pub sources: Vec<SourceAt>,
    pub files: Vec<NewFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct NewFile {
    pub path: ProjectPath,
    pub content: Content,
}

/// A result whose sources are no longer what they were.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct OutOfDate {
    pub artifact_id: ArtifactId,
    /// At least one.
    pub because: Vec<Cause>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "cause", rename_all = "snake_case")]
pub enum Cause {
    Changed {
        source: SourceRef,
    },
    /// It was removed.
    Gone {
        source: SourceRef,
    },
    /// A file that is there, but could not be read.
    Unreadable {
        source: SourceRef,
        why: String,
    },
    /// It was made from a result that is itself out of date. `first` is where that
    /// began.
    Behind {
        artifact_id: ArtifactId,
        first: SourceRef,
    },
}

/// What differs between two versions of one result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Comparison {
    /// Only the files that differ.
    pub files: Vec<StoredFileChange>,
    /// Only the sources that differ.
    pub sources: Vec<SourceChange>,
    /// The tool of each, when that differs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<ToolChange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct StoredFileChange {
    pub path: ProjectPath,
    /// Absent when the first of the two versions does not have it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub one: Option<StoredFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub two: Option<StoredFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct SourceChange {
    pub source: SourceRef,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub one: Option<Revision>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub two: Option<Revision>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ToolChange {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub one: Option<Tool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub two: Option<Tool>,
}

/// Where one version stands between others. A report belongs to the exact version
/// that it tested, and to no other.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Links {
    /// The versions of other results that it was made from. One whose files no
    /// version has any more is left out.
    pub made_from: Vec<ArtifactRef>,
    /// The versions of other results that were made from it, such as its tests.
    pub used_by: Vec<ArtifactRef>,
}

/// One version of a result, by name. For events and handoffs.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
pub struct ArtifactRef {
    pub artifact_id: ArtifactId,
    pub version: u32,
}

/// What a file holds, for the way to the screen and back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "as", content = "content", rename_all = "snake_case")]
pub enum Content {
    Text(String),
    Base64(String),
}

/// The end of the name of a file that holds [`Solids`].
pub const SOLIDS: &str = ".solids.json";

/// The shape of a part, made of solids without dents, for the 3D view and for
/// finding out what touches. One result of kind `shape`, about its part, holds it in
/// one file whose name ends in [`SOLIDS`]. The user's own CAD file is in another
/// result about the same part, without such a file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Solids {
    pub solids: Vec<Solid>,
    #[serde(flatten)]
    pub off: Off,
    /// Why there are none, for the user. Only when `solids` is empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why_none: Option<String>,
}

/// How far solids may be from the true surface. Absent when nobody measured it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Off {
    /// How far they reach past it at most, which makes contact seem early.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub past_mm: Option<f64>,
    /// How far they may stay inside it, which makes contact seem late.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mesh_mm: Option<f64>,
}

/// A solid without dents, in its part's own space. A part with dents is several.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "solid", rename_all = "snake_case")]
#[ts(optional_fields)]
pub enum Solid {
    Box {
        /// From the middle to each side.
        half_mm: [f64; 3],
        at_mm: [f64; 3],
        /// A unit quaternion: x, y, z, w.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        turn: Option<[f64; 4]>,
    },
    /// The smallest solid without dents around these points.
    Hull { points_mm: Vec<[f64; 3]> },
}

/// The shape of one part, as the current version of a result gives it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct PartShape {
    pub part_id: PartId,
    pub shape: ShapeRead,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "read", rename_all = "snake_case")]
pub enum ShapeRead {
    Done {
        result: ArtifactRef,
        solids: Vec<Solid>,
        #[serde(flatten)]
        off: Off,
        /// Why it no longer shows the part as it is now, such as an older version of
        /// the user's file. Empty when it does. Say so wherever it is used.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[ts(optional, as = "Option<Vec<Cause>>")]
        out_of_date: Vec<Cause>,
    },
    /// Why there is a shape and it cannot be used, for the user.
    Failed { why: String },
}

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum BadSolid {
    #[error("{}", .0.as_deref().unwrap_or("it has no solids"))]
    None(Option<String>),
    #[error("it has solids, and also a reason why there are none")]
    Both,
    #[error("it says it is off by {0} mm, which is not a distance")]
    Off(f64),
    #[error("solid {0} has a number that is too large")]
    Number(usize),
    #[error("solid {0} has a side without length")]
    Side(usize),
    #[error("solid {0} is turned by something other than a unit quaternion")]
    Turn(usize),
    #[error("solid {0} is flat, or has fewer than 4 corners")]
    Flat(usize),
    #[error("solid {0} is as thin as a wire for its length, which the twin cannot use")]
    Wire(usize),
}

impl Solids {
    /// Solids are counted from 1 in what this says.
    pub fn check(&self) -> Result<(), BadSolid> {
        if self.solids.is_empty() {
            return Err(BadSolid::None(self.why_none.clone()));
        }
        if self.why_none.is_some() {
            return Err(BadSolid::Both);
        }
        let mut off = [self.off.past_mm, self.off.mesh_mm].into_iter().flatten();
        if let Some(bad) = off.find(|mm| !(0.0..=FARTHEST_MM).contains(mm)) {
            return Err(BadSolid::Off(bad));
        }
        for (solid, n) in self.solids.iter().zip(1..) {
            solid.check(n)?;
        }
        Ok(())
    }
}

/// A kilometre. The twin counts shapes in single precision.
const FARTHEST_MM: f64 = 1e6;
/// Thinner than this, in mm, is flat.
const FLAT_MM: f64 = 1e-6;
/// The twin's engine often refuses a hull that is narrower than this part of its
/// length, however large. A thin sheet it takes, at any thickness that was tried.
const NARROWEST: f64 = 1e-3;

impl Solid {
    fn check(&self, n: usize) -> Result<(), BadSolid> {
        let near = |p: &[f64; 3]| p.iter().all(|x| x.abs() <= FARTHEST_MM);
        match self {
            Self::Box {
                half_mm,
                at_mm,
                turn,
            } => {
                if !near(half_mm) || !near(at_mm) {
                    return Err(BadSolid::Number(n));
                }
                if half_mm.iter().any(|x| *x < FLAT_MM) {
                    return Err(BadSolid::Side(n));
                }
                let long = |t: &[f64; 4]| t.iter().map(|x| x * x).sum::<f64>().sqrt();
                if turn.as_ref().is_some_and(|t| (long(t) - 1.0).abs() > 1e-6) {
                    return Err(BadSolid::Turn(n));
                }
            }
            Self::Hull { points_mm } => {
                if !points_mm.iter().all(near) {
                    return Err(BadSolid::Number(n));
                }
                if is_flat(points_mm) {
                    return Err(BadSolid::Flat(n));
                }
                if is_wire(points_mm) {
                    return Err(BadSolid::Wire(n));
                }
            }
        }
        Ok(())
    }
}

/// Whether all points lie in one plane, or nearly.
fn is_flat(points: &[[f64; 3]]) -> bool {
    sizes(points)[2] < FLAT_MM
}

/// Whether the twin may refuse it, because it is narrow for its length. The twin
/// counts in single precision, in which corners far from the middle can fall together.
fn is_wire(points: &[[f64; 3]]) -> bool {
    let single = |p: &[f64; 3]| p.map(|x| f64::from(x as f32));
    let [long, wide, _] = sizes(&points.iter().map(single).collect::<Vec<_>>());
    long == 0.0 || wide < long * NARROWEST
}

/// How far the points lie apart: from the first one, then from the line to the one
/// farthest from it, then from the plane of those two and the one farthest off it.
/// The last ones are not numbers when there is no such line or plane.
fn sizes(points: &[[f64; 3]]) -> [f64; 3] {
    let Some(first) = points.first() else {
        return [0.0; 3];
    };
    let from = |p: &[f64; 3]| [p[0] - first[0], p[1] - first[1], p[2] - first[2]];
    let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    let cross = |a: [f64; 3], b: [f64; 3]| {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    };
    let long = |a: [f64; 3]| dot(a, a).sqrt();
    let farthest = |by: &dyn Fn([f64; 3]) -> [f64; 3]| {
        let all = points.iter().map(|p| by(from(p)));
        all.max_by(|a, b| long(*a).total_cmp(&long(*b)))
            .unwrap_or_default()
    };
    let along = farthest(&|p| p);
    let across = farthest(&|p| cross(along, p));
    let off = |p: &[f64; 3]| (dot(across, from(p)) / long(across)).abs();
    // `max` passes over what is not a number, as when all lie in one line.
    let thick = points.iter().map(off).fold(0.0, f64::max);
    [long(along), long(across) / long(along), thick]
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BadArtifact {
    #[error(
        "its versions must be numbered 1, 2, 3 and so on, and each but the first must say which one it follows"
    )]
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
        self.latest.check()
    }
}

impl ArtifactVersion {
    pub fn check(&self) -> Result<(), BadArtifact> {
        let version = self.version;
        if version == 0 || self.follows.is_some() != (version > 1) {
            return Err(BadArtifact::Versions);
        }
        if self.restored_from.is_some_and(|n| n == 0 || n >= version) {
            return Err(BadArtifact::Restored(version));
        }
        let mut seen = std::collections::BTreeSet::new();
        for SourceAt { source, .. } in &self.sources {
            if !seen.insert(source) {
                return Err(BadArtifact::SameSource(version));
            }
            if let SourceRef::Record { target, fields } = source {
                if matches!(target, RecordRef::Artifact(_)) {
                    return Err(BadArtifact::ArtifactAsRecord(version));
                }
                if let Some(field) = fields.iter().find(|f| !target.fields().contains(f)) {
                    return Err(BadArtifact::Field {
                        version,
                        field: field.name(),
                    });
                }
            }
        }
        let mut paths = std::collections::BTreeSet::new();
        for StoredFile { path, sha256, .. } in &self.files {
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
                    version,
                    path: path.clone(),
                });
            }
            let digit = |b: u8| b.is_ascii_digit() || (b'a'..=b'f').contains(&b);
            if sha256.len() != 64 || !sha256.bytes().all(digit) {
                return Err(BadArtifact::Fingerprint(sha256.clone()));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_solid_that_the_twin_cannot_use_is_refused() {
        let check = |json: &str| {
            let one: Solid = serde_json::from_str(json).unwrap();
            let good = Solid::Hull {
                points_mm: vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            };
            Solids {
                solids: vec![good, one],
                off: Off::default(),
                why_none: None,
            }
            .check()
        };
        let cube = |half: &str, more: &str| {
            check(&format!(
                r#"{{"solid":"box","half_mm":{half},"at_mm":[0,0,0]{more}}}"#
            ))
        };
        let hull = |points: &str| check(&format!(r#"{{"solid":"hull","points_mm":{points}}}"#));
        assert_eq!(cube("[1,2,3]", ""), Ok(()));
        assert_eq!(cube("[1,2,3]", r#","turn":[0,0.6,0,0.8]"#), Ok(()));
        assert_eq!(
            cube("[1,2,3]", r#","turn":[0,1,0,1]"#),
            Err(BadSolid::Turn(2))
        );
        assert_eq!(cube("[1,0,3]", ""), Err(BadSolid::Side(2)));
        assert_eq!(cube("[1,-2,3]", ""), Err(BadSolid::Side(2)));
        assert_eq!(cube("[1,2,1e39]", ""), Err(BadSolid::Number(2)));
        // A plate of 0.1 mm, far from the middle, is not flat.
        let plate = "[[900,0,0],[900,50,0],[950,0,0],[900,0,0.1]]";
        assert_eq!(hull(plate), Ok(()));
        // A corner may be given twice.
        let twice = "[[0,0,0],[1,0,0],[0,1,0],[0,0,1],[0,0,0]]";
        assert_eq!(hull(twice), Ok(()));
        for flat in [
            "[]",
            "[[1,1,1],[1,1,1],[1,1,1],[1,1,1]]",
            "[[0,0,0],[1,1,1],[2,2,2],[3,3,3]]",
            "[[0,0,5],[1,0,5],[0,1,5],[1,1,5],[3,4,5]]",
        ] {
            assert_eq!(hull(flat), Err(BadSolid::Flat(2)), "{flat}");
        }
        // A thin needle is no solid, however long: this one is 0.000,000,5 mm wide.
        let needle = "[[0,0,0],[1000,0,0],[500,5e-7,0],[500,0,5e-7]]";
        assert_eq!(hull(needle), Err(BadSolid::Flat(2)));
        // The twin could not tell these corners apart, so far out.
        let grain = |at: f64| {
            let to = at + 0.01;
            hull(&format!(
                "[[{at},{at},{at}],[{to},{at},{at}],[{at},{to},{at}],[{at},{at},{to}]]"
            ))
        };
        assert_eq!(grain(900.0), Ok(()));
        assert_eq!(grain(900_000.0), Err(BadSolid::Wire(2)));
        // The twin takes a sheet of 0.0001 mm out there, and refuses many wires.
        let far = |wide: f64, thick: f64| {
            let (y, z) = (900.0 + wide, 900.0 + thick);
            hull(&format!(
                "[[900,900,900],[950,900,900],[900,{y},900],[950,{y},{z}],[900,900,{z}]]"
            ))
        };
        assert_eq!(far(30.0, 0.0001), Ok(()));
        assert_eq!(far(0.0001, 30.0), Ok(()));
        assert_eq!(far(0.06, 0.06), Ok(()));
        assert_eq!(far(0.02, 0.02), Err(BadSolid::Wire(2)));
        assert_eq!(hull("[[0,0,1e7]]"), Err(BadSolid::Number(2)));
    }

    #[test]
    fn a_shape_says_how_exact_it_is_or_why_there_is_none() {
        let check = |more: &str| {
            let read: Solids = serde_json::from_str(&format!("{{{more}}}")).unwrap();
            read.check()
        };
        let cube = r#""solids":[{"solid":"box","half_mm":[1,2,3],"at_mm":[0,0,0]}]"#;
        assert_eq!(check(cube), Ok(()));
        let exact =
            |past: &str, mesh: &str| check(&format!(r#"{cube},"past_mm":{past},"mesh_mm":{mesh}"#));
        assert_eq!(exact("0", "0.02"), Ok(()));
        assert_eq!(exact("-1", "0"), Err(BadSolid::Off(-1.0)));
        assert_eq!(exact("0", "1e7"), Err(BadSolid::Off(1e7)));
        assert_eq!(check(r#""solids":[]"#), Err(BadSolid::None(None)));
        let why = "Two bodies overlap.";
        let none = check(&format!(r#""solids":[],"why_none":"{why}""#)).unwrap_err();
        assert_eq!(none, BadSolid::None(Some(why.into())));
        assert_eq!(none.to_string(), why);
        let both = check(&format!(r#"{cube},"why_none":"{why}""#));
        assert_eq!(both, Err(BadSolid::Both));
    }
}
