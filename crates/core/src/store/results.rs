//! Results: saving them, telling which are out of date, comparing and restoring.
//!
//! The rules are in [`openform_contracts::artifact`]. The files of every version
//! are kept under their SHA-256. The current version is also at its readable path.
//! That copy is made last, so a note says which copies are still to be made.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File};
use std::io::{self, Read as _};
use std::path::Path;
use std::time::{Duration, SystemTime};

use base64::prelude::*;
use openform_contracts::artifact::{
    Artifact, ArtifactKind, ArtifactRef, ArtifactVersion, BadSolid, Cause, Comparison, Content,
    Links, NewFile, NewResult, OutOfDate, PartShape, SOLIDS, ShapeRead, Solids, SourceAt,
    SourceChange, SourceRef, StoredFile, StoredFileChange, ToolChange,
};
use openform_contracts::command::SavedResult;
use openform_contracts::id::{ArtifactId, PartId};
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::Geometry;
use openform_contracts::obeyed;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Notice, Project};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef, Revision};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::ProjectStore;
use crate::error::{At, ProjectError};
use crate::files;
use crate::folder::{self, locate};
use crate::rules;

const FILES: &str = "artifacts/files";
/// The file of a shape that holds its volume, centre and inertia, among other
/// things. See `docs/part-files.md`.
const MEASURED: &str = "shape.json";
/// Says which readable copies are still to be made, and which are in place.
const COPIES: &str = ".openform/copies.json";
/// Names the files that were moved out of the way of a copy, until the user knows.
const MOVES: &str = ".openform/moved.json";
/// Where such files go.
const ASIDE: &str = ".openform/kept";
/// Git on Windows would otherwise change line endings.
const NO_NEW_LINES: &[u8] = b"* -text\n";
const DRAFT: &str = ".openform/file.new";
const COPY_DRAFT: &str = ".openform/copy.new";
/// The most that one file of a result may hold.
const LONGEST: u64 = if cfg!(test) { MB } else { 256 * MB };
/// The most that all the files of one save may hold. They are in memory together.
const MOST_AT_ONCE: u64 = if cfg!(test) { 2 * MB } else { 512 * MB };
/// The most for solids. They are read for every part at once, while the project
/// waits. A detailed part of 200 solids has about 0.1 MB.
const MOST_SOLIDS: u64 = if cfg!(test) { MB / 2 } else { 16 * MB };
const MB: u64 = 1024 * 1024;
/// A file that was changed this recently can change again with the same date.
const SETTLED: Duration = Duration::from_secs(3);

/// What a copy of a project that has the records alone must know to tell which
/// figures are openform's. See [`ProjectStore::figures`].
#[derive(Debug, Clone, Default)]
pub struct Figures {
    /// What openform's tools worked out, by the SHA-256 of the file that says it.
    worked_out: BTreeMap<String, Geometry>,
    /// The SHA-256 of the files that results were made from. Absent when it is not
    /// there.
    files: BTreeMap<ProjectPath, Option<String>>,
    copies: Copies,
}

impl Figures {
    /// Counts with a file as it will be. `sha256` is absent when it will be gone.
    pub fn with_file(&mut self, path: ProjectPath, sha256: Option<String>) {
        self.files.insert(path, sha256);
    }
}

/// The fingerprints of files in the folder, and what they looked like then.
#[derive(Default)]
pub struct Known(HashMap<ProjectPath, (Looks, String)>);

#[derive(PartialEq, Clone, Copy)]
struct Looks {
    bytes: u64,
    changed: SystemTime,
    /// Which file it is, and when the system last saw a change to it. A program can
    /// set the date of a file back, but not these.
    #[cfg(unix)]
    system: (u64, i64, i64),
}

impl Looks {
    fn of(path: &Path) -> Option<Self> {
        let found = fs::symlink_metadata(path).ok()?;
        Some(Self {
            bytes: found.len(),
            changed: found.modified().ok()?,
            #[cfg(unix)]
            system: {
                use std::os::unix::fs::MetadataExt as _;
                (found.ino(), found.ctime(), found.ctime_nsec())
            },
        })
    }

    /// Whether another change would show.
    fn is_settled(&self) -> bool {
        let old = |when: SystemTime| when.elapsed().is_ok_and(|age| age > SETTLED);
        #[cfg(unix)]
        let seen = {
            let seconds = Duration::from_secs(self.system.1.try_into().unwrap_or(0));
            old(SystemTime::UNIX_EPOCH + seconds)
        };
        #[cfg(not(unix))]
        let seen = true;
        old(self.changed) && seen
    }
}

/// The SHA-256 of all that openform has put at each path.
type Ours<'a> = HashMap<String, BTreeSet<&'a str>>;

/// What is known about the readable copies.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Copies {
    /// The results whose copies are still to be made, and since which version.
    waiting: BTreeMap<ArtifactId, u32>,
    /// What was last put in place. When a project is opened and a result has another
    /// version than this, that one came from outside.
    placed: BTreeMap<ArtifactId, Revision>,
    /// Those of the waiting ones that came with this copy of the project, as in a
    /// fresh `git clone`. openform never put a file of theirs here, so what is at a
    /// place that they no longer use is there because the user wants it.
    arrived: BTreeSet<ArtifactId>,
}

impl Copies {
    /// One that waits already goes on waiting, whatever becomes of the next save.
    fn wait_for(&mut self, artifact: &Artifact) {
        let version = artifact.versions.len() as u32;
        let since = self.waiting.entry(artifact.id.clone()).or_insert(version);
        *since = version.min(*since);
    }

    /// Forgets the results that are gone. One that comes back, as when the user goes
    /// to another branch and back again, is new.
    fn keep_only(&mut self, project: &Project) {
        let there: BTreeSet<_> = project.artifacts.iter().map(|a| &a.id).collect();
        self.placed.retain(|id, _| there.contains(id));
    }

    /// Whether the current version of a result waits. A note can also be left over
    /// from a save that did not count.
    fn waits(&self, artifact: &Artifact) -> bool {
        let since = self.waiting.get(&artifact.id);
        since.is_some_and(|since| *since as usize <= artifact.versions.len())
    }
}

/// A file that was in the way of a copy, and the folder in [`ASIDE`] it went to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Move {
    file: ProjectPath,
    to: String,
}

impl Move {
    fn kept_at(&self) -> String {
        format!("{ASIDE}/{}/{}", self.to, self.file)
    }

