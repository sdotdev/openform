//! openform's notes on the crews of every project, in one database.
//!
//! One file for all of them, because the limit for a day covers every project,
//! and two windows must not spend the same money. What each agent did is in the
//! history. This holds what the crew needs to go on, and to know after a crash
//! what was already done.

use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use openform_contracts::event::{Draft, Event};
use openform_contracts::id::{AttemptId, ConflictId, EventId, ProjectId, RunId, TaskId};
use openform_contracts::kinds::TaskState;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::PassCondition;
use openform_contracts::record::RecordRef;
use openform_contracts::run::{Attempt, Budget, Cost, Lease, MergeConflict, Reservation, Tokens};
use rusqlite::{
    Connection, ErrorCode, OptionalExtension as _, Transaction, TransactionBehavior, params,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::budget::{Counted, Used};
use crate::disk;
use crate::error::{At as _, CrewError};
use crate::leave_out::{IgnoreFile, LeftOut};
use crate::merge::Answer;
use crate::tree::Entry;

/// Goes up when an older openform could not read these notes.
const FORMAT: i64 = 1;
/// "opcr", so that another program's database is never taken for this one.
const APPLICATION: i64 = 0x6f70_6372;

const TABLES: &str = "
    CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        row TEXT NOT NULL
    ) STRICT;
    CREATE TABLE attempts (
        n INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        project TEXT NOT NULL,
        run TEXT NOT NULL,
        task TEXT NOT NULL,
        row TEXT NOT NULL
    ) STRICT;
    CREATE INDEX attempts_by_run ON attempts (run);
    -- The newest lease of each task. Its number is never used again.
    CREATE TABLE leases (
        project TEXT NOT NULL,
        task TEXT NOT NULL,
        row TEXT NOT NULL,
        PRIMARY KEY (project, task)
    ) STRICT;
    -- Every prompt that was allowed, and what it may cost or did.
    CREATE TABLE uses (
        id TEXT PRIMARY KEY,
        project TEXT NOT NULL,
        run TEXT NOT NULL,
        task TEXT NOT NULL,
        attempt TEXT NOT NULL,
        -- UTC, in seconds. It never goes back, even when the clock does.
        made_at INTEGER NOT NULL,
        -- What the row counts for, so that a limit is checked without reading them all.
        prompts INTEGER NOT NULL,
        currency TEXT,
        money INTEGER NOT NULL,
        tokens INTEGER NOT NULL,
        cost_unknown INTEGER NOT NULL,
        unpriced INTEGER NOT NULL,
        uncounted INTEGER NOT NULL,
        row TEXT NOT NULL
    ) STRICT;
    -- With all that is summed, so that no row has to be read for it.
    CREATE INDEX uses_by_run ON uses (run, currency, money, tokens, prompts,
        cost_unknown, unpriced, uncounted);
    CREATE INDEX uses_by_task ON uses (project, task, currency, money, tokens, prompts,
        cost_unknown, unpriced, uncounted);
    CREATE INDEX uses_by_time ON uses (made_at, currency, money, tokens, prompts,
        cost_unknown, unpriced, uncounted);
    CREATE INDEX uses_by_attempt ON uses (attempt);
    CREATE TABLE conflicts (
        n INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        attempt TEXT NOT NULL,
        row TEXT NOT NULL
    ) STRICT;
    -- What still has to be written elsewhere, in order. Each can be done twice.
    CREATE TABLE outbox (
        n INTEGER PRIMARY KEY AUTOINCREMENT,
        project TEXT NOT NULL,
        row TEXT NOT NULL
    ) STRICT;
";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunRow {
    pub id: RunId,
    pub state: RunState,
    pub budget: Budget,
    pub limits: Limits,
    /// Files that agents may see although they look like secrets, or are ignored.
    pub allowed: Vec<ProjectPath>,
    /// What the project ignored when the run began. It holds until the run is over.
    pub ignored: Vec<IgnoreFile>,
    pub started_at: jiff::Timestamp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunState {
    Going,
    /// Agents finish the step they are in, and nothing new starts.
    Paused,
    /// The user stopped it. It ends when every program has.
    Stopping,
    Ended,
}

