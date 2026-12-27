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

/// Two names that are one file on Windows or macOS come out the same.
///
/// macOS also takes a few other letters for plain ones, such as the old long s.
fn folded(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars().flat_map(char::to_lowercase) {
        match c {
            '\u{17F}' => out.push('s'),
            '\u{FB00}' => out.push_str("ff"),
            '\u{FB01}' => out.push_str("fi"),
            '\u{FB02}' => out.push_str("fl"),
            '\u{FB03}' => out.push_str("ffi"),
            '\u{FB04}' => out.push_str("ffl"),
            '\u{FB05}' | '\u{FB06}' => out.push_str("st"),
            c => out.push(c),
        }
    }
    out
}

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
            .chain(&["openform.json", "brief.md"])
            .any(|name| {
                // Windows also answers to short names: REQUIR~1, and RE4F1C~1 when
                // there are many alike.
                let short = first.split_once('~').is_some_and(|(stem, n)| {
                    let hashed = || {
                        stem.get(..2) == name.get(..2)
                            && stem.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
                    };
                    stem.len() == 6
                        && n.starts_with(|c: char| c.is_ascii_digit())
                        && (name.starts_with(stem) || hashed())
                });
                first == *name || short
            })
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
