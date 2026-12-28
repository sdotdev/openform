//! Skills that the user brings: folders with a `SKILL.md` (decision 0045).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Everything that an agent can get of one skill. The user's yes is for exactly this.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct SkillText {
    /// Small letters, digits and single hyphens.
    pub name: String,
    /// What it is for and when to use it. Every agent of the project gets this at its start.
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licence: Option<String>,
    /// What it says it needs, such as a program or the internet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compatibility: Option<String>,
    /// The tools that it wants used without a question. openform shows this and never
    /// does it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_tools: Option<String>,
    /// `SKILL.md` comes first, and the others by their paths.
    pub files: Vec<SkillFile>,
    /// What is in the folder and no agent gets.
    pub left_out: Vec<SkillLeftOut>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkillFile {
    /// Inside the skill's folder, with "/" on every system.
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkillLeftOut {
    pub path: String,
    pub why: String,
}

/// Something in a skill that the user should look at. None of these is a verdict.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkillNote {
    pub kind: SkillNoteKind,
    pub path: String,
    /// Counted from 1.
    pub line: u32,
    /// The address or the line itself, or what is unusual.
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum SkillNoteKind {
    /// A file that is a program.
    Program,
    WebAddress,
    /// A line about keys, passwords, settings of AI programs, or running what was downloaded.
    Delicate,
    /// Something that the format wants otherwise, and that openform can live with.
    Unusual,
}

/// A skill as the user looks at it before the yes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct SkillReview {
    /// Where it really is, when a link led there.
    pub folder: String,
    /// Give it back with `keep_skill`, so that the yes is for what was seen.
    pub sha256: String,
    pub skill: SkillText,
    pub notes: Vec<SkillNote>,
    /// Of the kinds that have more notes than `notes` holds, how many more.
    pub more_notes: Vec<SkillMoreNotes>,
    /// Where the one with this name that openform keeps came from, and where it is on.
    /// A yes takes its place there too. Absent when none has the name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kept: Option<SkillKeptNow>,
    /// The one with this name that openform keeps now, when it is another.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub earlier: Option<Box<SkillText>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkillKeptNow {
    pub folder: String,
    /// The ids of the projects where it is on.
    pub on_in: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkillMoreNotes {
    pub kind: SkillNoteKind,
    pub count: u32,
}

/// One that the user said yes to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct KeptSkill {
    pub name: String,
    pub description: String,
    pub sha256: String,
    /// Where it came from. It can be gone by now.
    pub folder: String,
    #[ts(type = "string")]
    pub kept_at: jiff::Timestamp,
    /// Whether the agents of the project that was asked about get it.
    pub on: bool,
}

/// A folder with a `SKILL.md` that openform came across, and that nobody looked at yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct FoundSkill {
    /// The folder's own name. What is in it is not read yet.
    pub name: String,
    pub folder: String,
    /// It came with the project, so somebody else may have made it.
    pub in_project: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Skills {
    pub kept: Vec<KeptSkill>,
    pub found: Vec<FoundSkill>,
}
