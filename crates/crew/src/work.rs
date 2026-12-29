//! Copies of the project, and how the work in them comes back.
//!
//! An agent works in a copy. When it hands in its work, openform reads what is
//! there and keeps it. From then on only that counts, and nothing the agent does
//! later. The work is then brought up to the project as it is now, checked, and put
//! into the project in one planned step that a crash cannot leave half done.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

use openform_contracts::artifact::Artifact;
use openform_contracts::event::Context;
use openform_contracts::id::{AttemptId, ConflictId};
use openform_contracts::kinds::{
    Body, ChangedBy, FileChange, MergeFinished, MergeResolved, Problem, ProblemKind,
    ProblemReported, ProjectChanged, TaskState, TestRecorded,
};
use openform_contracts::obeyed;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Checker, PassCondition, Task};
use openform_contracts::record::{Edit, ProjectRecord, RecordChange, RecordRef, Revision};
use openform_contracts::run::{AttemptState, Kept, MergeConflict, Resolution, Side};
use openform_core::{Figures, ProjectError, ProjectStore};
use serde::{Deserialize, Serialize};

use crate::RunState;
use crate::book::{AttemptRow, CheckResult, ConflictRow, Passed};
use crate::crew::{Crew, helpers};
use crate::disk;
use crate::error::{At as _, CrewError};
use crate::git;
use crate::merge::{Answer, Clash, Merge, Merged, Version, fits};
use crate::propose;
use crate::records::{Batch, Records, Rehearsal, Wish, agent, contents_of, edits, wishes};
use crate::tree::{Entry, Keep, Look, Tree, fingerprint, is_record_file, look, look_in};
use openform_core::copies;
use openform_core::leave_out::{LeftOut, Rules, Why, looks_secret, shows_more};

/// A diff in an event is a help for the reader. The whole is in the files.
const LONGEST_DIFF: usize = 8 * 1024;
const LONGEST_DIFFS: usize = 48 * 1024;
/// How often to begin a merge again because the user saved a file meanwhile.
const TRIES: usize = 5;

/// What an agent handed in.
#[derive(Debug, Clone, PartialEq)]
pub struct HandedIn {
    pub files: Vec<FileChange>,
    pub records: Vec<RecordChange>,
    /// What is in the copy and was not taken. Show it to the user.
    pub left_out: Vec<LeftOut>,
}

/// How work stands before it can be merged.
#[derive(Debug, Clone, PartialEq)]
pub enum Prepared {
    /// Two changes to the same thing. The user decides about each.
    Conflicts(Vec<MergeConflict>),
    Fits(Fits),
}

/// Work that clashes with nothing, and what has to come before it is merged.
#[derive(Debug, Clone, PartialEq)]
pub struct Fits {
    /// Conditions that have not been met yet for the work as it is now.
    pub unmet: Vec<PassCondition>,
    /// Changes to what other programs obey. The user has to agree to each.
    pub obeyed: Vec<Obeyed>,
    /// Changed files that tell later agents what to do, such as `AGENTS.md`. They hold
    /// nothing up. Point them out.
    pub steers: Vec<ProjectPath>,
    /// What is in the agent's copy and was not taken. The user says what becomes of
    /// each, because the copy goes when the work is merged.
    pub left_out: Vec<LeftOut>,
    /// What had to be so when this work began, when somebody has changed that since.
    /// Nothing is checked or merged until the user agrees to the new conditions, or an
    /// agent could take away the check of its own work.
    pub conditions_before: Option<Vec<PassCondition>>,
    /// Tasks that this work proposes. The user says which of them count.
    pub proposed: Vec<Task>,
    /// The fingerprint of all this. Whoever checks it asks [`Crew::to_check`] for a
    /// folder with it, and passes it back with the result, so that nothing passes for
    /// what was checked before.
    pub seen: String,
}

impl Fits {
    /// Whether nothing holds the work up, apart from tasks that it proposes.
    pub(crate) fn settled(&self) -> bool {
        self.unmet.is_empty()
            && self.obeyed.is_empty()
            && self.left_out.is_empty()
            && self.conditions_before.is_none()
    }
}

/// A change to a file that makes another program do things, such as an agent's own
/// settings or a hook.
#[derive(Debug, Clone, PartialEq)]
pub struct Obeyed {
    pub path: ProjectPath,
    /// What obeys it, in words.
    pub why: &'static str,
    pub change: FileChange,
}

/// What becomes of something that was not taken from a copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wanted {
    /// It belongs to the work after all.
    Take,
    /// It goes with the copy.
    Leave,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// The work is in the project.
    Merged,
    /// Nothing was changed. This comes first.
    NotYet(Prepared),
}

/// One planned step that puts work into the project.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Plan {
    files: Vec<FileStep>,
    batches: Vec<Batch>,
}

impl Plan {
    fn changes(&self) -> impl Iterator<Item = RecordChange> {
        let edits = self
            .batches
            .iter()
            .flat_map(|b| b.edits.iter().zip(&b.after));
        edits.map(|(edit, after)| RecordChange {
            target: edit.target(),
            revision: after.clone(),
        })
    }
}

/// What a merge that has begun does to the records.
pub(crate) fn planned_changes(
    store: &crate::tree::Store,
    plan: &str,
) -> Result<Vec<RecordChange>, CrewError> {
    Ok(store.read_json::<Plan>(plan)?.changes().collect())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct FileStep {
    path: ProjectPath,
    before: Option<Entry>,
    after: Option<Entry>,
}

/// Two agents made the same version of a result, or the user did, and the user chose this
/// one. No version is ever replaced, so it becomes the one after those that are there.
fn comes_next(mut wish: Wish, today: &Records) -> Wish {
    let now = today.get(&wish.target).map(|now| &now.record);
    if let (Some(ProjectRecord::Artifact(new)), Some(ProjectRecord::Artifact(now))) =
        (wish.record.as_deref_mut(), now)
        && new.latest != now.latest
        && new.latest.version <= now.latest.version
    {
        new.latest.version = now.latest.version + 1;
    }
    wish
}

/// What to write so that a record is again as it was. No version of a result is ever taken
/// away while the result stays, so there it is a new one that is a copy of the old.
fn as_it_was(mut before: ProjectRecord, now: Option<&ProjectRecord>) -> ProjectRecord {
    if let (ProjectRecord::Artifact(before), Some(ProjectRecord::Artifact(now))) =
        (&mut before, now)
        && now.latest.version > before.latest.version
    {
        before.latest.restored_from = Some(before.latest.version);
        before.latest.version = now.latest.version + 1;
    }
    before
}

/// What a merge that was stopped has already done.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Placed {
    files: Vec<FileStep>,
    records: Vec<PlacedRecord>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct PlacedRecord {
    target: RecordRef,
    before: Option<Box<ProjectRecord>>,
    after: Option<Revision>,
}

/// What to tell, and about whose work.
type Trouble = (Context, String);

enum Fit {
    Open(Vec<MergeConflict>),
    Fits { fits: Fits, plan: Plan },
}

/// Where a condition is checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToCheck {
    pub folder: PathBuf,
    /// Files that look like a secret, and that a reviewer does not get.
    pub left_out: Vec<ProjectPath>,
}

/// What is at a place in the project.
#[derive(Debug, PartialEq)]
enum There {
    Nothing,
    File(Entry),
    /// Nothing, and nothing can be, because a file is where its folder would be.
    NoFolder,
    /// A folder, a link or a pipe.
    Other,
}

impl Crew {
    pub(crate) fn copy_folder(&self, id: &AttemptId) -> PathBuf {
        self.folder.join("copies").join(id.as_str())
    }

    /// A folder for trying changes to records. Only one is in use at a time.
    fn stage(&self, name: &str) -> PathBuf {
        self.folder.join("tries").join(name)
    }

    pub(crate) fn remove_copy(&self, id: &AttemptId) -> Result<(), CrewError> {
        let folder = self.copy_folder(id);
        disk::remove_folder(&folder).at(&folder)
    }

    fn trial_folder(&self, id: &AttemptId) -> PathBuf {
        self.folder.join("checks").join(id.as_str())
    }

    fn remove_trial(&self, id: &AttemptId) -> Result<(), CrewError> {
        let folder = self.trial_folder(id);
        disk::remove_folder(&folder).at(&folder)
    }

    pub(crate) fn remove_trials(&self) -> Result<(), CrewError> {
        let folder = self.folder.join("checks");
        disk::remove_folder(&folder).at(&folder)
    }

    /// Puts a tree into a folder of its own, with nothing beside it.
    fn lay_out(&self, folder: &Path, tree: &Tree) -> Result<(), CrewError> {
        disk::remove_folder(folder).at(folder)?;
        disk::make_folder(folder).at(folder)?;
        let files: Vec<_> = tree.iter().collect();
        disk::each(&files, |(path, entry)| {
            self.put_in_copy(folder, path, entry)
        })?;
        Ok(())
    }

    /// Copies that no note speaks of. The notes may have been lost, so nobody
    /// deletes these.
    pub(crate) fn strays(&self, rows: &[AttemptRow]) -> Result<Vec<PathBuf>, CrewError> {
        let copies = self.folder.join("copies");
        disk::make_folder(&copies).at(&copies)?;
        let mut strays = Vec::new();
        for entry in fs::read_dir(&copies).at(&copies)? {
            let entry = entry.at(&copies)?;
            let name = entry.file_name();
            if !rows.iter().any(|r| *r.attempt.id.as_str() == *name) {
                strays.push(entry.path());
            }
        }
        strays.sort();
        Ok(strays)
    }

    /// Removes kept contents that nothing needs any more. Hold the files.
    pub(crate) fn tidy(&self) -> Result<(), CrewError> {
        let mut wanted: BTreeSet<String> = BTreeSet::new();
        let mut trees: BTreeSet<String> = BTreeSet::new();
        for row in self.attempts()? {
            let kept = row.base.iter().chain(&row.work).chain(&row.vetted);
            trees.extend(kept.cloned());
            if row.attempt.state == AttemptState::Running {
                trees.extend(row.given.clone());
            }
            wanted.extend(row.plan.iter().chain(&row.placed).cloned());
            if row.placed.is_some() {
                let placed = self.placed_by(&row)?;
                let kept = placed.files.into_iter().filter_map(|f| f.before);
                wanted.extend(kept.map(|e| e.sha256));
            }
            wanted.extend(
                row.withheld
                    .iter()
                    .filter_map(|(_, e)| Some(e.as_ref()?.sha256.clone())),
            );
            if row.work.is_none() {
                continue;
            }
            let conflicts = self.book.read(|page| page.conflicts(&row.attempt.id))?;
            for conflict in conflicts {
                let MergeConflict {
                    base,
                    project,
                    attempt,
                    ..
                } = conflict.conflict;
                for side in [base, project, attempt] {
                    if let Side::File { file } = side {
                        wanted.insert(file.sha256);
                    }
                }
            }
        }
        for sha in trees {
            let tree: Tree = self.store.read_json(&sha)?;
            wanted.extend(tree.into_values().map(|e| e.sha256));
            wanted.insert(sha);
        }
        self.store.keep_only(&|sha| wanted.contains(sha))
    }

