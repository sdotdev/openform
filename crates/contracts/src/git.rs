//! A project that is kept in Git as well, for other programs to read.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What there is of it now.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct GitNow {
    pub kept: GitKept,
    /// The newest commit, whoever made it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub newest: Option<GitCommit>,
    /// What did not go into the last commit that openform made or tried to make since
    /// the project was opened.
    pub left_out: Vec<GitLeftOut>,
    /// Why the last one that openform tried to make was not made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trouble: Option<GitTrouble>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "how", rename_all = "snake_case")]
pub enum GitKept {
    /// The project is in no repository.
    No,
    /// openform made the repository, and with `on` it adds commits by itself. `name` is
    /// what they say made them.
    ByOpenform { on: bool, name: String },
    /// The repository is the user's own, so openform adds a commit only when it is asked
    /// to. Say which branch gets it before the user presses.
    /// When the repository's folder is above the project, `above` is where, and other
    /// files than the project's are in it.
    WhenAsked {
        branch: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        above: Option<String>,
    },
    /// openform cannot add to the repository that the project is in.
    Cannot { trouble: GitTrouble },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct GitCommit {
    pub id: String,
    /// The first line of what it says.
    pub subject: String,
    #[ts(type = "string")]
    pub at: jiff::Timestamp,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct GitLeftOut {
    /// A folder ends with `/`, and stands for everything in it.
    pub path: String,
    pub why: String,
}

/// In words for the user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct GitTrouble {
    pub message: String,
    pub next_step: String,
}
