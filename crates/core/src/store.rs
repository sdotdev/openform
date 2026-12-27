//! An open project: reads it, changes it, and keeps other windows out.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{File, TryLockError};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use openform_contracts::command::{Changed, Read};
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

use same_file::Handle;

use crate::error::{At, ProjectError};
use crate::files::{self, fingerprint};
use crate::folder::{self, Files, MANIFEST, PRIVATE, locate};
use crate::journal::{self, KeptAside, Plan, Reason};
use crate::upgrade::{self, Step};

const LOCK: &str = ".openform/lock";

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
    /// Files that were left out when the folder was last read.
    left_out: Vec<Notice>,
    /// What the user has not been told yet.
    untold: Vec<Notice>,
}

type Records = BTreeMap<RecordRef, CurrentRecord>;

/// Closing the file is not enough: a program started at that moment can hold a
/// copy of it for an instant, and the project would look open elsewhere.
struct WriteLock {
    file: File,
    /// Which file on the disk it is, whatever its name.
    id: Handle,
}

impl WriteLock {
    fn new(file: File) -> io::Result<Self> {
        let id = Handle::from_file(file.try_clone()?)?;
        Ok(Self { file, id })
    }

    /// Whether the lock in this folder is still the one that is held. It is not
    /// after someone deletes `.openform`, or moves the folder and puts a copy in
    /// its place. Another window could then hold a lock of its own.
    fn is_in(&self, root: &Path) -> bool {
        Handle::from_path(locate(root, LOCK)).is_ok_and(|now| now == self.id)
    }
}

