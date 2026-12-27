//! What is new, for as many readers as there are.
//!
//! The newest events are held once, for everyone. A reader only remembers how
//! far it got, so a slow one costs nothing. When it falls behind what is held,
//! it reads the rest from the disk.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use openform_contracts::event::{Event, StreamId};
use openform_contracts::kinds::Body;
use openform_contracts::stream::{
    BATCH_EVERY_MS, BATCH_LIMIT, BATCH_LIMIT_BYTES, Batch, Preview, PreviewOf,
};
use rusqlite::Connection;

use super::db::{self, Saved};
use super::error::HistoryError;
use super::hold;

const EVENTS_HELD: usize = 4096;
const BYTES_HELD: usize = 2 << 20;
const PREVIEWS_HELD: usize = 1024;
/// How often to look for what another window has saved.
const LOOK_EVERY: Duration = Duration::from_millis(500);
const BATCH_EVERY: Duration = Duration::from_millis(BATCH_EVERY_MS as u64);

pub struct Shared {
    pub stream: StreamId,
    /// Only for reading. SQLite lets it read while the other one writes.
    pub reader: Mutex<Connection>,
    /// Whether another window may be writing to the same history.
    pub others_write: bool,
    /// Made when something turns out to be unreadable. See `place`.
    suspect: PathBuf,
    tail: Mutex<Tail>,
    news: Condvar,
}

#[derive(Default)]
struct Tail {
    /// The newest events, with no gaps, and the size of each.
    events: VecDeque<(Event, usize)>,
    bytes: usize,
    head: u64,
    previews: VecDeque<(u64, Preview)>,
    preview_bytes: usize,
    /// Counts every preview there ever was.
    previews_seen: u64,
    trouble: Option<HistoryError>,
    closed: bool,
}

impl Shared {
    pub fn new(
        stream: StreamId,
        reader: Connection,
        others_write: bool,
        head: u64,
        suspect: PathBuf,
    ) -> Self {
        Self {
            stream,
            reader: Mutex::new(reader),
            others_write,
            suspect,
            tail: Mutex::new(Tail {
                head,
                ..Tail::default()
            }),
            news: Condvar::new(),
        }
    }

    /// Shows events that are saved. Never call it before.
    pub fn publish(&self, saved: &[(Saved, usize)]) {
        let mut tail = hold(&self.tail);
        for (event, size) in saved {
            let Saved::New(event) = event else { continue };
            tail.push(event.clone(), *size);
        }
        drop(tail);
        self.news.notify_all();
    }

    pub fn preview(&self, previews: Vec<Preview>) {
        let mut tail = hold(&self.tail);
        for preview in previews {
            tail.previews_seen += 1;
            tail.preview_bytes += preview.text.len();
            let number = tail.previews_seen;
            tail.previews.push_back((number, preview));
        }
        while tail.previews.len() > PREVIEWS_HELD || tail.preview_bytes > BYTES_HELD {
            let Some((_, old)) = tail.previews.pop_front() else {
                break;
            };
            tail.preview_bytes -= old.text.len();
        }
        drop(tail);
        self.news.notify_all();
    }

    pub fn head(&self) -> u64 {
        hold(&self.tail).head
    }

    pub fn trouble(&self) -> Option<HistoryError> {
        hold(&self.tail).trouble.clone()
    }

    pub fn set_trouble(&self, trouble: Option<HistoryError>) {
        hold(&self.tail).trouble = trouble;
    }

    pub fn close(&self) {
        hold(&self.tail).closed = true;
        self.news.notify_all();
    }

    /// Has the file repaired the next time it is opened.
    pub fn suspect(&self) {
        // Without it, the next check finds most damage anyway.
        let _ = std::fs::write(&self.suspect, "");
        db::leave_the_journal(&hold(&self.reader));
    }

    pub fn is_suspect(&self) -> bool {
        self.suspect.exists()
    }

    pub fn read(&self, after: u64) -> Result<Batch, HistoryError> {
        let read = || {
            let reader = hold(&self.reader);
            // Both answers come from one moment.
            let moment = reader.unchecked_transaction()?;
            Ok((db::read(&moment, after)?, db::head(&moment)?))
        };
        let (events, head) = read().inspect_err(|why| {
            if matches!(why, HistoryError::Damaged(_)) {
                self.suspect();
            }
        })?;
        if after > head {
            return Err(HistoryError::StartAgain(after));
        }
        Ok(Batch {
            stream: self.stream.clone(),
            events: events.into_iter().map(|(event, _)| event).collect(),
            previews: vec![],
            head,
        })
    }
}

impl Tail {
    fn push(&mut self, event: Event, size: usize) {
        if self
            .events
            .back()
            .is_some_and(|(last, _)| last.sequence + 1 != event.sequence)
        {
            // Another window saved something in between. Readers get it from the disk.
            self.events.clear();
            self.bytes = 0;
        }
        self.drop_previews(&event);
        self.head = self.head.max(event.sequence);
        self.bytes += size;
        self.events.push_back((event, size));
        while self.events.len() > EVENTS_HELD || self.bytes > BYTES_HELD {
            let Some((_, size)) = self.events.pop_front() else {
                break;
            };
            self.bytes -= size;
        }
    }

