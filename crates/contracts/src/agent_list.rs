//! Agents that openform does not know: those of the public list, and any program that
//! the user names. What is said of one here are its publisher's words.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct AgentList {
    /// The address that it comes from.
    pub source: String,
    /// When it was fetched. Absent when it never was: then the list is empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(type = "string")]
    pub fetched: Option<jiff::Timestamp>,
    pub agents: Vec<ListedAgent>,
    /// Entries that openform cannot use, each with the reason.
    pub left_out: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct ListedAgent {
    pub id: String,
    pub name: String,
    pub version: String,
    pub about: String,
    pub publishers: Vec<String>,
    /// Empty when it names none.
    pub licence: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licence_page: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<String>,
    /// How it comes to this computer. Empty when it cannot.
    pub ways: Vec<AgentWay>,
    /// Whether the user has added it, perhaps in another version.
    pub added: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum AgentWay {
    /// A file to download and unpack. This version of openform cannot do that yet.
    Archive,
    Npx,
    Uvx,
}

/// Which one to describe or add.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "from", rename_all = "snake_case")]
pub enum AgentFrom {
    /// Out of the list as it was last fetched.
    List { id: String, way: AgentWay },
    /// A program that is on this computer.
    Program {
        name: String,
        /// The whole path.
        path: String,
        args: Vec<String>,
    },
}

/// All that a yes is for. Show it whole before the user says it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct DescribedAgent {
    /// Stands for everything here but `changes` and `cannot_add`.
    pub fingerprint: String,
    /// Its short name once it is added, as in `start_session`.
    pub provider: String,
    pub name: String,
    /// Absent, like `publishers` and `licence`, for a program that the user named.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub publishers: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download: Option<String>,
    /// The program and what follows it.
    pub command: Vec<String>,
    /// The settings that it is started with.
    #[ts(type = "Record<string, string>")]
    pub settings: BTreeMap<String, String>,
    /// Of the program or the download. Absent when there is none to compare with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    pub warnings: Vec<String>,
    /// What is different from the one that the user added earlier.
    pub changes: Vec<String>,
    /// Why this version of openform, or this computer, cannot add it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cannot_add: Option<String>,
}
