//! Where each history is, who is using it, and what happens when it is opened.
//!
//! ```text
//! history/
//!   app/                    accounts, connections and engines
//!   projects/<project id>/
//!     events-1.db           the history, with -wal and -shm beside it
//!     events-1.confirmed    how much of it was confirmed
//!     events-2.db           after a repair. The highest number counts, and the
//!                           others are the damaged files that were kept
//!     opening.lock          held while someone opens it
//!     use.lock              shared by everyone who has it open
//!     writer-<id>.lock      held by one writer for as long as it lives
//! ```
//!
//! The system lets go of a lock when its program ends, however that happens. So
//! a writer whose lock is free is gone, and what it left open is interrupted.

use std::fs::{self, File, TryLockError};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use openform_contracts::event::StreamId;
use openform_contracts::id::{EventId, ProjectId};
use rusqlite::Connection;
use rusqlite::config::DbConfig;

use super::db;
use super::error::HistoryError;
use super::feed::Shared;
use super::mark::{self, Confirmed, Mark};
use super::pages;
use super::salvage::{self, Damage};
use super::stream::Stream;
use super::unfinished;
use crate::files::{self, fingerprint};

/// The ending of an empty file, left behind when an event turned out to be
/// unreadable, so that the next opening repairs the history whatever SQLite says.
const SUSPECT: &str = "suspect";
/// How long to wait while another window opens the same history. It may be
/// repairing a large one. The screen waits 60 seconds for a project.
const OPENING_PATIENCE: Duration = Duration::from_secs(10);
/// More unread savings in the journal than one that a power cut can leave there.
const UNREAD_SAVINGS: usize = 2;
/// How long a reply is kept for a retry.
const KEEP_COMMANDS_DAYS: i64 = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Write,
    /// For a window that opened the project to read only.
    Read,
}

/// All of the histories on this computer.
#[derive(Debug, Clone)]
pub struct History {
    folder: PathBuf,
    pub(super) patience: Duration,
}

/// A history that is ready, and what the user should know about it.
pub struct Opened {
    pub stream: Stream,
    /// Set when it was damaged and has now been repaired. The history itself
    /// says so too, in a `problem.reported` event.
    pub damage: Option<Damage>,
    /// How many things were left open by a crash, and are now closed as
    /// interrupted. Nothing was sent again.
    pub interrupted: usize,
}

impl History {
    /// `app_data` is openform's own folder on this computer.
    pub fn new(app_data: &Path) -> Self {
        Self {
            folder: app_data.join("history"),
            patience: OPENING_PATIENCE,
        }
    }

    /// Accounts, connections and engines. Every window writes to it.
    pub fn app(&self) -> Result<Opened, HistoryError> {
        self.open(StreamId::App, Mode::Write)
    }

    pub fn project(&self, id: &ProjectId, mode: Mode) -> Result<Opened, HistoryError> {
        let project_id = id.clone();
        self.open(StreamId::Project { project_id }, mode)
    }

    fn folder(&self, stream: &StreamId) -> PathBuf {
        match stream {
            StreamId::App => self.folder.join("app"),
            StreamId::Project { project_id } => {
                let id = project_id.as_str();
                // Windows and macOS see "Arm" and "arm" as one folder.
                let name = if id.bytes().any(|b| b.is_ascii_uppercase()) {
                    let mark = fingerprint(id.as_bytes());
                    format!("{}.{}", id.to_ascii_lowercase(), &mark[..8])
                } else {
                    id.to_owned()
                };
                self.folder.join("projects").join(name)
            }
        }
    }

