//! The part of openform that does the work. It knows nothing about the desktop
//! shell (decision 0001), so a test can drive all of it without a window.

mod error;
mod files;
mod folder;
mod handler;
pub mod history;
mod journal;
pub mod mass;
mod registry;
mod rules;
mod store;
pub mod units;
mod upgrade;

pub use error::ProjectError;
pub use handler::Core;
pub use store::ProjectStore;