    /// The note may have come with the project, from anywhere.
    fn is_sound(&self) -> bool {
        let fine = |b: u8| b.is_ascii_hexdigit() || b == b'-';
        !self.to.is_empty() && self.to.bytes().all(fine)
    }
}

pub(super) fn sha256(bytes: &[u8]) -> String {
    hex(Sha256::new_with_prefix(bytes))
}

fn hex(digest: Sha256) -> String {
    let digest = digest.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Puts what results hold into a folder that has no project yet. After a crash they are
/// written again.
pub(super) fn put_contents<'a>(
    root: &Path,
    contents: impl IntoIterator<Item = (&'a str, &'a [u8])>,
) -> Result<(), ProjectError> {
    let rule = format!("{FILES}/.gitattributes");
    let mut contents = contents.into_iter().peekable();
    if contents.peek().is_none() {
        return Ok(());
    }
    let folder = locate(root, FILES);
    folder::no_link(root, FILES)?;
    files::make_folder(&folder).at(FILES)?;
    let put = |path: &str, bytes: &[u8]| {
        folder::no_link(root, path)?;
        files::write(&locate(root, path), bytes).at(path)
    };
    put(&rule, NO_NEW_LINES)?;
    for (path, bytes) in contents {
        put(path, bytes)?;
    }
    files::flush_folder(&folder).at(FILES)
}

/// See [`SourceAt`].
fn revision_of(version: &ArtifactVersion) -> Revision {
    let mut all = Sha256::new();
    for file in &version.files {
        all.update(format!("{} {}\n", file.sha256, file.path));
    }
    Revision(hex(all))
}

fn kept(sha256: &str) -> String {
    format!("{FILES}/{sha256}")
}

/// The part that a shape of openform's is about, with the files that hold its figures.
fn measured_in(artifact: &Artifact) -> Vec<(&ArtifactId, &PartId, &StoredFile)> {
    let (ArtifactKind::Shape, Some(RecordRef::Part(about))) = (artifact.kind, &artifact.about)
    else {
        return Vec::new();
    };
    let is_ours = |v: &&ArtifactVersion| v.tool.as_ref().is_some_and(rules::is_ours);
    let files = artifact.current().filter(is_ours).map(|v| &v.files);
    let is_it = |f: &&StoredFile| f.path.as_str().rsplit('/').next() == Some(MEASURED);
    let files = files.into_iter().flatten().filter(is_it);
    let files = files.filter(|f| f.bytes <= MB);
    files.map(|file| (&artifact.id, about, file)).collect()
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

/// The SHA-256 of a file in the folder, or nothing when there is none.
fn look(root: &Path, path: &str) -> Result<Option<String>, ProjectError> {
    if !folder::no_link(root, path)? {
        return Ok(None);
    }
    let at = locate(root, path);
    // A pipe would be waited on for ever.
    if !fs::metadata(&at).at(path)?.is_file() {
        return Err(ProjectError::damaged(path, "it is not an ordinary file"));
    }
    let mut file = match File::open(&at) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        file => file.at(path)?,
    };
    let mut digest = Sha256::new();
    let mut some = vec![0; 64 * 1024];
    loop {
        match file.read(&mut some).at(path)? {
            0 => return Ok(Some(hex(digest))),
            n => digest.update(&some[..n]),
        }
    }
}

impl Known {
    /// The same as [`look`], without reading a file again that has not changed.
    fn look(&mut self, root: &Path, path: &ProjectPath) -> Result<Option<String>, ProjectError> {
        let looks = || Looks::of(&locate(root, path.as_str()));
        let before = looks();
        if let (Some(now), Some((then, sha256))) = (before, self.0.get(path))
            && now == *then
        {
            // A link may have been put above it.
            folder::no_link(root, path.as_str())?;
            return Ok(Some(sha256.clone()));
        }
        self.0.remove(path);
        let found = look(root, path.as_str())?;
        if let (Some(sha256), Some(before)) = (&found, before)
            && looks() == Some(before)
            && before.is_settled()
        {
            self.0.insert(path.clone(), (before, sha256.clone()));
        }
        Ok(found)
    }
}

impl ProjectStore {
    /// What these sources are now. Ask before the work begins, and hand them back
    /// with the result.
    pub fn look_up_sources(
        &mut self,
        sources: &[SourceRef],
    ) -> Result<Vec<SourceAt>, ProjectError> {
        self.catch_up(false)?;
        let mut all = Vec::new();
        for source in sources {
            let revision = self.source_now(source)?.ok_or_else(|| {
                ProjectError::Invalid(format!("there is no {}", describe(source)))
            })?;
            all.push(SourceAt {
                source: source.clone(),
                revision,
            });
        }
        Ok(all)
    }

    fn source_now(&mut self, source: &SourceRef) -> Result<Option<Revision>, ProjectError> {
        match source {
            SourceRef::Record { target, fields } => self.revision_of(target, fields),
            SourceRef::Artifact { artifact_id } => Ok(find(&self.project, artifact_id)
                .ok()
                .and_then(Artifact::current)
                .map(revision_of)),
            SourceRef::File { path } => {
                let told = self.signs_like.as_ref().and_then(|f| f.files.get(path));
                let sha256 = match told {
                    Some(sha256) => sha256.clone(),
                    None => self.known_files.look(&self.root, path)?,
                };
                Ok(sha256.map(Revision))
            }
        }
    }

