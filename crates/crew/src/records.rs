//! The project's records as they are in some set of files, read by the core's own
//! rules. Damaged or impossible ones are refused there, not here.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use openform_contracts::id::AgentId;
use openform_contracts::kinds::ChangedBy;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Access, Project};
use openform_contracts::record::{CurrentRecord, Edit, ProjectRecord, RecordRef, Revision};
use openform_core::{Figures, ProjectError, ProjectStore};
use serde::{Deserialize, Serialize};

use crate::disk;
use crate::error::{At as _, CrewError};
use crate::tree::{Entry, Store, Tree, is_record_file};

pub type Records = BTreeMap<RecordRef, CurrentRecord>;

pub fn all(project: &mut ProjectStore) -> Result<Records, CrewError> {
    // The first reading takes in what changed in the folder.
    project.read(&[])?;
    let targets: Vec<RecordRef> = project
        .view(vec![])
        .revisions
        .into_iter()
        .map(|r| r.target)
        .collect();
    Ok(project
        .read(&targets)?
        .records
        .into_iter()
        .map(|now| (now.record.reference(), now))
        .collect())
}

/// What a record should become, or that it should go.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Wish {
    pub target: RecordRef,
    pub record: Option<Box<ProjectRecord>>,
}

/// What `new` does to `old`, in the order of the records.
pub fn wishes(old: &Records, new: &Records) -> Vec<Wish> {
    let mut found: Vec<Wish> = new
        .iter()
        .filter(|(target, now)| old.get(*target).is_none_or(|o| o.revision != now.revision))
        .map(|(target, now)| Wish {
            target: target.clone(),
            record: Some(Box::new(now.record.clone())),
        })
        .collect();
    found.extend(
        old.keys()
            .filter(|target| !new.contains_key(*target))
            .map(|target| Wish {
                target: target.clone(),
                record: None,
            }),
    );
    found
}

/// The same as edits to what is there now. What is so already is left out.
pub fn edits(wishes: &[Wish], now: &Records) -> Vec<Edit> {
    wishes
        .iter()
        .filter_map(|wish| match (&wish.record, now.get(&wish.target)) {
            (Some(record), now) if now.is_some_and(|n| n.record == **record) => None,
            (Some(record), now) => Some(Edit::Write {
                record: record.clone(),
                based_on: now.map(|n| n.revision.clone()),
            }),
            (None, Some(now)) => Some(Edit::Remove {
                target: wish.target.clone(),
                based_on: now.revision.clone(),
            }),
            (None, None) => None,
        })
        .collect()
}

/// Edits by one author. All of them happen, or none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Batch {
    pub by: ChangedBy,
    pub edits: Vec<Edit>,
    /// The revision that each edit leads to, or nothing when it removes.
    pub after: Vec<Option<Revision>>,
    /// When the results in it were made. It is part of their revision, so it has to be
    /// the same each time. Absent in a plan of an earlier openform.
    #[serde(default)]
    pub made_at: Option<jiff::Timestamp>,
}

/// A project in a folder of openform's own, to try changes on. It holds only
/// record files, and what the results that are changed in it need. What works here
/// works in the project, if that is the same.
pub struct Rehearsal {
    folder: PathBuf,
    project: ProjectStore,
}

impl Rehearsal {
    pub fn new(folder: PathBuf, tree: &Tree, store: &Store) -> Result<Self, CrewError> {
        disk::remove_folder(&folder).at(&folder)?;
        disk::make_folder(&folder).at(&folder)?;
        for (path, entry) in tree {
            if is_record_file(path.as_str()) {
                let to = disk::locate(&folder, path.as_str());
                if let Some(parent) = to.parent() {
                    disk::make_folder(parent).at(parent)?;
                }
                store.give(entry, &to, false)?;
            }
        }
        let (project, _) = ProjectStore::open(&folder)?;
        // An agent that raised the format would otherwise be read only in part.
        if let Access::ReadOnly { why } = project.view(vec![]).access {
            return Err(ProjectError::ReadOnly(why).into());
        }
        Ok(Self { folder, project })
    }