    pub(crate) fn tree(&self, sha: Option<&String>) -> Result<Tree, CrewError> {
        self.store
            .read_json(sha.ok_or(CrewError::Unknown("saved work"))?)
    }

    fn allowed(&self, row: &AttemptRow) -> Result<Vec<ProjectPath>, CrewError> {
        Ok(self.run(&row.attempt.run_id)?.allowed)
    }

    fn rules(&self, row: &AttemptRow) -> Result<Rules, CrewError> {
        let run = self.run(&row.attempt.run_id)?;
        Ok(Rules::since(&self.root, &run.ignored))
    }

    // Out --------------------------------------------------------------------

    pub(crate) fn make_copy(
        &self,
        project: &mut ProjectStore,
        row: &mut AttemptRow,
        from: Option<&AttemptRow>,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let _files = self.hold_files();
        let (mut base, mut files) = match from {
            Some(from) => {
                row.base.clone_from(&from.base);
                row.left_out.clone_from(&from.left_out);
                row.vetted.clone_from(&from.vetted);
                row.decided.clone_from(&from.decided);
                row.proposal.clone_from(&from.proposal);
                row.made.clone_from(&from.made);
                row.made_records.clone_from(&from.made_records);
                (
                    self.tree(from.base.as_ref())?,
                    self.tree(from.work.as_ref())?,
                )
            }
            None => {
                // A save that a crash cut short is put in place first.
                self.note(project.read(&[])?.notices);
                let allowed = self.allowed(row)?;
                let (tree, left_out) = look(
                    &self.root,
                    &Look {
                        rules: &self.rules(row)?,
                        allowed: &allowed,
                        known: None,
                        names: Some(&copies::Names::of(&self.root)),
                        keep: Some((&self.store, Keep::All)),
                    },
                )?;
                row.base = Some(self.store.put_json(&tree)?);
                row.left_out = left_out;
                (tree.clone(), tree)
            }
        };
        if let Some(from) = from {
            self.hold_back(row, from, &mut base, &mut files)?;
        }
        let folder = self.copy_folder(&row.attempt.id);
        self.lay_out(&folder, &files)?;
        git::make(&folder, &base, &self.store, now.as_second())?;
        row.has_copy = true;
        if from.is_some() {
            let (_, given, _) = self.collect(row)?;
            row.given = Some(self.store.put_json(&given)?);
        }
        Ok(())
    }

    fn put_in_copy(
        &self,
        folder: &std::path::Path,
        path: &ProjectPath,
        entry: &Entry,
    ) -> Result<(), CrewError> {
        let to = disk::locate(folder, path.as_str());
        if let Some(parent) = to.parent() {
            disk::make_folder(parent).at(parent)?;
        }
        self.store.give(entry, &to, false)
    }

    /// Takes out of a copy that goes on from earlier work what no new agent may get:
    /// secrets that came in since, and what its program would obey.
    fn hold_back(
        &self,
        row: &mut AttemptRow,
        from: &AttemptRow,
        base: &mut Tree,
        files: &mut Tree,
    ) -> Result<(), CrewError> {
        let allowed = self.allowed(row)?;
        // Both, because the commit of its git holds the base.
        let all: BTreeSet<(&ProjectPath, &Entry)> = files.iter().chain(base.iter()).collect();
        let all: Vec<(ProjectPath, Entry)> = all
            .into_iter()
            .filter(|(p, _)| !is_record_file(p.as_str()) && !allowed.contains(p))
            .map(|(p, e)| (p.clone(), e.clone()))
            .collect();
        let copies = self.names_in(&[&*files, &*base])?;
        let secret = self.secrets_in(&all, &copies, &allowed)?;
        let why_secret = |path: &ProjectPath, entry: Option<&Entry>| {
            entry.and_then(|e| secret.get(&(path.clone(), e.clone())))
        };
        let names = Names::of(files.keys().chain(base.keys()));
        let paths: BTreeSet<&ProjectPath> = all.iter().map(|(p, _)| p).collect();
        for path in paths {
            let told = |why| LeftOut {
                path: path.to_string(),
                why,
            };
            let (was, is) = (base.get(path).cloned(), files.get(path).cloned());
            let why_was = why_secret(path, was.as_ref());
            let was_secret = why_was.is_some();
            if was_secret {
                base.remove(path);
            }
            let why = why_secret(path, is.as_ref()).or(why_was.filter(|_| is.is_none()));
            if let Some(why) = why {
                row.left_out.extend(why.iter().cloned());
                files.remove(path);
                base.remove(path);
                row.withheld.push((path.clone(), is));
            } else if was != is
                && self.obeyed(path, &names).is_some()
                && !from.agreed.contains(&(path.clone(), is))
            {
                // It starts again from what the user has.
                row.left_out.push(told(Why::Obeyed));
                if was_secret {
                    // Not to be shown, and not this work's to remove.
                    row.withheld.push((path.clone(), was.clone()));
                }
                match was.filter(|_| !was_secret) {
                    Some(old) => files.insert(path.clone(), old),
                    None => files.remove(path),
                };
            }
        }
        // Its base in the notes stays whole, because work is compared with that.
        Ok(())
    }

    /// What openform's copies of files are called, in the project and in these.
    fn names_in(&self, trees: &[&Tree]) -> Result<copies::Names, CrewError> {
        let mut names = copies::Names::of(&self.root);
        for (path, entry) in trees.iter().flat_map(|tree| tree.iter()) {
            if copies::is_record(path.as_str()) {
                names.add(path.as_str(), &self.store.read(entry)?);
            }
        }
        Ok(names)
    }

