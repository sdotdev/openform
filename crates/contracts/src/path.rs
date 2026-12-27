//! A file inside the project folder.

use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::kept_by_windows;

/// A path from the project folder, with `/` between its parts, on every system.
///
/// Every path that a project or an agent names is one of these, so none can
/// leave the folder, or reach a place where a file would be obeyed: openform's
/// own corner, or git's.
#[derive(Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(type = "string")]
pub struct ProjectPath(String);

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "\"{0}\" is not a path that openform can use inside a project on every system. Rename it or choose another."
)]
pub struct BadPath(pub String);

fn part_is_safe(part: &str) -> bool {
    let lower = part.to_ascii_lowercase();
    // Windows also answers to short names, such as GIT~1 for ".git".
    let short = |stem: &str| {
        lower
            .strip_prefix(stem)
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    };
    let device = lower.split('.').next().unwrap_or_default().trim_end();
    !part.is_empty()
        // Covers "." and "..". Windows drops a dot or space at the end, so
        // ".git." would be ".git".
        && !part.ends_with(['.', ' '])
        && !part.contains(|c: char| c.is_control() || unseen(c) || "\\:<>\"|?*".contains(c))
        && lower != ".git"
        && lower != ".openform"
        && !short("git~")
        && !short("openfo~")
        && !kept_by_windows(device)
}

/// Letters that show nothing. macOS drops some of them, so ".g\u{200C}it" would
/// be ".git" there, and the others can make one name look like another.
fn unseen(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}')
}

impl ProjectPath {
    pub fn as_str(&self) -> &str {
        &self.0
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
