//! A file inside the project folder.

use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::kept_by_windows;
use crate::obeyed::{folded, is_name, unseen};

/// A path from the project folder, with `/` between its parts, on every system.
///
/// Every path that a project or an agent names is one of these, so none can
/// leave the folder, or reach openform's own corner or git's. It can name a file
/// that some program obeys, because a project may hold those. Whoever writes asks
/// `obeyed::why` first.
#[derive(Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(type = "string")]
pub struct ProjectPath(String);

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "\"{0}\" is not a path that openform can use inside a project on every system. Rename it or choose another."
)]
pub struct BadPath(pub String);

/// Whether a folder of this name is openform's own corner in a project.
pub fn is_openforms(name: &str) -> bool {
    is_name(&folded(name), ".openform")
}

/// Whether a folder of this name is git's own or openform's.
pub fn is_private(name: &str) -> bool {
    is_name(&folded(name), ".git") || is_openforms(name)
}

fn part_is_safe(part: &str) -> bool {
    let lower = folded(part);
    let device = lower.split('.').next().unwrap_or_default().trim_end();
    !part.is_empty()
        // Covers "." and "..". Windows drops a dot or space at the end.
        && !part.ends_with(['.', ' '])
        && !part.contains(|c: char| c.is_control() || unseen(c) || "\\:<>\"|?*".contains(c))
        && !is_private(part)
        && !kept_by_windows(device)
}

/// The folders of a project that hold its records, one file for each.
pub const RECORD_FOLDERS: [&str; 10] = [
    "parts",
    "materials",
    "requirements",
    "tasks",
    "instances",
    "joints",
    "wires",
    "friction",
    "simulations",
    "artifacts",
];

impl ProjectPath {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The same for every spelling of one file.
    pub fn folded(&self) -> String {
        folded(&self.0)
    }

    /// Whether openform keeps its own records there. Only the core writes those.
    pub fn is_a_records(&self) -> bool {
        let first = folded(self.0.split('/').next().unwrap_or_default());
        RECORD_FOLDERS
            .iter()
            .chain(&["openform.json", "brief.md", "dossier.json"])
            .any(|name| is_name(&first, name))
    }
}

impl TryFrom<String> for ProjectPath {
    type Error = BadPath;
    fn try_from(text: String) -> Result<Self, BadPath> {
        if text.split('/').all(part_is_safe) {
            Ok(Self(text))
        } else {
            Err(BadPath(text))
        }
    }
}

impl std::str::FromStr for ProjectPath {
    type Err = BadPath;
    fn from_str(text: &str) -> Result<Self, BadPath> {
        text.to_owned().try_into()
    }
}

impl From<ProjectPath> for String {
    fn from(path: ProjectPath) -> String {
        path.0
    }
}

impl fmt::Display for ProjectPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl fmt::Debug for ProjectPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ProjectPath({})", self.0)
    }
}
