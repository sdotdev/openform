//! One database file: its tables, and what is read from and written to it.

use std::path::Path;
use std::time::Duration;

use openform_contracts::event::{Context, Draft, Event};
use openform_contracts::id::EventId;
use openform_contracts::stream::{BATCH_LIMIT, BATCH_LIMIT_BYTES, EVENT_LIMIT_BYTES};
use rusqlite::config::DbConfig;
use rusqlite::{Connection, OpenFlags, OptionalExtension, Row, Transaction, params};
use sha2::{Digest, Sha256};

use super::error::HistoryError;
use super::mark::{Confirmed, Mark};
use super::ranges::{Ranges, made_at};
use super::{sessions, unfinished};
use crate::files::fingerprint;

/// Goes up when the tables change, not when a new kind of event is added.
pub const FORMAT: i64 = 1;
/// "opfm", so that another program's database is never taken for a history.
const APPLICATION: i64 = 0x6f70_666d;
/// How long to wait for another program to let go of the file.
const PATIENCE: Duration = Duration::from_secs(5);

/// The event is kept as its JSON, whole, so a new kind needs no change here and
/// a kind this version cannot read is not lost. The other columns are only what
/// has to be looked up.
const TABLES: &str = "
    CREATE TABLE events (
        sequence INTEGER PRIMARY KEY,
        event_id TEXT NOT NULL,
        -- A fingerprint, because the keys themselves are long.
        provider_key TEXT,
        -- Notices a changed letter, which SQLite does not.
        checksum INTEGER NOT NULL,
        event TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX events_by_id ON events (event_id);
    CREATE UNIQUE INDEX events_by_provider_key ON events (provider_key)
        WHERE provider_key IS NOT NULL;
    -- What has started and not ended, and whose it is.
    CREATE TABLE unfinished (
        item TEXT PRIMARY KEY,
        sequence INTEGER NOT NULL,
        writer TEXT NOT NULL
    ) STRICT;
    -- Turns that have ended, so that nothing is added to them.
    CREATE TABLE ended_turns (
        turn TEXT PRIMARY KEY
    ) STRICT, WITHOUT ROWID;
    -- The newest `session.ready` of each session.
    CREATE TABLE sessions (
        session_id TEXT PRIMARY KEY,
        ready_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE snapshots (
        view TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        sequence INTEGER NOT NULL,
        checksum INTEGER NOT NULL,
        state TEXT NOT NULL
    ) STRICT;
    -- Commands that began, and rows of `unsure`.
    CREATE TABLE commands (
        command_id TEXT PRIMARY KEY,
        checksum INTEGER NOT NULL,
        reply TEXT
    ) STRICT;
    -- One row about the file itself.
    CREATE TABLE file (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        -- How often something was saved. See `mark`.
        saves INTEGER NOT NULL
    ) STRICT;
    INSERT INTO file (id, saves) VALUES (1, 0);
";

/// Opens a file that must exist, ready for use.
pub fn connect(path: &Path) -> Result<Connection, HistoryError> {
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.busy_timeout(PATIENCE)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    // An event counts as saved when its transaction ends, so that must reach the
    // disk each time. A Mac needs to be asked in its own way.
    db.pragma_update(None, "synchronous", "FULL")?;
    db.pragma_update(None, "fullfsync", true)?;
    db.pragma_update(None, "checkpoint_fullfsync", true)?;
    db.pragma_update(None, "journal_size_limit", 4 << 20)?;
    Ok(db)
}

/// Closing the last connection would put the journal into the file, and take the
/// journal away. A damaged history is kept as it was found instead.
pub fn leave_the_journal(db: &Connection) {
    let _ = db.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true);
}

pub fn use_wal(db: &Connection) -> Result<(), HistoryError> {
    let mode: String = db.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))?;
    if mode != "wal" {
        return Err(HistoryError::Other(format!(
            "this disk does not allow its journal, and offers \"{mode}\""
        )));
    }
    Ok(())
}