    /// Those that hold a secret, with what the user is told of each.
    fn secrets_in<'a>(
        &self,
        all: &'a [(ProjectPath, Entry)],
        names: &copies::Names,
        allowed: &[ProjectPath],
    ) -> Result<BTreeMap<&'a (ProjectPath, Entry), Vec<LeftOut>>, CrewError> {
        let found = disk::each(all, |(path, entry)| {
            let at = self.store.path(&entry.sha256);
            let why = |name: &str| -> Result<Option<Why>, CrewError> {
                let is_secret = !allowed.iter().any(|a| a.as_str() == name);
                let is_secret = is_secret && looks_secret(name, &at)?;
                Ok(is_secret.then_some(Why::LooksSecret))
            };
            let path = path.as_str();
            if let Some(sha256) = copies::is_copy(path) {
                return names.left_out(path, sha256, why);
            }
            let why = why(path)?.into_iter();
            let told = why.map(|why| LeftOut {
                path: path.into(),
                why,
            });
            Ok(told.collect())
        })?;
        let secret = all.iter().zip(found);
        Ok(secret.filter(|(_, why)| !why.is_empty()).collect())
    }

    /// Which program obeys a file, and how, in a project that holds these names. The
    /// project's own folder can be part of such a place.
    fn obeyed(&self, path: &ProjectPath, names: &Names) -> Option<&'static str> {
        let as_a_part = || {
            let name = self.root.file_name()?.to_str()?;
            let whole = obeyed::why(&format!("{name}/{path}"));
            whole.filter(|_| obeyed::why(name).is_none())
        };
        // What was left out, or an empty folder, is only on the disk.
        let there = |name: &str| {
            let on_disk = disk::locate(&self.root, name).symlink_metadata();
            names.has(name) || on_disk.is_ok_and(|found| !(is_head(name) && found.is_dir()))
        };
        obeyed::why(path.as_str())
            .or_else(as_a_part)
            .or_else(|| obeyed::in_a_repository(path.as_str(), there).then_some(obeyed::GIT))
    }

    /// Whether a step changes a `.gitignore` so that it ignores less.
    fn shows_more(&self, step: &FileStep) -> Result<bool, CrewError> {
        if step.path.folded().rsplit('/').next() != Some(".gitignore") {
            return Ok(false);
        }
        let text = |entry: &Option<Entry>| match entry {
            Some(entry) => Ok(String::from_utf8_lossy(&self.store.read(entry)?).into_owned()),
            None => Ok::<_, CrewError>(String::new()),
        };
        Ok(shows_more(&text(&step.before)?, &text(&step.after)?))
    }

    // In ---------------------------------------------------------------------

    /// Reads what is in the copy now, and keeps it.
    fn collect(&self, row: &AttemptRow) -> Result<(Tree, Tree, Vec<LeftOut>), CrewError> {
        let base = self.tree(row.base.as_ref())?;
        let allowed = self.allowed(row)?;
        let mut shown = base.clone();
        for (path, _) in &row.withheld {
            shown.remove(path);
        }
        let (mut tree, mut left_out) = look(
            &self.copy_folder(&row.attempt.id),
            &Look {
                rules: &self.rules(row)?,
                allowed: &allowed,
                known: Some(&shown),
                names: None,
                keep: Some((&self.store, Keep::ChangedFrom(&base))),
            },
        )?;
        // It could not know that there is one already.
        for (path, entry) in &row.withheld {
            let new = match entry {
                Some(entry) => tree.insert(path.clone(), entry.clone()).is_some(),
                // The earlier work removed it.
                None => tree.remove(path).is_some(),
            };
            if new || left_out.iter().any(|l| l.path == path.as_str()) {
                left_out.retain(|l| l.path != path.as_str());
                left_out.push(LeftOut {
                    path: path.to_string(),
                    why: Why::NotShown,
                });
            }
        }
        // A file that cannot be read back is not a file that was removed.
        for left in &left_out {
            if let Ok(path) = left.path.parse::<ProjectPath>()
                && let Some(entry) = base.get(&path)
            {
                tree.insert(path, entry.clone());
            }
        }
        // Only the core writes beside the records, apart from new results, which
        // go by their fingerprint and so cannot stand for anything else.
        let ours = |path: &ProjectPath| path.is_a_records() && !is_record_file(path.as_str());
        let paths: BTreeSet<ProjectPath> = tree
            .keys()
            .chain(base.keys())
            .filter(|p| ours(p) && tree.get(*p) != base.get(*p))
            .cloned()
            .collect();
        for path in paths {
            let result = tree.get(&path).is_some_and(|entry| {
                !base.contains_key(&path)
                    && path.as_str() == format!("artifacts/files/{}", entry.sha256)
            });
            if result {
                continue;
            }
            match base.get(&path) {
                Some(entry) => tree.insert(path.clone(), entry.clone()),
                None => tree.remove(&path),
            };
            if self.files_itself(&path, &base)? {
                continue;
            }
            left_out.push(LeftOut {
                path: path.to_string(),
                why: Why::OnlyOpenform,
            });
        }
        Ok((base, tree, left_out))
    }

    /// Whether this is where openform files the version that is the newest now, once a
    /// newer one comes. An agent that adds one may have filed it as well, and there is
    /// nothing in that to ask the user about.
    fn files_itself(&self, path: &ProjectPath, base: &Tree) -> Result<bool, CrewError> {
        let Some((id, version)) = path
            .as_str()
            .strip_prefix("artifacts/older/")
            .and_then(|rest| rest.strip_suffix(".json")?.split_once('/'))
        else {
            return Ok(false);
        };
        let record = format!("artifacts/{id}.json").parse::<ProjectPath>().ok();
        let Some(entry) = record.and_then(|record| base.get(&record)) else {
            return Ok(false);
        };
        let result: Option<Artifact> = serde_json::from_slice(&self.store.read(entry)?).ok();
        Ok(result.is_some_and(|result| result.latest.version.to_string() == version))
    }

    /// Says why a new result cannot be taken when one of its files was left out. The
    /// core only sees that it is not there.
    fn may_have_its_files(wishes: &[Wish], left_out: &[LeftOut]) -> Result<(), CrewError> {
        let results = wishes
            .iter()
            .filter_map(|wish| match wish.record.as_deref() {
                Some(ProjectRecord::Artifact(result)) => Some(result),
                _ => None,
            });
        for (result, file) in results.flat_map(|r| r.latest.files.iter().map(move |f| (r, f))) {
            let kept = contents_of(&file.sha256);
            let left = left_out
                .iter()
                .find(|l| kept.as_ref().is_some_and(|kept| l.path == kept.as_str()));
            if let Some(left) = left {
                return Err(CrewError::NotNow(format!(
                    "openform does not take {} of the result \u{201C}{}\u{201D}. {}",
                    file.path,
                    result.name,
                    left.why.in_words()
                )));
            }
        }
        Ok(())
    }

    /// Keeps what an attempt has done so far, whatever it is worth.
    pub(crate) fn keep_work(&self, row: &mut AttemptRow) -> Result<(), CrewError> {
        if row.attempt.helps.is_some() || !row.has_copy {
            return Ok(());
        }
        let _files = self.hold_files();
        let (_, tree, left_out) = self.collect(row)?;
        row.work = Some(self.store.put_json(&tree)?);
        row.left_out = left_out;
        Ok(())
    }

    /// Takes in what an agent says is done.
    ///
    /// It is refused when it breaks the project or changes what was asked. Then the
    /// agent still holds the task, and can put it right.
    pub fn hand_in(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<HandedIn, CrewError> {
        self.take_in(project, attempt, "", now)
    }

    /// The same, with the last thing that the agent said. When it changed nothing and
    /// no condition can show that the task is done, the user reads that and decides.
    /// [`Crew::merge`] takes it as finished, and [`Crew::send_back`] does not.
    pub(crate) fn take_in(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        said: &str,
        now: jiff::Timestamp,
    ) -> Result<HandedIn, CrewError> {
        // As the files say now, which the user may just have changed.
        self.deliver(project)?;
        self.note(project.read(&[])?.notices);
        let figures = project.figures()?;
        let conditions = std::cell::Cell::new(false);
        let plans = std::cell::Cell::new(false);
        let ready = |page: &crate::book::Page| {
            let row = self.holder(page, attempt)?;
            let task = self.wanted(project, &row.attempt.task_id)?;
            conditions.set(!task.done_when.is_empty());
            plans.set(propose::plans(&task));
            if row.attempt.helps.is_some() {
                return Err(CrewError::NotNow(
                    "A helper hands nothing in. The agent that it helps does.".into(),
                ));
            }
            if !matches!(
                page.run(&row.attempt.run_id)?.state,
                RunState::Going | RunState::Paused
            ) {
                return Err(CrewError::NotNow("The run is ending.".into()));
            }
            if !helpers(page, &row)?.is_empty() {
                return Err(CrewError::NotNow("Its helpers are still working.".into()));
            }
            Ok(row)
        };
        let mut row = self.book.read(ready)?;
        // Kept for the agents whose tasks wait for this one.
        if !said.trim().is_empty() {
            row.said.push(crate::choice::short(said));
        }
        let handed_in;
        let same_as_given;
        {
            let _files = self.hold_files();
            let (base, mut tree, mut left_out) = self.collect(&row)?;
            if plans.get() {
                let text = propose::read(&self.copy_folder(attempt))?;
                // The project can have a file of that name, and it stays as it is there.
                let is_it = |tree: &Tree| {
                    let mut all = tree.iter();
                    all.find(|(path, _)| path.as_str() == propose::FILE)
                        .map(|(_, entry)| entry.clone())
                };
                let before = is_it(&base);
                if before.is_some() && before == is_it(&tree) {
                    return Err(CrewError::Proposal(format!(
                        "{} is still the one that was in the project before. Write your own tasks into it.",
                        propose::FILE
                    )));
                }
                tree.retain(|path, _| path.as_str() != propose::FILE);
                let mut rest = base.clone();
                rest.retain(|path, _| path.as_str() != propose::FILE);
                if tree != rest {
                    return Err(CrewError::NotForAgents(
                        "change anything while it plans. Put the files back as they were, and write only proposed-tasks.json",
                    ));
                }
                tree.clone_from(&base);
                row.proposed = propose::tasks(&text, project.project())?;
                row.proposal = Some(text);
                // The copy goes with all that lies in it, and nobody needs to ask.
                left_out.clear();
            }
            same_as_given = row.given.is_some() && tree == self.tree(row.given.as_ref())?;
            let vetted = match &row.vetted {
                Some(_) => &self.tree(row.vetted.as_ref())?,
                None => &base,
            };
            let mut old = Rehearsal::new(self.stage("base"), vetted, &self.store)?;
            old.sign_like(figures);
            let mut new = Rehearsal::new(self.stage("work"), &tree, &self.store)?;
            let same = |a: &Rehearsal, b: &Rehearsal| {
                let (a, b) = (&a.project().manifest, &b.project().manifest);
                a.id == b.id && a.created_at == b.created_at
            };
            if !same(&old, &new) {
                return Err(CrewError::NotForAgents(
                    "change which project this is, in openform.json",
                ));
            }
            // Every edit in the copy is the agent's, whatever the file says. So it
            // goes through the core's rules for agents, which also sign it. What an
            // earlier attempt or the user made of it has been through them already.
            let was = old.records()?;
            let wishes = wishes(&was, &new.records()?);
            row.decided
                .retain(|target| !wishes.iter().any(|w| w.target == *target));
            Self::may_have_its_files(&wishes, &left_out)?;
            let author = agent(&row.attempt.agent_id);
            old.change(edits(&wishes, &was), author, now, (&tree, &self.store))?;
            let tree = old.into_tree(&tree, &self.store)?;
            row.work = Some(self.store.put_json(&tree)?);
            row.vetted.clone_from(&row.work);
            row.left_out = left_out;
            row.made
                .extend(files_changed(&base, &tree).into_iter().map(|s| s.path));
            row.made_records
                .extend(wishes.into_iter().map(|w| w.target));
            handed_in = HandedIn {
                files: self.diffs(&base, &tree)?,
                records: vec![],
                left_out: row.left_out.clone(),
            };
        }
        self.book.change(|page| {
            // It may have been cut short while the work was read.
            let current = ready(page)?;
            row.attempt = current.attempt;
            row.attempt.state = AttemptState::Submitted;
            row.attempt.ended_at = Some(now);
            row.carry_on = false;
            row.nothing_done =
                (handed_in.files.is_empty() || same_as_given) && !conditions.get() && !plans.get();
            row.passed.clear();
            row.unwanted.clear();
            row.prepared = None;
            self.settle_open(page, attempt, "It was not reported.")?;
            self.stop_listening(attempt);
            page.save_attempt(&self.project, &row)?;
            self.say_ended(page, &row, None, now)?;
            let at = &row.attempt;
            let mut why = None;
            if row.nothing_done {
                let said = match said.trim() {
                    "" => "It did not say why.".to_owned(),
                    said => format!("It said: {}", crate::choice::short(said)),
                };
                let message = format!(
                    "The agent changed nothing, so nobody can tell whether \u{201C}{}\u{201D} is done. Decide whether to take it as finished or send it back. {said}",
                    row.title
                );
                why = Some(message.clone());
                let problem = Problem {
                    kind: ProblemKind::Other,
                    message,
                };
                let retrying = false;
                let body = Body::ProblemReported(ProblemReported { problem, retrying });
                self.say(page, self.about(at), body, now)?;
            }
            let to = (TaskState::Submitted, why);
            self.set_task(page, &at.run_id, &at.task_id, to, now)
        })?;
        self.deliver(project)?;
        Ok(handed_in)
    }

    // Bringing it up to date -------------------------------------------------

    /// Joins handed in work with the project as it is now, in the copy. Says what
    /// clashes, or what still has to be checked.
    pub fn prepare(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<Prepared, CrewError> {
        let (fit, _) = self.fit(project, attempt, now)?;
        self.deliver(project)?;
        Ok(Self::prepared(fit))
    }

    fn prepared(fit: Fit) -> Prepared {
        match fit {
            Fit::Open(conflicts) => Prepared::Conflicts(conflicts),
            Fit::Fits { fits, .. } => Prepared::Fits(fits),
        }
    }

    fn submitted(&self, attempt: &AttemptId) -> Result<AttemptRow, CrewError> {
        let row = self.attempt(attempt)?;
        if row.attempt.state == AttemptState::Submitted && row.attempt.helps.is_none() {
            Ok(row)
        } else {
            Err(CrewError::NotNow(
                "This attempt has no finished work waiting.".into(),
            ))
        }
    }

    fn fit(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<(Fit, AttemptRow), CrewError> {
        let _files = self.hold_files();
        let mut row = self.submitted(attempt)?;
        // What an earlier try planned is out of date from here on.
        self.look_back(project, &mut row)?;
        let base = self.tree(row.base.as_ref())?;
        let work = self.tree(row.work.as_ref())?;
        self.note(project.read(&[])?.notices);
        // As the file says now, which the user may just have saved.
        let done_when = self.wanted(project, &row.attempt.task_id)?.done_when;
        let (today, _) = look(
            &self.root,
            &Look {
                rules: &self.rules(&row)?,
                allowed: &self.allowed(&row)?,
                known: Some(&base),
                names: Some(&copies::Names::of(&self.root)),
                keep: Some((&self.store, Keep::ChangedFrom(&base))),
            },
        )?;
        let mut trial = Rehearsal::new(self.stage("project"), &today, &self.store)?;
        let today_records = trial.records()?;
        let merged = {
            let mut old = Rehearsal::new(self.stage("base"), &base, &self.store)?;
            let mut new = Rehearsal::new(self.stage("work"), &work, &self.store)?;
            let rows = self.book.read(|page| page.conflicts(attempt))?;
            let answers: HashMap<String, Answer> = rows
                .into_iter()
                .filter_map(|row| Some((row.key, row.answer?)))
                .collect();
            Merge {
                store: &self.store,
                base: Version {
                    tree: &base,
                    records: &old.records()?,
                },
                project: Version {
                    tree: &today,
                    records: &today_records,
                },
                attempt: Version {
                    tree: &work,
                    records: &new.records()?,
                },
                now: trial.project(),
                answers: &answers,
            }
            .run()?
        };
        let open = self.note_conflicts(&row, &merged, now)?;
        if !open.is_empty() {
            return Ok((Fit::Open(open), row));
        }
        // The files are placed before the records, so the shape of a file that this work
        // changes is out of date by then.
        let mut figures = project.figures()?;
        with_files(&mut figures, &today, &merged.files);
        trial.sign_like(figures);
        // It is told once. What comes in from now on is judged already.
        for path in &merged.not_theirs {
            if !row.left_out.iter().any(|l| l.path == path.as_str()) {
                row.left_out.push(LeftOut {
                    path: path.to_string(),
                    why: Why::Shopping,
                });
            }
        }
        let (batches, tree) = self.rehearse(&mut row, merged, trial, &today_records)?;
        self.check_places(&today, &tree)?;
        let plan = Plan {
            files: files_changed(&today, &tree),
            batches,
        };
        let marks = Marks::of(&today, &tree);
        let seen = marks.with(&done_when);
        let before = row.conditions.clone();
        let conditions_before = before.filter(|before| *before != done_when);
        let unmet: Vec<PassCondition> = done_when
            .into_iter()
            .filter(|c| {
                !row.passed
                    .iter()
                    .any(|p| p.condition == *c && p.on == marks.on(c))
            })
            .collect();
        if unmet.is_empty() || row.prepared.as_ref() != Some(&seen) {
            self.remove_trial(attempt)?;
        }
        let names = Names::of(tree.keys());
        let steers = plan.files.iter().map(|step| &step.path);
        let steers = steers.filter(|p| steers_agents(p)).cloned().collect();
        let mut ask: BTreeMap<ProjectPath, &'static str> = BTreeMap::new();
        for step in files_changed(&today, &tree) {
            let why = match self.obeyed(&step.path, &names) {
                None if self.shows_more(&step)? => Some(SHOWS_MORE),
                why => why,
            };
            if let Some(why) = why
                && !row.agreed.contains(&(step.path.clone(), step.after))
            {
                ask.insert(step.path, why);
            }
        }
        let only = |tree: &Tree| -> Tree {
            let all = tree.iter().filter(|(p, _)| ask.contains_key(*p));
            all.map(|(p, e)| (p.clone(), e.clone())).collect()
        };
        let changes = self.diffs(&only(&today), &only(&tree))?;
        let obeyed = ask
            .iter()
            .zip(changes)
            .map(|((path, why), change)| Obeyed {
                path: path.clone(),
                why,
                change,
            })
            .collect();
        let left_out = open_questions(&row);
        row.base = Some(self.store.put_json(&today)?);
        row.work = Some(self.store.put_json(&tree)?);
        row.vetted.clone_from(&row.work);
        row.prepared = Some(seen.clone());
        self.book
            .change(|page| page.save_attempt(&self.project, &row))?;
        let fits = Fits {
            unmet,
            obeyed,
            steers,
            left_out,
            conditions_before,
            proposed: row.proposed.clone(),
            seen,
        };
        Ok((Fit::Fits { fits, plan }, row))
    }

    /// Tries the records on a copy of the project, by the core's own rules.
    fn rehearse(
        &self,
        row: &mut AttemptRow,
        merged: Merged,
        mut trial: Rehearsal,
        today: &Records,
    ) -> Result<(Vec<Batch>, Tree), CrewError> {
        // What the user decided is the user's, now and when this is done again. A
        // result still says which agent made it.
        for wish in &merged.decided {
            if !matches!(wish.target, RecordRef::Artifact(_)) && !row.decided.contains(&wish.target)
            {
                row.decided.push(wish.target.clone());
            }
        }
        let (users, own): (Vec<_>, Vec<_>) = merged
            .wishes
            .into_iter()
            .chain(merged.decided.into_iter().map(|w| comes_next(w, today)))
            .partition(|w| row.decided.contains(&w.target));
        let mut batches = Vec::new();
        // Looking at the work again must not make it other work.
        let made_at = row.attempt.ended_at.unwrap_or(row.attempt.started_at);
        let held = (&merged.files, &self.store);
        let first = edits(&own, today);
        if !first.is_empty() {
            batches.push(trial.change(first, agent(&row.attempt.agent_id), made_at, held)?);
        }
        let then = trial.records()?;
        let second = edits(&users, &then);
        if !second.is_empty() {
            batches.push(trial.change(second, ChangedBy::User, made_at, held)?);
        }
        let tree = trial.into_tree(&merged.files, &self.store)?;
        Ok((batches, tree))
    }

    /// Work must not replace a file that no agent was shown.
    ///
    /// Whatever is in the way has to be known before the first file is placed.
    fn check_places(&self, today: &Tree, work: &Tree) -> Result<(), CrewError> {
        for (path, entry) in work {
            if today.contains_key(path) || is_record_file(path.as_str()) {
                continue;
            }
            if !disk::no_link(&self.root, path.as_str())? {
                if let Some(above) = self.file_above(path, today, work) {
                    return Err(CrewError::NotNow(format!(
                        "This work adds a file called {path}, and in the project {above} is a file and not a folder. Move one of them, or send the work back."
                    )));
                }
                continue;
            }
            // On Windows and macOS this can be a file with other capitals, and that
            // is a conflict like any other.
            let name = path.folded();
            if today.keys().any(|p| p.folded() == name) {
                continue;
            }
            // openform's copy of a file of a result is named after what is in it, so an
            // agent can make the same one without having seen it.
            if copies::is_copy(path.as_str()).is_some()
                && matches!(self.there(path)?, There::File(found) if found == *entry)
            {
                continue;
            }
            let at = disk::locate(&self.root, path.as_str());
            let what = if at.is_dir() {
                // The work can put a file where a folder was, when it takes all away
                // that was in there.
                let Some(stays) = first_file(&at, path.as_str(), &|inside| {
                    inside
                        .parse()
                        .is_ok_and(|p| today.contains_key(&p) && !work.contains_key(&p))
                })?
                else {
                    continue;
                };
                format!("a folder there with {stays} in it")
            } else {
                "a file there that agents are not shown".into()
            };
            return Err(CrewError::NotNow(format!(
                "This work adds a file called {path}, and the project has {what}. Move one of them, or send the work back."
            )));
        }
        Ok(())
    }

    /// The file that is where a folder has to be, unless the work takes it away.
    fn file_above<'a>(&self, path: &'a ProjectPath, today: &Tree, work: &Tree) -> Option<&'a str> {
        let above = path.as_str().match_indices('/');
        let mut above = above.map(|(n, _)| &path.as_str()[..n]);
        above.find(|name| {
            let goes = |p: ProjectPath| today.contains_key(&p) && !work.contains_key(&p);
            let at = disk::locate(&self.root, name);
            at.exists() && !at.is_dir() && !name.parse().is_ok_and(goes)
        })
    }

    // Conflicts --------------------------------------------------------------

    /// Writes down new conflicts, closes those that are gone, and gives the ones
    /// that wait for the user.
    fn note_conflicts(
        &self,
        row: &AttemptRow,
        merged: &Merged,
        now: jiff::Timestamp,
    ) -> Result<Vec<MergeConflict>, CrewError> {
        self.book.change(|page| {
            let known = page.conflicts(&row.attempt.id)?;
            let mut waiting = Vec::new();
            for clash in &merged.open {
                let old = known.iter().find(|k| {
                    k.key == clash.key && k.answer.is_none() && k.conflict.resolved.is_none()
                });
                if let Some(old) = old {
                    waiting.push(old.conflict.clone());
                    continue;
                }
                let conflict = conflict(&row.attempt.id, clash);
                let new = ConflictRow {
                    conflict: conflict.clone(),
                    key: clash.key.clone(),
                    answer: None,
                };
                page.save_conflict(&new)?;
                let body = Body::MergeConflicted(conflict.clone());
                self.say(page, self.about(&row.attempt), body, now)?;
                waiting.push(conflict);
            }
            // The project changed again, and this question no longer comes up.
            for old in known {
                if old.conflict.resolved.is_none() && !merged.open.iter().any(|c| c.key == old.key)
                {
                    self.close_conflict(page, row, old, by_itself(Kept::Neither), now)?;
                }
            }
            Ok(waiting)
        })
    }

    fn close_conflict(
        &self,
        page: &crate::book::Page,
        row: &AttemptRow,
        mut old: ConflictRow,
        resolution: Resolution,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        old.conflict.resolved = Some(resolution.clone());
        page.save_conflict(&old)?;
        let body = Body::MergeResolved(MergeResolved {
            conflict_id: old.conflict.id,
            resolution,
        });
        self.say(page, self.about(&row.attempt), body, now)
    }

    /// The conflicts of an attempt that still wait for the user.
    pub fn conflicts(&self, attempt: &AttemptId) -> Result<Vec<MergeConflict>, CrewError> {
        let rows = self.book.read(|page| page.conflicts(attempt))?;
        Ok(rows
            .into_iter()
            .map(|row| row.conflict)
            .filter(|c| c.resolved.is_none())
            .collect())
    }

    /// Takes the user's decision about one conflict. Nobody else may decide it.
    pub fn resolve(
        &self,
        project: &mut ProjectStore,
        conflict: &ConflictId,
        answer: Answer,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("decide which of two changes stays"));
        }
        self.book.change(|page| {
            let mut row = page.conflict(conflict)?;
            let attempt = page.attempt(&row.conflict.attempt_id)?;
            if row.conflict.resolved.is_some() || attempt.attempt.state != AttemptState::Submitted {
                return Err(CrewError::NotNow(
                    "This conflict is settled already.".into(),
                ));
            }
            let sides = [&row.conflict.project, &row.conflict.attempt];
            if !fits(&answer, &row.conflict.at, &sides) {
                return Err(CrewError::NotNow(
                    "This answer does not fit the conflict.".into(),
                ));
            }
            let kept = match answer {
                Answer::Project => Kept::Project,
                Answer::Attempt => Kept::Attempt,
                _ => Kept::Neither,
            };
            row.answer = Some(answer);
            let resolution = Resolution {
                kept,
                by: ChangedBy::User,
            };
            self.close_conflict(page, &attempt, row, resolution, now)
        })?;
        self.deliver(project)
    }

    // Checks -----------------------------------------------------------------

    /// A folder that holds exactly what the project will, and nothing else. Run the
    /// command of this condition there. Each has one of its own, and it is new each
    /// time, so that what one command changes or makes is not there for another.
    ///
    /// A reviewer is an agent too, so it gets no file that looks like a secret. It
    /// has to be told which are missing.
    pub fn to_check(
        &self,
        attempt: &AttemptId,
        condition: &PassCondition,
        seen: &str,
    ) -> Result<ToCheck, CrewError> {
        let _files = self.hold_files();
        let row = self.prepared_as(attempt, seen)?;
        let folder = self.check_folder(attempt, condition);
        let mut tree = self.tree(row.work.as_ref())?;
        let mut left_out = Vec::new();
        if matches!(condition.checked_by, Checker::Reviewer) {
            let allowed = self.allowed(&row)?;
            let all: Vec<(ProjectPath, Entry)> = tree
                .iter()
                .filter(|(p, _)| !is_record_file(p.as_str()) && !allowed.contains(*p))
                .map(|(p, e)| (p.clone(), e.clone()))
                .collect();
            for (path, _) in self
                .secrets_in(&all, &self.names_in(&[&tree])?, &allowed)?
                .into_keys()
            {
                tree.remove(path);
                left_out.push(path.clone());
            }
        }
        self.lay_out(&folder, &tree)?;
        Ok(ToCheck { folder, left_out })
    }

    fn check_folder(&self, attempt: &AttemptId, condition: &PassCondition) -> PathBuf {
        let name = disk::hash(serde_json::json!(condition).to_string().as_bytes());
        self.trial_folder(attempt).join(&name[..16])
    }

    /// Notes how a check came out, for the work as it was last prepared. `seen` is
    /// the fingerprint that [`Fits`] had for what was checked.
    ///
    /// The result of a command holds until anything in the project changes. What a
    /// person or a reviewer said holds until the work itself changes.
    #[allow(clippy::too_many_arguments)]
    pub fn checked(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        condition: &PassCondition,
        seen: &str,
        passed: bool,
        by: &ChangedBy,
        evidence: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let row = self.prepared_as(attempt, seen)?;
        self.note(project.read(&[])?.notices);
        let task = self.task(project, &row.attempt.task_id)?;
        if !task.done_when.contains(condition) {
            return Err(CrewError::Unknown("condition"));
        }
        let base = self.tree(row.base.as_ref())?;
        let work = self.tree(row.work.as_ref())?;
        self.book.change(|page| {
            let may = match (&condition.checked_by, by) {
                (Checker::Command { .. }, ChangedBy::Openform)
                | (Checker::User | Checker::Reviewer, ChangedBy::User) => true,
                // Never whoever did the work, now or in an attempt that this one
                // goes on from, nor a helper of theirs.
                (Checker::Reviewer, ChangedBy::Agent { agent_id }) => {
                    !page.attempts(&self.project)?.iter().any(|r| {
                        r.attempt.task_id == row.attempt.task_id && r.attempt.agent_id == *agent_id
                    })
                }
                _ => false,
            };
            if !may {
                return Err(CrewError::NotForAgents("pass its own work"));
            }
            let mut row = page.attempt(attempt)?;
            row.results.retain(|r| r.text != condition.text);
            row.results.push(CheckResult {
                text: condition.text.clone(),
                passed,
                evidence: evidence.into(),
            });
            row.passed.retain(|p| p.condition != *condition);
            if passed {
                row.passed.push(Passed {
                    condition: condition.clone(),
                    on: Marks::of(&base, &work).on(condition),
                });
            }
            page.save_attempt(&self.project, &row)?;
            let (command, version) = match &condition.checked_by {
                Checker::Command { program, arguments } => (
                    Some(format!("{program} {}", arguments.join(" ")).trim().into()),
                    Some(Marks::of(&base, &work).on(condition)),
                ),
                Checker::Reviewer | Checker::User => (None, None),
            };
            let body = Body::TestRecorded(TestRecorded {
                name: condition.text.clone(),
                passed,
                evidence: evidence.into(),
                tested: vec![],
                command,
                version,
            });
            self.say(page, self.about(&row.attempt), body, now)
        })?;
        self.deliver(project)
    }

    fn prepared_as(&self, attempt: &AttemptId, seen: &str) -> Result<AttemptRow, CrewError> {
        let row = self.submitted(attempt)?;
        if row.prepared.as_deref() == Some(seen) {
            Ok(row)
        } else {
            Err(CrewError::OutOfDate)
        }
    }

    /// Notes that the user agrees to a change to something that another program
    /// obeys. It counts for exactly what they saw.
    pub fn agree(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        path: &ProjectPath,
        seen: &str,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("agree to what other programs obey"));
        }
        let row = self.prepared_as(attempt, seen)?;
        let entry = self.tree(row.work.as_ref())?.remove(path);
        self.book.change(|page| {
            let mut row = page.attempt(attempt)?;
            row.agreed.retain(|(p, _)| p != path);
            row.agreed.push((path.clone(), entry));
            page.save_attempt(&self.project, &row)?;
            let body = Body::TestRecorded(TestRecorded {
                name: format!("You agree to the change to {path}"),
                passed: true,
                evidence: String::new(),
                tested: vec![],
                command: None,
                version: None,
            });
            self.say(page, self.about(&row.attempt), body, now)
        })?;
        self.deliver(project)
    }

    /// Notes that the user agrees to what has to be so now, where that was changed while
    /// an agent worked. It counts for exactly what they saw.
    pub fn agree_to_conditions(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        seen: &str,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("change how its work is judged"));
        }
        // It also finds out whether anything has changed since they saw it.
        let (Fit::Fits { fits, .. }, row) = self.fit(project, attempt, now)? else {
            return Err(CrewError::OutOfDate);
        };
        if fits.seen != seen {
            return Err(CrewError::OutOfDate);
        }
        let conditions = self.task(project, &row.attempt.task_id)?.done_when;
        self.book.change(|page| {
            let mut row = page.attempt(attempt)?;
            row.conditions = Some(conditions);
            page.save_attempt(&self.project, &row)
        })
    }

    /// Takes the user's decision about something that is in the copy and was not
    /// taken. The program of the agent must have ended.
    pub fn decide(
        &self,
        attempt: &AttemptId,
        path: &str,
        wanted: Wanted,
        by: &ChangedBy,
    ) -> Result<(), CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents(
                "decide what is taken from its copy",
            ));
        }
        let _files = self.hold_files();
        let mut row = self.submitted(attempt)?;
        let Some(left) = row.left_out.iter().find(|l| l.path == path) else {
            return Err(CrewError::Unknown("file"));
        };
        match wanted {
            Wanted::Leave => row.unwanted.push(path.into()),
            Wanted::Take => {
                let copy = self.copy_folder(attempt);
                let place = path.trim_end_matches('/');
                let can =
                    left.why.can_be_taken() && disk::no_link(&copy, place).unwrap_or_default();
                let no = |why: Why| {
                    CrewError::NotNow(format!(
                        "openform cannot take {path}. {} Copy what you need of it by hand.",
                        why.in_words()
                    ))
                };
                if !can {
                    return Err(no(left.why));
                }
                let mut work = self.tree(row.work.as_ref())?;
                let mut more = vec![];
                let taken = if place == path {
                    let name = path.parse().map_err(|_| no(Why::BadName))?;
                    Tree::from([(name, self.store.take(&disk::locate(&copy, path))?)])
                } else {
                    let how = Look {
                        rules: &self.rules(&row)?,
                        allowed: &self.allowed(&row)?,
                        known: None,
                        names: None,
                        keep: Some((&self.store, Keep::All)),
                    };
                    let (taken, left) = look_in(&copy, place, &how)?;
                    more = left;
                    taken
                };
                for (name, entry) in taken {
                    // What is there already came by the ordinary way.
                    if work.contains_key(&name) || is_record_file(name.as_str()) {
                        continue;
                    }
                    if name.is_a_records() {
                        more.push(LeftOut {
                            path: name.to_string(),
                            why: Why::OnlyOpenform,
                        });
                        continue;
                    }
                    row.made.push(name.clone());
                    work.insert(name, entry);
                }
                row.left_out.extend(more);
                row.work = Some(self.store.put_json(&work)?);
                row.vetted.clone_from(&row.work);
                // Nobody has seen the work with this in it.
                row.prepared = None;
                row.left_out.retain(|l| l.path != path);
            }
        }
        self.book
            .change(|page| page.save_attempt(&self.project, &row))
    }

    // Into the project -------------------------------------------------------

    /// Puts finished work into the project, if nothing clashes and every condition
    /// is met. It changes files only, and none of the user's git.
    pub fn merge(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<Outcome, CrewError> {
        for _ in 0..TRIES {
            let (fit, mut row) = self.fit(project, attempt, now)?;
            let plan = match fit {
                Fit::Fits { fits, plan } if fits.settled() && fits.proposed.is_empty() => plan,
                fit => {
                    self.deliver(project)?;
                    return Ok(Outcome::NotYet(Self::prepared(fit)));
                }
            };
            self.plan(&mut row, &plan)?;
            if self.finish_merge(project, row, now)? {
                self.deliver(project)?;
                return Ok(Outcome::Merged);
            }
        }
        Err(CrewError::KeepsChanging("The project".into()))
    }

    /// This is the moment a merge happens. Before it, a crash leaves the project as
    /// it was. After it, the next start goes on.
    fn plan(&self, row: &mut AttemptRow, plan: &Plan) -> Result<(), CrewError> {
        row.plan = Some(self.store.put_json(plan)?);
        self.book
            .change(|page| page.save_attempt(&self.project, row))
    }

    /// Stops a merge between its plan and its first change.
    #[cfg(test)]
    pub(crate) fn planned(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        now: jiff::Timestamp,
    ) -> Result<AttemptRow, CrewError> {
        match self.fit(project, attempt, now)? {
            (Fit::Fits { plan, .. }, mut row) => {
                self.plan(&mut row, &plan)?;
                Ok(row)
            }
            (Fit::Open(_), _) => Err(CrewError::NotNow("It clashes.".into())),
        }
    }

    /// Carries out the plan, from wherever it stopped. False when the user changed
    /// something in the meantime. That was left alone, and has to be compared again.
    pub(crate) fn finish_merge(
        &self,
        project: &mut ProjectStore,
        mut row: AttemptRow,
        now: jiff::Timestamp,
    ) -> Result<bool, CrewError> {
        let _files = self.hold_files();
        let id = row.attempt.id.clone();
        let plan: Plan = self
            .store
            .read_json(row.plan.as_ref().ok_or(CrewError::Unknown("plan"))?)?;
        let late = self.put_files(&plan.files)?;
        let mut outside = Vec::new();
        let mut records_late = false;
        for batch in &plan.batches {
            records_late |= !self.put_records(project, batch, &mut outside)?;
        }
        if !outside.is_empty() {
            let during = project.during();
            self.book.change(|page| {
                let body = Body::ProjectChanged(ProjectChanged {
                    by: ChangedBy::Outside,
                    changes: outside,
                    during,
                });
                let mut about = self.about_run(&row.attempt.run_id);
                about.run_id = None;
                self.say(page, about, body, now)
            })?;
        }
        if !late.is_empty() || records_late {
            self.look_back(project, &mut row)?;
            // What is in place now is what both sides start from next time.
            let mut base = self.tree(row.base.as_ref())?;
            let work = self.tree(row.work.as_ref())?;
            for path in base
                .keys()
                .chain(work.keys())
                .cloned()
                .collect::<BTreeSet<_>>()
            {
                let left = if is_record_file(path.as_str()) {
                    records_late
                } else {
                    late.contains(&path)
                };
                match work.get(&path) {
                    _ if left => {}
                    Some(entry) => {
                        base.insert(path, entry.clone());
                    }
                    None => {
                        base.remove(&path);
                    }
                }
            }
            row.base = Some(self.store.put_json(&base)?);
            self.book
                .change(|page| page.save_attempt(&self.project, &row))?;
            return Ok(false);
        }
        let changes: Vec<RecordChange> = plan.changes().collect();
        let files = self.diffs(
            &self.tree(row.base.as_ref())?,
            &self.tree(row.work.as_ref())?,
        )?;
        let (others, trouble) = self.no_longer_theirs(project, &row)?;
        let steers: Vec<ProjectPath> = files.iter().filter_map(|f| f.path.parse().ok()).collect();
        let steers = steers.into_iter().filter(steers_agents);
        row.attempt.state = AttemptState::Merged;
        row.plan = None;
        row.placed = None;
        row.has_copy = false;
        row.base = None;
        row.work = None;
        row.vetted = None;
        self.book.change(|page| {
            page.save_attempt(&self.project, &row)?;
            for other in &others {
                page.save_attempt(&self.project, other)?;
            }
            for (about, message) in trouble {
                let problem = Problem {
                    kind: ProblemKind::Other,
                    message,
                };
                let body = Body::ProblemReported(ProblemReported {
                    problem,
                    retrying: false,
                });
                self.say(page, about, body, now)?;
            }
            let at = &row.attempt;
            if !changes.is_empty() {
                let body = Body::ProjectChanged(ProjectChanged {
                    by: agent(&at.agent_id),
                    changes: changes.clone(), during: vec![] });
                self.say(page, self.about(at), body, now)?;
            }
            let body = Body::MergeFinished(MergeFinished { files, changes });
            self.say(page, self.about(at), body, now)?;
            for path in steers {
                let body = Body::ProblemReported(ProblemReported {
                    problem: Problem {
                        kind: ProblemKind::Other,
                        message: format!(
                            "This work changed {path}. Agents that start from now on follow what it says, so please read it."
                        ),
                    },
                    retrying: false,
                });
                self.say(page, self.about_run(&at.run_id), body, now)?;
            }
            self.set_task(
                page,
                &at.run_id,
                &at.task_id,
                (TaskState::Accepted, None),
                now,
            )
        })?;
        // The work is in the project. If this fails, the next start tidies up.
        if self.remove_copy(&id).is_ok() {
            let _ = self.tidy();
        }
        Ok(true)
    }

    /// A merge of other work may have been stopped after it had put something in place.
    /// What this work made too is a part of it from now on, so putting the other work
    /// back must leave it. Of the same task, that is everything.
    ///
    /// The files of this work are in place by now, so nothing that is wrong with
    /// another may end the merge. That is told instead.
    fn no_longer_theirs(
        &self,
        project: &mut ProjectStore,
        merged: &AttemptRow,
    ) -> Result<(Vec<AttemptRow>, Vec<Trouble>), CrewError> {
        let (mut changed, mut trouble) = (Vec::new(), Vec::new());
        for mut row in self.attempts()? {
            if row.attempt.id == merged.attempt.id || (row.plan.is_none() && row.placed.is_none()) {
                continue;
            }
            // Work on something else goes on as planned.
            if row.attempt.task_id != merged.attempt.task_id
                && self.touches(&row, merged).is_ok_and(|touches| !touches)
            {
                continue;
            }
            let mut narrow = || {
                let known = self.look_back(project, &mut row);
                // One that cannot be read offers nothing to put back.
                let mut placed = self.placed_by(&row).unwrap_or_default();
                if row.attempt.task_id == merged.attempt.task_id {
                    placed = Placed::default();
                }
                placed.files.retain(|f| !merged.made.contains(&f.path));
                placed
                    .records
                    .retain(|r| !merged.made_records.contains(&r.target));
                row.placed = if placed == Placed::default() {
                    None
                } else {
                    Some(self.store.put_json(&placed)?)
                };
                known
            };
            if let Err(e) = narrow() {
                let message = format!(
                    "openform cannot tell how much of \"{}\" is in your project already. {e}",
                    row.title
                );
                trouble.push((self.about(&row.attempt), message));
            }
            changed.push(row);
        }
        Ok((changed, trouble))
    }

    /// Whether what a stopped merge has put in place, or would, is also in this work.
    fn touches(&self, stopped: &AttemptRow, merged: &AttemptRow) -> Result<bool, CrewError> {
        let placed = self.placed_by(stopped)?;
        let plan: Option<Plan> = match &stopped.plan {
            Some(sha) => Some(self.store.read_json(sha)?),
            None => None,
        };
        let planned = plan.iter().flat_map(|p| &p.files);
        let mut files = placed.files.iter().chain(planned).map(|f| &f.path);
        let edits = plan.iter().flat_map(|p| &p.batches).flat_map(|b| &b.edits);
        let mut records = placed
            .records
            .iter()
            .map(|r| r.target.clone())
            .chain(edits.map(|e| e.target()));
        Ok(files.any(|f| merged.made.contains(f))
            || records.any(|r| merged.made_records.contains(&r)))
    }

    /// Puts files in place, each in one step. Gives those that hold neither what
    /// was planned for nor what was planned, because the user has saved them since.
    fn put_files(&self, steps: &[FileStep]) -> Result<BTreeSet<ProjectPath>, CrewError> {
        let root = &self.root;
        let staged = disk::locate(root, ".openform/merge");
        disk::no_link(root, ".openform/merge")?;
        disk::remove_folder(&staged).at(&staged)?;
        disk::make_folder(&staged).at(&staged)?;
        let now = |step: &FileStep| self.there(&step.path);
        let is = |found: &There, wanted: &Option<Entry>| match (found, wanted) {
            (There::Nothing, None) => true,
            (There::File(found), Some(wanted)) => found == wanted,
            _ => false,
        };
        // Everything is on the user's own disk before anything is replaced.
        for (n, step) in steps.iter().enumerate() {
            if let Some(after) = &step.after
                && !is(&now(step)?, &step.after)
            {
                self.store.give(after, &staged.join(n.to_string()), true)?;
            }
        }
        let mut late = BTreeSet::new();
        let mut folders = BTreeSet::new();
        // Removals come first, because a new file can need the place of an old one.
        for step in steps.iter().filter(|s| s.after.is_none()) {
            let found = now(step)?;
            if matches!(found, There::Nothing | There::NoFolder) {
                continue;
            }
            if !is(&found, &step.before) {
                late.insert(step.path.clone());
                continue;
            }
            let at = disk::locate(root, step.path.as_str());
            disk::remove(&at).at(&at)?;
            // A folder with nothing left in it goes as well, as with git.
            for above in at.ancestors().skip(1).take_while(|a| *a != root) {
                if fs::remove_dir(above).is_err() {
                    folders.insert(above.to_owned());
                    break;
                }
            }
        }
        for (n, step) in steps.iter().enumerate() {
            if step.after.is_none() {
                continue;
            }
            let found = now(step)?;
            if is(&found, &step.after) {
                continue;
            }
            if !is(&found, &step.before) {
                late.insert(step.path.clone());
                continue;
            }
            let at = disk::locate(root, step.path.as_str());
            if let Some(parent) = at.parent() {
                disk::make_folder(parent).at(parent)?;
                folders.insert(parent.to_owned());
            }
            disk::replace(&staged.join(n.to_string()), &at).at(&at)?;
        }
        for folder in folders.iter().filter(|f| f.is_dir()) {
            disk::flush_folder(folder).at(folder)?;
        }
        disk::remove_folder(&staged).at(&staged)?;
        Ok(late)
    }

    /// What is at a place now. A link anywhere on the way counts as something else.
    fn there(&self, path: &ProjectPath) -> Result<There, CrewError> {
        match disk::no_link(&self.root, path.as_str()) {
            Ok(false) => {
                let mut above = path
                    .as_str()
                    .match_indices('/')
                    .map(|(n, _)| disk::locate(&self.root, &path.as_str()[..n]));
                Ok(if above.any(|at| at.exists() && !at.is_dir()) {
                    There::NoFolder
                } else {
                    There::Nothing
                })
            }
            Err(CrewError::Link(_)) => Ok(There::Other),
            Err(e) => Err(e),
            Ok(true) => {
                let at = disk::locate(&self.root, path.as_str());
                if at.is_file() {
                    fingerprint(&at).map(There::File)
                } else {
                    Ok(There::Other)
                }
            }
        }
    }

    // What a stopped merge left ----------------------------------------------

    fn placed_by(&self, row: &AttemptRow) -> Result<Placed, CrewError> {
        match &row.placed {
            Some(sha) => self.store.read_json(sha),
            None => Ok(Placed::default()),
        }
    }

    /// Which of these contents an older version of some result names. One that cannot be
    /// read may name them all.
    fn in_older_versions(&self, paths: Vec<ProjectPath>) -> Result<Vec<ProjectPath>, CrewError> {
        let sha256 = |path: &ProjectPath| {
            let name = path.as_str().strip_prefix("artifacts/files/")?;
            Some(name.to_owned())
        };
        let mut open = paths;
        open.retain(|path| sha256(path).is_some());
        let mut found: Vec<ProjectPath> = Vec::new();
        let mut folders = vec![disk::locate(&self.root, "artifacts/older")];
        while let Some(folder) = folders.pop().filter(|_| !open.is_empty()) {
            let entries = match fs::read_dir(&folder) {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                entries => entries.at(&folder)?,
            };
            for entry in entries {
                let entry = entry.at(&folder)?;
                if entry.file_type().at(&folder)?.is_dir() {
                    folders.push(entry.path());
                    continue;
                }
                let text = fs::read_to_string(entry.path());
                let (named, rest) = open.into_iter().partition(|path| {
                    let sha256 = sha256(path).unwrap_or_default();
                    text.as_ref().map_or(true, |text| text.contains(&sha256))
                });
                found.extend(named);
                open = rest;
            }
        }
        Ok(found)
    }

    /// Lets go of a plan, and writes down what of it is in the project already. Hold
    /// the files.
    fn look_back(&self, project: &mut ProjectStore, row: &mut AttemptRow) -> Result<(), CrewError> {
        let Some(sha) = &row.plan else { return Ok(()) };
        let plan: Plan = match self.store.read_json(sha) {
            Ok(plan) => plan,
            // The work must not be stuck because of it.
            Err(e) => {
                row.plan = None;
                let message = format!(
                    "openform cannot tell how much of this work is in your project already. {e}"
                );
                return self.book.change(|page| {
                    page.save_attempt(&self.project, row)?;
                    let body = Body::ProblemReported(ProblemReported {
                        problem: Problem {
                            kind: ProblemKind::Other,
                            message,
                        },
                        retrying: false,
                    });
                    self.say(page, self.about(&row.attempt), body, row.attempt.started_at)
                });
            }
        };
        let mut placed = self.placed_by(row)?;
        for step in plan.files {
            let there = self.there(&step.path)?;
            let is_there = match &step.after {
                Some(after) => there == There::File(after.clone()),
                None => matches!(there, There::Nothing | There::NoFolder),
            };
            if !is_there {
                continue;
            }
            match placed.files.iter_mut().find(|f| f.path == step.path) {
                // The first one knows what the user had.
                Some(first) => first.after = step.after,
                None => placed.files.push(step),
            }
        }
        // The agent's work, although it is not all there. The next plan leaves it out.
        let mut done: Vec<RecordChange> = Vec::new();
        let edits = || {
            let all = plan.batches.iter();
            all.flat_map(|b| b.edits.iter().zip(&b.after))
        };
        if edits().next().is_some() {
            let targets: Vec<RecordRef> = edits().map(|(e, _)| e.target()).collect();
            let read = project.read(&targets)?;
            self.note(read.notices);
            let now: HashMap<RecordRef, Revision> = read
                .records
                .into_iter()
                .map(|r| (r.record.reference(), r.revision))
                .collect();
            let made: Vec<_> = edits()
                .filter(|(edit, after)| now.get(&edit.target()) == after.as_ref())
                .collect();
            if !made.is_empty() {
                let base = self.tree(row.base.as_ref())?;
                let mut base = Rehearsal::new(self.stage("base"), &base, &self.store)?;
                let base = base.records()?;
                for (edit, after) in made {
                    let target = edit.target();
                    let change = RecordChange {
                        target: target.clone(),
                        revision: after.clone(),
                    };
                    let known = |r: &PlacedRecord| r.target == target && r.after == *after;
                    if !placed.records.iter().any(known) {
                        done.push(change);
                    }
                    match placed.records.iter_mut().find(|r| r.target == target) {
                        Some(first) => first.after.clone_from(after),
                        None => placed.records.push(PlacedRecord {
                            before: base.get(&target).map(|r| Box::new(r.record.clone())),
                            after: after.clone(),
                            target,
                        }),
                    }
                }
            }
        }
        row.plan = None;
        row.placed = if placed == Placed::default() {
            None
        } else {
            Some(self.store.put_json(&placed)?)
        };
        self.book.change(|page| {
            page.save_attempt(&self.project, row)?;
            if !done.is_empty() {
                let body = Body::ProjectChanged(ProjectChanged {
                    by: agent(&row.attempt.agent_id),
                    changes: done,
                    during: vec![],
                });
                let now = jiff::Timestamp::now();
                self.say(page, self.about(&row.attempt), body, now)?;
            }
            Ok(())
        })
    }

    /// What of this attempt is in the project although it was not merged, because the
    /// merge was stopped in the middle. [`Crew::put_back`] takes it out again.
    pub fn placed(&self, attempt: &AttemptId) -> Result<Vec<String>, CrewError> {
        let placed = self.placed_by(&self.attempt(attempt)?)?;
        let files = placed.files.iter().map(|f| f.path.to_string());
        let records = placed.records.iter().map(|r| record_name(&r.target));
        Ok(files.chain(records).collect())
    }

    /// Makes the project what it was before a merge that was stopped and then turned
    /// down. Only the user may ask for this. What they have changed since stays, and
    /// is given back by name.
    pub fn put_back(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        by: &ChangedBy,
        now: jiff::Timestamp,
    ) -> Result<Vec<String>, CrewError> {
        if *by != ChangedBy::User {
            return Err(CrewError::NotForAgents("undo a part of a merge"));
        }
        let mut stays = Vec::new();
        let mut row = self.attempt(attempt)?;
        {
            let _files = self.hold_files();
            if row.attempt.state == AttemptState::Submitted {
                return Err(CrewError::NotNow(
                    "This work can still be merged. Send it back first.".into(),
                ));
            }
            let placed = self.placed_by(&row)?;
            let targets: Vec<RecordRef> = placed.records.iter().map(|r| r.target.clone()).collect();
            let read = project.read(&targets)?;
            self.note(read.notices);
            let mut edits = Vec::new();
            for old in placed.records {
                let found = read
                    .records
                    .iter()
                    .find(|r| r.record.reference() == old.target);
                if found.map(|n| &n.record) == old.before.as_deref() {
                    continue;
                }
                let now = found.map(|n| n.revision.clone());
                if now != old.after {
                    stays.push(record_name(&old.target));
                    continue;
                }
                let is_there = found.map(|n| &n.record);
                match (old.before, now) {
                    (Some(record), based_on) => {
                        let record = Box::new(as_it_was(*record, is_there));
                        edits.push(Edit::Write { record, based_on });
                    }
                    (None, Some(based_on)) => edits.push(Edit::Remove {
                        target: old.target,
                        based_on,
                    }),
                    (None, None) => {}
                }
            }
            if !edits.is_empty() {
                let done = project.change(&edits, by)?;
                self.note(done.notices);
                self.book.change(|page| {
                    let body = Body::ProjectChanged(ProjectChanged {
                        by: by.clone(),
                        changes: done.changes,
                        during: vec![],
                    });
                    let about = self.about_run(&row.attempt.run_id);
                    self.say(page, about, body, now)
                })?;
            }
            // A result that is still there needs the contents of all its versions.
            let results = &project.project().artifacts;
            let files = results.iter().flat_map(|a| &a.latest.files);
            let mut used: BTreeSet<_> = files.filter_map(|f| contents_of(&f.sha256)).collect();
            let contents = placed.files.iter().map(|f| f.path.clone());
            used.extend(self.in_older_versions(contents.collect())?);
            let steps: Vec<FileStep> = placed
                .files
                .into_iter()
                .filter(|f| !used.contains(&f.path))
                .map(|f| FileStep {
                    path: f.path,
                    before: f.after,
                    after: f.before,
                })
                .collect();
            stays.extend(self.put_files(&steps)?.iter().map(ToString::to_string));
            row.placed = None;
            self.book
                .change(|page| page.save_attempt(&self.project, &row))?;
        }
        self.deliver(project)?;
        Ok(stays)
    }

    /// Makes one batch of edits, unless they are made. False when a record is at
    /// neither revision. Then none of them is made.
    fn put_records(
        &self,
        project: &mut ProjectStore,
        batch: &Batch,
        outside: &mut Vec<RecordChange>,
    ) -> Result<bool, CrewError> {
        let targets: Vec<RecordRef> = batch.edits.iter().map(|e| e.target()).collect();
        let read = project.read(&targets)?;
        self.note(read.notices);
        let now = |target: &RecordRef| -> Option<Revision> {
            let found = read
                .records
                .iter()
                .find(|r| r.record.reference() == *target);
            found.map(|r| r.revision.clone())
        };
        let all = |wanted: &dyn Fn(usize) -> Option<Revision>| {
            targets.iter().enumerate().all(|(n, t)| now(t) == wanted(n))
        };
        if all(&|n| batch.after[n].clone()) {
            return Ok(true);
        }
        if !all(&|n| batch.edits[n].based_on().cloned()) {
            return Ok(false);
        }
        disk::step();
        let made_at = batch.made_at.unwrap_or_else(jiff::Timestamp::now);
        match project.change_at(&batch.edits, &batch.by, made_at) {
            Ok(done) => {
                self.note(done.notices);
                outside.extend(done.outside);
                #[cfg(test)]
                disk::fault::full().at("the notes")?;
                Ok(true)
            }
            // Saved by the user since it was read just now.
            Err(ProjectError::Conflict(_)) => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    // Other ends -------------------------------------------------------------

    /// Turns finished work down. With `again`, the next attempt goes on from it.
    ///
    /// When a merge of it was stopped in the middle, a part of it is in the project
    /// already. Then this gives back which, and the user is told.
    pub fn send_back(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        why: &str,
        again: bool,
        now: jiff::Timestamp,
    ) -> Result<Vec<String>, CrewError> {
        {
            let _files = self.hold_files();
            let mut row = self.submitted(attempt)?;
            self.look_back(project, &mut row)?;
            self.remove_trial(attempt)?;
        }
        let placed = self.placed(attempt)?;
        self.book.change(|page| {
            let mut row = page.attempt(attempt)?;
            row.attempt.state = AttemptState::Rejected;
            row.carry_on = again;
            row.ended_because = Some(why.into());
            page.save_attempt(&self.project, &row)?;
            for old in page.conflicts(attempt)? {
                if old.conflict.resolved.is_none() {
                    self.close_conflict(page, &row, old, by_itself(Kept::Project), now)?;
                }
            }
            self.say_ended(page, &row, Some(why.into()), now)?;
            if !placed.is_empty() {
                let problem = Problem {
                    kind: ProblemKind::Other,
                    message: format!(
                        "This work was turned down after its merge had been stopped in the middle. This much of it is in your project: {}. You can have it put back.",
                        placed.join(", ")
                    ),
                };
                let retrying = false;
                let body = Body::ProblemReported(ProblemReported { problem, retrying });
                self.say(page, self.about(&row.attempt), body, now)?;
            }
            let at = &row.attempt;
            let state = if again {
                TaskState::Queued
            } else {
                TaskState::Failed
            };
            self.set_task(
                page,
                &at.run_id,
                &at.task_id,
                (state, Some(why.into())),
                now,
            )
        })?;
        self.deliver(project)?;
        Ok(placed)
    }

    /// What an attempt changed, for the user to read.
    pub fn changes(&self, attempt: &AttemptId) -> Result<Vec<FileChange>, CrewError> {
        let row = self.attempt(attempt)?;
        self.diffs(
            &self.tree(row.base.as_ref())?,
            &self.tree(row.work.as_ref())?,
        )
    }

    /// The contents of a file that a conflict names.
    pub fn contents(&self, sha256: &str) -> Result<Vec<u8>, CrewError> {
        if sha256.len() != 64 || !sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(CrewError::Unknown("file"));
        }
        let entry = Entry {
            sha256: sha256.into(),
            bytes: 0,
            program: false,
        };
        self.store.read(&entry)
    }

    /// Removes the copy of an attempt that is over, and keeps its work. The next
    /// attempt can still go on from it.
    pub fn free_space(&self, attempt: &AttemptId) -> Result<(), CrewError> {
        self.let_copy_go(attempt, false)
    }

    /// Throws the work of an attempt away. Only the user may ask for this. What a
    /// stopped merge left in the project stays there.
    pub fn discard(&self, attempt: &AttemptId) -> Result<(), CrewError> {
        self.let_copy_go(attempt, true)
    }

    fn let_copy_go(&self, attempt: &AttemptId, work_too: bool) -> Result<(), CrewError> {
        let _files = self.hold_files();
        self.book.change(|page| {
            let mut row = page.attempt(attempt)?;
            if matches!(
                row.attempt.state,
                AttemptState::Running | AttemptState::Submitted
            ) {
                return Err(CrewError::NotNow("This attempt is not over yet.".into()));
            }
            let kept = open_questions(&row).is_empty();
            if !work_too && row.has_copy && (row.work.is_none() || !kept) {
                return Err(CrewError::NotNow(
                    "Some of its files are only in the copy. Look at them first, or discard it all."
                        .into(),
                ));
            }
            row.has_copy = false;
            if work_too {
                row.work = None;
                row.base = None;
                row.vetted = None;
                row.carry_on = false;
                row.plan = None;
                row.placed = None;
                row.withheld.clear();
            }
            page.save_attempt(&self.project, &row)
        })?;
        self.remove_copy(attempt)?;
        self.tidy()
    }

    /// The changed files, with a diff where it is text and short enough.
    pub(crate) fn diffs(&self, old: &Tree, new: &Tree) -> Result<Vec<FileChange>, CrewError> {
        let paths: BTreeSet<&ProjectPath> = old.keys().chain(new.keys()).collect();
        let mut room = LONGEST_DIFFS;
        let mut found = Vec::new();
        for path in paths {
            let (was, is) = (old.get(path), new.get(path));
            if was == is {
                continue;
            }
            let text = |entry: Option<&Entry>| -> Result<Option<String>, CrewError> {
                match entry {
                    None => Ok(Some(String::new())),
                    Some(e) if e.bytes > 1 << 20 => Ok(None),
                    Some(e) => Ok(String::from_utf8(self.store.read(e)?)
                        .ok()
                        .filter(|t| !t.contains('\0'))),
                }
            };
            let diff = match (text(was)?, text(is)?) {
                (Some(a), Some(b)) => Some(
                    similar::TextDiff::from_lines(&a, &b)
                        .unified_diff()
                        .context_radius(3)
                        .to_string(),
                ),
                _ => None,
            };
            let short = diff
                .as_ref()
                .is_some_and(|d| d.len() <= LONGEST_DIFF && d.len() <= room);
            if short {
                room -= diff.as_ref().map_or(0, String::len);
            }
            let long = diff.as_ref().filter(|_| !short).map(|d| d.len() as u64);
            found.push(FileChange {
                path: path.to_string(),
                diff: diff.filter(|_| short),
                left_out_bytes: long,
            });
        }
        Ok(found)
    }
}

/// What was left out and that nobody has decided about. What git ignores is no
/// question: the user said so before.
fn open_questions(row: &AttemptRow) -> Vec<LeftOut> {
    let all = row.left_out.iter();
    all.filter(|l| l.why != Why::Ignored && !row.unwanted.contains(&l.path))
        .cloned()
        .collect()
}

/// Whether agent programs read this file as advice when they start.
fn steers_agents(path: &ProjectPath) -> bool {
    const NAMES: [&str; 5] = [
        "agents.md",
        "agents.override.md",
        "claude.md",
        "claude.local.md",
        "gemini.md",
    ];
    let name = path.folded();
    NAMES.contains(&name.rsplit('/').next().unwrap_or_default())
}

/// Every file and folder of a tree, in one spelling, and whether it is a file.
struct Names(BTreeMap<String, bool>);

impl Names {
    fn of<'a>(paths: impl Iterator<Item = &'a ProjectPath>) -> Self {
        let mut all = BTreeMap::new();
        for path in paths {
            let path = path.folded();
            all.extend(
                path.match_indices('/')
                    .map(|(at, _)| (path[..at].to_owned(), false)),
            );
            all.insert(path, true);
        }
        Self(all)
    }

    fn has(&self, name: &str) -> bool {
        let found = name.parse::<ProjectPath>().ok();
        let found = found.and_then(|p| self.0.get(&p.folded()));
        found.is_some_and(|file| *file || !is_head(name))
    }
}

