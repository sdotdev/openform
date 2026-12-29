//! The part of openform that does the work. It knows nothing about the desktop
//! shell (decision 0001), so a test can drive all of it without a window.

mod agents;
mod aside;
pub mod asks;
mod board;
pub mod browse;
mod buying;
pub mod copies;
mod crews;
mod engines;
mod error;
mod example;
mod files;
mod firmware;
mod folder;
mod git;
mod guide;
mod handler;
pub mod history;
mod journal;
mod keep;
pub mod leave_out;
pub mod look;
pub mod mass;
mod offers;
mod older;
pub mod open_in;
mod owner;
mod preview;
mod recorder;
mod registry;
mod rules;
mod selling;
pub mod skills;
mod store;
pub mod units;
mod upgrade;
mod watch;

pub use agents::{Computer, Heard, Opening, Seat};
pub use asks::Next;
pub use crews::Crews;
pub use error::ProjectError;
pub use handler::Core;
pub use preview::preview_keeps;
pub use store::{Figures, Judged, ProjectStore, join_buying, revision};

use std::sync::{Mutex, MutexGuard, PoisonError};

/// A panic in one command must not stop every later one.
fn hold<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