    fn open(&self, stream: StreamId, mode: Mode) -> Result<Opened, HistoryError> {
        let folder = self.folder(&stream);
        make_private_folder(&self.folder)?;
        files::make_folder(&folder)?;
        // One at a time, so that nobody repairs or tidies under someone else.
        let opening = lock_file(&folder.join("opening.lock"))?;
        let opening = Lock::new(opening);
        let begun = Instant::now();
        while !opening.take()? {
            if begun.elapsed() > self.patience {
                return Err(HistoryError::Busy);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        open_in(&folder, stream, mode)
    }
}

fn open_in(folder: &Path, stream: StreamId, mode: Mode) -> Result<Opened, HistoryError> {
    let now = jiff::Timestamp::now();
    // Left by a crash while a file was being made. Neither has a name that counts.
    let (work, draft) = (folder.join("work"), folder.join("new.db"));
    clear(&work, &draft)?;

    let mut number = newest(folder)?;
    if number == 0 && mark::read(&path(folder, 1)).is_some_and(|m| m.saves > 0) {
        // Its file is gone, and SQLite would add the old journal to a new one.
        number = 1;
    }
    if number == 0 {
        db::make(&draft)?.close().map_err(|(_, e)| e)?;
        number = 1;
        mark::make(&path(folder, number), Confirmed::default())?;
        files::replace(&draft, &path(folder, number))?;
        files::flush_folder(folder)?;
    }

    let in_use = Lock::new(lock_file(&folder.join("use.lock"))?);
    let alone = in_use.take()?;
    let mut damage = None;
    let mut db = match ready(&path(folder, number), alone) {
        Err(HistoryError::Damaged(_)) => {
            // Anyone else would go on writing to the old file.
            if !alone {
                return Err(HistoryError::DamagedInUse);
            }
            let (old, new) = (path(folder, number), path(folder, number + 1));
            damage = Some(salvage::salvage(&old, &new, &work, &stream, now)?);
            number += 1;
            ready(&new, alone)?
        }
        db => db?,
    };
    if alone {
        in_use.let_go()?;
    }
    in_use.share()?;
    let path = path(folder, number);

    let writer = EventId::new().to_string();
    let mut interrupted = 0;
    let own_lock = match mode {
        Mode::Read => None,
        Mode::Write => {
            let mut mark = Mark::open(&path)?;
            interrupted = close_interrupted(folder, &mut db, now, &mut mark)?;
            let lock = Lock::new(lock_file(&writer_lock(folder, &writer))?);
            if !lock.take()? {
                return Err(HistoryError::Busy);
            }
            Some((lock, mark))
        }
    };
    let head = db::head(&db)?;
    // Another window can write to a project only through a copy of it, or when
    // this one just reads. The app's own history is everyone's.
    let others_write = mode == Mode::Read || stream == StreamId::App;
    let reader = db::connect(&path)?;
    reader.pragma_update(None, "query_only", true)?;
    let shared = Shared::new(
        stream,
        reader,
        others_write,
        head,
        path.with_extension(SUSPECT),
    );
    Ok(Opened {
        stream: Stream::start(
            shared,
            own_lock.map(|(lock, mark)| (db, writer, lock, mark)),
            in_use,
        )?,
        damage,
        interrupted,
    })
}

/// Opens the file and looks for damage. When there is any, this has changed
/// neither the file nor its journal. `alone` says that nobody else has it open.
fn ready(path: &Path, alone: bool) -> Result<Connection, HistoryError> {
    let damaged = |why: &str| Err(HistoryError::Damaged(why.into()));
    if path.with_extension(SUSPECT).exists() {
        return damaged("an event could not be read");
    }
    // An empty file would pass for a new database. No file here is ever empty.
    match fs::metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return damaged("its file is missing"),
        found => {
            if found?.len() == 0 {
                return damaged("its file is empty");
            }
        }
    }
    // Read before the history, because another window may be adding to both.
    let Some(confirmed) = mark::read(path) else {
        return damaged("nothing says how much of it was confirmed");
    };
    let db = db::connect(path)?;
    db::leave_the_journal(&db);
    db::check(&db)?;
    let found = db::confirmed(&db)?;
    if found.saves < confirmed.saves || found.head < confirmed.head {
        return damaged("something that was confirmed is missing");
    }
    if alone {
        // After a power cut, the mark can be older than the history. So look at
        // what the journal holds beyond the point where SQLite stopped reading.
        let read: i64 = db.query_row("PRAGMA wal_checkpoint(NOOP)", [], |row| row.get(1))?;
        let size: u32 = db.pragma_query_value(None, "page_size", |row| row.get(0))?;
        let journal = salvage::journal_of(path)?;
        let read = usize::try_from(read).unwrap_or(0);
        if pages::savings_after(&journal, size as usize, read) >= UNREAD_SAVINGS {
            return damaged("part of its journal cannot be read");
        }
    }
    db::use_wal(&db)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;
    Ok(db)
}

/// Ends whatever a crash left open, all of it or nothing.
fn close_interrupted(
    folder: &Path,
    db: &mut Connection,
    now: jiff::Timestamp,
    mark: &mut Mark,
) -> Result<usize, HistoryError> {
    let change = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let before = change.total_changes();
    let mut count = 0;
    for writer in unfinished::writers(&change)? {
        if is_gone(folder, &writer)? {
            count += unfinished::close(&change, &writer, now)?;
        }
    }
    change.execute(
        "DELETE FROM commands WHERE claimed_at < ?1",
        [now.as_second() - KEEP_COMMANDS_DAYS * 24 * 60 * 60],
    )?;
    // Nothing is older than this now, so the repair no longer matters either.
    change.execute(
        "UPDATE file SET repaired_at = NULL WHERE repaired_at < ?1",
        [now.as_millisecond() - KEEP_COMMANDS_DAYS * 24 * 60 * 60 * 1000],
    )?;
    db::commit(change, before, mark)?;
    // Their lock files say nothing more.
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name();
        let writer = name
            .to_str()
            .and_then(|n| n.strip_prefix("writer-")?.strip_suffix(".lock"));
        if let Some(writer) = writer
            && is_gone(folder, writer)?
        {
            files::remove(&entry.path())?;
        }
    }
    Ok(count)
}

