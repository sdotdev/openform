//! An open project: reads it, changes it, and keeps other windows out.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, TryLockError};
use std::io;
use std::path::{Path, PathBuf};

use openform_contracts::command::Changed;
use openform_contracts::id::ProjectId;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::{MassProperties, Material};
use openform_contracts::project::{
    Access, Notice, OpenedProject, PROJECT_SCHEMA_VERSION, Project, ReadOnlyReason,
};
use openform_contracts::record::{
    Conflict, CurrentRecord, Edit, ProjectRecord, RecordChange, RecordRef, Revision,
};
use openform_contracts::value::{Evidence, Supplier};

use crate::error::{At, ProjectError};
use crate::files::{self, fingerprint};
use crate::folder::{self, Files, MANIFEST, PRIVATE, locate};
use crate::journal::{self, KeptAside, Reason};
use crate::upgrade::{self, Step};

/// How often to read again when another window is saving. Each try reads the
/// whole project, so this is never reached unless something is badly wrong.
const TRIES: usize = 50;

pub struct ProjectStore {
    root: PathBuf,
    /// Held while this window may write. The system lets go of it when openform
    /// ends, however it ends.
    lock: Option<WriteLock>,
    access: Access,
    steps: &'static [Step],
    files: Files,
    records: Records,
    project: Project,
}

type Records = BTreeMap<RecordRef, CurrentRecord>;

/// Closing the file is not enough: a program started at that moment can hold a
/// copy of it for an instant, and the project would look open elsewhere.
struct WriteLock(File);

impl Drop for WriteLock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

enum Lock {
    Ours(WriteLock),
    Theirs(ReadOnlyReason),
}

impl ProjectStore {
    /// Starts a project in a folder that holds none. Other files in it are the
    /// user's and are left alone.
    pub fn create(
        folder: &Path,
        name: &str,
        now: jiff::Timestamp,
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let root = std::path::absolute(folder).at(folder)?;
        let project = folder::new_project(name, now);
        project.check()?;
        // Look before touching anything, and again once the folder is ours.
        let free = || {
            let taken =
                !folder::read_all(&root)?.0.is_empty() || journal::read_plan(&root)?.is_some();
            if taken {
                Err(ProjectError::AlreadyExists(root.display().to_string()))
            } else {
                Ok(())
            }
        };
        free()?;
        files::make_folder(&root).at(&root)?;
        let lock = match take_lock(&root)? {
            Lock::Ours(lock) => lock,
            Lock::Theirs(why) => return Err(ProjectError::ReadOnly(why)),
        };
        free()?;
        journal::change(
            &root,
            &Files::new(),
            &folder::encode(&project)?,
            Reason::Save,
        )?;
        drop(lock);
        Self::open(&root)
    }

    /// Opens a project, for writing when that is possible. Whatever the user
    /// should know about it comes back as notices.
    pub fn open(folder: &Path) -> Result<(Self, Vec<Notice>), ProjectError> {
        Self::open_with(folder, upgrade::STEPS)
    }

    pub(crate) fn open_with(
        folder: &Path,
        steps: &'static [Step],
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        // A full path also lets Windows go past 260 letters.
        let root = std::path::absolute(folder).at(folder)?;
        if !root.is_dir() {
            return Err(ProjectError::NoFolder(root.display().to_string()));
        }
        // Look first, so that opening the wrong folder leaves nothing in it.
        let plan = match journal::read_plan(&root) {
            Err(ProjectError::Newer { .. }) => None,
            plan => plan?,
        };
        if plan.is_none() && !folder::no_link(&root, MANIFEST)? {
            return Err(ProjectError::NotAProject(root.display().to_string()));
        }
        let (files, mut notices) = read_steadily(&root)?;
        let found = folder::version(&files)?;
        if found > PROJECT_SCHEMA_VERSION {
            let project = folder::decode_newer(&files, &mut notices)?;
            let why = ReadOnlyReason::NewerVersion {
                found,
                known: PROJECT_SCHEMA_VERSION,
            };
            return Ok((Self::new(root, Err(why), steps, files, project)?, notices));
        }
        match take_lock(&root)? {
            Lock::Ours(lock) => Self::open_to_write(root, lock, steps),
            Lock::Theirs(why) => {
                let project = understand(&files, steps)?;
                Ok((Self::new(root, Err(why), steps, files, project)?, notices))
            }
        }
    }

