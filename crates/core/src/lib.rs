//! The part of openform that does the work. It knows nothing about the desktop
//! shell (decision 0001), so a test can drive all of it without a window.

mod agents;
mod aside;
mod buying;
mod engines;
mod error;
mod example;
mod files;
mod folder;
#[allow(dead_code)] // WIP
mod git;
mod handler;
pub mod history;
mod journal;
pub mod leave_out;
pub mod mass;
mod offers;
mod older;
mod recorder;
mod registry;
mod rules;
mod store;
pub mod units;
mod upgrade;
mod watch;

pub use agents::{Heard, Seat};
pub use error::ProjectError;
pub use handler::Core;
pub use store::{Figures, Judged, ProjectStore, judge_buying};

use std::sync::{Mutex, MutexGuard, PoisonError};

/// A panic in one command must not stop every later one.
fn hold<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
