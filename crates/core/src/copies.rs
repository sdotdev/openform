//! openform keeps each file of a result a second time, under its SHA-256. That number
//! says nothing about what is in it, so whoever may not have a file is asked about by
//! every name that a record gives it.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use serde::Deserialize;

use crate::folder;
use crate::older::OLDER;

const ARTIFACTS: &str = "artifacts";
/// Where each file of a result is kept by its SHA-256.
pub const COPIES: &str = "artifacts/files";

/// Which file a path holds a copy of, by its SHA-256.
pub fn is_copy(path: &str) -> Option<&str> {
    let (folder, sha256) = path.rsplit_once('/')?;
    let is_sum = sha256.len() == 64 && sha256.bytes().all(|b| b.is_ascii_hexdigit());
    (is_sum && folder.eq_ignore_ascii_case(COPIES)).then_some(sha256)
}

/// Whether a path can be the record of a result, or of an older version of one.
pub fn is_record(path: &str) -> bool {
    let is_inside = path
        .strip_prefix(ARTIFACTS)
        .is_some_and(|rest| rest.starts_with('/'));
    is_inside && path.ends_with(".json")
}

/// What each file of every version of every result is called, by its SHA-256.
#[derive(Debug, Clone, Default)]
pub struct Names(HashMap<String, BTreeSet<String>>);

impl Names {
    /// Those of a project. A record that cannot be read names nothing.
    pub fn of(root: &Path) -> Self {
        let inside = |folder: &str| {
            let all = std::fs::read_dir(folder::locate(root, folder));
            let names = all.into_iter().flatten().flatten().map(|e| e.file_name());
            let paths = names.map(|name| format!("{folder}/{}", name.to_string_lossy()));
            paths.collect::<Vec<_>>()
        };
        let older = inside(OLDER);
        let older = older.iter().flat_map(|folder| inside(folder));
        let mut all = Self::default();
        for path in inside(ARTIFACTS).into_iter().chain(older) {
            if is_record(&path)
                && let Ok(Some(bytes)) = folder::read_file(root, &path)
            {
                all.add(&bytes);
            }
        }
        all
    }

    /// Takes in what one more record says.
    pub fn add(&mut self, record: &[u8]) {
        #[derive(Deserialize)]
        struct Named {
            path: String,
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
        if let Ok(Record::Newest { latest: version } | Record::Older(version)) =
            serde_json::from_slice(record)
        {
            for file in version.files {
                self.0.entry(file.sha256).or_default().insert(file.path);
            }
        }
    }

    /// Absent when no record says what it is.
    pub fn get(&self, sha256: &str) -> Option<&BTreeSet<String>> {
        self.0.get(sha256)
    }
}
