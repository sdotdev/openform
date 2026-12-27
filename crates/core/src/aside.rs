//! What was written while an agent was at work and not taken into the project. It is
//! kept in openform's own folder until the user takes it or throws it away.

use std::path::{Path, PathBuf};
use std::{fs, io};

use openform_contracts::command::SetAside;
use openform_contracts::id::{ProjectId, SetAsideId};
use serde::de::DeserializeOwned;

use crate::error::{At as _, ProjectError};
use crate::files;
use crate::{folder, watch};

/// The most that is kept for one project. An agent can write without end.
const MOST_BYTES: u64 = 64 * 1024 * 1024;

/// Says where the project was, inside its folder here.
const PLACE: &str = "place";
/// The ids that the project may have got since.
const NEXT: &str = "next";

pub struct Aside {
    folder: PathBuf,
    root: PathBuf,
}

impl Aside {
    /// A copy of a project has a list of its own. A project that was moved keeps its.
    pub fn of(folder: &Path, root: &Path, project: &ProjectId) -> Result<Self, ProjectError> {
        let own = folder.join(watch::name(root, project));
        if own.is_dir() {
            return Ok(Self {
                folder: own,
                root: watch::real(root),
            });
        }
        let entries = match fs::read_dir(folder) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            entries => Some(entries.at(folder)?),
        };
        let starts = format!("{}.", project.as_str());
        let mut moved = Vec::new();
        for entry in entries.into_iter().flatten() {
            let entry = entry.at(folder)?;
            let is_its = entry.file_name().to_string_lossy().starts_with(&starts)
                || ids(&entry.path()).contains(project);
            let place: Option<PathBuf> = note(&entry.path().join(PLACE));
            if is_its && place.is_some_and(|place| watch::is_same(&place, root)) {
                moved.push(entry.path());
            }
        }
        moved.sort();
        Ok(Self {
            folder: moved.into_iter().next().unwrap_or(own),
            root: watch::real(root),
        })
    }

    /// Notes that the project is here now, so that whatever is put in its old place does
    /// not take the list. Not when all around that is gone too, because then it is
    /// perhaps on a drive that is not connected, and this is a copy.
    pub fn settle(&self, folder: &Path, project: &ProjectId) -> Result<(), ProjectError> {
        let own = folder.join(watch::name(&self.root, project));
        let place = self.folder.join(PLACE);
        let before: Option<PathBuf> = note(&place);
        let Some(before) = before.filter(|_| self.folder != own) else {
            return Ok(());
        };
        if before != self.root {
            if !before.parent().is_some_and(Path::exists) {
                return Ok(());
            }
            let draft = self.folder.join("place.new");
            files::write(&draft, &folder::json(&self.root)?).at(&place)?;
            files::replace(&draft, &place).at(&place)?;
        }
        files::replace(&self.folder, &own).at(&own)
    }

    fn file(&self, id: &SetAsideId) -> PathBuf {
        self.folder.join(format!("{}.json", id.as_str()))
    }

    /// The oldest first.
    pub fn all(&self) -> Result<Vec<SetAside>, ProjectError> {
        let mut all = Vec::new();
        for path in self.files()? {
            all.push(Self::read(&path)?);
        }
        // Ids made later sort later.
        all.sort_by(|a: &SetAside, b| a.id.cmp(&b.id));
        Ok(all)
    }

    fn files(&self) -> Result<Vec<PathBuf>, ProjectError> {
        let mut all = Vec::new();
        let entries = match fs::read_dir(&self.folder) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(all),
            entries => entries.at(&self.folder)?,
        };
        for entry in entries {
            let path = entry.at(&self.folder)?.path();
            // A draft that was cut short has another ending.
            if path.extension().is_some_and(|e| e == "json") {
                all.push(path);
            }
        }
        Ok(all)
    }

    fn read(path: &Path) -> Result<SetAside, ProjectError> {
        let text = fs::read(path).at(path)?;
        folder::parse(&text).map_err(|e| ProjectError::damaged(path.display().to_string(), e))
    }

    pub fn one(&self, id: &SetAsideId) -> Result<SetAside, ProjectError> {
        let found = self.all()?.into_iter().find(|a| a.id == *id);
        found.ok_or_else(|| {
            ProjectError::Missing(
                "That change is not kept any more. It was taken or thrown away".into(),
            )
        })
    }

    /// Keeps them, except those that say what is kept already. An agent can write
    /// the same thing many times. Adds those that are new to `kept`, also when it fails
    /// after some, and says how many there was no more room for.
    pub fn keep(&self, new: Vec<SetAside>, kept: &mut Vec<SetAside>) -> Result<u32, ProjectError> {
        // One that cannot be read is told when the user looks. It must not stop them
        // from using the project.
        let files = self.files()?;
        let known: Vec<_> = files.iter().filter_map(|f| Self::read(f).ok()).collect();
        let is_new = |a: &SetAside| {
            let same =
                |b: &SetAside| (&a.target, &a.written, a.why) == (&b.target, &b.written, b.why);
            !known.iter().any(same)
        };
        let new: Vec<SetAside> = new.into_iter().filter(is_new).collect();
        if new.is_empty() {
            return Ok(0);
        }
        files::make_folder(&self.folder).at(&self.folder)?;
        let place = self.folder.join(PLACE);
        if !place.exists() {
            files::write(&place, &folder::json(&self.root)?).at(&place)?;
        }
        let mut size = 0;
        for entry in fs::read_dir(&self.folder).at(&self.folder)? {
            size += entry.and_then(|e| e.metadata()).at(&self.folder)?.len();
        }
        let mut not_kept = 0;
        for item in new {
            let file = self.file(&item.id);
            let draft = file.with_extension("new");
            let text = folder::json(&item)?;
            size += text.len() as u64;
            if size > MOST_BYTES {
                size -= text.len() as u64;
                not_kept += 1;
                continue;
            }
            files::write(&draft, &text).at(&file)?;
            files::replace(&draft, &file).at(&file)?;
            kept.push(item);
        }
        files::flush_folder(&self.folder).at(&self.folder)?;
        Ok(not_kept)
    }

    pub fn drop(&self, id: &SetAsideId) -> Result<(), ProjectError> {
        let file = self.file(id);
        files::remove(&file).at(&file)
    }

    /// Notes that the project may have another id from now on. The list is found under
    /// either, so it does not matter whether that comes about.
    pub fn follow(&self, new: &ProjectId) -> Result<(), ProjectError> {
        if !self.folder.is_dir() {
            return Ok(());
        }
        let (file, draft) = (self.folder.join(NEXT), self.folder.join("next.new"));
        // The last one may come to nothing, and then the one before it holds.
        let mut all = ids(&self.folder);
        all.push(new.clone());
        files::write(&draft, &folder::json(&all)?).at(&file)?;
        files::replace(&draft, &file).at(&file)
    }
}

fn ids(folder: &Path) -> Vec<ProjectId> {
    note(&folder.join(NEXT)).unwrap_or_default()
}

fn note<T: DeserializeOwned>(file: &Path) -> Option<T> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}