    pub fn project(&self) -> &Project {
        self.project.project()
    }

    pub fn records(&mut self) -> Result<Records, CrewError> {
        all(&mut self.project)
    }

    /// It has no contents of results, so it is told which figures are openform's.
    pub fn sign_like(&mut self, figures: Figures) {
        self.project.sign_like(figures);
    }

    /// `files` are those that the project will have. The contents of new results are
    /// taken from there.
    pub fn change(
        &mut self,
        edits: Vec<Edit>,
        by: ChangedBy,
        made_at: jiff::Timestamp,
        (files, store): (&Tree, &Store),
    ) -> Result<Batch, CrewError> {
        self.bring_results(&edits, files, store)?;
        let done = if edits.is_empty() {
            vec![]
        } else {
            self.project.change_at(&edits, &by, made_at)?.changes
        };
        let after = edits
            .iter()
            .map(|edit| {
                let target = edit.target();
                done.iter()
                    .find(|c| c.target == target)
                    .and_then(|c| c.revision.clone())
            })
            .collect();
        let made_at = Some(made_at);
        Ok(Batch {
            by,
            edits,
            after,
            made_at,
        })
    }

    /// Puts here what the core looks at before it takes a result: the contents of its
    /// newest version, and its older versions. It says itself what is missing.
    fn bring_results(&self, edits: &[Edit], files: &Tree, store: &Store) -> Result<(), CrewError> {
        for edit in edits {
            let Edit::Write { record, .. } = edit else {
                continue;
            };
            let ProjectRecord::Artifact(result) = &**record else {
                continue;
            };
            let older = format!("artifacts/older/{}/", result.id);
            let is_older = |path: &&ProjectPath| path.as_str().starts_with(&older);
            let contents = result.latest.files.iter().map(|f| contents_of(&f.sha256));
            let contents: Vec<ProjectPath> = contents.flatten().collect();
            for path in files.keys().filter(is_older).chain(&contents) {
                let to = disk::locate(&self.folder, path.as_str());
                if let Some(entry) = files.get(path)
                    && !to.exists()
                {
                    if let Some(parent) = to.parent() {
                        disk::make_folder(parent).at(parent)?;
                    }
                    store.give(entry, &to, false)?;
                }
            }
        }
        Ok(())
    }

    /// Its record files as they are now, put in the place of those in `tree`.
    pub fn into_tree(self, tree: &Tree, store: &Store) -> Result<Tree, CrewError> {
        let mut new: Tree = tree
            .iter()
            .filter(|(path, _)| !is_record_file(path.as_str()))
            .map(|(path, entry)| (path.clone(), entry.clone()))
            .collect();
        for (path, entry) in record_files(&self.folder, store)? {
            new.insert(path, entry);
        }
        let folder = self.folder.clone();
        drop(self);
        disk::remove_folder(&folder).at(&folder)?;
        Ok(new)
    }
}

fn record_files(folder: &Path, store: &Store) -> Result<Vec<(ProjectPath, Entry)>, CrewError> {
    let mut found = Vec::new();
    let mut add = |path: String| -> Result<(), CrewError> {
        if is_record_file(&path)
            && let Ok(name) = path.parse::<ProjectPath>()
        {
            found.push((name, store.take(&disk::locate(folder, &path))?));
        }
        Ok(())
    };
    for entry in std::fs::read_dir(folder).at(folder)? {
        let entry = entry.at(folder)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.path().is_dir() {
            for inner in std::fs::read_dir(entry.path()).at(entry.path())? {
                let inner = inner.at(entry.path())?.file_name();
                add(format!("{name}/{}", inner.to_string_lossy()))?;
            }
        } else {
            add(name)?;
        }
    }
    Ok(found)
}

/// Where the project keeps contents with this fingerprint.
pub fn contents_of(sha256: &str) -> Option<ProjectPath> {
    format!("artifacts/files/{sha256}").parse().ok()
}

pub fn agent(id: &AgentId) -> ChangedBy {
    ChangedBy::Agent {
        agent_id: id.clone(),
    }
}
