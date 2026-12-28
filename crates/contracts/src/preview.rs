//! The preview of a project's own pages.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::ProjectId;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PreviewNow {
    pub project_id: ProjectId,
    pub state: PreviewState,
    /// Whether the project has what a preview needs, so that the screen offers one.
    pub available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum PreviewState {
    /// Nothing runs.
    Off {
        /// Why it is not running, when the user did not stop it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        why: Option<String>,
        /// What the project's own code said of it. These are not openform's words,
        /// so show them apart and say whose they are.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        project_said: Option<String>,
    },
    /// The question to the user is open.
    Asking,
    Starting,
    /// It is being ended.
    Stopping,
    On {
        /// On this computer only. What it serves is the project's, not openform's.
        url: String,
    },
}
