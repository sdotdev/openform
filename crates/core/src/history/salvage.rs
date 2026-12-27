//! Saves what can still be read from a damaged history.
//!
//! The damaged file and its journal are never written to. Everything readable goes into a new
//! file, which counts from the moment it gets its name.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use openform_contracts::event::{Context, Draft, Event, Source, StreamId};
use openform_contracts::kinds::{Body, Problem, ProblemKind, ProblemReported};

use super::db::{self, Ready};
use super::error::HistoryError;
use super::mark;
use super::pages::{Cell, Pages, Row};
use super::ranges::made_at;
use crate::files;

/// What a repair did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Damage {
    /// The damaged file, left as it was found. Its journal is beside it.
    pub kept: PathBuf,
    pub saved: u64,
    /// How many events are known to be missing. There may be more, when the
    /// damaged part is also the part that would have told.
    pub lost: u64,
}

/// Makes `new` from what can be read in `damaged` and its journal. `work` is a
/// folder that may be filled and thrown away.
pub fn salvage(
    damaged: &Path,
    new: &Path,
    work: &Path,
    stream: &StreamId,
    now: jiff::Timestamp,
) -> Result<Damage, HistoryError> {
    fs::create_dir_all(work)?;
    let draft = work.join("new.db");
    let mut to = db::make(&draft)?;
    let change = to.transaction()?;
    let mut head = 0;
    let size: u32 = change.pragma_query_value(None, "page_size", |row| row.get(0))?;
    let (file, journal) = (read_if_there(damaged)?, journal_of(damaged)?);
    let pages = Pages::new(&file, &journal, size as usize);
    // Only where each one is, so that they are not all in memory twice.
    let mut found = BTreeMap::new();
    let mut commands: BTreeMap<String, Option<String>> = BTreeMap::new();
    for place in pages.places() {
        // The journal can hold the same page many times.
        let new = |row: &Row| !found.contains_key(&row.number);
        if let Some(number) = pages.row(place, |row| {
            (new(row) && event_in(row, stream).is_some()).then_some(row.number)
        }) {
            found.insert(number, place);
        } else if let Some((id, reply)) = pages.row(place, command_in) {
            // An older copy of the row, from before the reply, can still be about.
            let known = commands.entry(id).or_default();
            *known = known.take().or(reply);
        }
    }
    let (confirmed, claimed) = mark::read(damaged, stream)?;
    let mut claimed = claimed.unwrap_or_default();
    // Nobody can tell whether one without a time is lost.
    claimed.add(0, 0);
    for (id, reply) in &commands {
        if let Some((from, to)) = db::unsure_in(id) {
            claimed.add(from, to);
        } else {
            claimed.add(made_at(id), 0);
            db::put_command(&change, id, reply.as_deref())?;
        }
    }
    db::set_unsure(&change, &claimed)?;
    let confirmed = confirmed.map_or(0, |mark| mark.head);
    let last = found.last_key_value().map_or(0, |(n, _)| db::unsigned(*n));
    let lost = last.max(confirmed).saturating_sub(found.len() as u64);
    for place in found.into_values() {
        if let Some((event, json)) = pages.row(place, |row| event_in(row, stream)) {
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
    let confirmed = db::confirmed(&to)?;
    to.close().map_err(|(_, e)| e)?;
    mark::make(new, stream, confirmed, &claimed)?;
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

pub fn journal_of(history: &Path) -> io::Result<Vec<u8>> {
    read_if_there(&with_ending(history, "-wal"))
}

fn read_if_there(path: &Path) -> io::Result<Vec<u8>> {
    match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(vec![]),
        found => found,
    }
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
fn command_in(row: &Row) -> Option<(String, Option<String>)> {
    let [
        Cell::Text(id),
        Cell::Number(sum),
        reply @ (Cell::Null | Cell::Text(_)),
    ] = &row.cells[..]
    else {
        return None;
    };
    let reply = match reply {
        Cell::Text(reply) => Some(reply.clone()),
        _ => None,
    };
    (db::command_checksum(id, reply.as_deref()) == *sum).then(|| (id.clone(), reply))
}