    /// Saves what was made as the next version of a result.
    ///
    /// When the current version has the same files, sources and tool, that one is
    /// given back and nothing is saved. A test report is always a new version.
    pub fn save_result(
        &mut self,
        new: NewResult,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<SavedResult, ProjectError> {
        self.may_write()?;
        let outside = self.catch_up(true)?;
        self.may_write()?;
        let old = find(&self.project, &new.id).ok().cloned();
        let mut files = Vec::new();
        for file in new.files {
            files.push((contents(&file)?, file.path));
        }
        let mut stored = Vec::new();
        for (bytes, path) in &files {
            if bytes.len() as u64 > most(path) {
                let most = if most(path) == LONGEST { 256 } else { 16 };
                return Err(ProjectError::Invalid(format!(
                    "{path} would be larger than {most} MB"
                )));
            }
            stored.push(StoredFile {
                path: path.clone(),
                bytes: bytes.len() as u64,
                sha256: sha256(bytes),
            });
        }
        if stored.iter().map(|f| f.bytes).sum::<u64>() > MOST_AT_ONCE {
            return Err(ProjectError::Invalid(
                "its files would be larger than 512 MB together. Save them as several results"
                    .into(),
            ));
        }
        let mut artifact = Artifact {
            id: new.id,
            name: new.name,
            kind: new.kind,
            about: new.about,
            versions: old.as_ref().map(|o| o.versions.clone()).unwrap_or_default(),
        };
        let same = |v: &ArtifactVersion| {
            // Testing again is a new test, also when it ends in the same way.
            new.kind != ArtifactKind::TestReport
                && (&v.files, &v.sources, &v.tool) == (&stored, &new.sources, &new.tool)
        };
        if !artifact.current().is_some_and(same) {
            artifact.versions.push(ArtifactVersion {
                version: artifact.versions.len() as u32 + 1,
                made_at: now,
                made_by: by.clone(),
                tool: new.tool,
                sources: new.sources,
                files: stored.clone(),
                restored_from: None,
            });
        }
        // What is refused leaves no files behind.
        artifact
            .check()
            .map_err(|why| ProjectError::Invalid(why.to_string()))?;
        rules::add_versions(&artifact, old.as_ref(), by, now)?;
        for ((bytes, _), file) in files.iter().zip(&stored) {
            self.keep(&file.sha256, bytes)?;
        }
        self.save_artifact(artifact, old.is_some(), outside, by, now)
    }

    /// Adds a copy of an older version as the newest one.
    pub fn restore_result(
        &mut self,
        at: &ArtifactRef,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<SavedResult, ProjectError> {
        self.may_write()?;
        let outside = self.catch_up(true)?;
        self.may_write()?;
        let old = find_version(&self.project, at)?.clone();
        let mut artifact = find(&self.project, &at.artifact_id)?.clone();
        let next = artifact.versions.len() as u32 + 1;
        if at.version + 1 == next {
            return Err(ProjectError::Invalid(format!(
                "version {} is the current one already",
                at.version
            )));
        }
        artifact.versions.push(ArtifactVersion {
            version: next,
            made_at: now,
            made_by: by.clone(),
            restored_from: Some(at.version),
            ..old
        });
        self.save_artifact(artifact, true, outside, by, now)
    }

    fn save_artifact(
        &mut self,
        artifact: Artifact,
        exists: bool,
        outside: Vec<openform_contracts::record::RecordChange>,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<SavedResult, ProjectError> {
        let target = RecordRef::Artifact(artifact.id.clone());
        let at = ArtifactRef {
            artifact_id: artifact.id.clone(),
            version: artifact.versions.len() as u32,
        };
        let based_on = self
            .records
            .get(&target)
            .filter(|_| exists)
            .map(|now| now.revision.clone());
        let edit = Edit::Write {
            record: Box::new(ProjectRecord::Artifact(artifact)),
            based_on,
        };
        let mut changed = self.change_at(&[edit], by, now)?;
        changed.outside.splice(0..0, outside);
        Ok(SavedResult {
            result: at,
            changed,
        })
    }

    /// One file of one version, exactly as it was saved.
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
        let late = self.out_of_date()?.into_iter();
        let late = late.map(|l| (l.artifact_id, l.because)).collect();
        let parts = self.project.parts.iter();
        Ok(parts.filter_map(|p| self.shape_of(&p.id, &late)).collect())
    }

    fn shape_of(
        &self,
        part_id: &PartId,
        late: &HashMap<ArtifactId, Vec<Cause>>,
    ) -> Option<PartShape> {
        let about = Some(RecordRef::Part(part_id.clone()));
        let all = self.project.artifacts.iter();
        let ours = all.filter(|a| a.kind == ArtifactKind::Shape && a.about == about);
        // The user's own CAD file is one too, without solids.
        let (mut made, own) = ours.partition::<Vec<_>, _>(|a| solids_in(a).next().is_some());
        // Of several, the one that was made from what is there now.
        if made.iter().filter(|a| !late.contains_key(&a.id)).count() == 1 {
            made.retain(|a| !late.contains_key(&a.id));
        }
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
                    out_of_date: late.get(&result.artifact_id).cloned().unwrap_or_default(),
                    result,
                    solids,
                    off,
                },
                Err(why) => ShapeRead::Failed { why },
            },
        })
    }

    /// What tells openform's figures from others in this project, for a copy of it
    /// that has the records alone.
    pub fn figures(&mut self) -> Result<Figures, ProjectError> {
        self.catch_up(false)?;
        let project = self.project.clone();
        let mut figures = Figures {
            copies: self.copies().unwrap_or_default(),
            ..Figures::default()
        };
        let mut any = false;
        for (_, _, file) in project.artifacts.iter().flat_map(measured_in) {
            any = true;
            if let Some(geometry) = self.worked_out(file) {
                figures.worked_out.insert(file.sha256.clone(), geometry);
            }
        }
        if !any {
            return Ok(figures);
        }
        let current = project.artifacts.iter().filter_map(Artifact::current);
        for used in current.flat_map(|v| &v.sources) {
            if let SourceRef::File { path } = &used.source
                && !figures.files.contains_key(path)
            {
                // One that cannot be read makes its results out of date, like one
                // that is gone.
                let sha256 = self.known_files.look(&self.root, path).ok().flatten();
                figures.files.insert(path.clone(), sha256);
            }
        }
        Ok(figures)
    }

    /// Signs figures as the project that these come from would. A copy without the
    /// contents of results cannot tell by itself which ones are openform's.
    pub fn sign_like(&mut self, figures: Figures) {
        self.signs_like = Some(figures);
    }

    /// Whether openform's own tools worked these figures out from the shape of a part.
    /// The current results say so, unless they are out of date. An agent cannot save
    /// one in openform's name. One that cannot be read proves nothing.
    pub(super) fn is_measured(&mut self, part_id: &PartId, geometry: &Geometry) -> bool {
        let shapes = self.project.artifacts.iter().flat_map(measured_in);
        let mut found = shapes.filter(|(_, about, file)| {
            *about == part_id && self.worked_out(file).as_ref() == Some(geometry)
        });
        let Some((first, ..)) = found.next() else {
            return false;
        };
        let mut ids: Vec<ArtifactId> = found.map(|(id, ..)| id.clone()).collect();
        ids.push(first.clone());
        let late = self.late();
        ids.iter()
            .any(|id| late.iter().all(|l| l.artifact_id != *id))
    }

    fn worked_out(&self, file: &StoredFile) -> Option<Geometry> {
        #[derive(Deserialize)]
        struct Measured {
            geometry: Geometry,
        }
        if let Some(figures) = &self.signs_like {
            return figures.worked_out.get(&file.sha256).cloned();
        }
        let bytes = self.read_kept(file).ok()?;
        let read: Measured = folder::parse(&bytes).ok()?;
        Some(read.geometry)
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
        if file.bytes > most(&file.path) {
            return Err(format!(
                "\"{name}\" has more than 16 MB of solids. Make the shape again with fewer of them."
            ));
        }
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

    /// Keeps the contents of a file, once.
    fn keep(&self, sha256: &str, bytes: &[u8]) -> Result<(), ProjectError> {
        let name = kept(sha256);
        if look(&self.root, &name)?.as_deref() == Some(sha256) {
            return Ok(());
        }
        folder::no_link(&self.root, FILES)?;
        let folder = locate(&self.root, FILES);
        files::make_folder(&folder).at(FILES)?;
        let rule = format!("{FILES}/.gitattributes");
        if !folder::no_link(&self.root, &rule)? {
            self.put(&rule, NO_NEW_LINES)?;
        }
        self.put(&name, bytes)
    }

    /// Puts a whole file in place, or none of it.
    fn put(&self, name: &str, bytes: &[u8]) -> Result<(), ProjectError> {
        folder::no_link(&self.root, DRAFT)?;
        let (draft, to) = (locate(&self.root, DRAFT), locate(&self.root, name));
        let put = || {
            files::write(&draft, bytes)?;
            files::replace(&draft, &to)?;
            to.parent().map_or(Ok(()), files::flush_folder)
        };
        put().at(name).inspect_err(|_| {
            let _ = fs::remove_file(&draft);
        })
    }

    /// Every version that is new must have its files, or it could never be read.
    pub(super) fn has_files(&self, versions: &[ArtifactVersion]) -> Result<(), ProjectError> {
        for file in versions.iter().flat_map(|v| &v.files) {
            self.read_kept(file).map_err(|_| {
                ProjectError::Invalid(format!(
                    "the contents of {} are not in {FILES}. Save the result with its files",
                    file.path
                ))
            })?;
        }
        Ok(())
    }

    // The readable copies ----------------------------------------------------

    /// Refuses a place where a readable copy could never be put, such as a folder,
    /// or where it would make a folder that git obeys.
    pub(super) fn may_copy_out(
        &self,
        new: &Project,
        ids: &[ArtifactId],
    ) -> Result<(), ProjectError> {
        let mut files = vec![];
        for id in ids {
            files.extend(find(new, id)?.current().iter().flat_map(|v| &v.files));
        }
        // Three harmless files can do that together.
        let all: Vec<String> = files.iter().map(|f| f.path.folded()).collect();
        let there = |path: &str| {
            // A folder with that name is only a robot's head.
            let head = path.ends_with("HEAD");
            // Windows and macOS take "Objects" for "objects".
            let name = folded(path);
            fs::symlink_metadata(locate(&self.root, path)).is_ok_and(|m| !(head && m.is_dir()))
                || all.iter().any(|file| {
                    let rest = file.strip_prefix(&name);
                    rest.is_some_and(|rest| rest.is_empty() || (!head && rest.starts_with('/')))
                })
        };
        for file in &files {
            let path = file.path.as_str();
            self.has_room(new, file)?;
            if obeyed::in_a_repository(path, there) {
                return Err(ProjectError::Invalid(format!(
                    "\"{path}\" would be in a git repository. {} Choose another place for this file",
                    obeyed::GIT
                )));
            }
        }
        Ok(())
    }

    /// Refuses a file where a folder is, and one inside another file. A file that
    /// openform put there and no longer needs makes room by itself.
    fn has_room(&self, new: &Project, file: &StoredFile) -> Result<(), ProjectError> {
        let path = file.path.as_str();
        let found = |path: &str| fs::symlink_metadata(locate(&self.root, path)).ok();
        let bad = |why: String| {
            Err(ProjectError::Invalid(format!(
                "{why}. Choose another place for this file"
            )))
        };
        if folder::no_link(&self.root, path)? && !found(path).is_some_and(|f| f.is_file()) {
            return bad(format!("something at \"{path}\" is not a file"));
        }
        for (end, _) in path.match_indices('/') {
            let above = &path[..end];
            if found(above).is_none_or(|f| f.is_dir()) {
                continue;
            }
            let sha256 = look(&self.root, above)?;
            let makers = new.makers();
            let all = new.artifacts.iter().flat_map(|a| &a.versions);
            let spare = !makers.contains_key(&folded(above))
                && all
                    .flat_map(|v| &v.files)
                    .any(|f| f.path.as_str() == above && Some(&f.sha256) == sha256.as_ref());
            if !spare {
                return bad(format!(
                    "\"{path}\" would be inside \"{above}\", which is a file"
                ));
            }
        }
        Ok(())
    }

    fn copies(&self) -> Result<Copies, ProjectError> {
        let noted = folder::read_file(&self.root, COPIES)?;
        // One that cannot be read says nothing. Its results are all still kept.
        Ok(noted.map_or_else(Copies::default, |n| folder::parse(&n).unwrap_or_default()))
    }

    fn put_copies(&self, old: &Copies, new: &Copies) -> Result<(), ProjectError> {
        if old == new {
            return Ok(());
        }
        self.put(COPIES, &folder::json(new)?)
    }

    /// Notes which results need their readable copies made. Comes before the save of
    /// `new`.
    pub(super) fn note_copies(
        &self,
        new: &Project,
        ids: &[ArtifactId],
    ) -> Result<(), ProjectError> {
        if ids.is_empty() {
            return Ok(());
        }
        let old = self.copies()?;
        let mut all = old.clone();
        for id in ids {
            all.wait_for(find(new, id)?);
        }
        self.put_copies(&old, &all)
    }

    /// Notes the results whose version came from outside, as with `git pull`, when
    /// their readable copy is still another. `changed` names them. When a project is
    /// opened it is absent, and what was last put in place tells them.
    pub(super) fn note_from_outside(
        &self,
        changed: Option<&BTreeSet<&ArtifactId>>,
    ) -> Result<(), ProjectError> {
        let old = self.copies()?;
        let mut all = old.clone();
        let makers = self.project.makers();
        for artifact in &self.project.artifacts {
            let Some(current) = artifact.current() else {
                continue;
            };
            if changed.is_some_and(|c| !c.contains(&artifact.id)) {
                continue;
            }
            let now = revision_of(current);
            let last = old.placed.get(&artifact.id);
            // A record can also change without a new version, as when it is renamed.
            let is_new = last.map(|last| *last != now).or(changed.map(|_| true));
            let mut files = current.files.iter();
            if files.any(|f| self.is_behind(artifact, f, is_new))
                || (is_new == Some(true) && self.leaves_a_file(artifact, &makers))
            {
                // One that waits already had its turn here before.
                if last.is_none() && !old.waiting.contains_key(&artifact.id) {
                    all.arrived.insert(artifact.id.clone());
                }
                all.wait_for(artifact);
            } else {
                // From here on, something else in its place is the user's edit.
                all.placed.insert(artifact.id.clone(), now);
            }
        }
        all.keep_only(&self.project);
        self.put_copies(&old, &all)
    }

    /// Whether the readable copy has to be made. `is_new` says whether the version came
    /// from outside. For one that did not, an edit by hand and a file that was deleted
    /// are the user's own choice. It is absent when nothing was ever put in place, as
    /// in a fresh `git clone`. Then only the edit is.
    fn is_behind(&self, artifact: &Artifact, file: &StoredFile, is_new: Option<bool>) -> bool {
        let path = file.path.as_str();
        let is_current = |t: &str| t == file.sha256;
        if is_new == Some(true) {
            return !matches!(look(&self.root, path), Ok(Some(t)) if is_current(&t));
        }
        let Ok(found) = fs::symlink_metadata(locate(&self.root, path)) else {
            return is_new.is_none();
        };
        let older = artifact.versions.iter().flat_map(|v| &v.files);
        // By size first, so that few are read.
        let older: BTreeSet<&str> = older
            .filter(|o| o.bytes == found.len() && !is_current(&o.sha256))
            .filter(|o| o.path.folded() == file.path.folded())
            .map(|o| &*o.sha256)
            .collect();
        if older.is_empty() && is_new.is_some() {
            return false;
        }
        let Ok(Some(there)) = look(&self.root, path) else {
            return false;
        };
        // Or it is what another result had here.
        let is_kept = || matches!(look(&self.root, &kept(&there)), Ok(Some(t)) if t == there);
        older.contains(&*there) || (is_new.is_none() && !is_current(&there) && is_kept())
    }

    /// Whether a file of an older version is still there, at a place that no current
    /// version uses.
    fn leaves_a_file<T>(&self, artifact: &Artifact, makers: &BTreeMap<String, T>) -> bool {
        let mut older: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
        for file in artifact.versions.iter().flat_map(|v| &v.files) {
            let path = file.path.as_str();
            // By size first, so that few are read, and each only once.
            if fs::symlink_metadata(locate(&self.root, path)).is_ok_and(|m| m.len() == file.bytes)
                && !makers.contains_key(&file.path.folded())
            {
                older.entry(path).or_default().insert(&file.sha256);
            }
        }
        older.iter().any(|(path, ours)| {
            matches!(look(&self.root, path), Ok(Some(there)) if ours.contains(&*there))
        })
    }

    /// Makes the copies that were noted, also those from before a crash. Doing it
    /// again changes nothing. One that cannot be made now stays noted, and does not
    /// undo the save. The user is told when `tell` says so, because the others may be
    /// in the way of something for long, and are tried again each time.
    pub(super) fn make_copies(&mut self, tell: impl Fn(&ArtifactId) -> bool) {
        let mut spent = Vec::new();
        self.look_after_moves(&mut spent);
        let noted = self.copies().unwrap_or_default();
        let mut after = noted.clone();
        after.waiting.clear();
        let project = self.project.clone();
        // What openform itself has put at each path, so what no user wrote. Of every
        // result, because two can change places.
        let mut ours = Ours::new();
        if !noted.waiting.is_empty() {
            let versions = project.artifacts.iter().flat_map(|a| &a.versions);
            for file in versions.flat_map(|v| &v.files) {
                let there = ours.entry(file.path.folded()).or_default();
                there.insert(&file.sha256);
            }
        }
        after.keep_only(&project);
        for (id, since) in &noted.waiting {
            let Ok(artifact) = find(&project, id) else {
                continue;
            };
            if !noted.waits(artifact) {
                continue;
            }
            // Looked at again, because a project can come with a note from elsewhere,
            // and a place can become a git repository while a copy waits.
            let safe = self.may_copy_out(&project, std::slice::from_ref(id));
            let first = || {
                let first = artifact.current().and_then(|v| v.files.first());
                first.map(|f| f.path.to_string()).unwrap_or_default()
            };
            let made = safe.map_err(|e| (first(), e)).and_then(|()| {
                let arrived = noted.arrived.contains(id);
                self.copy_out(artifact, &ours, arrived, &mut spent)
            });
            if let Err((file, error)) = made {
                if tell(id) {
                    let why = error.while_copying();
                    self.untold.push(Notice::CopyLate { file, why });
                }
                after.waiting.insert(id.clone(), *since);
            } else if let Some(current) = artifact.current() {
                after.placed.insert(id.clone(), revision_of(current));
            }
        }
        after.arrived.retain(|id| after.waiting.contains_key(id));
        // If this fails, they are only looked at again.
        let _ = self.put_copies(&noted, &after);
        // Last, because until here a crash would leave nothing in their place.
        let top = locate(&self.root, ASIDE);
        for path in spent {
            let path = locate(&self.root, &path);
            if files::remove(&path).is_ok()
                && let Some(folder) = path.parent()
            {
                let _ = files::remove_empty(folder, &top);
            }
        }
    }

    /// Fails with the file that it could not do. What is at the places that `arrived`
    /// results no longer use stays there. See [`Copies::arrived`].
    fn copy_out(
        &mut self,
        artifact: &Artifact,
        ours: &Ours,
        arrived: bool,
        spent: &mut Vec<String>,
    ) -> Result<(), (String, ProjectError)> {
        let Some(current) = artifact.current() else {
            return Ok(());
        };
        fn at(file: &ProjectPath) -> impl Fn(ProjectError) -> (String, ProjectError) {
            move |error| (file.to_string(), error)
        }
        // The places that the current versions no longer use.
        let mut former: BTreeSet<&ProjectPath> = BTreeSet::new();
        let makers = self.project.makers();
        for file in artifact.versions.iter().flat_map(|v| &v.files) {
            if !arrived && !makers.contains_key(&file.path.folded()) {
                former.insert(&file.path);
            }
        }
        let mut in_the_way = Vec::new();
        for path in former {
            // Only to see whether it is worth moving. Then it is read again.
            match self.known_files.look(&self.root, path) {
                Ok(Some(t)) if ours[&path.folded()].contains(&*t) => {
                    in_the_way.push((path.clone(), t));
                }
                Err(error @ ProjectError::Disk { .. }) => return Err(at(path)(error)),
                // Something else is there now, and it is the user's.
                _ => {}
            }
        }
        let spare = in_the_way.len();
        let mut wanted = Vec::new();
        for file in &current.files {
            let there = look(&self.root, file.path.as_str()).map_err(at(&file.path))?;
            if there.as_deref() == Some(&*file.sha256) {
                continue;
            }
            wanted.push(file);
            in_the_way.extend(there.map(|t| (file.path.clone(), t)));
        }
        let Some(first) = in_the_way.first().map(|(p, _)| p).or_else(|| {
            let first = wanted.first();
            first.map(|f| &f.path)
        }) else {
            return Ok(());
        };
        self.note_moves(&in_the_way).map_err(at(first))?;
        // These first, because a folder may have to come where one of them is.
        for (path, _) in &in_the_way[..spare] {
            self.move_aside(path, &ours[&path.folded()], spent)
                .map_err(at(path))?;
        }
        for file in wanted {
            self.place(file, &ours[&file.path.folded()], spent)
                .map_err(at(&file.path))?;
        }
        Ok(())
    }

    /// Puts one readable copy in its place. What is there is moved away first, and
    /// only then looked at, so that nobody can write to it after the look.
    fn place(
        &mut self,
        file: &StoredFile,
        ours: &BTreeSet<&str>,
        spent: &mut Vec<String>,
    ) -> Result<(), ProjectError> {
        let path = file.path.as_str();
        let bytes = self.read_kept(file)?;
        folder::no_link(&self.root, COPY_DRAFT)?;
        let (draft, to) = (locate(&self.root, COPY_DRAFT), locate(&self.root, path));
        // On some disks a file gets its place as a second name, and a crash can leave
        // the first. Writing to that one would change the file in its place.
        if fs::symlink_metadata(&draft).is_ok() {
            files::remove(&draft).at(path)?;
        }
        // Whole and on the disk before anything moves, because it can take long.
        files::write(&draft, &bytes).at(path)?;
        // Each time that someone else puts a file there meanwhile, it is kept too.
        for _ in 0..10 {
            if fs::symlink_metadata(&to).is_ok() {
                self.move_aside(&file.path, ours, spent)?;
                continue;
            }
            folder::no_link(&self.root, path)?;
            let folder = to.parent().unwrap_or(&self.root);
            files::make_folder(folder).at(path)?;
            match files::put_in_free_place(&draft, &to) {
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                done => return done.and_then(|()| files::flush_folder(folder)).at(path),
            }
        }
        Err(io::Error::other("another program keeps writing to it")).at(path)
    }

    fn noted_moves(&self) -> Vec<Move> {
        let noted = folder::read_file(&self.root, MOVES).ok().flatten();
        let all: Option<Vec<Move>> = noted.and_then(|n| folder::parse(&n).ok());
        all.unwrap_or_default()
            .into_iter()
            .filter(Move::is_sound)
            .collect()
    }

    /// A move that was noted for this file, and not made yet.
    fn next_move(&self, file: &ProjectPath) -> Option<Move> {
        let free = |m: &Move| fs::symlink_metadata(locate(&self.root, &m.kept_at())).is_err();
        let mut all = self.noted_moves().into_iter();
        all.find(|m| m.file == *file && free(m))
    }

    /// Notes where files will be moved to, before any of them is.
    fn note_moves(&mut self, files: &[(ProjectPath, String)]) -> Result<(), ProjectError> {
        if files.is_empty() {
            return Ok(());
        }
        let mut all = self.noted_moves();
        for (file, sha256) in files {
            // Never over one that is kept already.
            let names = (1..).map(|n| match n {
                1 => sha256[..32].to_owned(),
                n => format!("{}-{n}", &sha256[..32]),
            });
            let mut moves = names.map(|to| Move {
                file: file.clone(),
                to,
            });
            let free =
                moves.find(|m| fs::symlink_metadata(locate(&self.root, &m.kept_at())).is_err());
            all.extend(free.filter(|m| !all.contains(m)));
        }
        self.moves_noted = true;
        self.put(MOVES, &folder::json(&all)?)
    }

    /// The user knows of them now.
    pub(super) fn forget_moves(&mut self) {
        if self.moves_noted && files::remove(&locate(&self.root, MOVES)).is_ok() {
            self.moves_noted = false;
        }
    }

    fn move_aside(
        &mut self,
        file: &ProjectPath,
        ours: &BTreeSet<&str>,
        spent: &mut Vec<String>,
    ) -> Result<(), ProjectError> {
        let path = file.as_str();
        let next = match self.next_move(file) {
            Some(next) => next,
            None => {
                let Some(found) = look(&self.root, path)? else {
                    return Ok(());
                };
                self.note_moves(&[(file.clone(), found)])?;
                self.next_move(file)
                    .ok_or_else(|| ProjectError::damaged(MOVES, "it was changed"))?
            }
        };
        let kept_at = next.kept_at();
        folder::no_link(&self.root, &kept_at)?;
        folder::no_link(&self.root, path)?;
        let to = locate(&self.root, &kept_at);
        if let Some(parent) = to.parent() {
            files::make_folder(parent).at(&kept_at)?;
        }
        files::move_away(&locate(&self.root, path), &to).at(path)?;
        self.look_after(&next, |sha256| ours.contains(sha256), spent);
        Ok(())
    }

    /// Finds out whose a file is that was moved away. One of openform's own can go
    /// once the new one is in place. Otherwise the user is told.
    fn look_after(&mut self, moved: &Move, ours: impl Fn(&str) -> bool, spent: &mut Vec<String>) {
        let kept_at = moved.kept_at();
        match look(&self.root, &kept_at) {
            // It was only planned, or it is gone already.
            Ok(None) => return,
            Ok(Some(found)) if ours(&found) && self.is_kept(&found, &kept_at) => {
                return spent.push(kept_at);
            }
            _ => {}
        }
        let notice = Notice::KeptAside {
            file: moved.file.to_string(),
            kept_at,
        };
        if !self.untold.contains(&notice) {
            self.untold.push(notice);
        }
    }

    /// Whether these contents are where every version has its own. If not, this may
    /// be the last copy, so they are put back from it.
    fn is_kept(&self, sha256: &str, copy: &str) -> bool {
        matches!(look(&self.root, &kept(sha256)), Ok(Some(found)) if found == sha256)
            || fs::read(locate(&self.root, copy)).is_ok_and(|bytes| {
                self::sha256(&bytes) == sha256 && self.keep(sha256, &bytes).is_ok()
            })
    }

    /// The same for moves that a crash cut short.
    fn look_after_moves(&mut self, spent: &mut Vec<String>) {
        let noted = self.noted_moves();
        if noted.is_empty() {
            return;
        }
        self.moves_noted = true;
        let project = self.project.clone();
        for moved in noted {
            let folded = moved.file.folded();
            let ours = |sha256: &str| {
                let all = project.artifacts.iter().flat_map(|a| &a.versions);
                all.flat_map(|v| &v.files)
                    .any(|f| f.sha256 == sha256 && f.path.folded() == folded)
            };
            self.look_after(&moved, ours, spent);
        }
    }

    /// Removes the contents that no version names, and says how many bytes that
    /// freed. They come from saves that were cut short and results that were removed.
    pub fn clean_up_results(&mut self) -> Result<u64, ProjectError> {
        self.may_write()?;
        self.catch_up(true)?;
        self.may_write()?;
        // A record that was left out may name some of them.
        if !self.left_out.is_empty() {
            return Err(ProjectError::Invalid(
                "some files of this project could not be understood, and they may need what would be removed"
                    .into(),
            ));
        }
        let versions = self.project.artifacts.iter().flat_map(|a| &a.versions);
        let named: BTreeSet<&str> = versions
            .flat_map(|v| &v.files)
            .map(|f| f.sha256.as_str())
            .collect();
        let mut freed = 0;
        for name in folder::names(&self.root, FILES)? {
            let ours = name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit());
            if !ours || named.contains(name.as_str()) {
                continue;
            }
            let path = locate(&self.root, &kept(&name));
            let Ok(found) = fs::symlink_metadata(&path) else {
                continue;
            };
            if found.is_file() {
                files::remove(&path).at(&name)?;
                freed += found.len();
            }
        }
        Ok(freed)
    }

    // Looking at them --------------------------------------------------------

    /// Every result whose sources have changed, and which change did it.
    pub fn out_of_date(&mut self) -> Result<Vec<OutOfDate>, ProjectError> {
        self.catch_up(false)?;
        Ok(self.late())
    }

    fn late(&mut self) -> Vec<OutOfDate> {
        let project = self.project.clone();
        let mut now: HashMap<&SourceRef, Result<Option<Revision>, String>> = HashMap::new();
        for artifact in &project.artifacts {
            for used in artifact.current().map_or(&[][..], |v| &v.sources) {
                if !now.contains_key(&used.source) {
                    let found = self.source_now(&used.source).map_err(|e| e.to_string());
                    now.insert(&used.source, found);
                }
            }
        }
        let makers = project.makers();
        let by_id: HashMap<&ArtifactId, usize> = project
            .artifacts
            .iter()
            .enumerate()
            .map(|(n, a)| (&a.id, n))
            .collect();
        // The result behind a source, if there is one.
        let behind = |source: &SourceRef| match source {
            SourceRef::Artifact { artifact_id } => by_id.get(artifact_id).copied(),
            SourceRef::File { path } => makers
                .get(&path.folded())
                .and_then(|a| by_id.get(&a.id).copied()),
            SourceRef::Record { .. } => None,
        };
        let copies = match &self.signs_like {
            Some(figures) => figures.copies.clone(),
            None => self.copies().unwrap_or_default(),
        };
        // Whether a file is the one that was used, and its maker has a newer one that
        // is not there yet. One that the user edited by hand counts as it is.
        let overtaken = |at: usize, used: &SourceAt| {
            let SourceRef::File { path } = &used.source else {
                return false;
            };
            let Some(maker) = behind(&used.source).filter(|n| *n != at) else {
                return false;
            };
            let maker = &project.artifacts[maker];
            let is_it =
                |f: &StoredFile| f.sha256 == used.revision.0 && f.path.folded() == path.folded();
            let has_it = |v: &ArtifactVersion| v.files.iter().any(is_it);
            !maker.current().is_some_and(has_it)
                && (copies.waits(maker) || maker.versions.iter().any(has_it))
        };
        let mut causes: Vec<Option<Vec<Cause>>> = vec![None; project.artifacts.len()];
        // Each result after those that it was made from. `check` has refused rings.
        // A list of its own, because a long line of results would fill the stack.
        for start in 0..project.artifacts.len() {
            let mut waiting = vec![start];
            while let Some(at) = waiting.last().copied() {
                if causes[at].is_some() {
                    waiting.pop();
                    continue;
                }
                let sources = project.artifacts[at]
                    .current()
                    .map_or(&[][..], |v| &v.sources);
                let first: Vec<usize> = sources
                    .iter()
                    .filter_map(|s| behind(&s.source))
                    .filter(|n| *n != at && causes[*n].is_none())
                    .collect();
                if !first.is_empty() {
                    waiting.extend(first);
                    continue;
                }
                let mut all = Vec::new();
                for used in sources {
                    let source = used.source.clone();
                    all.extend(match &now[&used.source] {
                        Ok(Some(revision))
                            if *revision == used.revision && !overtaken(at, used) =>
                        {
                            None
                        }
                        Ok(Some(_)) => Some(Cause::Changed { source }),
                        Ok(None) => Some(Cause::Gone { source }),
                        Err(why) => Some(Cause::Unreadable {
                            source,
                            why: why.clone(),
                        }),
                    });
                    let first =
                        behind(&used.source).and_then(|n| Some((n, causes[n].as_ref()?.first()?)));
                    all.extend(first.map(|(n, cause)| Cause::Behind {
                        artifact_id: project.artifacts[n].id.clone(),
                        first: began(cause).clone(),
                    }));
                }
                causes[at] = Some(all);
                waiting.pop();
            }
        }
        let all = project.artifacts.iter().zip(causes);
        all.filter_map(|(artifact, because)| {
            let because = because.filter(|b| !b.is_empty())?;
            Some(OutOfDate {
                artifact_id: artifact.id.clone(),
                because,
            })
        })
        .collect()
    }

    /// What differs between two versions of a result.
    pub fn compare_results(
        &mut self,
        id: &ArtifactId,
        one: u32,
        two: u32,
    ) -> Result<Comparison, ProjectError> {
        self.catch_up(false)?;
        let version = |version| {
            let artifact_id = id.clone();
            find_version(
                &self.project,
                &ArtifactRef {
                    artifact_id,
                    version,
                },
            )
        };
        let (one, two) = (version(one)?, version(two)?);
        let files = |v: &ArtifactVersion| -> BTreeMap<ProjectPath, StoredFile> {
            v.files
                .iter()
                .map(|f| (f.path.clone(), f.clone()))
                .collect()
        };
        let sources = |v: &ArtifactVersion| -> BTreeMap<SourceRef, Revision> {
            v.sources
                .iter()
                .map(|s| (s.source.clone(), s.revision.clone()))
                .collect()
        };
        Ok(Comparison {
            files: differences(files(one), files(two))
                .map(|(path, one, two)| StoredFileChange { path, one, two })
                .collect(),
            sources: differences(sources(one), sources(two))
                .map(|(source, one, two)| SourceChange { source, one, two })
                .collect(),
            tools: (one.tool != two.tool).then(|| ToolChange {
                one: one.tool.clone(),
                two: two.tool.clone(),
            }),
        })
    }

    /// The exact versions that one version was made from, and those made from it.
    pub fn links_of_result(&mut self, at: &ArtifactRef) -> Result<Links, ProjectError> {
        self.catch_up(false)?;
        let version = find_version(&self.project, at)?;
        let made_from = |of: &Artifact, v: &ArtifactVersion| -> Vec<ArtifactRef> {
            // One that was restored was made when the first of its kind was.
            let mut first = v;
            while let Some(older) = first.restored_from
                && let Some(found) = of.versions.iter().find(|v| v.version == older)
            {
                first = found;
            }
            let mut all = Vec::new();
            for used in &v.sources {
                let SourceRef::Artifact { artifact_id } = &used.source else {
                    continue;
                };
                let Ok(source) = find(&self.project, artifact_id) else {
                    continue;
                };
                // Two versions can hold the same files. It was the newest of those
                // that were there at the time.
                let mut same = source
                    .versions
                    .iter()
                    .filter(|s| s.made_at <= first.made_at && revision_of(s) == used.revision);
                all.extend(same.next_back().map(|s| ArtifactRef {
                    artifact_id: artifact_id.clone(),
                    version: s.version,
                }));
            }
            all
        };
        let mut used_by = Vec::new();
        for other in &self.project.artifacts {
            for version in &other.versions {
                if made_from(other, version).contains(at) {
                    used_by.push(ArtifactRef {
                        artifact_id: other.id.clone(),
                        version: version.version,
                    });
                }
            }
        }
        Ok(Links {
            made_from: made_from(find(&self.project, &at.artifact_id)?, version),
            used_by,
        })
    }
}

