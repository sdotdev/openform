//! Names for things. Each kind of id is its own type, so a task id cannot be
//! passed where a run id is wanted.

use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const MAX_ID_LENGTH: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error(
    "\"{0}\" is not a usable id. Use 1 to 64 letters, digits, hyphens or underscores, and no name that Windows keeps for itself."
)]
pub struct BadId(pub String);

/// Ids are used as file names on every system, so the allowed letters are few.
fn check(text: &str) -> bool {
    (1..=MAX_ID_LENGTH).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && !text.starts_with('-')
        && !kept_by_windows(text)
}

/// Windows treats these as devices, even with an ending such as `.json`.
pub(crate) fn kept_by_windows(text: &str) -> bool {
    let name = text.to_ascii_lowercase();
    let numbered = |stem| {
        name.strip_prefix(stem)
            .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
    };
    matches!(name.as_str(), "con" | "prn" | "aux" | "nul") || numbered("com") || numbered("lpt")
}

macro_rules! ids {
    ($($(#[$doc:meta])* $name:ident),+ $(,)?) => {$(
        $(#[$doc])*
        #[derive(Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
        #[serde(try_from = "String", into = "String")]
        #[ts(type = "string")]
        pub struct $name(String);

        impl $name {
            /// A new id. Ids made later sort later.
            #[allow(clippy::new_without_default)]
            pub fn new() -> Self {
                Self(uuid::Uuid::now_v7().to_string())
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl TryFrom<String> for $name {
            type Error = BadId;
            fn try_from(text: String) -> Result<Self, BadId> {
                if check(&text) { Ok(Self(text)) } else { Err(BadId(text)) }
            }
        }

        impl std::str::FromStr for $name {
            type Err = BadId;
            fn from_str(text: &str) -> Result<Self, BadId> {
                text.to_owned().try_into()
            }
        }

        impl From<$name> for String {
            fn from(id: $name) -> String {
                id.0
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl fmt::Debug for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}({})", stringify!($name), self.0)
            }
        }
    )+};
}

ids! {
    /// One event, for good. A repeat is ignored.
    EventId,
    /// One request from the screen. A retry carries the same id and runs once. It
    /// starts with the time, as `new` makes it here and `newCommandId` does in
    /// TypeScript. The history relies on that after a repair.
    CommandId,
    ProjectId,
    /// One go at a goal by a crew.
    RunId,
    TaskId,
    /// One try at a task. A retry of the task is a new attempt.
    AttemptId,
    AgentId,
    /// One conversation with an agent program. openform makes this id; the
    /// provider's own name for it stays in the adapter.
    SessionId,
    /// One prompt and everything until its end.
    TurnId,
    PartId,
    MaterialId,
    RequirementId,
    DrawingId,
    /// One question put to the user, whoever asked it.
    ApprovalId,
    /// One real piece of a part.
    InstanceId,
    /// Unique within its part.
    PinId,
    WireId,
    JointId,
    /// What is known about two materials rubbing together.
    FrictionId,
    ArtifactId,
    /// An entry in the library's list of sources, with its title, link and licence.
    SourceId,
    /// One saved run of the digital twin.
    SimulationId,
    ConflictId,
    /// Something that was written and not taken into the project.
    SetAsideId,
    ReservationId,
}
