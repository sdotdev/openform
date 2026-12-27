//! One open history. A thread of its own does the saving, so that everything
//! that arrives while the disk is busy is saved together with one wait.

use std::collections::VecDeque;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use openform_contracts::command::Reply;
use openform_contracts::event::{Draft, StreamId};
use openform_contracts::id::CommandId;
use openform_contracts::kinds::Body;
use openform_contracts::stream::Batch;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde_json::Value as Json;

use super::db::{self, Ready, Saved};
use super::error::HistoryError;
use super::feed::{Feed, Shared};
use super::hold;
use super::mark::Mark;
use super::place::Lock;
use super::sessions::Sessions;
use super::text::{Text, Texts};
use super::unfinished;

/// While the disk refuses, streamed text waits in memory up to this much.
const WAITING_LIMIT: usize = 16 << 20;
/// How long to wait before trying to save such text again, at first and at most.
const RETRY: (Duration, Duration) = (Duration::from_millis(250), Duration::from_secs(5));

/// An open history. Share it by reference: every method may be called from any
/// thread. Closing it saves what still waits.
pub struct Stream {
    shared: Arc<Shared>,
    writer: Option<Writer>,
    sessions: Mutex<Sessions>,
    /// Shows that this history is in use, so that nobody replaces its file.
    _in_use: Lock,
}

struct Writer {
    queue: Arc<Queue>,
    thread: Option<JoinHandle<()>>,
}

/// Whether a command may run.
#[derive(Debug, Clone, PartialEq)]
pub enum Claim {
    /// It is new, and that it was started is now saved. Run it.
    Run,
    /// It ran before. Give this reply again.
    Answered(Box<Reply>),
    /// It was started before, and openform closed before the end. It may have
    /// been done and paid for, so do not run it. Tell the user.
    Unfinished,
}

#[derive(Default)]
struct Queue {
    waiting: Mutex<Waiting>,
    news: Condvar,
}

/// Text and events wait behind one lock, so they are saved in the order in which
/// they came.
#[derive(Default)]
struct Waiting {
    texts: Texts,
    jobs: VecDeque<Job>,
    /// How much text is in `jobs`, or is being saved right now.
    text_bytes: usize,
    closing: bool,
}

struct Job {
    /// Saved first. Tried again if it fails, because nobody else has it.
    text: Vec<Ready>,
    act: Act,
    /// Absent for text alone.
    reply: Option<Sender<Result<Done, HistoryError>>>,
}

enum Act {
    Add(Vec<Ready>),
    Claim(CommandId),
    Answer(CommandId, String),
    Snapshot {
        view: String,
        version: u32,
        at: u64,
        state: String,
    },
    /// Lets a test bring about what is hard to arrange, such as a full disk.
    #[cfg(test)]
    Sql(String),
}

enum Done {
    Events(Vec<Saved>),
    Claim(Claim),
    /// Nothing was added, because a turn had ended.
    TooLate,
    Nothing,
}

impl Stream {
    pub(super) fn start(
        shared: Shared,
        writer: Option<(Connection, String, Lock, Mark)>,
        in_use: Lock,
    ) -> Result<Self, HistoryError> {
        let sessions = Mutex::new(Sessions::load(&hold(&shared.reader))?);
        let shared = Arc::new(shared);
        let writer = match writer {
            None => None,
            Some((db, id, lock, mark)) => {
                let queue = Arc::new(Queue::default());
                let thread = thread::Builder::new().name("history".into()).spawn({
                    let (queue, shared) = (queue.clone(), shared.clone());
                    move || {
                        let _still_here = lock;
                        run(&queue, &shared, db, &id, mark);
                    }
                })?;
                Some(Writer {
                    queue,
                    thread: Some(thread),
                })
            }
        };
        Ok(Self {
            shared,
            writer,
            sessions,
            _in_use: in_use,
        })
    }

    pub fn id(&self) -> &StreamId {
        &self.shared.stream
    }

    /// Saves events, all of them or none, after any text waiting in their
    /// sessions. When this returns they are on the disk.
    ///
    /// A repeated `event_id` or provider key is left out, and named as a repeat.
    ///
    /// The run, task, attempt and agent that a session was made ready for are
    /// filled into its later events. One that names others is refused.
    ///
    /// Adapters use this one, so it refuses what only the core may say.
    pub fn add(&self, drafts: Vec<Draft>) -> Result<Vec<Saved>, HistoryError> {
        if let Some(draft) = drafts.iter().find(|d| d.body.is_core_only()) {
            return Err(HistoryError::Invalid(format!(
                "only the core may add {}",
                draft.body.kind()
            )));
        }
        self.add_as_core(drafts)
    }

