//! How events reach the screen: in batches, about every 8 ms, never one by one.
//!
//! Sending one message per event can lose the reply to a command on Windows
//! (decision 0001), so a batch is the only shape the shell may send.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::event::{BadEvent, Event, StreamId};
use crate::id::{AgentId, SessionId, TurnId};

/// How often a batch leaves while there is something to send.
pub const BATCH_EVERY_MS: u32 = 8;
/// A batch is sent early once it holds this many events, so none grows huge.
pub const BATCH_LIMIT: usize = 2000;
/// A batch is also sent early before it passes this many bytes of JSON.
pub const BATCH_LIMIT_BYTES: usize = 1_000_000;
/// The most JSON that one event may take. Whoever makes the event keeps to it:
///
/// - `text` is split over several events. Their pieces already allow it.
/// - A longer `diff` or `raw` is left out, with its size in `left_out_bytes` or
///   `raw_left_out_bytes`, and the screen says so.
/// - An approval whose `command` does not fit is refused.
/// - Any other field that long is cut, and ends with an ellipsis.
pub const EVENT_LIMIT_BYTES: usize = 256 * 1024;

/// Part of one stream, in order.
///
/// A whole stream is always sent, never one filtered by run. A reader first
/// checks for gaps, then picks out the run it shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Batch {
    pub stream: StreamId,
    /// Saved events. Their `sequence` rises by one each time.
    #[ts(type = "Array<ReceivedEvent>")]
    pub events: Vec<Event>,
    /// Text that is not saved yet. Safe to lose.
    pub previews: Vec<Preview>,
    /// The newest saved `sequence` in the stream, zero when it is empty. It
    /// lets a reader see that the last events went missing, not only middle ones.
    #[ts(type = "number")]
    pub head: u64,
}

/// A piece of text on its way, shown at once and never saved.
///
/// The saved `reply.text` or `tool.output` names the pieces it holds, and the
/// screen then drops those previews. Thinking has no saved form.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(optional_fields)]
pub struct Preview {
    pub session_id: SessionId,
    pub turn_id: TurnId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<AgentId>,
    pub of: PreviewOf,
    /// The block of text, or the tool call, that it adds to.
    pub block: String,
    /// Counts 0, 1, 2 within the block.
    pub piece: u32,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PreviewOf {
    Reply,
    Thinking,
    ToolOutput,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BadBatch {
    #[error(transparent)]
    Event(#[from] BadEvent),
    #[error("event {sequence} belongs to another stream")]
    OtherStream { sequence: u64 },
    #[error("event {found} came where {expected} was due")]
    OutOfOrder { expected: u64, found: u64 },
    #[error("the batch says the newest event is {head}, but it holds {found}")]
    PastHead { head: u64, found: u64 },
}

impl Batch {
    /// The sender's own check, run before a batch leaves.
    pub fn check(&self) -> Result<(), BadBatch> {
        let mut last: Option<u64> = None;
        for event in &self.events {
            let sequence = event.sequence;
            if event.check()? != self.stream {
                return Err(BadBatch::OtherStream { sequence });
            }
            let expected = last.map_or(sequence.max(1), |n| n + 1);
            if sequence != expected {
                return Err(BadBatch::OutOfOrder {
                    expected,
                    found: sequence,
                });
            }
            if sequence > self.head {
                return Err(BadBatch::PastHead {
                    head: self.head,
                    found: sequence,
                });
            }
            last = Some(sequence);
        }
        Ok(())
    }
}
