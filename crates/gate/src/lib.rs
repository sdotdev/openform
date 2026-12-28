//! Everything that openform does to the user's computer goes through one gate:
//! starting a program, writing outside its own files, using the network or a
//! device, and fetching a program.
//!
//! - [`Gate::ask`] puts the question to the user and waits. The answer is a
//!   [`Permit`], and only a permit can do the thing.
//! - [`Folder`] keeps to one folder, whatever links are put in it.
//! - [`Keychain`] keeps secrets where the system keeps them.
//!
//! What the user does by hand is not asked about, such as editing a project.
//! What an outside agent does in its own program cannot pass this gate. The user
//! is told so before it starts (see [`Agent`]). `docs/decisions/0010-gate.md`
//! says why.

mod agent;
mod copies;
mod folder;
mod gate;
mod secret;
mod wanted;

pub use agent::{Agent, Sandbox};
pub use copies::{InCrew, WorkCopy};
pub use folder::{Folder, FolderError, place};
pub use gate::{Asking, BadAnswer, EnginePermit, Gate, History, NotAllowed, Permit, Refused};
pub use secret::{Keychain, KeychainError, Memory, Secret, System, hide};
pub use wanted::{Wanted, is_hidden, plain};