    /// The same for the core's own events, such as the start of a run. Never pass
    /// on an event here that came from an agent or its provider.
    pub fn add_as_core(&self, drafts: Vec<Draft>) -> Result<Vec<Saved>, HistoryError> {
        let mut events = Vec::with_capacity(drafts.len());
        let mut sessions = None;
        for mut draft in drafts {
            let ready = matches!(draft.body, Body::SessionReady(_));
            let filled = {
                let known = hold(&self.sessions);
                let known = sessions.as_ref().unwrap_or(&*known);
                known.fill(&mut draft.context, Some(&draft.body))
            };
            // An old one that arrives again counts for nothing, so it may name an
            // earlier attempt.
            let repeat = (ready || filled.is_err())
                && (events.iter().any(|e: &Ready| e.is_same_as(&draft))
                    || db::has(&hold(&self.shared.reader), &draft.event_id, &draft.context)?);
            if !repeat {
                filled?;
            }
            self.belongs(&draft.check()?)?;
            let event = Ready::new(draft)?;
            if ready && !repeat {
                // It counts for the rest of these, and for others once it is saved.
                sessions
                    .get_or_insert_with(|| hold(&self.sessions).clone())
                    .learn(&event.event);
            }
            events.push(event);
        }
        let mut ended = Vec::new();
        let done = self.ask(|texts| {
            let mut text = Vec::new();
            for ready in &events {
                let context = &ready.event.context;
                let Some(session) = &context.session_id else {
                    continue;
                };
                text.extend(texts.take_session(session)?);
                if let (Some(Body::TurnEnded(_)), Some(turn)) =
                    (ready.event.known(), &context.turn_id)
                {
                    texts.end(session, turn);
                    ended.push((session.clone(), turn.clone()));
                }
            }
            Ok((text, Act::Add(events)))
        });
        if !ended.is_empty()
            && let Ok(queue) = self.queue()
        {
            let texts = &mut hold(&queue.waiting).texts;
            for (session, turn) in &ended {
                texts.ended(session, turn, done.is_ok());
            }
        }
        let done = done?;
        match done {
            Done::Events(saved) => {
                if sessions.is_some() {
                    let mut sessions = hold(&self.sessions);
                    for saved in &saved {
                        if let Saved::New(event) = saved {
                            sessions.learn(event);
                        }
                    }
                }
                Ok(saved)
            }
            _ => Err(HistoryError::Closed),
        }
    }

    /// Shows a piece of an answer, of thinking or of a tool's output at once, and
    /// saves it within 250 ms, joined with its neighbours. Thinking is not saved.
    ///
    /// It does not wait for the disk. When the disk refuses, the text is kept and
    /// tried again, and [`Stream::trouble`] says why. It fails only when too much
    /// waits, and then this piece was neither shown nor kept.
    pub fn text(&self, mut text: Text) -> Result<(), HistoryError> {
        hold(&self.sessions).fill(&mut text.context, None)?;
        self.belongs(&text.context.stream())?;
        let queue = self.queue()?;
        let new = hold(&queue.waiting).texts.is_new(&text.context);
        if new && unfinished::has_ended(&hold(&self.shared.reader), &text.context)? {
            return Err(HistoryError::TurnEnded);
        }
        let mut waiting = hold(&queue.waiting);
        if waiting.closing {
            return Err(HistoryError::Closed);
        }
        if waiting.text_bytes + text.text.len() > WAITING_LIMIT {
            let why = self.shared.trouble().unwrap_or(HistoryError::Busy);
            return Err(HistoryError::TooMuchWaiting(Box::new(why)));
        }
        let was_due = waiting.texts.due();
        let previews = waiting.texts.add(text, jiff::Timestamp::now())?;
        self.shared.preview(previews);
        if waiting.texts.is_large() {
            let text = waiting.texts.take()?;
            waiting.push(Job::text(text));
        }
        if was_due != waiting.texts.due() || !waiting.jobs.is_empty() {
            queue.news.notify_one();
        }
        Ok(())
    }

    /// Why streamed text cannot be saved at the moment, if that is so.
    pub fn trouble(&self) -> Option<HistoryError> {
        self.shared.trouble()
    }

    /// Saved events after a `sequence`, as many as one batch may hold. Ask again
    /// while the last one is before `head`.
    pub fn read(&self, after: u64) -> Result<Batch, HistoryError> {
        self.shared.read(after)
    }