/// How many may work at once, and how long an agent may be silent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Limits {
    pub at_once: u32,
    pub helpers_each: u32,
    /// How long a lease holds without being renewed.
    pub lease: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            at_once: 3,
            helpers_each: 2,
            lease: Duration::from_secs(120),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AttemptRow {
    pub attempt: Attempt,
    /// As it was when the attempt began.
    pub title: String,
    /// What the copy started from, or was last brought up to. Absent while the copy
    /// is being made, and for a helper, which works in its parent's.
    pub base: Option<String>,
    /// What the agent handed in, or had done when it was cut short.
    pub work: Option<String>,
    pub left_out: Vec<LeftOut>,
    /// The work when it last went through the core's rules. What was changed since is
    /// this agent's doing. Absent when that is everything since `base`.
    #[serde(default)]
    pub vetted: Option<String>,
    /// Records that hold what the user chose in a conflict, and that no agent has
    /// changed since.
    #[serde(default)]
    pub decided: Vec<RecordRef>,
    /// The next attempt at the task goes on from this work.
    #[serde(default)]
    pub carry_on: bool,
    /// The conditions that hold, each with the work that it was checked on.
    pub passed: Vec<Passed>,
    /// The step that is changing the project right now.
    pub plan: Option<String>,
    /// What a merge that was stopped has already changed in the project.
    #[serde(default)]
    pub placed: Option<String>,
    /// The fingerprint of the work and its conditions as they were last prepared.
    /// Only a check of exactly that counts.
    #[serde(default)]
    pub prepared: Option<String>,
    /// Files of the project that this agent is not shown, because they hold a
    /// secret by now. They stay as they are.
    #[serde(default)]
    pub withheld: Vec<(ProjectPath, Option<Entry>)>,
    /// What this work made or changed, with what it goes on from.
    #[serde(default)]
    pub made: Vec<ProjectPath>,
    #[serde(default)]
    pub made_records: Vec<RecordRef>,
    /// Changes to what other programs obey that the user agreed to, each for exactly
    /// these contents, or for nothing where the file goes.
    #[serde(default)]
    pub agreed: Vec<(ProjectPath, Option<Entry>)>,
    /// What was not taken from the copy, and that the user does not want either.
    #[serde(default)]
    pub unwanted: Vec<String>,
    /// openform waits for this program to end. Nothing it does counts any more.
    #[serde(default)]
    pub given_up: bool,
    /// Whether its copy is still on the disk.
    pub has_copy: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Passed {
    pub condition: PassCondition,
    /// A fingerprint of what was checked. After a change it holds no longer.
    pub on: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Use {
    /// Absent when no money was set aside, as with a plan paid by the month.
    pub reservation: Option<Reservation>,
    pub attempt: AttemptId,
    pub run: RunId,
    pub state: UseState,
    /// The most tokens it is expected to take.
    pub held_tokens: Option<u64>,
    pub cost: Option<Cost>,
    pub tokens: Tokens,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UseState {
    Held,
    Settled,
    Released,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConflictRow {
    pub conflict: MergeConflict,
    pub key: String,
    pub answer: Option<Answer>,
}

/// Something to write outside of these notes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "step", rename_all = "snake_case")]
pub enum Step {
    Event {
        event: Box<Event>,
    },
    /// Both ids belong to the events that it leads to, so that doing it again adds
    /// none.
    Task {
        task: TaskId,
        state: TaskState,
        event: Box<Event>,
        changed: EventId,
    },
}

pub fn event(draft: Draft) -> Box<Event> {
    // The number is given by the history.
    Box::new(draft.commit(0))
}

pub struct Book(Mutex<Connection>);

impl Book {
    pub fn open(path: &Path) -> Result<Self, CrewError> {
        if let Some(parent) = path.parent() {
            disk::make_folder(parent).at(parent)?;
        }
        let mut db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        use_wal(&db)?;
        // A prompt counts as allowed when this is on the disk, and not before.
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "fullfsync", true)?;
        db.pragma_update(None, "checkpoint_fullfsync", true)?;
        let number = |db: &Connection, name| db.pragma_query_value(None, name, |r| r.get(0));
        // Two windows may open it for the first time together.
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        match (number(&tx, "application_id")?, number(&tx, "user_version")?) {
            (0i64, 0i64) => {
                tx.execute_batch(TABLES)?;
                tx.pragma_update(None, "application_id", APPLICATION)?;
                tx.pragma_update(None, "user_version", FORMAT)?;
            }
            (APPLICATION, FORMAT) => {}
            (APPLICATION, _) => return Err(CrewError::NewerNotes),
            _ => return Err(CrewError::Damaged(path.display().to_string())),
        }
        tx.commit()?;
        Ok(Self(Mutex::new(db)))
    }

    /// A panic elsewhere must not stop the crew. An unfinished transaction was
    /// undone when it was dropped.
    fn hold(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// All of it is saved when this returns, or none. Nobody else can write in
    /// between, in this window or another.
    pub fn change<T>(
        &self,
        act: impl FnOnce(&Page) -> Result<T, CrewError>,
    ) -> Result<T, CrewError> {
        let mut db = self.hold();
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let done = act(&Page(&tx))?;
        disk::step();
        tx.commit()?;
        disk::step();
        Ok(done)
    }

    pub fn read<T>(&self, act: impl FnOnce(&Page) -> Result<T, CrewError>) -> Result<T, CrewError> {
        let mut db = self.hold();
        let tx = db.transaction()?;
        act(&Page(&tx))
    }
}

/// SQLite does not wait here when another window does the same at this moment.
fn use_wal(db: &Connection) -> Result<(), CrewError> {
    let mut tries = 0;
    loop {
        match db.pragma_update(None, "journal_mode", "WAL") {
            Err(e) if e.sqlite_error_code() == Some(ErrorCode::DatabaseBusy) && tries < 200 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(10));
            }
            done => return Ok(done?),
        }
    }
}

/// What can be read and written in one go.
pub struct Page<'a>(&'a Transaction<'a>);

fn text(value: &impl Serialize) -> Result<String, CrewError> {
    serde_json::to_string(value).map_err(|e| CrewError::Damaged(e.to_string()))
}

fn parse<T: DeserializeOwned>(row: &str) -> Result<T, CrewError> {
    serde_json::from_str(row).map_err(|_| CrewError::Damaged("the notes on the crew".into()))
}

impl Page<'_> {
    fn one<T: DeserializeOwned>(
        &self,
        query: &str,
        with: impl rusqlite::Params,
    ) -> Result<Option<T>, CrewError> {
        let row: Option<String> = self
            .0
            .prepare_cached(query)?
            .query_row(with, |row| row.get(0))
            .optional()?;
        row.map(|row| parse(&row)).transpose()
    }

    fn many<T: DeserializeOwned>(
        &self,
        query: &str,
        with: impl rusqlite::Params,
    ) -> Result<Vec<T>, CrewError> {
        let mut query = self.0.prepare_cached(query)?;
        let rows = query.query_map(with, |row| row.get::<_, String>(0))?;
        rows.map(|row| parse(&row?)).collect()
    }

    pub fn run(&self, id: &RunId) -> Result<RunRow, CrewError> {
        self.one("SELECT row FROM runs WHERE id = ?1", [id.as_str()])?
            .ok_or(CrewError::Unknown("run"))
    }

    pub fn runs(&self, project: &ProjectId) -> Result<Vec<RunRow>, CrewError> {
        self.many(
            "SELECT row FROM runs WHERE project = ?1 ORDER BY rowid",
            [project.as_str()],
        )
    }

    pub fn save_run(&self, project: &ProjectId, run: &RunRow) -> Result<(), CrewError> {
        self.0.execute(
            "INSERT INTO runs (id, project, row) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET row = excluded.row",
            params![run.id.as_str(), project.as_str(), text(run)?],
        )?;
        Ok(())
    }

    pub fn attempt(&self, id: &AttemptId) -> Result<AttemptRow, CrewError> {
        self.one("SELECT row FROM attempts WHERE id = ?1", [id.as_str()])?
            .ok_or(CrewError::Unknown("attempt"))
    }

    pub fn attempts(&self, project: &ProjectId) -> Result<Vec<AttemptRow>, CrewError> {
        self.many(
            "SELECT row FROM attempts WHERE project = ?1 ORDER BY n",
            [project.as_str()],
        )
    }

    pub fn attempts_of(&self, run: &RunId) -> Result<Vec<AttemptRow>, CrewError> {
        self.many(
            "SELECT row FROM attempts WHERE run = ?1 ORDER BY n",
            [run.as_str()],
        )
    }

    pub fn save_attempt(&self, project: &ProjectId, row: &AttemptRow) -> Result<(), CrewError> {
        let attempt = &row.attempt;
        self.0.execute(
            "INSERT INTO attempts (id, project, run, task, row) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (id) DO UPDATE SET row = excluded.row",
            params![
                attempt.id.as_str(),
                project.as_str(),
                attempt.run_id.as_str(),
                attempt.task_id.as_str(),
                text(row)?
            ],
        )?;
        Ok(())
    }

    pub fn forget_attempt(&self, id: &AttemptId) -> Result<(), CrewError> {
        self.0
            .execute("DELETE FROM attempts WHERE id = ?1", [id.as_str()])?;
        Ok(())
    }

    pub fn lease(&self, project: &ProjectId, task: &TaskId) -> Result<Option<Lease>, CrewError> {
        self.one(
            "SELECT row FROM leases WHERE project = ?1 AND task = ?2",
            [project.as_str(), task.as_str()],
        )
    }

    pub fn save_lease(&self, project: &ProjectId, lease: &Lease) -> Result<(), CrewError> {
        self.0.execute(
            "INSERT OR REPLACE INTO leases (project, task, row) VALUES (?1, ?2, ?3)",
            params![project.as_str(), lease.task_id.as_str(), text(lease)?],
        )?;
        Ok(())
    }

    pub fn use_of(&self, id: &str) -> Result<Use, CrewError> {
        self.one("SELECT row FROM uses WHERE id = ?1", [id])?
            .ok_or(CrewError::Unknown("prompt"))
    }

    pub fn uses_of_attempt(&self, attempt: &AttemptId) -> Result<Vec<Use>, CrewError> {
        self.many(
            "SELECT row FROM uses WHERE attempt = ?1",
            [attempt.as_str()],
        )
    }

    pub fn used_by_run(&self, run: &RunId) -> Result<Used, CrewError> {
        self.used("run = ?1", params![run.as_str()])
    }

    pub fn used_by_task(&self, project: &ProjectId, task: &TaskId) -> Result<Used, CrewError> {
        let with = params![project.as_str(), task.as_str()];
        self.used("project = ?1 AND task = ?2", with)
    }

    /// In every project, from a moment on.
    pub fn used_since(&self, start: jiff::Timestamp) -> Result<Used, CrewError> {
        self.used("made_at >= ?1", params![start.as_second()])
    }

    fn used(&self, which: &str, with: impl rusqlite::Params) -> Result<Used, CrewError> {
        let mut query = self.0.prepare_cached(&format!(
            "SELECT currency, sum(money), sum(tokens), sum(prompts), sum(cost_unknown),
                 sum(unpriced), sum(uncounted)
             FROM uses WHERE {which} GROUP BY currency ORDER BY currency"
        ))?;
        let mut rows = query.query(with)?;
        let mut used = Used::default();
        while let Some(row) = rows.next()? {
            used.add(&Counted {
                currency: row.get(0)?,
                money: row.get(1)?,
                tokens: row.get(2)?,
                prompts: row.get(3)?,
                cost_unknown: row.get(4)?,
                unpriced: row.get(5)?,
                uncounted: row.get(6)?,
            });
        }
        Ok(used)
    }

    pub fn open_uses(&self, attempt: &AttemptId) -> Result<Vec<(String, Use)>, CrewError> {
        let mut query = self
            .0
            .prepare_cached("SELECT id, row FROM uses WHERE attempt = ?1")?;
        let rows = query.query_map([attempt.as_str()], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut found = Vec::new();
        for row in rows {
            let (id, row) = row?;
            let one: Use = parse(&row)?;
            if one.state == UseState::Held {
                found.push((id, one));
            }
        }
        Ok(found)
    }

    pub fn save_use(
        &self,
        id: &str,
        project: &ProjectId,
        task: &TaskId,
        made_at: jiff::Timestamp,
        one: &Use,
    ) -> Result<(), CrewError> {
        let counted = Counted::of(one);
        // A clock that is set back must not open the limit of a day again. One that
        // was far ahead was wrong, and is not followed.
        self.0.execute(
            "INSERT INTO uses (id, project, run, attempt, task, made_at, prompts, currency,
                 money, tokens, cost_unknown, unpriced, uncounted, row)
             VALUES (?1, ?2, ?3, ?4, ?5,
                 max(?6, coalesce((SELECT max(made_at) FROM uses WHERE made_at <= ?6 + 172800), 0)),
                 ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT (id) DO UPDATE SET prompts = excluded.prompts,
                 currency = excluded.currency, money = excluded.money,
                 tokens = excluded.tokens, cost_unknown = excluded.cost_unknown,
                 unpriced = excluded.unpriced, uncounted = excluded.uncounted,
                 row = excluded.row",
            params![
                id,
                project.as_str(),
                one.run.as_str(),
                one.attempt.as_str(),
                task.as_str(),
                made_at.as_second(),
                counted.prompts,
                counted.currency,
                counted.money,
                counted.tokens,
                counted.cost_unknown,
                counted.unpriced,
                counted.uncounted,
                text(one)?
            ],
        )?;
        Ok(())
    }

    pub fn conflict(&self, id: &ConflictId) -> Result<ConflictRow, CrewError> {
        self.one("SELECT row FROM conflicts WHERE id = ?1", [id.as_str()])?
            .ok_or(CrewError::Unknown("conflict"))
    }

    pub fn conflicts(&self, attempt: &AttemptId) -> Result<Vec<ConflictRow>, CrewError> {
        self.many(
            "SELECT row FROM conflicts WHERE attempt = ?1 ORDER BY n",
            [attempt.as_str()],
        )
    }

    pub fn save_conflict(&self, row: &ConflictRow) -> Result<(), CrewError> {
        self.0.execute(
            "INSERT INTO conflicts (id, attempt, row) VALUES (?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET row = excluded.row",
            params![
                row.conflict.id.as_str(),
                row.conflict.attempt_id.as_str(),
                text(row)?
            ],
        )?;
        Ok(())
    }

    pub fn send(&self, project: &ProjectId, step: &Step) -> Result<(), CrewError> {
        self.0.execute(
            "INSERT INTO outbox (project, row) VALUES (?1, ?2)",
            params![project.as_str(), text(step)?],
        )?;
        Ok(())
    }

    pub fn next_step(&self, project: &ProjectId) -> Result<Option<(i64, Step)>, CrewError> {
        let row: Option<(i64, String)> = self
            .0
            .prepare_cached("SELECT n, row FROM outbox WHERE project = ?1 ORDER BY n LIMIT 1")?
            .query_row([project.as_str()], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()?;
        row.map(|(n, row)| Ok((n, parse(&row)?))).transpose()
    }

    pub fn unsent(&self, project: &ProjectId) -> Result<Vec<Step>, CrewError> {
        self.many(
            "SELECT row FROM outbox WHERE project = ?1 ORDER BY n",
            [project.as_str()],
        )
    }

    pub fn sent(&self, n: i64) -> Result<(), CrewError> {
        self.0.execute("DELETE FROM outbox WHERE n = ?1", [n])?;
        Ok(())
    }
}
