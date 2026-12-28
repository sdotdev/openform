//! openform keeps each file of a result a second time, under its SHA-256. That number
//! says nothing about what is in it, so whoever may not have a file is asked about by
//! every name that a record gives it.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;
use std::{fs, io};

use openform_contracts::path::ProjectPath;
use serde::Deserialize;

use crate::folder;
use crate::leave_out::{LeftOut, Why};
use crate::older::OLDER;

const ARTIFACTS: &str = "artifacts";
/// Where each file of a result is kept by its SHA-256.
pub const COPIES: &str = "artifacts/files";

/// Which file a path holds a copy of, by its SHA-256.
pub fn is_copy(path: &str) -> Option<&str> {
    let (folder, sha256) = path.rsplit_once('/')?;
    let is_sum = sha256.len() == 64 && sha256.bytes().all(|b| b.is_ascii_hexdigit());
    // Every spelling that a system takes for that folder.
    let is_there = || {
        let folder = folder.parse::<ProjectPath>();
        folder.is_ok_and(|folder| folder.folded() == COPIES)
    };
    (is_sum && is_there()).then_some(sha256)
}

/// Whether a path is the place of the record of a result, or of an older version of one.
pub fn is_record(path: &str) -> bool {
    let in_folder = |path: &str| path.rsplit_once('/').map(|(folder, _)| folder.to_owned());
    let above = in_folder(path);
    let is_place = above.as_deref().is_some_and(|above| {
        above == ARTIFACTS || in_folder(above).is_some_and(|folder| folder == OLDER)
    });
    is_place && path.ends_with(".json")
}

/// No system lets folders go much deeper, and the rules of each on the way are read.
fn is_shallow(path: &ProjectPath) -> bool {
    path.as_str().split('/').count() <= 200
}

/// What each file of every version of every result is called, by its SHA-256.
#[derive(Debug, Clone, Default)]
pub struct Names {
    all: HashMap<String, BTreeSet<ProjectPath>>,
    /// Records that are there and cannot be read. Any copy can have a name in them.
    unread: BTreeSet<String>,
}

impl Names {
    /// Those of a project.
    pub fn of(root: &Path) -> Self {
        let mut all = Self::default();
        let older = all.inside(root, OLDER);
        for path in all.inside(root, ARTIFACTS) {
            all.read(root, &path);
        }
        for folder in older {
            for path in all.inside(root, &folder) {
                all.read(root, &path);
            }
        }
        all
    }

    /// The paths in a folder. One that is not there has none.
    fn inside(&mut self, root: &Path, folder: &str) -> Vec<String> {
        let list = || -> io::Result<Vec<String>> {
            let here = folder::locate(root, folder);
            // A link could lead anywhere.
            match fs::symlink_metadata(&here) {
                Ok(found) if found.is_dir() => {}
                Ok(found) if found.is_file() => return Ok(vec![]),
                Ok(_) => return Err(io::ErrorKind::NotADirectory.into()),
                Err(e) => return Err(e),
            }
            let one = |entry: io::Result<fs::DirEntry>| {
                Ok(format!("{folder}/{}", entry?.file_name().to_string_lossy()))
            };
            fs::read_dir(here)?.map(one).collect()
        };
        match list() {
            Ok(paths) => paths,
            Err(e) if e.kind() == io::ErrorKind::NotFound => vec![],
            Err(_) => {
                self.unread.insert(folder.into());
                vec![]
            }
        }
    }

    fn read(&mut self, root: &Path, path: &str) {
        if !is_record(path) {
            return;
        }
        match folder::read_file(root, path) {
            Ok(Some(bytes)) => self.add(path, &bytes),
            Ok(None) => {}
            Err(_) => drop(self.unread.insert(path.into())),
        }
    }

    /// Takes in what one more record says.
    pub fn add(&mut self, path: &str, record: &[u8]) {
        #[derive(Deserialize)]
        struct Named {
            // Checked, because the rules on the way to it are read.
            path: ProjectPath,
            sha256: String,
        }
        #[derive(Deserialize)]
        struct Version {
            files: Vec<Named>,
        }
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Record {
            Newest { latest: Version },
            Older(Version),
        }
        match serde_json::from_slice(record) {
            Ok(Record::Newest { latest: version } | Record::Older(version))
                if version.files.iter().all(|file| is_shallow(&file.path)) =>
            {
                for file in version.files {
                    self.all.entry(file.sha256).or_default().insert(file.path);
                }
            }
            _ => drop(self.unread.insert(path.into())),
        }
    }

    /// The records that could not be read.
    pub fn unread(&self) -> impl Iterator<Item = &str> {
        self.unread.iter().map(String::as_str)
    }

    /// Why a copy stays out, by the names that the user knows, and nothing when it may go
    /// along. `path` is where it is, and `why_not` is asked about each name.
    pub fn left_out<E>(
        &self,
        path: &str,
        sha256: &str,
        why_not: impl Fn(&str) -> Result<Option<Why>, E>,
    ) -> Result<Vec<LeftOut>, E> {
        let copy = |why| {
            let path = path.to_owned();
            Ok(vec![LeftOut { path, why }])
        };
        let Some(names) = self.all.get(sha256) else {
            return copy(Why::Unnamed);
        };
        let mut left_out = vec![];
        for name in names {
            if let Some(why) = why_not(name.as_str())? {
                let path = name.to_string();
                left_out.push(LeftOut { path, why });
            }
        }
        if left_out.is_empty() && !self.unread.is_empty() {
            return copy(Why::Unsure);
        }
        Ok(left_out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_is_known_in_every_spelling_of_its_folder() {
        let sum = "aB".repeat(32);
        for folder in [
            "artifacts/files",
            "Artifacts/FILES",
            "artifact\u{17F}/\u{FB01}les",
        ] {
            assert_eq!(is_copy(&format!("{folder}/{sum}")), Some(&*sum), "{folder}");
        }
        for path in [
            format!("artifacts/file/{sum}"),
            format!("artifacts/files/deep/{sum}"),
            format!("my/artifacts/files/{sum}"),
            format!("artifacts/files/{sum}a"),
            format!("artifacts/files/{}", "ag".repeat(32)),
            sum,
        ] {
            assert_eq!(is_copy(&path), None, "{path}");
        }
    }
}