/// Only a file with this name makes a repository, because robots have heads.
fn is_head(name: &str) -> bool {
    name.rsplit('/').next() == Some("HEAD")
}

const SHOWS_MORE: &str = "Git and the agents of the next run may see files that it hid.";

/// The name of the first thing in a folder that does not go.
fn first_file(
    folder: &Path,
    name: &str,
    goes: &dyn Fn(&str) -> bool,
) -> Result<Option<String>, CrewError> {
    for entry in fs::read_dir(folder).at(folder)? {
        let entry = entry.at(folder)?;
        let name = format!("{name}/{}", entry.file_name().to_string_lossy());
        let found = if entry.file_type().at(folder)?.is_dir() {
            first_file(&entry.path(), &name, goes)?
        } else {
            (!goes(&name)).then_some(name)
        };
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// A record in words, such as "part arm".
fn record_name(target: &RecordRef) -> String {
    let whole = serde_json::json!(target);
    let word = |name: &str| whole[name].as_str().unwrap_or_default().to_owned();
    format!("{} {}", word("record"), word("id")).trim().into()
}

/// What a check was about.
struct Marks {
    /// The whole project with the work in it.
    all: String,
    /// Only what the work changes.
    own: String,
}

impl Marks {
    /// Task files are left out, because openform changes them as the run goes on.
    fn of(base: &Tree, work: &Tree) -> Self {
        let counts = |path: &ProjectPath| !path.as_str().starts_with("tasks/");
        let mark = |entries: Vec<(&ProjectPath, Option<&Entry>)>| {
            disk::hash(serde_json::json!(entries).to_string().as_bytes())
        };
        let changed = base
            .keys()
            .chain(work.keys())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .filter(|p| counts(p) && base.get(*p) != work.get(*p));
        Self {
            all: mark(
                work.iter()
                    .filter(|(p, _)| counts(p))
                    .map(|(p, e)| (p, Some(e)))
                    .collect(),
            ),
            own: mark(changed.map(|p| (p, work.get(p))).collect()),
        }
    }

    /// The fingerprint of all this together with what is asked of it.
    fn with(&self, conditions: &[PassCondition]) -> String {
        let all = serde_json::json!([self.all, self.own, conditions]);
        disk::hash(all.to_string().as_bytes())
    }

    fn on(&self, condition: &PassCondition) -> String {
        match condition.checked_by {
            Checker::Command { .. } => self.all.clone(),
            Checker::Reviewer | Checker::User => self.own.clone(),
        }
    }
}

fn files_changed(old: &Tree, new: &Tree) -> Vec<FileStep> {
    let paths: BTreeSet<&ProjectPath> = old.keys().chain(new.keys()).collect();
    paths
        .into_iter()
        .filter(|p| !is_record_file(p.as_str()) && old.get(*p) != new.get(*p))
        .map(|path| FileStep {
            path: path.clone(),
            before: old.get(path).cloned(),
            after: new.get(path).cloned(),
        })
        .collect()
}

/// Counts with the files as they will be once `new` is in the place of `old`.
fn with_files(figures: &mut Figures, old: &Tree, new: &Tree) {
    for path in old.keys().filter(|p| !new.contains_key(*p)) {
        figures.with_file(path.clone(), None);
    }
    for (path, entry) in new {
        figures.with_file(path.clone(), Some(entry.sha256.clone()));
    }
}

/// How a conflict ends that nobody decided, because it no longer comes up.
fn by_itself(kept: Kept) -> Resolution {
    Resolution {
        kept,
        by: ChangedBy::Openform,
    }
}

fn conflict(attempt: &AttemptId, clash: &Clash) -> MergeConflict {
    MergeConflict {
        id: ConflictId::new(),
        attempt_id: attempt.clone(),
        at: clash.at.clone(),
        base: clash.base.clone(),
        project: clash.project.clone(),
        attempt: clash.attempt.clone(),
        resolved: None,
    }
}
