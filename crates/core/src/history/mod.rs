//! Everything that happened, saved as it happens.
//!
//! Each stream has a folder of its own in openform's data folder, and in it one
//! SQLite file. A project's history follows the project's id, so moving or
//! editing the project folder does not touch it. See
//! `docs/decisions/0007-event-history.md`.
//!
//! An event is confirmed when [`Stream::add`] returns. It has its `sequence`
//! then, and only then is it shown. Text goes in through [`Stream::text`], which
//! shows it at once and saves it a moment later.

mod db;
mod error;
mod feed;
#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod kills;
mod mark;
mod pages;
mod place;
mod ranges;
mod said;
mod salvage;
mod sessions;
mod stream;
#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests;
mod text;
mod unfinished;

use std::sync::{Mutex, MutexGuard, PoisonError};

pub use db::Saved;
pub use error::HistoryError;
pub use feed::Feed;
pub use place::{History, Mode, Opened};
pub use said::said;
pub use salvage::Damage;
pub use stream::{Claim, Stream};
pub use text::Text;

/// A panic elsewhere must not stop the history. What it guards is put right
/// before anything can panic.
fn hold<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
