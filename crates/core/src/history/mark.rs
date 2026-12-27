//! A small file beside each history, which says how much was confirmed.
//!
//! When part of the journal is damaged or missing, SQLite leaves out everything
//! after it, and the history looks whole. This file then says otherwise. It has
//! two parts, each with a checksum that also covers whose history it is:
//!
//! - How much was saved. Written after each saving and not flushed, because it is
//!   only a lower limit: it is never ahead of the history, and it survives the end
//!   of the program.
//! - When commands were claimed. Written before a claim is saved, and flushed
//!   before anyone is told that a command may run, so that a repair knows of every
//!   command that it may have missed.

use std::fs::{self, File};
use std::io::{self, Read as _, Seek as _, SeekFrom, Write as _};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use openform_contracts::event::StreamId;

use super::db;
use super::error::HistoryError;
use super::ranges::{MOST, Ranges, made_at};
use crate::files;

/// How long another program may keep the file from being read.
const PATIENCE: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Confirmed {
    /// How often something was saved. Commands count too, not only events.
    pub saves: u64,
    pub head: u64,
}

/// Both parts are rows of numbers with their checksum at the end. The second one
/// starts with how many stretches there are.
const SAVED: usize = 3;
const CLAIMED: usize = 1 + 2 * MOST + 1;

pub struct Mark {
    file: File,
    of: StreamId,
    /// A claim was written that is not flushed yet.
    claimed: bool,
}

pub fn place(history: &Path) -> PathBuf {
    history.with_extension("confirmed")
}

/// Call it before the history gets its name, so that no history is without one.
pub fn make(
    history: &Path,
    of: &StreamId,
    confirmed: Confirmed,
    claimed: &Ranges,
) -> io::Result<()> {
    let mut bytes = saved(of, confirmed);
    bytes.extend(claims(of, claimed));
    files::write(&place(history), &bytes)
}

/// What was confirmed, and when commands were claimed. Each is missing when that
/// part is missing or damaged, or belongs to another history.
///
/// It fails when the file is there and cannot be read. That says nothing about the
/// history: a virus scanner may be holding it.
pub fn read(
    history: &Path,
    of: &StreamId,
) -> Result<(Option<Confirmed>, Option<Ranges>), HistoryError> {
    let bytes = || {
        let begun = Instant::now();
        loop {
            match fs::read(place(history)) {
                Ok(bytes) => return Ok(bytes),
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
                Err(_) if begun.elapsed() < PATIENCE => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(e) => return Err(e),
            }
        }
    };
    let mut found = (None, None);
    // Another window may be writing it at this moment.
    for _ in 0..20 {
        let bytes = bytes()?;
        let (first, second) = bytes.split_at(bytes.len().min(SAVED * 8));
        found = (read_saved(of, first), read_claims(of, second));
        if found.0.is_some() && found.1.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    Ok(found)
}

impl Mark {
    pub fn open(history: &Path, of: &StreamId) -> io::Result<Self> {
        let file = File::options()
            .read(true)
            .write(true)
            .open(place(history))?;
        Ok(Self {
            file,
            of: of.clone(),
            claimed: false,
        })
    }

    /// Call it after the commit, when others may go on. If this fails, the old
    /// number stays, and that is still a lower limit. A claim is in the history as
    /// well, so only a power cut together with other damage could lose it then.
    pub fn write(&mut self, confirmed: Confirmed) {
        if self.file.rewind().is_ok() {
            let _ = self.file.write_all(&saved(&self.of, confirmed));
        }
        if std::mem::take(&mut self.claimed) {
            let _ = self.file.sync_data();
        }
    }

    /// Notes when a command was made that is about to be claimed. Call it inside
    /// the transaction, so that two windows never do this at once.
    pub fn claim(&mut self, id: &str) -> io::Result<()> {
        let start = SeekFrom::Start(SAVED as u64 * 8);
        let mut bytes = Vec::new();
        self.file.seek(start)?;
        self.file.read_to_end(&mut bytes)?;
        let unreadable = "the file that says what was confirmed cannot be read";
        let mut claimed =
            read_claims(&self.of, &bytes).ok_or_else(|| io::Error::other(unreadable))?;
        let made = made_at(id);
        if claimed.add(made, made) {
            self.file.seek(start)?;
            self.file.write_all(&claims(&self.of, &claimed))?;
            self.claimed = true;
        }
        Ok(())
    }
}

fn saved(of: &StreamId, Confirmed { saves, head }: Confirmed) -> Vec<u8> {
    row(of, &[saves, head])
}

fn read_saved(of: &StreamId, bytes: &[u8]) -> Option<Confirmed> {
    let found = numbers(of, bytes, SAVED)?;
    Some(Confirmed {
        saves: found[0],
        head: found[1],
    })
}

fn claims(of: &StreamId, claimed: &Ranges) -> Vec<u8> {
    let mut numbers = [0; CLAIMED - 1];
    numbers[0] = claimed.all().len() as u64;
    for (n, (from, to)) in claimed.all().iter().enumerate() {
        numbers[1 + 2 * n] = *from;
        numbers[2 + 2 * n] = *to;
    }
    row(of, &numbers)
}

fn read_claims(of: &StreamId, bytes: &[u8]) -> Option<Ranges> {
    let found = numbers(of, bytes, CLAIMED)?;
    let count = usize::try_from(found[0]).ok()?;
    let mut claimed = Ranges::default();
    for [from, to] in found[1..].as_chunks().0.iter().take(count) {
        claimed.add(*from, *to);
    }
    Some(claimed)
}

fn row(of: &StreamId, numbers: &[u64]) -> Vec<u8> {
    let mut bytes: Vec<u8> = numbers.iter().flat_map(|n| n.to_be_bytes()).collect();
    bytes.extend(sum(of, &bytes));
    bytes
}

fn numbers(of: &StreamId, bytes: &[u8], count: usize) -> Option<Vec<u64>> {
    let (numbers, found) = bytes.split_at_checked((count - 1) * 8)?;
    let number = |bytes: &[u8; 8]| u64::from_be_bytes(*bytes);
    (sum(of, numbers) == *found).then(|| numbers.as_chunks().0.iter().map(number).collect())
}

/// With the history's own name in it, so that the file of another project is
/// never believed.
fn sum(of: &StreamId, bytes: &[u8]) -> [u8; 8] {
    let name = match of {
        StreamId::App => "app",
        StreamId::Project { project_id } => project_id.as_str(),
    };
    db::checksum(&[bytes, name.as_bytes()].concat()).to_be_bytes()
}
