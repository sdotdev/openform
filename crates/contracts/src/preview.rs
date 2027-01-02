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
    /// The next click in the preview is taken as what the user means.
    pub picking: bool,
    /// What was clicked, until picking is turned on or off again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub picked: Option<PreviewPick>,
    /// Whether the pages can be used from another device: plain pages only.
    pub can_share: bool,
    /// Serving to the local network, once the user has asked for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub share: Option<PreviewShare>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "share", rename_all = "snake_case")]
pub enum PreviewShare {
    /// The address to open on the other device. It carries the key to it.
    On { url: String },
    /// This computer has no address on a local network.
    NoNetwork,
}

/// The serial port that the preview's page has, which openform joins to a board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct AppSerial {
    /// The speed at which the page opened the port, or nothing while it is closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub baud: Option<u32>,
    /// What the page sent since the last call. The page is the project's, so it
    /// can send anything.
    pub text: String,
}

/// What the preview's page says was clicked. The page is the project's, so this
/// can be invented: it is only ever a file that is in the project, and a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "found", rename_all = "snake_case")]
pub enum PreviewPick {
    Source {
        file: String,
        line: u32,
    },
    /// openform cannot tell which file it comes from.
    Unknown,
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
    Starting,
    /// It is being ended.
    Stopping,
    On {
        /// On this computer only. What it serves is the project's, not openform's.
        url: String,
    },
}