    /// The newest `sequence` that this window knows of.
    pub fn head(&self) -> u64 {
        self.shared.head()
    }

    /// Follows what is new, from a `sequence` the reader already has, or 0.
    pub fn follow(&self, after: u64) -> Feed {
        Feed::new(self.shared.clone(), after)
    }

    /// Notes that a command is about to run. After this returns, the note
    /// survives a crash. Use it for `prompt` and `answer`, in the app's history.
    pub fn claim(&self, command: &CommandId) -> Result<Claim, HistoryError> {
        match self.ask(|_| Ok((vec![], Act::Claim(command.clone()))))? {
            Done::Claim(claim) => Ok(claim),
            _ => Err(HistoryError::Closed),
        }
    }

    /// Keeps the reply to a claimed command, for a retry.
    pub fn answered(&self, reply: &Reply) -> Result<(), HistoryError> {
        let json =
            serde_json::to_string(reply).map_err(|e| HistoryError::Invalid(e.to_string()))?;
        self.ask(|_| Ok((vec![], Act::Answer(reply.command_id.clone(), json))))?;
        Ok(())
    }

    /// Keeps what a view worked out from the events up to `at`, so that it need
    /// not start from the first one next time. Each view has one, the newest.
    ///
    /// Raise `version` when the view changes, and the old ones are ignored.
    pub fn save_snapshot(
        &self,
        view: &str,
        version: u32,
        at: u64,
        state: &Json,
    ) -> Result<(), HistoryError> {
        // Asked of the file, because another window may have added some.
        if at > db::head(&hold(&self.shared.reader))? {
            return Err(HistoryError::Invalid(
                "a snapshot cannot be ahead of the events".into(),
            ));
        }
        let act = Act::Snapshot {
            view: view.into(),
            version,
            at,
            state: state.to_string(),
        };
        self.ask(|_| Ok((vec![], act)))?;
        Ok(())
    }

    /// A view's snapshot and the `sequence` to read on from. Nothing when there
    /// is none for this version, or it cannot be read: start from 0 then.
    pub fn snapshot(&self, view: &str, version: u32) -> Result<Option<(u64, Json)>, HistoryError> {
        let reader = hold(&self.shared.reader);
        let found: Option<(i64, i64, String)> = reader
            .prepare_cached(
                "SELECT sequence, checksum, state FROM snapshots WHERE view = ?1 AND version = ?2",
            )?
            .query_row((view, version), |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?))
            })
            .optional()?;
        Ok(found.and_then(|(at, sum, state)| {
            let at = db::unsigned(at);
            let whole = sum == snapshot_sum(at, &state);
            Some((at, serde_json::from_str(&state).ok().filter(|_| whole)?))
        }))
    }

    #[cfg(test)]
    pub(super) fn sql(&self, sql: &str) -> Result<(), HistoryError> {
        self.ask(|_| Ok((vec![], Act::Sql(sql.into()))))?;
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn count(&self, table: &str) -> i64 {
        let sql = format!("SELECT count(*) FROM {table}");
        let count = hold(&self.shared.reader).query_row(&sql, [], |row| row.get(0));
        count.unwrap_or(-1)
    }

    /// Saves what still waits, and closes. What was left open in this history is
    /// closed as interrupted the next time it is opened.
    pub fn close(mut self) -> Result<(), HistoryError> {
        self.stop();
        match self.shared.trouble() {
            Some(why) => Err(why),
            None => Ok(()),
        }
    }

    fn stop(&mut self) {
        if let Some(writer) = &mut self.writer {
            hold(&writer.queue.waiting).closing = true;
            writer.queue.news.notify_all();
            if let Some(thread) = writer.thread.take() {
                let _ = thread.join();
            }
        }
        self.shared.close();
    }

    fn belongs(&self, stream: &StreamId) -> Result<(), HistoryError> {
        if *stream == self.shared.stream {
            Ok(())
        } else {
            Err(HistoryError::Invalid(
                "it belongs to another history".into(),
            ))
        }
    }

    fn queue(&self) -> Result<&Queue, HistoryError> {
        self.writer
            .as_ref()
            .map(|w| &*w.queue)
            .ok_or(HistoryError::ReadOnly)
    }

    /// Hands something to the thread that saves, and waits until it is done.
    fn ask(
        &self,
        job: impl FnOnce(&mut Texts) -> Result<(Vec<Ready>, Act), HistoryError>,
    ) -> Result<Done, HistoryError> {
        let queue = self.queue()?;
        let (reply, answer) = mpsc::channel();
        {
            let mut waiting = hold(&queue.waiting);
            if waiting.closing {
                return Err(HistoryError::Closed);
            }
            let (text, act) = job(&mut waiting.texts)?;
            waiting.push(Job {
                text,
                act,
                reply: Some(reply),
            });
        }
        queue.news.notify_one();
        // The thread is gone only if it panicked.
        match answer.recv() {
            Ok(Ok(Done::TooLate)) => Err(HistoryError::TurnEnded),
            Ok(done) => done,
            Err(_) => Err(HistoryError::Closed),
        }
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.stop();
    }
}

