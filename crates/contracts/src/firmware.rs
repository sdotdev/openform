//! What building a project's firmware came to.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::command::SavedResult;

/// One thing that stops the build, with where it is when the compiler says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Mistake {
    /// A path inside the project, such as `firmware/arm.ino`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
    pub text: String,
}

/// Either the firmware was saved and there is no mistake, or nothing was saved
/// and there is at least one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct FirmwareBuild {
    pub mistakes: Vec<Mistake>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved: Option<SavedResult>,
    /// The program's size, and the most that the board takes.
    pub flash_bytes: u32,
    pub flash_most: u32,
    /// The memory it needs before it runs, and what the board has.
    pub ram_bytes: u32,
    pub ram_most: u32,
}

/// What a running build is at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum BuildStage {
    /// The files of the sketch.
    Sketch,
    /// The libraries and the files of Arduino itself.
    Arduino,
    /// Putting them together.
    Link,
}

/// How far a running build is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct BuildStep {
    pub stage: BuildStage,
    /// Files of this stage that are built, and how many it has. Both 0 while linking.
    pub done: u32,
    pub total: u32,
    /// The file that was begun last, by its name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
}