/// Makes the tables in an empty file. The caller gives the file its real name
/// afterwards, so a file by that name always has them.
pub fn make(path: &Path) -> Result<Connection, HistoryError> {
    drop(std::fs::File::create_new(path)?);
    let db = connect(path)?;
    db.pragma_update(None, "application_id", APPLICATION)?;
    db.execute_batch(&format!(
        "BEGIN; {TABLES} PRAGMA user_version = {FORMAT}; COMMIT;"
    ))?;
    Ok(db)
}

/// Looks for damage. Reads the whole file.
pub fn check(db: &Connection) -> Result<(), HistoryError> {
    let number = |name| db.pragma_query_value(None, name, |row| row.get::<_, i64>(0));
    if number("application_id")? != APPLICATION {
        return Err(HistoryError::Damaged("it is not a history".into()));
    }
    let found = number("user_version")?;
    if found > FORMAT {
        return Err(HistoryError::Newer {
            found,
            known: FORMAT,
        });
    }
    // The quick check would not compare the indexes with the tables.
    let said: String = db.query_row("PRAGMA integrity_check(1)", [], |row| row.get(0))?;
    if said != "ok" {
        return Err(HistoryError::Damaged(said));
    }
    let mut query = db.prepare("SELECT sequence, checksum, event FROM events")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        if row.get_ref(1)?.as_i64().ok()
            != Some(checksum(row.get_ref(2)?.as_bytes().unwrap_or(&[])))
        {
            let sequence: i64 = row.get(0)?;
            return Err(HistoryError::Damaged(format!(
                "event {sequence} has changed"
            )));
        }
    }
    let mut query = db.prepare("SELECT command_id, checksum, reply FROM commands")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let reply: Option<String> = row.get(2)?;
        let id: String = row.get(0)?;
        if row.get::<_, i64>(1)? != command_checksum(&id, reply.as_deref()) {
            return Err(HistoryError::Damaged("a command has changed".into()));
        }
    }
    Ok(())
}

/// Keeps a command, and the reply once there is one.
pub fn put_command(db: &Connection, id: &str, reply: Option<&str>) -> Result<(), HistoryError> {
    let sum = command_checksum(id, reply);
    db.prepare_cached(
        "INSERT OR REPLACE INTO commands (command_id, checksum, reply) VALUES (?1, ?2, ?3)",
    )?
    .execute(params![id, sum, reply])?;
    Ok(())
}

pub fn command_checksum(id: &str, reply: Option<&str>) -> i64 {
    checksum(format!("{id} {reply:?}").as_bytes())
}

/// Before the times of a stretch in which a command may have begun that is not in
/// the table. These rows stand among the commands, because then they are checked
/// and rescued like them.
const UNSURE: &str = "unsure ";
/// Written so that SQLite can use its index. "!" comes right after the space.
pub(super) const IS_UNSURE: &str = "command_id >= 'unsure ' AND command_id < 'unsure!'";

/// The stretch that such a row stands for.
pub fn unsure_in(id: &str) -> Option<(u64, u64)> {
    let (from, to) = id.strip_prefix(UNSURE)?.split_once(' ')?;
    Some((from.parse().ok()?, to.parse().ok()?))
}

/// When commands were made that may have begun and are not in the table.
pub fn unsure(db: &Connection) -> Result<Ranges, HistoryError> {
    let mut query = db.prepare_cached(&format!(
        "SELECT command_id FROM commands WHERE {IS_UNSURE}"
    ))?;
    let mut rows = query.query([])?;
    let mut ranges = Ranges::default();
    while let Some(row) = rows.next()? {
        if let Some((from, to)) = unsure_in(row.get_ref(0)?.as_str().unwrap_or_default()) {
            ranges.add(from, to);
        }
    }
    Ok(ranges)
}

pub fn set_unsure(db: &Connection, ranges: &Ranges) -> Result<(), HistoryError> {
    db.execute(&format!("DELETE FROM commands WHERE {IS_UNSURE}"), [])?;
    for (from, to) in ranges.all() {
        put_command(db, &format!("{UNSURE}{from} {to}"), None)?;
    }
    Ok(())
}

