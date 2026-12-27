//! Copies of the project, and how the work in them comes back.
//!
//! An agent works in a copy. When it hands in its work, openform reads what is
//! there and keeps it. From then on only that counts, and nothing the agent does
//! later. The work is then brought up to the project as it is now, checked, and put
//! into the project in one planned step that a crash cannot leave half done.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::PathBuf;

use openform_contracts::id::{AttemptId, ConflictId};
use openform_contracts::kinds::{
    Body, ChangedBy, FileChange, MergeFinished, MergeResolved, TaskState, TestRecorded,
};
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::record::{RecordChange, RecordRef, Revision};
use openform_contracts::run::{AttemptState, Kept, MergeConflict, Resolution, Side};
use openform_core::{ProjectError, ProjectStore};
use serde::{Deserialize, Serialize};

use crate::book::{AttemptRow, ConflictRow, Passed, RunState};
use crate::crew::{Crew, helpers};
use crate::disk;
use crate::error::{At as _, CrewError};
use crate::git;
use crate::leave_out::{LeftOut, Rules, Why};
use crate::merge::{Answer, Clash, Merge, Merged, Version, fits};
use crate::records::{Batch, Records, Rehearsal, agent, edits, wishes};
use crate::tree::{Entry, Keep, Look, Tree, fingerprint, is_record_file, look};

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
    /// It fits. These conditions have not been met yet for it as it is now. Run a
    /// command in this folder, where the work is joined with today's project.
    Fits {
        unmet: Vec<PassCondition>,
        folder: PathBuf,
    },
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct FileStep {
    path: ProjectPath,
    before: Option<Entry>,
    after: Option<Entry>,
}

enum Fit {
    Open(Vec<MergeConflict>),
    Fits {
        unmet: Vec<PassCondition>,
        plan: Plan,
    },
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
            wanted.extend(row.plan.iter().cloned());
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

    fn tree(&self, sha: Option<&String>) -> Result<Tree, CrewError> {
        self.store
            .read_json(sha.ok_or(CrewError::Unknown("saved work"))?)
    }

