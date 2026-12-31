//! An open project: reads it, changes it, and keeps other windows out.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{File, TryLockError};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use openform_contracts::artifact::ArtifactVersion;
use openform_contracts::command::{Changed, Read};
use openform_contracts::id::{AgentId, ArtifactId, ProjectId};
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::MassReport;
use openform_contracts::project::{
    Access, Notice, OpenedProject, PROJECT_SCHEMA_VERSION, Project, ReadOnlyReason,
};
use openform_contracts::record::{
    Conflict, CurrentRecord, Edit, ProjectRecord, RecordChange, RecordField, RecordRef, Revision,
};

use same_file::Handle;

use crate::error::{At, ProjectError};
use crate::example;
use crate::files::{self, fingerprint};
use crate::folder::{self, Files, MANIFEST, PRIVATE, locate};
use crate::journal::{self, KeptAside, Plan, Reason};
use crate::keep::Saves;
use crate::mass;
use crate::older;
use crate::rules;
use crate::upgrade;

mod brand;
mod buying;
mod guide;
mod outside;
mod results;
mod versions;
pub use buying::{Judged, NAME as BUYING, join_buying};
pub use outside::Apart;
pub use results::Figures;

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
    files: Files,
    records: Records,
    project: Project,
    /// Files that were left out when the folder was last read.
    left_out: Vec<Notice>,
    /// What the user has not been told yet.
    untold: Vec<Notice>,
    /// What others changed, since the folder was last compared with the history.
    found: Vec<RecordChange>,
    /// See [`Self::crew_tells`].
    crew_tells: Vec<RecordChange>,
    known_files: results::Known,
    /// Says when files are being put in place.
    saves: Saves,
    /// Whose figures count as openform's, when this is a copy for trying things on.
    signs_like: Option<Figures>,
    guard: outside::Guard,
    /// Whether the folder has a note of files that were moved out of the way, which
    /// is there until the user has been told.
    moves_noted: bool,
    /// Older versions that an upgrade found, while the folder cannot be changed.
    unfiled: Files,
    /// Older versions that the next save puts in files of their own.
    filing: Files,
    past: versions::PastOf,
    saved_late: Vec<RecordChange>,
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
        let mut project = folder::new_project(name, now);
        project.manifest.theirs = holds_files(folder);
        // The AI works in the whole folder, so it is never everything the user has.
        if project.manifest.theirs && is_wide(folder) {
            return Err(ProjectError::Invalid(
                "a drive or your home folder is too much for one project. Choose the project's own folder"
                    .into(),
            ));
        }
        Self::create_like(folder, &project, [], Files::new())
    }

    /// Puts a copy of the example in a folder of its own in `parent`. It never touches
    /// a copy that is there already.
    pub fn create_example(
        parent: &Path,
        which: Option<&str>,
        now: jiff::Timestamp,
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let example = example::Example::find(which)?;
        let mut last = 0;
        loop {
            let (n, place, name) = example::free_place(example, parent, last)?;
            let project = example.project(&name, now)?;
            match Self::create_like(&place, &project, example.contents(), example.beside()) {
                // Another window took the place in this moment.
                Err(
                    ProjectError::AlreadyExists(_)
                    | ProjectError::ReadOnly(ReadOnlyReason::OpenElsewhere),
                ) => last = n,
                done => return done,
            }
        }
    }

    /// `contents` are what its results hold, by path. They come first, so that no
    /// record ever names what is not there.
    fn create_like<'a>(
        folder: &Path,
        project: &Project,
        contents: impl IntoIterator<Item = (&'a str, &'a [u8])>,
        app: Files,
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let root = std::path::absolute(folder).at(folder)?;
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
        results::put_contents(&root, contents)?;
        // The app goes in with the records, so that no project is there without it.
        let mut files = folder::encode(project)?;
        files.extend(app);
        journal::change(&root, &Files::new(), &files, Reason::Save, &mut vec![])?;
        drop(lock);
        Self::open(&root)
    }

    /// Opens a project, for writing when that is possible. Whatever the user
    /// should know about it comes back as notices.
    pub fn open(folder: &Path) -> Result<(Self, Vec<Notice>), ProjectError> {
        Self::open_with(folder, None)
    }

    /// The same for the app, where agents can work in the folder itself. What changed
    /// in it while one did is judged first, also after a crash.
    pub fn open_with(
        folder: &Path,
        apart: Option<&Apart>,
    ) -> Result<(Self, Vec<Notice>), ProjectError> {
        let (mut store, mut notices) = Self::open_as_it_is(folder, apart)?;
        if let Some(apart) = apart {
            store.keep_apart(apart);
            if store.access == Access::ReadWrite {
                // It is found all the same if this fails.
                let _ = store.aside_settles();
            }
            // One that cannot be read says so when the user looks.
            let count = store.list_set_aside().map_or(0, |all| all.len() as u32);
            let is_told = |n: &Notice| matches!(n, Notice::SetAside { .. });
            if count > 0 && !notices.iter().any(is_told) {
                notices.push(Notice::SetAside { count, not_kept: 0 });
            }
        }
        Ok((store, notices))
    }

    fn open_as_it_is(
        folder: &Path,
        apart: Option<&Apart>,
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
                Self::new(root, Err(why), files, project, &notices)?,
                notices,
            ));
        }
        let project = match understand_each(&files) {
            Err(ProjectError::UnknownField { file, field }) => {
                let mut new = files.clone();
                upgrade::run(&mut new, found)?;
                let project = folder::decode_loosely(&new, &mut notices)?;
                let why = Err(ReadOnlyReason::UnknownField { file, field });
                let store = Self::new(root, why, files, project, &notices)?;
                return Ok((store, notices));
            }
            project => project?,
        };
        // What does not fit together now may do so once it is judged.
        let is_watched = apart.is_some_and(|a| a.has(&root, &project.manifest.id));
        if !is_watched {
            folder::fits(&project)?;
        }
        let mut kept = Vec::new();
        match take_lock(&root)? {
            Lock::Ours(lock) => match Self::open_to_write(root.clone(), lock, &mut kept, apart) {
                // The change is safe in the journal, so it can be shown.
                Err(ProjectError::NotInPlace { file, why }) => {
                    let (files, mut notices) = read_steadily(&root)?;
                    notices.extend(kept.into_iter().map(notice));
                    let project = understand(&files)?;
                    let why = why.to_string();
                    let why = ReadOnlyReason::Unfinished { file, why };
                    Ok((
                        Self::new(root, Err(why), files, project, &notices)?,
                        notices,
                    ))
                }
                opened => opened,
            },
            Lock::Theirs(why) => Ok((
                Self::new(root, Err(why), files, project, &notices)?,
                notices,
            )),
        }
    }

    fn open_to_write(
        root: PathBuf,
        lock: WriteLock,
        kept: &mut Vec<KeptAside>,
        apart: Option<&Apart>,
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
        let (project, older) = understand_all(&files)?;
        if from != PROJECT_SCHEMA_VERSION {
            let to = PROJECT_SCHEMA_VERSION;
            let backup = back_up(&root, &files, from)?;
            let mut new = folder::encode(&project)?;
            new.extend(older);
            let reason = Reason::Upgrade {
                from,
                to,
                backup: backup.clone(),
            };
            journal::change(&root, &files, &new, reason, kept)?;
            notices.push(Notice::Upgraded { from, to, backup });
            notices.extend(kept.drain(..).map(notice));
            new.retain(|path, _| older::at(path).is_none());
            files = new;
        }
        let mut store = Self::new(root, Ok(lock), files, project, &notices)?;
        if let Some(apart) = apart {
            store.look_back(apart)?;
        }
        folder::fits(&store.project)?;
        // The project is whole without them, so a copy that cannot be made now
        // does not stop it from opening. The next save tries again.
        let _ = store.note_from_outside(None);
        store.make_copies(|_| true);
        notices.extend(store.untold());
        Ok((store, notices))
    }

    fn new(
        root: PathBuf,
        lock: Result<WriteLock, ReadOnlyReason>,
        files: Files,
        project: Project,
        notices: &[Notice],
    ) -> Result<Self, ProjectError> {
        let (lock, access) = match lock {
            Ok(lock) => (Some(lock), Access::ReadWrite),
            Err(why) => (None, Access::ReadOnly { why }),
        };
        // One that cannot be read is said when somebody asks for it.
        let unfiled = match folder::version(&files) {
            Ok(PROJECT_SCHEMA_VERSION) => Files::new(),
            _ => understand_all(&files).map_or(Files::new(), |(_, older)| older),
        };
        Ok(Self {
            root,
            lock,
            access,
            files,
            records: records(&project)?,
            project,
            left_out: notices
                .iter()
                .filter(|n| matches!(n, Notice::LeftOut { .. }))
                .cloned()
                .collect(),
            untold: vec![],
            found: vec![],
            crew_tells: vec![],
            known_files: results::Known::default(),
            signs_like: None,
            saves: Saves::default(),
            guard: outside::Guard::default(),
            moves_noted: false,
            unfiled,
            filing: Files::new(),
            past: versions::PastOf::default(),
            saved_late: vec![],
        })
    }

    pub fn saves(&self) -> Saves {
        self.saves.clone()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    pub fn access(&self) -> &Access {
        &self.access
    }

    /// Every record there is, at its revision.
    pub fn revisions(&self) -> Vec<RecordChange> {
        self.records
            .iter()
            .map(|(target, now)| at(target, Some(now)))
            .collect()
    }

    /// What somebody else changed, that a later change of openform's own has covered
    /// since. Comparing the folder cannot find it any more, so whoever made the later
    /// change has to write it down first.
    pub fn covered(&self) -> Vec<RecordChange> {
        let covered =
            |found: &&RecordChange| at(&found.target, self.records.get(&found.target)) != **found;
        self.found.iter().filter(covered).cloned().collect()
    }

    /// The history has all of [`Self::covered`] now.
    pub fn covered_is_told(&mut self) {
        let told = self.covered();
        self.found.retain(|found| !told.contains(found));
    }

    /// The folder was compared with the history. What is still there needs no more care.
    pub(crate) fn compared(&mut self) {
        self.found = self.covered();
    }

    /// Changes that a crew made and will write into the history itself, as soon as that
    /// can be done. Until then nobody else may take them for their own discovery.
    pub fn crew_tells(&mut self, changes: Vec<RecordChange>) {
        self.crew_tells = changes;
    }

    pub(crate) fn told_by_the_crew(&self) -> &[RecordChange] {
        &self.crew_tells
    }

    pub fn view(&self, notices: Vec<Notice>) -> OpenedProject {
        OpenedProject {
            project: self.project.clone(),
            revisions: self.revisions(),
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
        self.change_at(edits, by, jiff::Timestamp::now())
    }

    /// The same, for work that was done at another time. New versions of results say
    /// that they were made at `now`.
    pub fn change_at(
        &mut self,
        edits: &[Edit],
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<Changed, ProjectError> {
        self.apply(edits, by, !matches!(by, ChangedBy::Agent { .. }), now)
    }

    /// The same for the lead agent, who may also change what tasks ask for. The
    /// caller must know that this agent leads the run, and does not hold a task.
    pub fn change_as_lead(
        &mut self,
        edits: &[Edit],
        lead: &AgentId,
    ) -> Result<Changed, ProjectError> {
        let by = ChangedBy::Agent {
            agent_id: lead.clone(),
        };
        self.apply(edits, &by, true, jiff::Timestamp::now())
    }

    fn apply(
        &mut self,
        edits: &[Edit],
        by: &ChangedBy,
        sets_goals: bool,
        now: jiff::Timestamp,
    ) -> Result<Changed, ProjectError> {
        self.may_write()?;
        let before = self.found.len();
        let outside = self.catch_up(true)?;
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
        let mut results = Vec::new();
        let mut filing = Vec::new();
        let mut keeps = false;
        for edit in edits {
            let before = self.records.get(&edit.target()).map(|now| &now.record);
            if !sets_goals {
                rules::keep_goals(edit, before)?;
            }
            match edit {
                Edit::Write { record, .. } => {
                    let record = if let ProjectRecord::Artifact(result) = &**record {
                        let before = match before {
                            Some(ProjectRecord::Artifact(before)) => Some(before),
                            _ => None,
                        };
                        let added = self.add_versions(result, before, by, now)?;
                        self.has_files(&added)?;
                        keeps |= added.new > 0;
                        filing.push(added.clone());
                        let result = added.result;
                        results.push(result.id.clone());
                        ProjectRecord::Artifact(result)
                    } else {
                        let mut signed = rules::sign(record, before, by)?;
                        let is_measured = |id: &_, g: &_| self.is_measured(id, g);
                        rules::keep_measured(&mut signed, record, is_measured);
                        signed
                    };
                    put(&mut new, record);
                }
                Edit::Remove { target, .. } => {
                    rules::keep_results(target, by)?;
                    take(&mut new, target)?;
                }
            }
        }
        rules::date_masses(&mut new, &self.project);
        if !results.is_empty() {
            // What is refused changes nothing, not even a note.
            new.check()?;
        }
        self.may_copy_out(&new, &results)?;
        if keeps {
            // Whoever put the contents there may not know of it.
            self.keep_as_they_are()?;
        }
        self.note_copies(&new, &results)?;
        self.filing.clear();
        for added in &filing {
            self.file_older(added)?;
        }
        // When this fails the note stays, and the copies are made of what is there.
        let saved = self.save(new);
        if let (Err(ProjectError::NotInPlace { .. }), ChangedBy::User) = (&saved, by) {
            // Whoever asked hears that it failed, and the history who changed it.
            let mine = touched.iter().map(|t| at(t, self.records.get(t)));
            self.saved_late.extend(mine);
        }
        saved?;
        // A new result has nothing to do with the versions of one that was removed.
        for new in filing.iter().filter(|a| a.result.latest.version == 1) {
            let _ = self.remove_versions(new.result.id.as_str(), 1);
        }
        // The answer names them, so nobody has to look for them.
        self.found.truncate(before);
        // The change counts from here on, whatever becomes of the copies.
        self.make_copies(|id| results.contains(id));
        Ok(Changed {
            changes: touched.iter().map(|t| at(t, self.records.get(t))).collect(),
            outside,
            notices: self.untold(),
        })
    }

    /// What a result would be made from now. Absent when the record is gone.
    /// Compare it with [`SourceAt`](openform_contracts::artifact::SourceAt).
    pub fn revision_of(
        &self,
        target: &RecordRef,
        fields: &[RecordField],
    ) -> Result<Option<Revision>, ProjectError> {
        match self.records.get(target) {
            Some(now) if fields.is_empty() => Ok(Some(now.revision.clone())),
            Some(now) => rules::revision_of(&now.record, fields).map(Some),
            None => Ok(None),
        }
    }

    /// Reads what others changed in the folder. What is to be told of it waits.
    pub fn refresh(&mut self) -> Result<(), ProjectError> {
        self.catch_up(false).map(drop)
    }

    /// The weight of the whole, as the folder is now.
    pub fn weigh(&mut self) -> Result<MassReport, ProjectError> {
        self.catch_up(false)?;
        Ok(mass::of_project(&self.project))
    }

    /// The records asked for, as they are in the folder now.
    pub fn read(&mut self, targets: &[RecordRef]) -> Result<Read, ProjectError> {
        self.catch_up(false)?;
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
        self.forget_moves();
        std::mem::take(&mut self.untold)
    }

    /// Gives a copied project its own id, so that it starts its own history.
    pub fn make_independent(&mut self) -> Result<ProjectId, ProjectError> {
        self.may_write()?;
        self.catch_up(true)?;
        self.may_write()?;
        let mut new = self.project.clone();
        let id = ProjectId::new();
        new.manifest.id = id.clone();
        self.aside_follows(&id)?;
        match self.save(new) {
            Err(why) if self.project.manifest.id != id => return Err(why),
            // It counts, and the next use puts it in place if it is not yet.
            _ => {}
        }
        Ok(id)
    }

    pub(crate) fn may_write(&self) -> Result<(), ProjectError> {
        match (&self.lock, &self.access) {
            (None, Access::ReadOnly { why }) => Err(ProjectError::ReadOnly(why.clone())),
            _ => Ok(()),
        }
    }

    /// What the user changed in a save that counts and was not in place at once. Each
    /// is given once.
    pub fn saved_late(&mut self) -> Vec<RecordChange> {
        std::mem::take(&mut self.saved_late)
    }

    /// When this fails with `NotInPlace`, the change counts all the same.
    fn save(&mut self, new: Project) -> Result<(), ProjectError> {
        let there = self.files.clone();
        self.save_over(&there, new)
    }

    /// `there` is what the files hold.
    fn save_over(&mut self, there: &Files, mut new: Project) -> Result<(), ProjectError> {
        new.sort();
        new.check()?;
        let filing = std::mem::take(&mut self.filing);
        let mut files = folder::encode(&new)?;
        for (path, bytes) in &mut files {
            if let Some(old) = there.get(path)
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
        let new_records = records(&new)?;
        let _saving = self.saves.begin();
        self.guard.next(&self.files, &files)?;
        let saved = if filing.is_empty() {
            journal::change(&self.root, there, &files, Reason::Save, &mut kept)
        } else {
            let mut all = files.clone();
            // One that is there already with something else in it is kept aside.
            all.extend(filing);
            journal::change(&self.root, there, &all, Reason::Save, &mut kept)
        };
        self.untold.extend(kept.into_iter().map(notice));
        match &saved {
            Ok(()) | Err(ProjectError::NotInPlace { .. }) => {}
            // It is in the journal, so it counts as well.
            Err(_) if matches!(journal::read_plan(&self.root), Ok(Some(_))) => {}
            Err(_) => return saved,
        }
        self.records = new_records;
        self.files = files;
        self.project = new;
        self.guard.placed(&self.files);
        saved
    }

    /// Takes in what changed in the folder since it was last read. Before a write,
    /// a save that is still unfinished must be put in place first. A read goes on
    /// without that, and sees the files as they will be.
    fn catch_up(&mut self, to_write: bool) -> Result<Vec<RecordChange>, ProjectError> {
        if let Access::ReadOnly {
            why: ReadOnlyReason::NewerVersion { .. } | ReadOnlyReason::UnknownField { .. },
        } = self.access
        {
            return Ok(vec![]);
        }
        self.keep_the_lock()?;
        let mut in_place = self.lock.is_some();
        if in_place && let Some(plan) = journal::read_plan(&self.root)? {
            let mut kept = Vec::new();
            let finished = journal::finish(&self.root, &plan, &mut kept);
            self.untold.extend(kept.into_iter().map(notice));
            match finished {
                Err(ProjectError::NotInPlace { .. }) if !to_write => in_place = false,
                finished => finished?,
            }
        }
        if self.guard.is_on() && !in_place {
            // It cannot be put right now, so what was known before stays.
            return Ok(vec![]);
        }
        if self.guard.is_old() {
            let before = self.records.clone();
            let found = self.found.len();
            self.go_by_the_copy()?;
            self.catch_up(to_write)?;
            self.found.truncate(found);
            let targets: BTreeSet<_> = before.keys().chain(self.records.keys()).collect();
            let changed = targets
                .into_iter()
                .filter(|t| before.get(t) != self.records.get(t));
            let changes: Vec<_> = changed.map(|t| at(t, self.records.get(t))).collect();
            self.found.extend(changes.iter().cloned());
            return Ok(changes);
        }
        let (files, left_out) = if in_place {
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
        // While an agent works, what does not fit together is put back, and is no error.
        let mut project = match self.guard.is_on() {
            true => understand_each(&files)?,
            false => understand(&files)?,
        };
        if self.guard.is_on() && project.manifest.id != self.project.manifest.id {
            // Under another id nobody would find what was there before.
            project.manifest.id = self.project.manifest.id.clone();
            self.untold.push(Notice::LeftOut {
                file: MANIFEST.into(),
                why: "the project's id was changed while an agent was working, so openform put it back".into(),
            });
        }
        if self.lock.is_some() && project.manifest.id != self.project.manifest.id {
            return Err(ProjectError::damaged(
                MANIFEST,
                "another project was put in this folder while it was open. Close the project and open it again",
            ));
        }
        let records = records(&project)?;
        let targets: BTreeSet<&RecordRef> = self.records.keys().chain(records.keys()).collect();
        let mut changes: Vec<RecordChange> = targets
            .into_iter()
            .map(|t| (at(t, self.records.get(t)), at(t, records.get(t))))
            .filter(|(old, new)| old != new)
            .map(|(_, new)| new)
            .collect();
        if self.guard.is_on() {
            let changed: Vec<_> = changes.iter().map(|c| c.target.clone()).collect();
            let project = self.judge(&project, &records, &changed)?;
            let before = self.records.clone();
            match self.save_over(&files, project) {
                Err(ProjectError::NotInPlace { .. }) if !to_write => {}
                saved => saved?,
            }
            for change in &mut changes {
                *change = at(&change.target, self.records.get(&change.target));
            }
            changes.retain(|c| *c != at(&c.target, before.get(&c.target)));
        } else {
            self.files = files;
            self.records = records;
            self.project = project;
        }
        self.found.extend(changes.iter().cloned());
        if in_place {
            // `git pull` may have brought a result without its readable copy. The
            // next save makes it. If this note fails, opening the project does.
            let changed: BTreeSet<&ArtifactId> = changes
                .iter()
                .filter_map(|change| match &change.target {
                    RecordRef::Artifact(id) => Some(id),
                    _ => None,
                })
                .collect();
            if !changed.is_empty() {
                let _ = self.note_from_outside(Some(&changed));
            }
        }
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

    fn has_the_lock(&self) -> bool {
        self.lock.as_ref().is_some_and(|l| l.is_in(&self.root))
    }

    /// Makes sure that the lock is still the one in the folder, and takes it again
    /// when it is not. If another window has it, this one goes on as a reader.
    pub(crate) fn keep_the_lock(&mut self) -> Result<(), ProjectError> {
        if self.access != Access::ReadWrite || self.has_the_lock() {
            return Ok(());
        }
        self.lock = None;
        // Never make the folder again. The project may only have been moved.
        if !self.root.is_dir() {
            return Err(ProjectError::NoFolder(self.root.display().to_string()));
        }
        match take_lock(&self.root)? {
            Lock::Ours(lock) => {
                self.lock = Some(lock);
                self.guard.may_be_old();
            }
            Lock::Theirs(why) => {
                self.access = Access::ReadOnly { why };
                self.guard.leave();
            }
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
fn understand(files: &Files) -> Result<Project, ProjectError> {
    let project = understand_each(files)?;
    folder::fits(&project)?;
    Ok(project)
}

/// The same without asking whether its records fit together.
fn understand_each(files: &Files) -> Result<Project, ProjectError> {
    understand_all(files).map(|(project, _)| project)
}

/// The same, with the older versions of results that an upgrade puts in files of their
/// own. In the current format those are read by nobody until they are asked for.
fn understand_all(files: &Files) -> Result<(Project, Files), ProjectError> {
    let found = folder::version(files)?;
    if found == PROJECT_SCHEMA_VERSION {
        return Ok((folder::decode_each(files)?, Files::new()));
    }
    let mut new = files.clone();
    upgrade::run(&mut new, found)?;
    let project = folder::decode_each(&new)?;
    new.retain(|path, _| older::at(path).is_some());
    for (path, bytes) in &mut new {
        // It has no file of its own yet, so the user is told of the one it is in.
        let id = older::at(path).map(|(id, _)| id);
        let file = id.map_or_else(|| path.clone(), |id| format!("artifacts/{id}.json"));
        *bytes = folder::json(&folder::decode_one::<ArtifactVersion>(&file, bytes)?)?;
    }
    Ok((project, new))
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

/// The revision that a record has with these contents.
pub fn revision(record: &ProjectRecord) -> Result<Revision, ProjectError> {
    // From the contents, not the file, so that a new layout is no change.
    Ok(Revision(fingerprint(&folder::json(record)?)))
}

fn records(project: &Project) -> Result<Records, ProjectError> {
    let all = [
        ProjectRecord::Name(project.manifest.name.clone()),
        ProjectRecord::Brief(project.brief.clone()),
        ProjectRecord::Up(project.manifest.up),
        ProjectRecord::Software(project.manifest.software),
    ]
    .into_iter()
    .chain(project.dossier.clone().map(ProjectRecord::Dossier))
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
    .chain(project.tasks.iter().cloned().map(ProjectRecord::Task))
    .chain(
        project
            .instances
            .iter()
            .cloned()
            .map(ProjectRecord::Instance),
    )
    .chain(project.joints.iter().cloned().map(ProjectRecord::Joint))
    .chain(project.wires.iter().cloned().map(ProjectRecord::Wire))
    .chain(
        project
            .friction
            .iter()
            .cloned()
            .map(ProjectRecord::Friction),
    )
    .chain(
        project
            .simulations
            .iter()
            .cloned()
            .map(ProjectRecord::Simulation),
    )
    .chain(
        project
            .artifacts
            .iter()
            .cloned()
            .map(ProjectRecord::Artifact),
    );
    all.map(|record| {
        let revision = revision(&record)?;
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
        ProjectRecord::Dossier(x) => project.dossier = Some(x),
        ProjectRecord::Up(up) => project.manifest.up = up,
        ProjectRecord::Software(x) => project.manifest.software = x,
        ProjectRecord::Part(x) => into(&mut project.parts, x, |a, b| a.id == b.id),
        ProjectRecord::Material(x) => into(&mut project.materials, x, |a, b| a.id == b.id),
        ProjectRecord::Requirement(x) => into(&mut project.requirements, x, |a, b| a.id == b.id),
        ProjectRecord::Task(x) => into(&mut project.tasks, x, |a, b| a.id == b.id),
        ProjectRecord::Instance(x) => into(&mut project.instances, x, |a, b| a.id == b.id),
        ProjectRecord::Joint(x) => into(&mut project.joints, x, |a, b| a.id == b.id),
        ProjectRecord::Wire(x) => into(&mut project.wires, x, |a, b| a.id == b.id),
        ProjectRecord::Friction(x) => into(&mut project.friction, x, |a, b| a.id == b.id),
        ProjectRecord::Simulation(x) => into(&mut project.simulations, x, |a, b| a.id == b.id),
        ProjectRecord::Artifact(x) => into(&mut project.artifacts, x, |a, b| a.id == b.id),
    }
}

fn take(project: &mut Project, target: &RecordRef) -> Result<(), ProjectError> {
    match target {
        RecordRef::Name | RecordRef::Brief | RecordRef::Up | RecordRef::Software => {
            return Err(ProjectError::Invalid(
                "a project always has a name, a brief and a way up, though the brief may be empty"
                    .into(),
            ));
        }
        RecordRef::Dossier => project.dossier = None,
        RecordRef::Part(id) => project.parts.retain(|x| x.id != *id),
        RecordRef::Material(id) => project.materials.retain(|x| x.id != *id),
        RecordRef::Requirement(id) => project.requirements.retain(|x| x.id != *id),
        RecordRef::Task(id) => project.tasks.retain(|x| x.id != *id),
        RecordRef::Instance(id) => project.instances.retain(|x| x.id != *id),
        RecordRef::Joint(id) => project.joints.retain(|x| x.id != *id),
        RecordRef::Wire(id) => project.wires.retain(|x| x.id != *id),
        RecordRef::Friction(id) => project.friction.retain(|x| x.id != *id),
        RecordRef::Simulation(id) => project.simulations.retain(|x| x.id != *id),
        RecordRef::Artifact(id) => project.artifacts.retain(|x| x.id != *id),
    }
    Ok(())
}

/// Whether anything of the user's is in this folder, also hidden, such as `.github` or `.env`.
/// What a system leaves by itself, and openform's own corner, do not count.
fn holds_files(folder: &Path) -> bool {
    const NOT_THEIRS: [&str; 4] = [".DS_Store", "Thumbs.db", "desktop.ini", PRIVATE];
    std::fs::read_dir(folder).is_ok_and(|mut entries| {
        entries.any(|entry| {
            entry.is_ok_and(|entry| !NOT_THEIRS.iter().any(|name| entry.file_name() == *name))
        })
    })
}

/// A drive, the home folder, or a folder above it.
pub(crate) fn is_wide(folder: &Path) -> bool {
    let Ok(real) = std::fs::canonicalize(folder) else {
        return false;
    };
    let home = std::env::home_dir().and_then(|home| std::fs::canonicalize(home).ok());
    real.parent().is_none() || home.is_some_and(|home| home.starts_with(&real))
}

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
pub(crate) mod tests;

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod result_tests;

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod outside_tests;

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod buying_tests;

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod example_tests;

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod version_tests;
