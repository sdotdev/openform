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
use openform_contracts::obeyed;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Notice, Project};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef, Revision};
use sha2::{Digest, Sha256};

use super::ProjectStore;
use crate::error::{At, ProjectError};
use crate::files;
use crate::folder::{self, PRIVATE, locate};

const FILES: &str = "artifacts/files";
/// Names the results whose readable copies are still to be made.
const COPIES: &str = ".openform/copies.json";
const DRAFT: &str = ".openform/copy.new";
/// The most that one file of a result may hold.
const LONGEST: u64 = if cfg!(test) { MB } else { 256 * MB };
/// The most for solids. They are read for every part at once, while the project
/// waits. A detailed part of 200 solids has about 0.1 MB.
const MOST_SOLIDS: u64 = if cfg!(test) { MB / 2 } else { 16 * MB };
const MB: u64 = 1024 * 1024;
/// A file that was changed this recently can change again with the same date.
const SETTLED: Duration = Duration::from_secs(3);

/// The fingerprints of files in the folder, and what they looked like then.
#[derive(Default)]
pub struct Known(HashMap<ProjectPath, (Looks, String)>);

#[derive(PartialEq, Clone, Copy)]
struct Looks {
    bytes: u64,
    changed: SystemTime,
}

pub(super) fn sha256(bytes: &[u8]) -> String {
    hex(Sha256::new_with_prefix(bytes))
}