fn contents(file: &NewFile) -> Result<Vec<u8>, ProjectError> {
    match &file.content {
        Content::Text(text) => Ok(text.clone().into_bytes()),
        Content::Base64(text) => BASE64_STANDARD.decode(text).map_err(|why| {
            ProjectError::Invalid(format!(
                "the contents of {} are not base64: {why}",
                file.path
            ))
        }),
    }
}

/// The change at the start of it all.
fn began(cause: &Cause) -> &SourceRef {
    match cause {
        Cause::Changed { source } | Cause::Gone { source } | Cause::Unreadable { source, .. } => {
            source
        }
        Cause::Behind { first, .. } => first,
    }
}

fn differences<K: Ord + Clone, V: PartialEq>(
    mut one: BTreeMap<K, V>,
    mut two: BTreeMap<K, V>,
) -> impl Iterator<Item = (K, Option<V>, Option<V>)> {
    let names: BTreeSet<K> = one.keys().chain(two.keys()).cloned().collect();
    names.into_iter().filter_map(move |name| {
        let (a, b) = (one.remove(&name), two.remove(&name));
        (a != b).then_some((name, a, b))
    })
}

fn describe(source: &SourceRef) -> String {
    match source {
        SourceRef::File { path } => format!("file {path}"),
        SourceRef::Artifact { artifact_id } => format!("result \"{artifact_id}\""),
        SourceRef::Record { target, .. } => {
            let name = serde_json::to_value(target).unwrap_or_default();
            let text = |key: &str| name[key].as_str().unwrap_or_default().to_owned();
            format!("{} \"{}\"", text("record"), text("id"))
        }
    }
}

