//! The engines: large tools that openform fetches the first time they are
//! needed, and what takes their place on disk.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::kinds::ExactProgram;

/// One engine, with all that the screen has to show before its Download button
/// may count as the user's yes (decision 0010).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Engine {
    pub id: String,
    pub name: String,
    pub version: String,
    /// The licence's name, such as "GPL-3.0".
    pub licence: String,
    /// Where it comes from, as a person reads it.
    pub source: String,
    /// What is fetched and run, each with its version and checksum.
    pub programs: Vec<ExactProgram>,
    /// Every host the download may reach, also one a redirect leads to.
    pub hosts: Vec<String>,
    #[ts(type = "number")]
    pub download_bytes: u64,
    #[ts(type = "number")]
    pub installed_bytes: u64,
    pub state: EngineState,
    /// How much has arrived, while it downloads or after it was stopped.
    #[ts(type = "number")]
    pub received_bytes: u64,
    /// What older versions and cut-off removals left on disk.
    #[ts(type = "number")]
    pub leftover_bytes: u64,
    /// Why it failed, and what to do.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum EngineState {
    Absent,
    /// Something the user started needs it, and they were not asked yet.
    Wanted,
    Downloading,
    Installed,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Engines {
    pub list: Vec<Engine>,
    /// What openform's caches take on disk.
    #[ts(type = "number")]
    pub cache_bytes: u64,
}
