//! A small file beside each history, which says how much was confirmed.
//!
//! When part of the journal is damaged or missing, SQLite leaves out everything
//! after it, and the history looks whole. This number then says otherwise. It is
//! written after each saving and not flushed, because it is only a lower limit:
//! it is never ahead of the history, and it survives the end of the program.

use std::fs::{self, File};
use std::io::{self, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::db;
use crate::files;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Confirmed {
    /// How often something was saved. Commands count too, not only events.
    pub saves: u64,
    pub head: u64,
}

pub struct Mark(File);

pub fn place(history: &Path) -> PathBuf {
    history.with_extension("confirmed")
}

/// Call it before the history gets its name, so that no history is without one.
pub fn make(history: &Path, confirmed: Confirmed) -> io::Result<()> {
    files::write(&place(history), &bytes(confirmed))
}

/// Nothing when it is missing or damaged.
pub fn read(history: &Path) -> Option<Confirmed> {
    // Another window may be writing it at this moment.
    for _ in 0..20 {
        let found = fs::read(place(history)).ok()?;
        if found.len() == 24 {
            let number = |n: usize| {
                found[n * 8..][..8]
                    .iter()
                    .fold(0, |n, b| n << 8 | u64::from(*b))
            };
            let confirmed = Confirmed {
                saves: number(0),
                head: number(1),
            };
            if bytes(confirmed)[..] == found[..] {
                return Some(confirmed);
            }
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    None
}

impl Mark {
    pub fn open(history: &Path) -> io::Result<Self> {
        File::options().write(true).open(place(history)).map(Self)
    }

    /// If this fails, the old number stays, and that is still a lower limit.
    pub fn write(&mut self, confirmed: Confirmed) {
        if self.0.rewind().is_ok() {
            let _ = self.0.write_all(&bytes(confirmed));
        }
    }
}

fn bytes(Confirmed { saves, head }: Confirmed) -> [u8; 24] {
    let mut bytes = [0; 24];
    bytes[..8].copy_from_slice(&saves.to_be_bytes());
    bytes[8..16].copy_from_slice(&head.to_be_bytes());
    let sum = db::checksum(&bytes[..16]);
    bytes[16..].copy_from_slice(&sum.to_be_bytes());
    bytes
}
