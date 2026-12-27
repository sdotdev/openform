//! Saves what can still be read from a damaged history.
//!
//! The damaged file is never written to. Everything readable goes into a new
//! file, which counts from the moment it gets its name.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use openform_contracts::event::{Context, Draft, Event, Source, StreamId};
use openform_contracts::id::CommandId;
use openform_contracts::kinds::{Body, Problem, ProblemKind, ProblemReported};
use rusqlite::Connection;

use super::db::{self, Ready};
use super::error::HistoryError;
use super::pages::{self, Cell, Row};
use crate::files;

/// What a repair did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Damage {
    /// The damaged file, left as it was found.
    pub kept: PathBuf,
    pub saved: u64,
    /// How many events are known to be missing. There may be more, when the
    /// damaged part is also the part that would have told.
    pub lost: u64,
}

/// Makes `new` from what can be read in `damaged`. `work` is a folder that may
/// be filled and thrown away.
pub fn salvage(
    damaged: &Path,
    new: &Path,
    work: &Path,
    stream: &StreamId,
    now: jiff::Timestamp,
) -> Result<Damage, HistoryError> {
    fs::create_dir_all(work)?;
    let copy = work.join("copy.db");
    fs::copy(damaged, &copy)?;
    let journal = with_ending(damaged, "-wal");
    if journal.exists() {
        fs::copy(journal, with_ending(&copy, "-wal"))?;
    }

    let draft = work.join("new.db");
    let mut to = db::make(&draft)?;
    let change = to.transaction()?;
    let mut head = 0;
    let size = take_in_journal(&copy, &work.join("empty.db"))?;
    let bytes = fs::read(&copy)?;
    // Only where each one is, so that they are not all in memory twice.
    let mut found = BTreeMap::new();
    for place in pages::places(&bytes, size) {
        let Some(row) = pages::row(&bytes, size, place) else {
            continue;
        };
        if event_in(&row, stream).is_some() {
            found.entry(row.number).or_insert(place);
        }
        if let [Cell::Text(id), Cell::Number(at), reply] = &row.cells[..]
            && let Ok(id) = CommandId::try_from(id.clone())
        {
            rescue_command(&change, &id, *at, reply)?;
        }
    }
    let last = found.last_key_value().map_or(0, |(n, _)| db::unsigned(*n));
    let lost = last.saturating_sub(found.len() as u64);
    for place in found.into_values() {
        if let Some(row) = pages::row(&bytes, size, place)
            && let Some((event, json)) = event_in(&row, stream)
        {
            db::add_rescued(&change, &mut head, &event, &json)?;
        }
    }
    let saved = head;

    let context = Context {
        project_id: match stream {
            StreamId::App => None,
            StreamId::Project { project_id } => Some(project_id.clone()),
        },
        ..Context::default()
    };
    let missing = match lost {
        0 => "Some of it may be missing".into(),
        1 => "At least 1 entry is missing".into(),
        n => format!("At least {n} entries are missing"),
    };
    let told = Body::ProblemReported(ProblemReported {
        problem: Problem {
            kind: ProblemKind::Other,
            message: format!(
                "This history was damaged, and may be incomplete. {missing}. openform saved what it could read, and kept the damaged file. Your project's own files are not affected."
            ),
        },
        retrying: false,
    });
    let told = Ready::new(Draft::new(Source::Live, now, context, told))?;
    db::add(&change, &mut head, &told, "")?;
    change.commit()?;
    to.close().map_err(|(_, e)| e)?;
    files::replace(&draft, new)?;
    if let Some(folder) = new.parent() {
        files::flush_folder(folder)?;
    }
    fs::remove_dir_all(work)?;
    Ok(Damage {
        kept: damaged.to_owned(),
        saved,
        lost,
    })
}

pub fn with_ending(path: &Path, ending: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(ending);
    name.into()
}

/// Moves what is still in the journal into the file, and gives the page size.
fn take_in_journal(copy: &Path, empty: &Path) -> Result<usize, HistoryError> {
    let fold = || -> Result<(), HistoryError> {
        let db = db::connect(copy)?;
        db.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))?;
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?;
        Ok(())
    };
    db::make(empty)?.close().map_err(|(_, e)| e)?;
    let mut page = fs::read(empty)?;
    let size = match u16::from_be_bytes([page[16], page[17]]) {
        1 => 65536,
        n => n.into(),
    };
    if fold().is_ok() {
        return Ok(size);
    }
    // SQLite needs a good first page, and it is the same in every history of this
    // format. So a lost one can be put back.
    page.truncate(size);
    let mut bytes = fs::read(copy)?;
    let pages = u32::try_from(bytes.len().div_ceil(size).max(1)).unwrap_or(u32::MAX);
    // 18 and 19 say that a journal may hold newer pages. 28 is the number of pages.
    page[18..20].copy_from_slice(&[2, 2]);
    page[28..32].copy_from_slice(&pages.to_be_bytes());
    bytes.resize(bytes.len().max(size), 0);
    bytes[..size].copy_from_slice(&page);
    fs::write(copy, bytes)?;
    // If this fails too, what is in the file itself still counts.
    let _ = fold();
    Ok(size)
}

fn event_in(row: &Row, stream: &StreamId) -> Option<(Event, String)> {
    let [
        Cell::Null,
        Cell::Text(id),
        _,
        Cell::Number(sum),
        Cell::Text(json),
    ] = &row.cells[..]
    else {
        return None;
    };
    if db::checksum(json.as_bytes()) != *sum {
        return None;
    }
    let event: Event = serde_json::from_str(json).ok()?;
    (row.number > 0 && event.event_id.as_str() == id && event.context.stream() == *stream)
        .then(|| (event, json.clone()))
}

/// Prompts that were sent must not be sent again, so these matter as well.
fn rescue_command(
    to: &Connection,
    id: &CommandId,
    at: i64,
    reply: &Cell,
) -> Result<(), HistoryError> {
    let reply = match reply {
        Cell::Text(reply) => Some(reply),
        _ => None,
    };
    // An older copy of the row, from before the reply, can still be about.
    to.execute(
        "INSERT INTO commands (command_id, claimed_at, reply) VALUES (?1, ?2, ?3)
         ON CONFLICT DO UPDATE SET reply = coalesce(reply, excluded.reply)",
        (id.as_str(), at, reply),
    )?;
    Ok(())
}
