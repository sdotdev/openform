//! The files in a project's folder, as the user looks at them.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::path::ProjectPath;
use crate::record::Revision;

/// What one folder of a project holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct FolderList {
    /// Folders first, then by name.
    pub entries: Vec<FileEntry>,
    /// How many more there are than are listed here.
    pub left_out: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct FileEntry {
    pub name: String,
    /// What to list or read next. Absent when openform does not open it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<ProjectPath>,
    /// A link that stays in the project is shown as what it leads to.
    pub kind: EntryKind,
    /// In bytes, of a file that can be read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "number")]
    pub size: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub withheld: Option<Withheld>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Folder,
    File,
    /// A link that openform does not follow.
    Link,
    /// Such as a pipe.
    Other,
}

/// Why something that is there is not opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Withheld {
    /// Git's own folder, or openform's.
    Private,
    /// A link that leads out of the project, or is written as a full path.
    Outside,
    /// Its name cannot be used on every system.
    Name,
    /// Not an ordinary file, or the system refused.
    Other,
}

/// One file of a project, to be read on screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ProjectFile {
    pub path: ProjectPath,
    /// Of the whole file, in bytes.
    #[ts(type = "number")]
    pub size: u64,
    /// The first `cap` bytes of it. Absent when it is binary or withheld.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    pub binary: bool,
    /// Whether the file goes on after `text`.
    pub cut: bool,
    pub cap: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub withheld: Option<Withheld>,
    /// Of the contents, to save against. Present only when `write_file` takes this
    /// file: text, whole, and not one that openform keeps itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revision: Option<Revision>,
}