impl Waiting {
    fn push(&mut self, job: Job) {
        self.text_bytes += job.text_bytes();
        self.jobs.push_back(job);
    }
}

impl Job {
    fn text(text: Vec<Ready>) -> Self {
        Self {
            text,
            act: Act::Add(vec![]),
            reply: None,
        }
    }

    fn text_bytes(&self) -> usize {
        self.text.iter().map(Ready::len).sum()
    }
}

/// If the thread ever panics, nobody must wait for it.
struct LetGo<'a>(&'a Queue);

impl Drop for LetGo<'_> {
    fn drop(&mut self) {
        let mut waiting = hold(&self.0.waiting);
        waiting.closing = true;
        waiting.jobs.clear();
    }
}

/// The thread that saves. It ends when the stream is closed.
fn run(queue: &Queue, shared: &Shared, mut db: Connection, writer: &str, mut mark: Mark) {
    let _let_go = LetGo(queue);
    // While the disk refuses: when to try again, and how long to wait after that.
    let mut retry: Option<(Instant, Duration)> = None;
    loop {
        let (jobs, closing) = next(queue, retry.map(|(at, _)| at));
        if !jobs.is_empty() {
            match save(&mut db, &jobs, writer, &mut mark) {
                Ok((saved, done)) => {
                    retry = None;
                    shared.set_trouble(None);
                    let bytes: usize = jobs.iter().map(Job::text_bytes).sum();
                    hold(&queue.waiting).text_bytes -= bytes;
                    shared.publish(&saved);
                    for (job, done) in jobs.into_iter().zip(done) {
                        if let Some(reply) = job.reply {
                            // Nobody listens any more if the caller panicked.
                            let _ = reply.send(Ok(done));
                        }
                    }
                }
                Err(why) => {
                    if matches!(why, HistoryError::Damaged(_)) {
                        shared.suspect();
                    }
                    let mut text = Vec::new();
                    for job in jobs {
                        text.extend(job.text);
                        if let Some(reply) = job.reply {
                            let _ = reply.send(Err(why.clone()));
                        }
                    }
                    if !text.is_empty() {
                        shared.set_trouble(Some(why));
                        hold(&queue.waiting).jobs.push_front(Job::text(text));
                        let wait = retry.map_or(RETRY.0, |(_, wait)| (wait * 2).min(RETRY.1));
                        retry = Some((Instant::now() + wait, wait));
                    }
                }
            }
        }
        if closing {
            if shared.is_suspect() {
                db::leave_the_journal(&db);
            }
            return;
        }
    }
}

/// Waits for something to save. The second answer says that this is the last.
fn next(queue: &Queue, retry_at: Option<Instant>) -> (Vec<Job>, bool) {
    let mut waiting = hold(&queue.waiting);
    loop {
        let now = Instant::now();
        let closing = waiting.closing;
        if closing || waiting.texts.due().is_some_and(|due| due <= now) {
            match waiting.texts.take() {
                Ok(text) if !text.is_empty() => waiting.push(Job::text(text)),
                _ => {}
            }
        }
        // Someone who waits for an answer gets one now. Text alone can wait.
        let asked = waiting.jobs.iter().any(|job| job.reply.is_some());
        let held_back = retry_at.is_some_and(|at| at > now) && !asked;
        if closing || (!waiting.jobs.is_empty() && !held_back) {
            return (waiting.jobs.drain(..).collect(), closing);
        }
        let due = waiting.texts.due();
        let until = match retry_at.filter(|_| held_back) {
            Some(at) => Some(due.map_or(at, |due| due.min(at))),
            None => due,
        };
        waiting = match until {
            Some(at) => {
                queue
                    .news
                    .wait_timeout(waiting, at.saturating_duration_since(now))
                    .unwrap_or_else(PoisonError::into_inner)
                    .0
            }
            None => queue
                .news
                .wait(waiting)
                .unwrap_or_else(PoisonError::into_inner),
        };
    }
}