    fn open_to_write(
        root: PathBuf,
        lock: WriteLock,
        steps: &'static [Step],
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let mut notices = Vec::new();
        match journal::read_plan(&root)? {
            Some(plan) => {
                let kept = journal::finish(&root, &plan)?;
                notices.push(match plan.reason {
                    Reason::Save => Notice::SaveFinished,
                    Reason::Upgrade { from, to, backup } => Notice::Upgraded { from, to, backup },
                });
                notices.extend(kept.into_iter().map(notice));
            }
            None => journal::clear(&root)?,
        }
        let (mut files, passed_over) = folder::read_all(&root)?;
        notices.extend(passed_over);
        let from = folder::version(&files)?;
        let project = understand(&files, steps)?;
        if from != PROJECT_SCHEMA_VERSION {
            let to = PROJECT_SCHEMA_VERSION;
            let backup = back_up(&root, &files, from)?;
            let new = folder::encode(&project)?;
            let reason = Reason::Upgrade {
                from,
                to,
                backup: backup.clone(),
            };
            let kept = journal::change(&root, &files, &new, reason)?;
            notices.push(Notice::Upgraded { from, to, backup });
            notices.extend(kept.into_iter().map(notice));
            files = new;
        }
        Ok((Self::new(root, Ok(lock), steps, files, project)?, notices))
    }