fn hex(digest: Sha256) -> String {
    let digest = digest.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// See [`SourceAt`].
fn revision_of(version: &ArtifactVersion) -> Revision {
    let mut all = Sha256::new();
    for file in &version.files {
        all.update(file.sha256.as_bytes());
        all.update(b"\n");
    }
    Revision(hex(all))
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
        let looks = || {
            let found = fs::symlink_metadata(locate(root, path.as_str())).ok()?;
            let (bytes, changed) = (found.len(), found.modified().ok()?);
            Some(Looks { bytes, changed })
        };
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
            && before.changed.elapsed().is_ok_and(|age| age > SETTLED)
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
            SourceRef::File { path } => Ok(self.known_files.look(&self.root, path)?.map(Revision)),
        }
    }

    /// Saves what was made as the next version of a result.
    ///
    /// When the current version has the same files, sources and tool, that one is
    /// given back and nothing is saved.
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
        if let Some(old) = old.as_ref().filter(|old| old.kind != new.kind) {
            return Err(ProjectError::Invalid(format!(
                "\"{}\" is already a result of another kind",
                old.name
            )));
        }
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
        let mut artifact = Artifact {
            id: new.id,
            name: new.name,
            kind: new.kind,
            about: new.about,
            versions: old.as_ref().map(|o| o.versions.clone()).unwrap_or_default(),
        };
        let same = |v: &ArtifactVersion| {
            v.files == stored && v.sources == new.sources && v.tool == new.tool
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
        for ((bytes, _), file) in files.iter().zip(&stored) {
            self.keep(&file.sha256, bytes)?;
        }
        self.save_artifact(artifact, old.is_some(), outside, by)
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
        self.save_artifact(artifact, true, outside, by)
    }

    fn save_artifact(
        &mut self,
        artifact: Artifact,
        exists: bool,
        outside: Vec<openform_contracts::record::RecordChange>,
        by: &ChangedBy,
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
        let mut changed = self.change(&[edit], by)?;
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
        // Git on Windows would otherwise change line endings.
        let rule = format!("{FILES}/.gitattributes");
        if !folder::no_link(&self.root, &rule)? {
            self.put(&rule, b"* -text\n")?;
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
        let there = |path: &str| {
            // A folder with that name is only a robot's head.
            let head = path.ends_with("HEAD");
            fs::symlink_metadata(locate(&self.root, path)).is_ok_and(|m| !(head && m.is_dir()))
                || files.iter().any(|file| {
                    let rest = file.path.as_str().strip_prefix(path);
                    rest.is_some_and(|rest| rest.is_empty() || (!head && rest.starts_with('/')))
                })
        };
        for file in &files {
            let path = file.path.as_str();
            look(&self.root, path)?;
            if obeyed::in_a_repository(path, there) {
                return Err(ProjectError::Invalid(format!(
                    "\"{path}\" would be in a git repository. {} Choose another place for this file",
                    obeyed::GIT
                )));
            }
        }
        Ok(())
    }

    fn noted_copies(&self) -> Result<Vec<ArtifactId>, ProjectError> {
        let noted = folder::read_file(&self.root, COPIES)?;
        // One that cannot be read says nothing. Its results are all still kept.
        Ok(noted.map_or(vec![], |n| folder::parse(&n).unwrap_or_default()))
    }

    /// Notes which results need their readable copies made. Comes before the save.
    pub(super) fn note_copies(&self, ids: &[ArtifactId]) -> Result<(), ProjectError> {
        if ids.is_empty() {
            return Ok(());
        }
        let mut all = self.noted_copies()?;
        all.retain(|id| !ids.contains(id));
        all.extend_from_slice(ids);
        self.put(COPIES, &folder::json(&all)?)
    }

    /// Makes the copies that were noted, also those from before a crash. Doing it
    /// again changes nothing. Fails when one of `ours` could not be made; others
    /// may still be in the way of something, and are tried again each time.
    pub(super) fn make_copies(&mut self, ours: &[ArtifactId]) -> Result<(), ProjectError> {
        let mut late = Vec::new();
        let mut first = Ok(());
        let noted = self.noted_copies()?;
        if noted.is_empty() {
            return Ok(());
        }
        for id in noted {
            let Ok(artifact) = find(&self.project, &id).cloned() else {
                continue;
            };
            // Looked at again, because a project can come with a note from elsewhere,
            // and a place can become a git repository while a copy waits.
            let safe = self.may_copy_out(&self.project, std::slice::from_ref(&id));
            if let Err(error) = safe.and_then(|()| self.copy_out(&artifact)) {
                if ours.contains(&id) {
                    first = first.and(Err(error));
                }
                late.push(id);
            }
        }
        if late.is_empty() {
            let _ = files::remove(&locate(&self.root, COPIES));
        } else {
            let _ = self.put(COPIES, &folder::json(&late)?);
        }
        first
    }

    fn copy_out(&mut self, artifact: &Artifact) -> Result<(), ProjectError> {
        let Some(current) = artifact.current() else {
            return Ok(());
        };
        let not_yet = |file: &ProjectPath| {
            let file = file.to_string();
            move |error| match error {
                ProjectError::Disk { why, .. } => ProjectError::NotInPlace { file, why },
                other => other,
            }
        };
        // What openform itself has put at each path, so what no user wrote.
        let mut ours: BTreeMap<String, BTreeSet<&str>> = BTreeMap::new();
        for file in artifact.versions.iter().flat_map(|v| &v.files) {
            let all = ours.entry(file.path.folded()).or_default();
            all.insert(&file.sha256);
        }
        for file in &current.files {
            let path = file.path.as_str();
            let there = look(&self.root, path)?;
            if there.as_deref() == Some(&file.sha256) {
                continue;
            }
            if let Some(theirs) = there.filter(|t| !ours[&file.path.folded()].contains(t.as_str()))
            {
                self.set_aside(path, &theirs).map_err(not_yet(&file.path))?;
            }
            let bytes = self.read_kept(file)?;
            if let Some(parent) = locate(&self.root, path).parent() {
                files::make_folder(parent)
                    .at(path)
                    .map_err(not_yet(&file.path))?;
            }
            self.put(path, &bytes).map_err(not_yet(&file.path))?;
        }
        // A file that the current version no longer has.
        let makers = self.project.makers();
        for file in artifact.versions.iter().flat_map(|v| &v.files) {
            let folded = file.path.folded();
            if makers.contains_key(&folded) {
                continue;
            }
            let there = look(&self.root, file.path.as_str())?;
            if there.is_some_and(|t| ours[&folded].contains(t.as_str())) {
                files::remove(&locate(&self.root, file.path.as_str()))
                    .at(file.path.as_str())
                    .map_err(not_yet(&file.path))?;
            }
        }
        Ok(())
    }

    /// Moves a file that someone else wrote out of the way, and tells the user.
    fn set_aside(&mut self, path: &str, sha256: &str) -> Result<(), ProjectError> {
        let kept_at = format!("{PRIVATE}/kept/{}/{path}", &sha256[..32]);
        folder::no_link(&self.root, &kept_at)?;
        let to = locate(&self.root, &kept_at);
        if let Some(parent) = to.parent() {
            files::make_folder(parent).at(&kept_at)?;
        }
        files::move_away(&locate(&self.root, path), &to).at(path)?;
        self.untold.push(Notice::KeptAside {
            file: path.into(),
            kept_at,
        });
        Ok(())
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
                        Ok(Some(revision)) if *revision == used.revision => None,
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
        Ok(all
            .filter_map(|(artifact, because)| {
                let because = because.filter(|b| !b.is_empty())?;
                Some(OutOfDate {
                    artifact_id: artifact.id.clone(),
                    because,
                })
            })
            .collect())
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