/// Each with its size.
type Added = Vec<(Saved, usize)>;
type Results = (Added, Vec<Done>);

/// Saves everything that waits in one transaction. Whatever this returns, it is
/// either all on the disk or none of it is.
fn save(
    db: &mut Connection,
    jobs: &[Job],
    writer: &str,
    mark: &mut Mark,
) -> Result<Results, HistoryError> {
    let change = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = change.total_changes();
    #[cfg(test)]
    for job in jobs {
        if let Act::Sql(sql) = &job.act {
            change.execute_batch(sql)?;
        }
    }
    let mut head = db::head(&change)?;
    let (mut all, mut done) = (Vec::new(), Vec::new());
    for job in jobs {
        for text in &job.text {
            all.push((db::add(&change, &mut head, text, writer)?, text.len()));
        }
        done.push(match &job.act {
            Act::Add(events) => {
                if let Some((saved, new)) = add_all(&change, &mut head, events, writer)? {
                    all.extend(new);
                    Done::Events(saved)
                } else {
                    Done::TooLate
                }
            }
            Act::Claim(id) => Done::Claim(claim(&change, id, mark)?),
            Act::Answer(id, reply) => {
                let known = change
                    .prepare_cached("SELECT 1 FROM commands WHERE command_id = ?1")?
                    .exists([id.as_str()])?;
                if known {
                    db::put_command(&change, id.as_str(), Some(reply))?;
                }
                Done::Nothing
            }
            #[cfg(test)]
            Act::Sql(_) => Done::Nothing,
            Act::Snapshot {
                view,
                version,
                at,
                state,
            } => {
                change.execute(
                    "INSERT OR REPLACE INTO snapshots (view, version, sequence, checksum, state)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    (
                        view,
                        version,
                        db::signed(*at),
                        snapshot_sum(*at, state),
                        state,
                    ),
                )?;
                Done::Nothing
            }
        });
    }
    db::commit(change, before, mark)?;
    Ok((all, done))
}

fn snapshot_sum(at: u64, state: &str) -> i64 {
    db::checksum(format!("{at} {state}").as_bytes())
}

/// Adds the events of one caller, all of them or none. Gives nothing when one of
/// them comes after the end of its turn. What others are saving stays.
///
/// What is still open in a turn is closed right before its end. So the second
/// list, of all that was added, can be longer than what the caller hears of.
fn add_all(
    change: &Transaction<'_>,
    head: &mut u64,
    events: &[Ready],
    writer: &str,
) -> Result<Option<(Vec<Saved>, Added)>, HistoryError> {
    let act = |sql| change.prepare_cached(sql)?.execute([]);
    if events.is_empty() {
        return Ok(Some((vec![], vec![])));
    }
    act("SAVEPOINT events")?;
    let before = *head;
    let mut saved = Vec::with_capacity(events.len());
    let mut all = Vec::with_capacity(events.len());
    for event in events {
        // A repeat adds nothing, so it may come at any time.
        let repeat = db::has(change, &event.event.event_id, &event.event.context)?;
        if !repeat && unfinished::is_too_late(change, &event.event)? {
            act("ROLLBACK TO events")?;
            act("RELEASE events")?;
            *head = before;
            return Ok(None);
        }
        if !repeat {
            for left in unfinished::left_in_turn(change, &event.event)? {
                all.push((db::add(change, head, &left, writer)?, left.len()));
            }
        }
        let done = db::add(change, head, event, writer)?;
        all.push((done.clone(), event.len()));
        saved.push(done);
    }
    act("RELEASE events")?;
    Ok(Some((saved, all)))
}

fn claim(db: &Transaction<'_>, id: &CommandId, mark: &mut Mark) -> Result<Claim, HistoryError> {
    let found: Option<Option<String>> = db
        .prepare_cached("SELECT reply FROM commands WHERE command_id = ?1")?
        .query_row([id.as_str()], |row| row.get(0))
        .optional()?;
    Ok(match found {
        None => {
            // Written before the claim is.
            mark.claim(id.as_str())?;
            db::put_command(db, id.as_str(), None)?;
            // A repair may have missed it, so nobody knows whether it ran.
            if db::unsure(db)?.cover(id) {
                Claim::Unfinished
            } else {
                Claim::Run
            }
        }
        // A reply that this version cannot read still means that it ran.
        Some(reply) => reply
            .and_then(|json| serde_json::from_str(&json).ok())
            .map_or(Claim::Unfinished, |reply| Claim::Answered(Box::new(reply))),
    })
}