    fn allowed(&self, row: &AttemptRow) -> Result<Vec<ProjectPath>, CrewError> {
        Ok(self.run(&row.attempt.run_id)?.allowed)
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
        let (base, files) = match from {
            Some(from) => {
                row.base.clone_from(&from.base);
                row.left_out.clone_from(&from.left_out);
                row.vetted.clone_from(&from.vetted);
                row.decided.clone_from(&from.decided);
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
                        rules: &Rules::of(&self.root),
                        allowed: &allowed,
                        known: None,
                        keep: Some((&self.store, Keep::All)),
                    },
                )?;
                row.base = Some(self.store.put_json(&tree)?);
                row.left_out = left_out;
                (tree.clone(), tree)
            }
        };
        let folder = self.copy_folder(&row.attempt.id);
        disk::remove_folder(&folder).at(&folder)?;
        disk::make_folder(&folder).at(&folder)?;
        let files: Vec<_> = files.iter().collect();
        disk::each(&files, |(path, entry)| {
            self.put_in_copy(&folder, path, entry)
        })?;
        git::make(&folder, &base, &self.store, now.as_second())?;
        row.has_copy = true;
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

    /// Makes the copy hold `want` in place of `was`. Everything else in it stays,
    /// such as what the agent built or installed.
    fn match_copy(&self, id: &AttemptId, was: &Tree, want: &Tree) -> Result<(), CrewError> {
        let folder = self.copy_folder(id);
        for path in was.keys().filter(|p| !want.contains_key(*p)) {
            let at = disk::locate(&folder, path.as_str());
            if matches!(disk::no_link(&folder, path.as_str()), Ok(true)) && at.is_file() {
                disk::remove(&at).at(&at)?;
            }
        }
        for (path, entry) in want {
            let at = disk::locate(&folder, path.as_str());
            // The agent put a link in the way. It was not taken in, and goes.
            for above in at.ancestors().take_while(|a| *a != folder) {
                if above.is_symlink() {
                    disk::remove_link(above).at(above)?;
                }
            }
            let there = at.is_file();
            if !there || fingerprint(&at)? != *entry {
                self.put_in_copy(&folder, path, entry)?;
            }
        }
        Ok(())
    }

    // In ---------------------------------------------------------------------

    /// Reads what is in the copy now, and keeps it.
    fn collect(&self, row: &AttemptRow) -> Result<(Tree, Tree, Vec<LeftOut>), CrewError> {
        let base = self.tree(row.base.as_ref())?;
        let allowed = self.allowed(row)?;
        let (mut tree, mut left_out) = look(
            &self.copy_folder(&row.attempt.id),
            &Look {
                rules: &Rules::of(&self.root),
                allowed: &allowed,
                known: Some(&base),
                keep: Some((&self.store, Keep::ChangedFrom(&base))),
            },
        )?;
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
            left_out.push(LeftOut {
                path: path.to_string(),
                why: Why::OnlyOpenform,
            });
        }
        Ok((base, tree, left_out))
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
        let ready = |page: &crate::book::Page| {
            let row = self.holder(page, attempt, now)?;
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
        let handed_in;
        {
            let _files = self.hold_files();
            let (base, tree, left_out) = self.collect(&row)?;
            let vetted = match &row.vetted {
                Some(_) => &self.tree(row.vetted.as_ref())?,
                None => &base,
            };
            let mut old = Rehearsal::new(self.stage("base"), vetted, &self.store)?;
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
            old.change(edits(&wishes, &was), agent(&row.attempt.agent_id))?;
            let tree = old.into_tree(&tree, &self.store)?;
            row.work = Some(self.store.put_json(&tree)?);
            row.vetted.clone_from(&row.work);
            row.left_out = left_out;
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
            row.passed.clear();
            self.settle_open(page, attempt, "It was not reported.")?;
            page.save_attempt(&self.project, &row)?;
            self.say_ended(page, &row, None, now)?;
            let at = &row.attempt;
            self.set_task(
                page,
                &at.run_id,
                &at.task_id,
                (TaskState::Submitted, None),
                now,
            )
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
        Ok(self.prepared(attempt, fit))
    }

    fn prepared(&self, attempt: &AttemptId, fit: Fit) -> Prepared {
        match fit {
            Fit::Open(conflicts) => Prepared::Conflicts(conflicts),
            Fit::Fits { unmet, .. } => Prepared::Fits {
                unmet,
                folder: self.copy_folder(attempt),
            },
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
        let done_when = self.task(project, &row.attempt.task_id)?.done_when;
        let base = self.tree(row.base.as_ref())?;
        let work = self.tree(row.work.as_ref())?;
        self.note(project.read(&[])?.notices);
        let (today, _) = look(
            &self.root,
            &Look {
                rules: &Rules::of(&self.root),
                allowed: &self.allowed(&row)?,
                known: Some(&base),
                keep: Some((&self.store, Keep::ChangedFrom(&base))),
            },
        )?;
        self.check_places(&base, &today, &work)?;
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
        let (batches, tree) = self.rehearse(&mut row, merged, trial, &today_records)?;
        self.match_copy(attempt, &work, &tree)?;
        let plan = Plan {
            files: files_changed(&today, &tree),
            batches,
        };
        let marks = Marks::of(&today, &tree);
        let unmet = done_when
            .into_iter()
            .filter(|c| {
                !row.passed
                    .iter()
                    .any(|p| p.condition == *c && p.on == marks.on(c))
            })
            .collect();
        row.base = Some(self.store.put_json(&today)?);
        row.work = Some(self.store.put_json(&tree)?);
        row.vetted.clone_from(&row.work);
        self.book
            .change(|page| page.save_attempt(&self.project, &row))?;
        Ok((Fit::Fits { unmet, plan }, row))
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
            .chain(merged.decided)
            .partition(|w| row.decided.contains(&w.target));
        let mut batches = Vec::new();
        let first = edits(&own, today);
        if !first.is_empty() {
            batches.push(trial.change(first, agent(&row.attempt.agent_id))?);
        }
        let then = trial.records()?;
        let second = edits(&users, &then);
        if !second.is_empty() {
            batches.push(trial.change(second, ChangedBy::User)?);
        }
        let tree = trial.into_tree(&merged.files, &self.store)?;
        Ok((batches, tree))
    }

    /// Work must not replace a file that no agent was shown.
    fn check_places(&self, base: &Tree, today: &Tree, work: &Tree) -> Result<(), CrewError> {
        for path in work.keys() {
            if today.contains_key(path) || base.contains_key(path) || is_record_file(path.as_str())
            {
                continue;
            }
            if !disk::no_link(&self.root, path.as_str())? {
                continue;
            }
            // On Windows and macOS this can be a file with other capitals, and that
            // is a conflict like any other.
            let name = path.folded();
            if today.keys().any(|p| p.folded() == name) {
                continue;
            }
            let what = if disk::locate(&self.root, path.as_str()).is_dir() {
                "a folder"
            } else {
                "a file that agents are not shown"
            };
            return Err(CrewError::NotNow(format!(
                "The project has {what} called {path}, and this work adds a file of that name."
            )));
        }
        Ok(())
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

    /// Notes how a check came out, for the work as it was last prepared.
    ///
    /// The result of a command holds until anything in the project changes. What a
    /// person or a reviewer said holds until the work itself changes.
    #[allow(clippy::too_many_arguments)]
    pub fn checked(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        condition: &PassCondition,
        passed: bool,
        by: &ChangedBy,
        evidence: &str,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let row = self.submitted(attempt)?;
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
            row.passed.retain(|p| p.condition != *condition);
            if passed {
                row.passed.push(Passed {
                    condition: condition.clone(),
                    on: Marks::of(&base, &work).on(condition),
                });
            }
            page.save_attempt(&self.project, &row)?;
            let body = Body::TestRecorded(TestRecorded {
                name: condition.text.clone(),
                passed,
                evidence: evidence.into(),
                tested: vec![],
            });
            self.say(page, self.about(&row.attempt), body, now)
        })?;
        self.deliver(project)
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
                Fit::Fits { unmet, plan } if unmet.is_empty() => plan,
                fit => {
                    self.deliver(project)?;
                    return Ok(Outcome::NotYet(self.prepared(attempt, fit)));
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
            self.book.change(|page| {
                let body = Body::ProjectChanged(openform_contracts::kinds::ProjectChanged {
                    by: ChangedBy::Outside,
                    changes: outside,
                });
                let mut about = self.about_run(&row.attempt.run_id);
                about.run_id = None;
                self.say(page, about, body, now)
            })?;
        }
        row.plan = None;
        if !late.is_empty() || records_late {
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
        let changes: Vec<RecordChange> = plan
            .batches
            .iter()
            .flat_map(|b| {
                b.edits
                    .iter()
                    .zip(&b.after)
                    .map(|(edit, after)| RecordChange {
                        target: edit.target(),
                        revision: after.clone(),
                    })
            })
            .collect();
        let files = self.diffs(
            &self.tree(row.base.as_ref())?,
            &self.tree(row.work.as_ref())?,
        )?;
        row.attempt.state = AttemptState::Merged;
        row.has_copy = false;
        row.base = None;
        row.work = None;
        row.vetted = None;
        self.book.change(|page| {
            page.save_attempt(&self.project, &row)?;
            let at = &row.attempt;
            if !changes.is_empty() {
                let body = Body::ProjectChanged(openform_contracts::kinds::ProjectChanged {
                    by: agent(&at.agent_id),
                    changes: changes.clone(),
                });
                self.say(page, self.about(at), body, now)?;
            }
            let body = Body::MergeFinished(MergeFinished { files, changes });
            self.say(page, self.about(at), body, now)?;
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

    /// Puts files in place, each in one step. Gives those that hold neither what
    /// was planned for nor what was planned, because the user has saved them since.
    fn put_files(&self, steps: &[FileStep]) -> Result<BTreeSet<ProjectPath>, CrewError> {
        let root = &self.root;
        let staged = disk::locate(root, ".openform/merge");
        disk::no_link(root, ".openform/merge")?;
        disk::remove_folder(&staged).at(&staged)?;
        disk::make_folder(&staged).at(&staged)?;
        let now = |step: &FileStep| -> Result<Option<Entry>, CrewError> {
            let at = disk::locate(root, step.path.as_str());
            if disk::no_link(root, step.path.as_str())? && at.is_file() {
                fingerprint(&at).map(Some)
            } else {
                Ok(None)
            }
        };
        // Everything is on the user's own disk before anything is replaced.
        for (n, step) in steps.iter().enumerate() {
            if let Some(after) = &step.after
                && now(step)?.as_ref() != Some(after)
            {
                self.store.give(after, &staged.join(n.to_string()), true)?;
            }
        }
        let mut late = BTreeSet::new();
        let mut folders = BTreeSet::new();
        // Removals come first, because a new file can need the place of an old one.
        for step in steps.iter().filter(|s| s.after.is_none()) {
            let found = now(step)?;
            if found.is_none() {
                continue;
            }
            if found != step.before {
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
            let Some(after) = &step.after else { continue };
            let found = now(step)?;
            if found.as_ref() == Some(after) {
                continue;
            }
            if found != step.before {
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
        match project.change(&batch.edits, &batch.by) {
            Ok(done) => {
                self.note(done.notices);
                outside.extend(done.outside);
                Ok(true)
            }
            // Saved by the user since it was read just now.
            Err(ProjectError::Conflict(_)) => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    // Other ends -------------------------------------------------------------

    /// Turns finished work down. With `again`, the next attempt goes on from it.
    pub fn send_back(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        why: &str,
        again: bool,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        self.submitted(attempt)?;
        self.book.change(|page| {
            let mut row = page.attempt(attempt)?;
            row.attempt.state = AttemptState::Rejected;
            row.carry_on = again;
            page.save_attempt(&self.project, &row)?;
            for old in page.conflicts(attempt)? {
                if old.conflict.resolved.is_none() {
                    self.close_conflict(page, &row, old, by_itself(Kept::Project), now)?;
                }
            }
            self.say_ended(page, &row, Some(why.into()), now)?;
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
        self.deliver(project)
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

    /// Throws the work of an attempt away. Only the user may ask for this.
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
            let kept = row.left_out.iter().all(|l| l.why == Why::Ignored);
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
            }
            page.save_attempt(&self.project, &row)
        })?;
        self.remove_copy(attempt)?;
        self.tidy()
    }

    /// The changed files, with a diff where it is text and short enough.
    fn diffs(&self, old: &Tree, new: &Tree) -> Result<Vec<FileChange>, CrewError> {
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