fn is_gone(folder: &Path, writer: &str) -> Result<bool, HistoryError> {
    if writer.is_empty() {
        return Ok(true);
    }
    match File::options()
        .write(true)
        .open(writer_lock(folder, writer))
    {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        file => Lock::new(file?).take(),
    }
}

fn writer_lock(folder: &Path, writer: &str) -> PathBuf {
    folder.join(format!("writer-{writer}.lock"))
}

fn path(folder: &Path, number: u32) -> PathBuf {
    folder.join(format!("events-{number}.db"))
}

/// The number of the file that counts, or zero when there is none.
fn newest(folder: &Path) -> Result<u32, HistoryError> {
    let mut newest = 0;
    for entry in fs::read_dir(folder)? {
        let name = entry?.file_name();
        let number = name
            .to_str()
            .and_then(|n| n.strip_prefix("events-")?.strip_suffix(".db")?.parse().ok());
        newest = newest.max(number.unwrap_or(0));
    }
    Ok(newest)
}

fn clear(work: &Path, draft: &Path) -> Result<(), HistoryError> {
    files::remove_folder(work)?;
    files::remove(draft)?;
    files::remove(&salvage::with_ending(draft, "-journal"))?;
    Ok(())
}

/// Prompts can be private, so other people on this computer cannot look.
fn make_private_folder(folder: &Path) -> Result<(), HistoryError> {
    if !folder.is_dir() {
        files::make_folder(folder)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
        }
    }
    Ok(())
}

fn lock_file(path: &Path) -> io::Result<File> {
    File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path)
}

/// Closing the file is not enough: a program started at that moment can hold a
/// copy of it for an instant.
pub struct Lock(File);

impl Lock {
    fn new(file: File) -> Self {
        Self(file)
    }

    /// False when someone else holds it.
    fn take(&self) -> Result<bool, HistoryError> {
        match self.0.try_lock() {
            Ok(()) => Ok(true),
            Err(TryLockError::WouldBlock) => Ok(false),
            Err(TryLockError::Error(e)) => Err(e.into()),
        }
    }

    fn share(&self) -> io::Result<()> {
        self.0.lock_shared()
    }

    fn let_go(&self) -> io::Result<()> {
        self.0.unlock()
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}
