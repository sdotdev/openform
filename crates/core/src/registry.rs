//! Remembers where each project was last seen, to tell a copy from a move.
//!
//! It lives in openform's own data folder, never in a project. Losing it loses
//! nothing but this: the next copy goes unnoticed.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use openform_contracts::id::ProjectId;
use openform_contracts::project::Notice;
use serde::{Deserialize, Serialize};

use crate::error::{At, ProjectError};
use crate::files;
use crate::folder::{self, MANIFEST};

pub struct Registry {
    folder: PathBuf,
}

#[derive(Default, Serialize, Deserialize)]
struct Places {
    projects: BTreeMap<ProjectId, String>,
}

impl Registry {
    pub fn new(app_data: &Path) -> Self {
        Self {
            folder: app_data.to_owned(),
        }
    }

    /// Notes that a project is open at `root`, and says whether it is a copy or
    /// has moved.
    pub fn seen(&self, id: &ProjectId, root: &Path) -> Result<Option<Notice>, ProjectError> {
        self.with(|places| {
            let here = root.display().to_string();
            let Some(other) = places.projects.get(id).cloned() else {
                places.projects.insert(id.clone(), here);
                return None;
            };
            let there = Path::new(&other);
            if same_folder(there, root) {
                return None;
            }
            if id_at(there).as_deref() == Some(id.as_str()) {
                // The other keeps the place, so this is asked again until the
                // user gives one of them a new id.
                return Some(Notice::Copied { other });
            }
            places.projects.insert(id.clone(), here);
            (!there.join(MANIFEST).exists()).then_some(Notice::Moved { from: other })
        })
    }

    /// Notes that the project at `root` changed its id from `old` to `new`.
    pub fn renamed(
        &self,
        old: &ProjectId,
        new: &ProjectId,
        root: &Path,
    ) -> Result<(), ProjectError> {
        self.with(|places| {
            if places
                .projects
                .get(old)
                .is_some_and(|p| same_folder(Path::new(p), root))
            {
                places.projects.remove(old);
            }
            places
                .projects
                .insert(new.clone(), root.display().to_string());
        })
    }

    fn with<T>(&self, change: impl FnOnce(&mut Places) -> T) -> Result<T, ProjectError> {
        files::make_folder(&self.folder).at(&self.folder)?;
        let path = self.folder.join("projects.json");
        let guard = self.folder.join("projects.lock");
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&guard)
            .at(&guard)?;
        lock.lock().at(&guard)?;
        let old = match fs::read(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            read => Some(read.at(&path)?),
        };
        // A list that cannot be read is started again: openform made it, and can
        // make it again.
        let mut places: Places = old
            .as_deref()
            .and_then(|b| serde_json::from_slice(b).ok())
            .unwrap_or_default();
        let answer = change(&mut places);
        let new = folder::json(&places)?;
        if old.as_ref() != Some(&new) {
            let draft = self.folder.join("projects.new");
            files::write(&draft, &new).at(&draft)?;
            files::replace(&draft, &path).at(&path)?;
        }
        Ok(answer)
    }
}

/// Also true for one folder reached by two names, such as through a link.
pub(crate) fn same_folder(a: &Path, b: &Path) -> bool {
    a == b || matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

pub(crate) fn id_at(root: &Path) -> Option<String> {
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join(MANIFEST)).ok()?).ok()?;
    Some(manifest["id"].as_str()?.to_owned())
}
