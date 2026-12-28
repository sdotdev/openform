//! Remembers where each project was last seen, to tell a copy from a move.
//!
//! It lives in openform's own data folder, never in a project. Losing it loses
//! nothing but this: the next copy goes unnoticed.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};

use openform_contracts::id::ProjectId;
use openform_contracts::project::Notice;
use serde::{Deserialize, Serialize};

use crate::error::{At, ProjectError};
use crate::files;
use crate::folder::{self, MANIFEST};
use crate::git::Repository;

#[derive(Clone)]
pub struct Registry {
    folder: PathBuf,
}

#[derive(Default, Serialize, Deserialize)]
struct Places {
    projects: BTreeMap<ProjectId, String>,
    /// Where the user pressed to keep a project in Git. Nothing once they were told that openform does not go on with it there.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    kept_in_git: BTreeMap<String, Option<Kept>>,
}

#[derive(Serialize, Deserialize)]
struct Kept {
    /// To find it again when its folder is moved.
    project: Option<String>,
    /// The same as in its repository, where the press put it. A folder that somebody
    /// else made, in the same place or with the same id, does not have it.
    mark: String,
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
            let is_it = |kept: &Option<Kept>| {
                let kept = kept.as_ref().and_then(|kept| kept.project.as_deref());
                kept == Some(id.as_str())
            };
            let mut all = places.kept_in_git.iter();
            let from = all.find(|(folder, kept)| is_it(kept) && !Path::new(folder).exists());
            // An older copy can have come while the disk with the project is away.
            let is_marked = |kept: &Option<Kept>| {
                let found = Repository::find(root).ok().flatten();
                let mark = found.as_ref().and_then(Repository::mark);
                mark.is_some() && mark == kept.as_ref().map(|kept| &*kept.mark)
            };
            let from = from.filter(|(_, kept)| is_marked(kept));
            if let Some(from) = from.map(|(folder, _)| folder.clone())
                && let Some(kept) = places.kept_in_git.remove(&from)
            {
                places.kept_in_git.insert(whole(root), kept);
            }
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
            if let Some(Some(kept)) = places.kept_in_git.get_mut(&whole(root)) {
                kept.project = Some(new.to_string());
            }
            let here = root.display().to_string();
            places.projects.insert(new.clone(), here);
        })
    }

    /// Notes what the user pressed for the project at `root`: to keep it, with what the
    /// press wrote into its repository, or to stop.
    pub fn keep_in_git(&self, root: &Path, mark: Option<&str>) -> Result<(), ProjectError> {
        let project = id_at(root);
        let mark = mark.map(str::to_owned);
        self.with(|places| {
            let here = whole(root);
            match mark {
                Some(mark) => places
                    .kept_in_git
                    .insert(here, Some(Kept { project, mark })),
                None => places.kept_in_git.remove(&here),
            };
        })
    }

    /// Notes that the user was told of a history that was begun in another place, and
    /// says whether it is for the first time. `mark` finds what is in the repository. It
    /// is asked again here, because the user can have pressed since it was looked at.
    pub fn leaves_git(
        &self,
        root: &Path,
        mark: impl FnOnce() -> Option<String>,
    ) -> Result<bool, ProjectError> {
        self.with(|places| {
            let here = whole(root);
            let old = places.kept_in_git.get(&here);
            if let Some(Some(kept)) = old
                && mark().as_ref() == Some(&kept.mark)
            {
                return false;
            }
            let is_new = !matches!(old, Some(None));
            places.kept_in_git.insert(here, None);
            is_new
        })
    }

    /// Whether the user pressed for this repository, in this folder and on this computer.
    pub fn is_kept_in_git(&self, root: &Path, mark: Option<&str>) -> bool {
        let read = || {
            let text = fs::read(self.folder.join("projects.json")).ok()?;
            let places: Places = serde_json::from_slice(&text).ok()?;
            let kept = places.kept_in_git.get(&whole(root))?.as_ref()?;
            Some(kept.mark == mark?)
        };
        read().unwrap_or(false)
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

/// The one name of a folder that can be reached by several.
fn whole(root: &Path) -> String {
    let whole = fs::canonicalize(root);
    whole.as_deref().unwrap_or(root).display().to_string()
}

/// Far more than a project's first file takes.
const MOST_READ: u64 = 16 << 20;

pub(crate) fn id_at(root: &Path) -> Option<String> {
    let mut text = Vec::new();
    // Never waits, whatever stands there.
    let file = files::open(&root.join(MANIFEST)).ok()?;
    file.take(MOST_READ).read_to_end(&mut text).ok()?;
    let manifest: serde_json::Value = serde_json::from_slice(&text).ok()?;
    Some(manifest["id"].as_str()?.to_owned())
}