impl Drop for WriteLock {
    fn drop(&mut self) {
        let _ = self.file.unlock();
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
            &mut vec![],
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
            let project = folder::decode_loosely(&files, &mut notices)?;
            let why = ReadOnlyReason::NewerVersion {
                found,
                known: PROJECT_SCHEMA_VERSION,
            };
            return Ok((
                Self::new(root, Err(why), steps, files, project, &notices)?,
                notices,
            ));
        }
        let project = match understand(&files, steps) {
            Err(ProjectError::UnknownField { file, field }) => {
                let mut new = files.clone();
                upgrade::run(steps, &mut new, found)?;
                let project = folder::decode_loosely(&new, &mut notices)?;
                let why = Err(ReadOnlyReason::UnknownField { file, field });
                let store = Self::new(root, why, steps, files, project, &notices)?;
                return Ok((store, notices));
            }
            project => project?,
        };
        let mut kept = Vec::new();
        match take_lock(&root)? {
            Lock::Ours(lock) => match Self::open_to_write(root.clone(), lock, steps, &mut kept) {
                // The change is safe in the journal, so it can be shown.
                Err(ProjectError::NotInPlace { file, why }) => {
                    let (files, mut notices) = read_steadily(&root)?;
                    notices.extend(kept.into_iter().map(notice));
                    let project = understand(&files, steps)?;
                    let why = why.to_string();
                    let why = ReadOnlyReason::Unfinished { file, why };
                    Ok((
                        Self::new(root, Err(why), steps, files, project, &notices)?,
                        notices,
                    ))
                }
                opened => opened,
            },
            Lock::Theirs(why) => Ok((
                Self::new(root, Err(why), steps, files, project, &notices)?,
                notices,
            )),
        }
    }

    fn open_to_write(
        root: PathBuf,
        lock: WriteLock,
        steps: &'static [Step],
        kept: &mut Vec<KeptAside>,
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let mut notices = Vec::new();
        match journal::read_plan(&root)? {
            Some(plan) => {
                journal::finish(&root, &plan, kept)?;
                notices.push(match plan.reason {
                    Reason::Save => Notice::SaveFinished,
                    Reason::Upgrade { from, to, backup } => Notice::Upgraded { from, to, backup },
                });
                notices.extend(kept.drain(..).map(notice));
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
            journal::change(&root, &files, &new, reason, kept)?;
            notices.push(Notice::Upgraded { from, to, backup });
            notices.extend(kept.drain(..).map(notice));
            files = new;
        }
        Ok((
            Self::new(root, Ok(lock), steps, files, project, &notices)?,
            notices,
        ))
    }

    fn new(
        root: PathBuf,
        lock: Result<WriteLock, ReadOnlyReason>,
        steps: &'static [Step],
        files: Files,
        project: Project,
        notices: &[Notice],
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
            left_out: notices
                .iter()
                .filter(|n| matches!(n, Notice::LeftOut { .. }))
                .cloned()
                .collect(),
            untold: vec![],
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
        // It may have lost the lock just now.
        self.may_write()?;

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
            notices: self.untold(),
        })
    }

    /// The records asked for, as they are in the folder now.
    pub fn read(&mut self, targets: &[RecordRef]) -> Result<Read, ProjectError> {
        self.catch_up()?;
        Ok(Read {
            records: targets
                .iter()
                .filter_map(|t| self.records.get(t))
                .cloned()
                .collect(),
            notices: self.untold(),
        })
    }

    /// What the user has not been told yet. Each thing is given once.
    pub fn untold(&mut self) -> Vec<Notice> {
        std::mem::take(&mut self.untold)
    }

    /// Gives a copied project its own id, so that it starts its own history.
    pub fn make_independent(&mut self) -> Result<ProjectId, ProjectError> {
        self.may_write()?;
        self.catch_up()?;
        self.may_write()?;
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
            if bytes.len() as u64 > folder::FILE_LIMIT {
                return Err(ProjectError::Invalid(format!(
                    "{path} would be larger than 16 MB"
                )));
            }
        }
        let mut kept = Vec::new();
        let saved = journal::change(&self.root, &self.files, &files, Reason::Save, &mut kept);
        self.untold.extend(kept.into_iter().map(notice));
        saved?;
        self.records = records(&new)?;
        self.files = files;
        self.project = new;
        Ok(())
    }

    /// Takes in what changed in the folder since it was last read.
    fn catch_up(&mut self) -> Result<Vec<RecordChange>, ProjectError> {
        if let Access::ReadOnly {
            why: ReadOnlyReason::NewerVersion { .. } | ReadOnlyReason::UnknownField { .. },
        } = self.access
        {
            return Ok(vec![]);
        }
        self.keep_the_lock()?;
        let (files, left_out) = if self.lock.is_some() {
            // A save that could not put every file in place is finished first.
            if let Some(plan) = journal::read_plan(&self.root)? {
                let mut kept = Vec::new();
                let finished = journal::finish(&self.root, &plan, &mut kept);
                self.untold.extend(kept.into_iter().map(notice));
                finished?;
            }
            folder::read_all(&self.root)?
        } else {
            read_steadily(&self.root)?
        };
        for notice in &left_out {
            if !self.left_out.contains(notice) {
                self.untold.push(notice.clone());
            }
        }
        self.left_out = left_out;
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

impl ProjectStore {
    /// Gives up the lock for a moment, so that the folder can be opened afresh.
    pub fn let_go(&mut self) {
        self.lock = None;
    }

    /// Takes the lock back after `let_go`.
    pub fn hold_again(&mut self) {
        // If this fails, every later use tries again, and says why it cannot.
        let _ = self.keep_the_lock();
    }

    /// Makes sure that the lock is still the one in the folder, and takes it again
    /// when it is not. If another window has it, this one goes on as a reader.
    fn keep_the_lock(&mut self) -> Result<(), ProjectError> {
        if self.access != Access::ReadWrite
            || self.lock.as_ref().is_some_and(|l| l.is_in(&self.root))
        {
            return Ok(());
        }
        self.lock = None;
        // Never make the folder again. The project may only have been moved.
        if !self.root.is_dir() {
            return Err(ProjectError::NoFolder(self.root.display().to_string()));
        }
        match take_lock(&self.root)? {
            Lock::Ours(lock) => self.lock = Some(lock),
            Lock::Theirs(why) => self.access = Access::ReadOnly { why },
        }
        Ok(())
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
/// its plan is there, and the plan's files are read instead of the old ones. A
/// plan that came, went or changed in the meantime means reading again.
fn read_steadily(root: &Path) -> Result<(Files, Vec<Notice>), ProjectError> {
    let plan = || match journal::read_plan(root) {
        // The project itself is newer too, and says so.
        Err(ProjectError::Newer { .. }) => Ok(None),
        plan => plan,
    };
    let look = |plan: &Option<Plan>| {
        let (mut files, notices) = folder::read_all(root)?;
        if let Some(plan) = plan {
            journal::overlay(root, plan, &mut files)?;
        }
        Ok::<_, ProjectError>((files, notices))
    };
    let mut last = None;
    for _ in 0..TRIES {
        let before = plan()?;
        let now = look(&before);
        if plan()? != before {
            last = None;
            continue;
        }
        let same = match (&last, &now) {
            (Some((plan, Ok((files, _)))), Ok((now, _))) => *plan == before && files == now,
            // The same trouble twice is real, and not a file on the move.
            (Some((plan, Err(error))), Err(now)) => {
                *plan == before && ProjectError::to_string(error) == now.to_string()
            }
            _ => false,
        };
        if same {
            return now;
        }
        last = Some((before, now));
    }
    Err(ProjectError::Busy)
}

fn take_lock(root: &Path) -> Result<Lock, ProjectError> {
    folder::no_link(root, PRIVATE)?;
    let private = root.join(PRIVATE);
    folder::no_link(root, LOCK)?;
    let ignored = folder::no_link(root, &format!("{PRIVATE}/.gitignore"))?;
    let open = || -> io::Result<File> {
        files::make_folder(&private)?;
        if !ignored {
            // Backups and locks have no place in the user's git history.
            let made = File::options()
                .write(true)
                .create_new(true)
                .open(private.join(".gitignore"));
            match made {
                // Another window was first.
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                made => made?.write_all(b"*\n")?,
            }
        }
        File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(locate(root, LOCK))
    };
    let file = match open() {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::StorageFull => return Err(e).at(LOCK),
        Err(_) => return Ok(Lock::Theirs(ReadOnlyReason::NotAllowed)),
    };
    match file.try_lock() {
        Ok(()) => match WriteLock::new(file) {
            Ok(lock) if lock.is_in(root) => Ok(Lock::Ours(lock)),
            // Someone replaced it in this instant, and may hold the new one.
            _ => Ok(Lock::Theirs(ReadOnlyReason::OpenElsewhere)),
        },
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