/// Lets go of the oldest commands beyond the newest `keep`. Their times are kept,
/// so that none of them ever runs again.
pub fn forget_commands(db: &Connection, keep: u32) -> Result<(), HistoryError> {
    let mut query = db.prepare(&format!(
        "SELECT command_id FROM commands WHERE NOT ({IS_UNSURE})
         ORDER BY command_id DESC LIMIT -1 OFFSET ?1"
    ))?;
    let old: Vec<String> = query
        .query_map([keep], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    if old.is_empty() {
        return Ok(());
    }
    let mut unsure = unsure(db)?;
    for id in old {
        // Without a time there would be nothing left to know it by.
        let made = made_at(&id);
        if made > 0 {
            unsure.add(made, made);
            db.execute("DELETE FROM commands WHERE command_id = ?1", [id])?;
        }
    }
    set_unsure(db, &unsure)
}

/// What was saved, as far as this file says.
pub fn confirmed(db: &Connection) -> Result<Confirmed, HistoryError> {
    let saves = db.query_row("SELECT saves FROM file", [], |row| row.get(0))?;
    Ok(Confirmed {
        saves: unsigned(saves),
        head: head(db)?,
    })
}

/// Saves a transaction and says so in the mark, if anything changed since `before`,
/// which is what `total_changes` was. Nothing is confirmed until this returns.
pub fn commit(change: Transaction<'_>, before: u64, mark: &mut Mark) -> Result<(), HistoryError> {
    if change.total_changes() == before {
        return Ok(change.commit()?);
    }
    change
        .prepare_cached("UPDATE file SET saves = saves + 1")?
        .execute([])?;
    let confirmed = confirmed(&change)?;
    change.commit()?;
    mark.write(confirmed);
    Ok(())
}

/// Finds accidents. It does not stop anyone who means to change an event.
pub fn checksum(json: &[u8]) -> i64 {
    let hash = Sha256::digest(json);
    hash[..8].iter().fold(0, |n, b| n << 8 | i64::from(*b))
}

/// An event that is checked and written out, and only lacks its number.
#[derive(Debug, Clone)]
pub struct Ready {
    /// Its `sequence` is zero until it is saved, here and in the JSON. The
    /// column holds the real one.
    pub event: Event,
    json: String,
}

impl Ready {
    pub fn new(draft: Draft) -> Result<Self, HistoryError> {
        let event = draft.commit(0);
        let json =
            serde_json::to_string(&event).map_err(|e| HistoryError::Invalid(e.to_string()))?;
        if json.len() > EVENT_LIMIT_BYTES {
            return Err(HistoryError::Invalid(format!(
                "the event takes {} bytes, and {EVENT_LIMIT_BYTES} is the most",
                json.len()
            )));
        }
        Ok(Self { event, json })
    }

    pub fn len(&self) -> usize {
        self.json.len()
    }

    /// Whether the other would be left out as a repeat of this one.
    pub fn is_same_as(&self, other: &Draft) -> bool {
        let key = &self.event.context.provider_key;
        self.event.event_id == other.event_id
            || (key.is_some() && *key == other.context.provider_key)
    }
}

/// What became of an event.
#[derive(Debug, Clone, PartialEq)]
pub enum Saved {
    New(Event),
    /// It was there already, under this `sequence`, so nothing was added.
    Repeat(u64),
}

pub fn head(db: &Connection) -> Result<u64, HistoryError> {
    let head: Option<i64> = db
        .prepare_cached("SELECT max(sequence) FROM events")?
        .query_row([], |row| row.get(0))?;
    Ok(unsigned(head.unwrap_or(0)))
}

/// Adds an event at the end. Call it inside a transaction.
pub fn add(
    db: &Connection,
    head: &mut u64,
    ready: &Ready,
    writer: &str,
) -> Result<Saved, HistoryError> {
    let event = &ready.event;
    let key = key_of(&event.context);
    if let Some(sequence) = find(db, event.event_id.as_str(), key.as_deref())? {
        return Ok(Saved::Repeat(sequence));
    }
    insert(db, *head + 1, event, key.as_deref(), &ready.json)?;
    *head += 1;
    unfinished::note(db, *head, event, writer)?;
    sessions::note(db, *head, event)?;
    let mut event = event.clone();
    event.sequence = *head;
    Ok(Saved::New(event))
}

/// Adds an event from a damaged file, exactly as it was written there.
pub fn add_rescued(
    db: &Connection,
    head: &mut u64,
    event: &Event,
    json: &str,
) -> Result<bool, HistoryError> {
    let key = key_of(&event.context);
    if find(db, event.event_id.as_str(), key.as_deref())?.is_some() {
        return Ok(false);
    }
    insert(db, *head + 1, event, key.as_deref(), json)?;
    *head += 1;
    // Whoever wrote it is gone, or the file could not have been repaired.
    unfinished::note(db, *head, event, "")?;
    sessions::note(db, *head, event)?;
    Ok(true)
}

/// Whether adding it would only be a repeat.
pub fn has(db: &Connection, id: &EventId, context: &Context) -> Result<bool, HistoryError> {
    Ok(find(db, id.as_str(), key_of(context).as_deref())?.is_some())
}

fn key_of(context: &Context) -> Option<String> {
    let key = context.provider_key.as_ref()?;
    Some(fingerprint(key.as_str().as_bytes()))
}

fn find(db: &Connection, id: &str, key: Option<&str>) -> Result<Option<u64>, HistoryError> {
    let by_id = db
        .prepare_cached("SELECT sequence FROM events WHERE event_id = ?1")?
        .query_row([id], |row| row.get(0))
        .optional()?;
    let found: Option<i64> = match (by_id, key) {
        (None, Some(key)) => db
            .prepare_cached("SELECT sequence FROM events WHERE provider_key = ?1")?
            .query_row([key], |row| row.get(0))
            .optional()?,
        (found, _) => found,
    };
    Ok(found.map(unsigned))
}

fn insert(
    db: &Connection,
    sequence: u64,
    event: &Event,
    key: Option<&str>,
    json: &str,
) -> Result<(), HistoryError> {
    db.prepare_cached(
        "INSERT INTO events (sequence, event_id, provider_key, checksum, event)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?
    .execute(params![
        signed(sequence),
        event.event_id.as_str(),
        key,
        checksum(json.as_bytes()),
        json
    ])?;
    Ok(())
}

/// The next events after a `sequence`, as many as one batch may hold.
pub fn read(db: &Connection, after: u64) -> Result<Vec<(Event, usize)>, HistoryError> {
    let mut query = db.prepare_cached(
        "SELECT sequence, event FROM events WHERE sequence > ?1 ORDER BY sequence LIMIT ?2",
    )?;
    let mut rows = query.query(params![signed(after), BATCH_LIMIT as i64])?;
    let mut events = Vec::new();
    let mut bytes = 0;
    while let Some(row) = rows.next()? {
        let (event, size) = parse(row)?;
        bytes += size;
        if bytes > BATCH_LIMIT_BYTES && !events.is_empty() {
            break;
        }
        events.push((event, size));
    }
    Ok(events)
}

pub fn read_one(db: &Connection, sequence: i64) -> Result<Option<Event>, HistoryError> {
    let mut query = db.prepare_cached("SELECT sequence, event FROM events WHERE sequence = ?1")?;
    let mut rows = query.query([sequence])?;
    rows.next()?
        .map(|row| parse(row).map(|(event, _)| event))
        .transpose()
}

fn parse(row: &Row<'_>) -> Result<(Event, usize), HistoryError> {
    let sequence = unsigned(row.get(0)?);
    let damaged =
        |why: String| HistoryError::Damaged(format!("event {sequence} cannot be read ({why})"));
    let json = row
        .get_ref(1)?
        .as_str()
        .map_err(|e| damaged(e.to_string()))?;
    let mut event: Event = serde_json::from_str(json).map_err(|e| damaged(e.to_string()))?;
    event.sequence = sequence;
    Ok((event, json.len()))
}

/// SQLite counts with a sign. No history gets near the end of it.
pub fn signed(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

pub fn unsigned(n: i64) -> u64 {
    u64::try_from(n).unwrap_or(0)
}