    /// Text that is saved now need not be shown as a preview any more. A turn
    /// that ended needs none at all.
    fn drop_previews(&mut self, event: &Event) {
        let (of, block, last) = match event.known() {
            Some(Body::ReplyText(x)) => (Some(PreviewOf::Reply), x.block.as_str(), x.last_piece),
            Some(Body::ToolOutput(x)) => {
                (Some(PreviewOf::ToolOutput), x.call.as_str(), x.last_piece)
            }
            Some(Body::TurnEnded(_)) => (None, "", 0),
            _ => return,
        };
        let context = &event.context;
        self.previews.retain(|(_, p)| {
            let same_turn = Some(&p.session_id) == context.session_id.as_ref()
                && Some(&p.turn_id) == context.turn_id.as_ref();
            let covered =
                same_turn && of.is_none_or(|of| p.of == of && p.block == block && p.piece <= last);
            !covered
        });
        self.preview_bytes = self.previews.iter().map(|(_, p)| p.text.len()).sum();
    }
}

/// One reader's place in a stream.
pub struct Feed {
    shared: Arc<Shared>,
    after: u64,
    previews_after: u64,
    /// When the next batch may leave, so that a burst becomes one batch.
    next: Instant,
    /// When it last looked for what another window has saved.
    looked: Instant,
    /// Why this reader has to start again, if `after` did not exist when it began.
    /// Later it may, and mean something else.
    wrong_start: Option<HistoryError>,
}

impl Feed {
    /// Starts after a `sequence` that the reader already has, or 0.
    pub fn new(shared: Arc<Shared>, after: u64) -> Self {
        // Another window may have added it, or a repair gave out new numbers.
        let wrong_start = (after > shared.head())
            .then(|| shared.read(after).err())
            .flatten();
        Self {
            shared,
            after,
            previews_after: 0,
            next: Instant::now(),
            looked: Instant::now(),
            wrong_start,
        }
    }

    /// Waits for something new, at most this long. Batches are at least 8 ms
    /// apart, unless there is more than one can hold.
    pub fn next(&mut self, wait: Duration) -> Result<Option<Batch>, HistoryError> {
        let shared = self.shared.clone();
        if let Some(why) = &self.wrong_start {
            return Err(why.clone());
        }
        let until = Instant::now() + wait;
        std::thread::sleep(self.next.saturating_duration_since(Instant::now()));
        loop {
            let mut tail = hold(&shared.tail);
            loop {
                if tail.head > self.after || tail.previews_seen > self.previews_after {
                    break;
                }
                if tail.closed {
                    return Err(HistoryError::Closed);
                }
                let now = Instant::now();
                let mut left = until.saturating_duration_since(now);
                if left.is_zero() {
                    return Ok(None);
                }
                if shared.others_write {
                    if now >= self.looked + LOOK_EVERY {
                        break;
                    }
                    left = left.min((self.looked + LOOK_EVERY).saturating_duration_since(now));
                }
                tail = shared
                    .news
                    .wait_timeout(tail, left)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
            if let Some(batch) = self.take(&mut tail) {
                return Ok(Some(batch));
            }
            drop(tail);
            // It is on the disk: this reader fell behind, or another window wrote it.
            self.looked = Instant::now();
            let batch = shared.read(self.after)?;
            let mut tail = hold(&shared.tail);
            tail.head = tail.head.max(batch.head);
            drop(tail);
            if let Some(last) = batch.events.last() {
                self.after = last.sequence;
                self.next = Instant::now();
                return Ok(Some(batch));
            }
        }
    }

    /// A batch from what is held. Nothing when the events wanted are not held.
    fn take(&mut self, tail: &mut Tail) -> Option<Batch> {
        let mut events = Vec::new();
        let mut bytes = 0;
        if tail.head > self.after {
            let first = tail.events.front()?.0.sequence;
            let skip = usize::try_from((self.after + 1).checked_sub(first)?).ok()?;
            for (event, size) in tail.events.iter().skip(skip) {
                if events.len() == BATCH_LIMIT || bytes + size > BATCH_LIMIT_BYTES {
                    break;
                }
                bytes += size;
                events.push(event.clone());
            }
            self.after = events.last()?.sequence;
        }
        let mut previews = Vec::new();
        let mut all = events.len() < BATCH_LIMIT;
        let seen = self.previews_after;
        for (number, preview) in tail.previews.iter().filter(|(number, _)| *number > seen) {
            // Written as JSON, one byte can take six.
            let size = preview.text.len() * 6 + 512;
            if previews.len() == BATCH_LIMIT || bytes + size > BATCH_LIMIT_BYTES {
                all = false;
                break;
            }
            bytes += size;
            self.previews_after = *number;
            previews.push(preview.clone());
        }
        if all {
            self.previews_after = tail.previews_seen;
        }
        self.next = Instant::now() + if all { BATCH_EVERY } else { Duration::ZERO };
        if events.is_empty() && previews.is_empty() {
            // The previews were saved before this reader came to them.
            return None;
        }
        Some(Batch {
            stream: self.shared.stream.clone(),
            events,
            previews,
            head: tail.head,
        })
    }
}