    fn new(
        root: PathBuf,
        lock: Result<WriteLock, ReadOnlyReason>,
        steps: &'static [Step],
        files: Files,
        project: Project,
    ) -> Result<Self, ProjectError> {
        let (lock, access) = match lock {
            Ok(lock) => (Some(lock), Access::ReadWrite),
            Err(why) => (None, Access::ReadOnly { why }),
        };
        Ok(Self {
            root,
            lock,
            access,
            steps,
            files,
            records: records(&project)?,
            project,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    pub fn view(&self, notices: Vec<Notice>) -> OpenedProject {
        OpenedProject {
            project: self.project.clone(),
            revisions: self
                .records
                .iter()
                .map(|(target, now)| at(target, Some(now)))
                .collect(),
            folder: self.root.display().to_string(),
            access: self.access.clone(),
            notices,
        }
    }

    /// Makes all of the edits, or none.
    ///
    /// The folder is read again first, so an edit made in a text editor is taken
    /// in, and refused as a conflict only where it touches the same record.
    pub fn change(&mut self, edits: &[Edit], by: &ChangedBy) -> Result<Changed, ProjectError> {
        self.may_write()?;
        let outside = self.catch_up()?;

        let mut conflicts = Vec::new();
        let mut touched = BTreeSet::new();
        for edit in edits {
            let target = edit.target();
            let now = self.records.get(&target);
            if now.map(|n| &n.revision) != edit.based_on() {
                conflicts.push(Conflict {
                    target: target.clone(),
                    now: now.cloned().map(Box::new),
                });
            }
            if !touched.insert(target) {
                return Err(ProjectError::Invalid(
                    "it names the same record twice".into(),
                ));
            }
        }
        if !conflicts.is_empty() {
            return Err(ProjectError::Conflict(conflicts));
        }

        let mut new = self.project.clone();
        for edit in edits {
            match edit {
                Edit::Write { record, .. } => {
                    let mut record = (**record).clone();
                    if let ChangedBy::Agent { .. } = by {
                        let before = self.records.get(&record.reference()).map(|now| &now.record);
                        sign_for_agent(&mut record, before);
                    }
                    put(&mut new, record);
                }
                Edit::Remove { target, .. } => take(&mut new, target)?,
            }
        }
        self.save(new)?;
        Ok(Changed {
            changes: touched.iter().map(|t| at(t, self.records.get(t))).collect(),
            outside,
        })
    }

    /// The records asked for, as they are in the folder now.
    pub fn read(&mut self, targets: &[RecordRef]) -> Result<Vec<CurrentRecord>, ProjectError> {
        self.catch_up()?;
        Ok(targets
            .iter()
            .filter_map(|t| self.records.get(t))
            .cloned()
            .collect())
    }

    /// Gives a copied project its own id, so that it starts its own history.
    pub fn make_independent(&mut self) -> Result<ProjectId, ProjectError> {
        self.may_write()?;
        self.catch_up()?;
        let mut new = self.project.clone();
        new.manifest.id = ProjectId::new();
        self.save(new)?;
        Ok(self.project.manifest.id.clone())
    }

    fn may_write(&self) -> Result<(), ProjectError> {
        match (&self.lock, &self.access) {
            (None, Access::ReadOnly { why }) => Err(ProjectError::ReadOnly(why.clone())),
            _ => Ok(()),
        }
    }

    fn save(&mut self, mut new: Project) -> Result<(), ProjectError> {
        new.sort();
        new.check()?;
        let mut files = folder::encode(&new)?;
        for (path, bytes) in &mut files {
            if let Some(old) = self.files.get(path)
                && folder::same(path, old, bytes)
            {
                bytes.clone_from(old);
            }
        }
        journal::change(&self.root, &self.files, &files, Reason::Save)?;
        self.records = records(&new)?;
        self.files = files;
        self.project = new;
        Ok(())
    }

    /// Takes in what changed in the folder since it was last read.
    fn catch_up(&mut self) -> Result<Vec<RecordChange>, ProjectError> {
        if let Access::ReadOnly {
            why: ReadOnlyReason::NewerVersion { .. },
        } = self.access
        {
            return Ok(vec![]);
        }
        let files = if self.lock.is_some() {
            // A save that could not put every file in place is finished first.
            if let Some(plan) = journal::read_plan(&self.root)? {
                journal::finish(&self.root, &plan)?;
            }
            folder::read_all(&self.root)?.0
        } else {
            read_steadily(&self.root)?.0
        };
        if files == self.files {
            return Ok(vec![]);
        }
        let found = folder::version(&files)?;
        if self.lock.is_some() && found != PROJECT_SCHEMA_VERSION {
            return Err(ProjectError::damaged(
                MANIFEST,
                "its format was changed while it was open. Close the project and open it again",
            ));
        }
        let project = understand(&files, self.steps)?;
        if self.lock.is_some() && project.manifest.id != self.project.manifest.id {
            return Err(ProjectError::damaged(
                MANIFEST,
                "another project was put in this folder while it was open. Close the project and open it again",
            ));
        }
        let records = records(&project)?;
        let targets: BTreeSet<&RecordRef> = self.records.keys().chain(records.keys()).collect();
        let changes = targets
            .into_iter()
            .map(|t| (at(t, self.records.get(t)), at(t, records.get(t))))
            .filter(|(old, new)| old != new)
            .map(|(_, new)| new)
            .collect();
        self.files = files;
        self.records = records;
        self.project = project;
        Ok(changes)
    }
}

fn notice(kept: KeptAside) -> Notice {
    Notice::KeptAside {
        file: kept.file,
        kept_at: kept.kept_at,
    }
}

/// Reads a project in this format or an older one.
fn understand(files: &Files, steps: &[Step]) -> Result<Project, ProjectError> {
    let found = folder::version(files)?;
    if found == PROJECT_SCHEMA_VERSION {
        return folder::decode(files);
    }
    let mut new = files.clone();
    upgrade::run(steps, &mut new, found)?;
    folder::decode(&new)
}

/// Reads without the lock. A save in another window moves its files one by one,
/// so this reads until it sees the same thing twice. While a save is under way
/// its plan is there, and the plan's files are read instead of the old ones.
fn read_steadily(root: &Path) -> Result<(Files, Vec<Notice>), ProjectError> {
    let look = || {
        let plan = match journal::read_plan(root) {
            // The project itself is newer too, and says so.
            Err(ProjectError::Newer { .. }) => None,
            plan => plan?,
        };
        let (mut files, notices) = folder::read_all(root)?;
        if let Some(plan) = plan {
            journal::overlay(root, &plan, &mut files)?;
        }
        Ok::<_, ProjectError>((files, notices))
    };
    let mut last = look();
    for _ in 0..TRIES {
        let now = look();
        match (&last, &now) {
            (Ok(a), Ok(b)) if a.0 == b.0 => return now,
            // The same trouble twice is real, and not a file on the move.
            (Err(a), Err(b)) if a.to_string() == b.to_string() => return now,
            _ => last = now,
        }
    }
    Err(ProjectError::Busy)
}

fn take_lock(root: &Path) -> Result<Lock, ProjectError> {
    folder::no_link(root, PRIVATE)?;
    let private = root.join(PRIVATE);
    let lock = format!("{PRIVATE}/lock");
    folder::no_link(root, &lock)?;
    let ignored = folder::no_link(root, &format!("{PRIVATE}/.gitignore"))?;
    let open = || -> io::Result<File> {
        files::make_folder(&private)?;
        if !ignored {
            // Backups and locks have no place in the user's git history.
            fs::write(private.join(".gitignore"), "*\n")?;
        }
        File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(locate(root, &lock))
    };
    let file = match open() {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::StorageFull => return Err(e).at(&lock),
        Err(_) => return Ok(Lock::Theirs(ReadOnlyReason::NotAllowed)),
    };
    match file.try_lock() {
        Ok(()) => Ok(Lock::Ours(WriteLock(file))),
        Err(TryLockError::WouldBlock) => Ok(Lock::Theirs(ReadOnlyReason::OpenElsewhere)),
        // Some network drives have no locks. Without one, two windows could
        // write at once.
        Err(TryLockError::Error(_)) => Ok(Lock::Theirs(ReadOnlyReason::NotAllowed)),
    }
}

/// Copies the project as it is. The name comes from the contents, so a second
/// try after a crash uses the same place instead of making another.
fn back_up(root: &Path, files: &Files, version: u32) -> Result<String, ProjectError> {
    let mut all = Vec::new();
    for (path, bytes) in files {
        all.extend_from_slice(fingerprint(path.as_bytes()).as_bytes());
        all.extend_from_slice(fingerprint(bytes).as_bytes());
    }
    let name = format!(
        "{PRIVATE}/backups/version-{version}-{}",
        &fingerprint(&all)[..8]
    );
    let done = locate(root, &name);
    if folder::no_link(root, &name)? {
        return Ok(name);
    }
    let unfinished = format!("{name}.unfinished");
    folder::no_link(root, &unfinished)?;
    let draft = locate(root, &unfinished);
    files::remove_folder(&draft).at(&name)?;
    let mut folders = BTreeSet::from([draft.clone()]);
    files::make_folder(&draft).at(&name)?;
    for (path, bytes) in files {
        let to = locate(&draft, path);
        if let Some(parent) = to.parent() {
            files::make_folder(parent).at(&name)?;
            folders.insert(parent.to_owned());
        }
        files::write(&to, bytes).at(&name)?;
    }
    for folder in folders {
        files::flush_folder(&folder).at(&name)?;
    }
    files::replace(&draft, &done).at(&name)?;
    if let Some(parent) = done.parent() {
        files::flush_folder(parent).at(&name)?;
    }
    Ok(name)
}

// Records --------------------------------------------------------------------

fn at(target: &RecordRef, now: Option<&CurrentRecord>) -> RecordChange {
    RecordChange {
        target: target.clone(),
        revision: now.map(|n| n.revision.clone()),
    }
}

fn records(project: &Project) -> Result<Records, ProjectError> {
    let all = [
        ProjectRecord::Name(project.manifest.name.clone()),
        ProjectRecord::Brief(project.brief.clone()),
    ]
    .into_iter()
    .chain(project.parts.iter().cloned().map(ProjectRecord::Part))
    .chain(
        project
            .materials
            .iter()
            .cloned()
            .map(ProjectRecord::Material),
    )
    .chain(
        project
            .requirements
            .iter()
            .cloned()
            .map(ProjectRecord::Requirement),
    )
    .chain(project.tasks.iter().cloned().map(ProjectRecord::Task));
    all.map(|record| {
        // From the contents, not the file, so that a new layout is no change.
        let revision = Revision(fingerprint(&folder::json(&record)?));
        Ok((record.reference(), CurrentRecord { record, revision }))
    })
    .collect()
}

fn put(project: &mut Project, record: ProjectRecord) {
    fn into<T>(list: &mut Vec<T>, item: T, same: impl Fn(&T, &T) -> bool) {
        match list.iter_mut().find(|old| same(old, &item)) {
            Some(old) => *old = item,
            None => list.push(item),
        }
    }
    match record {
        ProjectRecord::Name(name) => project.manifest.name = name.trim().into(),
        ProjectRecord::Brief(brief) => project.brief = brief,
        ProjectRecord::Part(x) => into(&mut project.parts, x, |a, b| a.id == b.id),
        ProjectRecord::Material(x) => into(&mut project.materials, x, |a, b| a.id == b.id),
        ProjectRecord::Requirement(x) => into(&mut project.requirements, x, |a, b| a.id == b.id),
        ProjectRecord::Task(x) => into(&mut project.tasks, x, |a, b| a.id == b.id),
    }
}

fn take(project: &mut Project, target: &RecordRef) -> Result<(), ProjectError> {
    match target {
        RecordRef::Name | RecordRef::Brief => {
            return Err(ProjectError::Invalid(
                "a project always has a name and a brief, though the brief may be empty".into(),
            ));
        }
        RecordRef::Part(id) => project.parts.retain(|x| x.id != *id),
        RecordRef::Material(id) => project.materials.retain(|x| x.id != *id),
        RecordRef::Requirement(id) => project.requirements.retain(|x| x.id != *id),
        RecordRef::Task(id) => project.tasks.retain(|x| x.id != *id),
    }
    Ok(())
}

/// Marks every figure that an agent brings as the agent's own.
///
/// A figure keeps its evidence only when it was there before, in the same place
/// and unchanged. An agent that wrote "user" would otherwise be believed.
fn sign_for_agent(record: &mut ProjectRecord, before: Option<&ProjectRecord>) {
    fn sign(evidence: &mut Evidence) {
        evidence.supplied_by = Supplier::Agent;
        evidence.confirmed_by_user = None;
    }
    match (record, before) {
        (ProjectRecord::Material(new), before) => {
            let empty = BTreeMap::new();
            let old = match before {
                Some(ProjectRecord::Material(Material { properties, .. })) => properties,
                _ => &empty,
            };
            for (property, readings) in &mut new.properties {
                for reading in readings {
                    if !old.get(property).is_some_and(|all| all.contains(reading)) {
                        reading.value.evidence_mut().map(sign);
                    }
                }
            }
        }
        (ProjectRecord::Part(new), before) => {
            let old = match before {
                Some(ProjectRecord::Part(part)) => Some(&part.mass),
                _ => None,
            };
            match (&mut new.mass, old) {
                (MassProperties::Calculated { geometry, .. }, old) => {
                    let old = match old {
                        Some(MassProperties::Calculated { geometry, .. }) => Some(geometry),
                        _ => None,
                    };
                    if old.map(|o| &o.volume) != Some(&geometry.volume) {
                        geometry.volume.evidence_mut().map(sign);
                    }
                    if old.map(|o| &o.centre) != Some(&geometry.centre) {
                        geometry.centre.evidence_mut().map(sign);
                    }
                }
                (
                    MassProperties::Supplied {
                        mass,
                        centre_of_gravity,
                        inertia,
                    },
                    old,
                ) => {
                    let old = match old {
                        Some(MassProperties::Supplied {
                            mass,
                            centre_of_gravity,
                            inertia,
                        }) => Some((mass, centre_of_gravity, inertia)),
                        _ => None,
                    };
                    if old.map(|o| o.0) != Some(mass) {
                        mass.evidence_mut().map(sign);
                    }
                    if old.map(|o| o.1) != Some(centre_of_gravity) {
                        centre_of_gravity.evidence_mut().map(sign);
                    }
                    if old.map(|o| o.2) != Some(inertia) {
                        inertia.evidence_mut().map(sign);
                    }
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests;