/// The same for every spelling of one path.
fn folded(path: &str) -> String {
    let safe = path.parse::<ProjectPath>();
    safe.map_or_else(|_| path.to_lowercase(), |p| p.folded())
}

/// The most that a file with this name may hold.
fn most(path: &ProjectPath) -> u64 {
    match path.as_str().ends_with(SOLIDS) {
        true => MOST_SOLIDS,
        false => LONGEST,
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

#[cfg(all(test, unix))]
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;

    /// Some programs set the old date again after a change.
    #[test]
    fn a_file_with_its_date_set_back_looks_different() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("x");
        let long_ago = SystemTime::now() - Duration::from_secs(1000);
        let write = |text: &str| {
            fs::write(&path, text).unwrap();
            let file = File::options().write(true).open(&path).unwrap();
            file.set_modified(long_ago).unwrap();
            Looks::of(&path).unwrap()
        };
        let one = write("one");
        assert!(!one.is_settled(), "it was changed just now");
        let begun = std::time::Instant::now();
        // The system's clock for files goes in steps of some milliseconds.
        while write("two") == one {
            assert!(begun.elapsed() < Duration::from_secs(10));
        }
        let settled = Looks {
            system: (0, 0, 0),
            ..one
        };
        assert!(settled.is_settled());
    }
}
