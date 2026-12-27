//! Joins streamed text, so that hundreds of tiny pieces become a few events.

use std::collections::{HashMap, HashSet, VecDeque};
use std::time::{Duration, Instant};

use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{SessionId, TurnId};
use openform_contracts::kinds::{Body, ReplyText, ToolOutput};
use openform_contracts::stream::{Preview, PreviewOf};

use super::db::Ready;
use super::error::HistoryError;

/// Text is saved at least every 250 ms. This leaves time for the saving.
pub const SAVE_AFTER: Duration = Duration::from_millis(200);
/// Or as soon as this much of one block is waiting.
pub const SAVE_AT_BYTES: usize = 4096;
/// A longer piece is cut. Written as JSON, one byte can take six.
const PIECE_LIMIT: usize = 32 * 1024;
/// How many turns are remembered after their end. A command that an agent left
/// running can go on for a while, but not for this many turns.
const TURNS_KEPT: usize = 1000;
/// The longest name of a block. A provider's own names are far shorter.
const NAME_LIMIT: usize = 1024;

/// Text as it comes from an agent.
#[derive(Debug, Clone, PartialEq)]
pub struct Text {
    pub source: Source,
    /// Needs a session and a turn. A provider key is not kept, because the saved
    /// event is openform's own joining of many messages.
    pub context: Context,
    pub of: PreviewOf,
    /// The block of text, or the tool call, that it adds to.
    pub block: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    session: SessionId,
    turn: TurnId,
    of: u8,
    block: String,
}

struct Waiting {
    key: Key,
    source: Source,
    context: Context,
    since: jiff::Timestamp,
    first_piece: u32,
    last_piece: u32,
    text: String,
}

#[derive(Default)]
pub struct Texts {
    /// In the order in which each began.
    waiting: Vec<Waiting>,
    next_piece: HashMap<Key, u32>,
    /// Turns that have had text here and did not end since.
    going: HashSet<(SessionId, TurnId)>,
    /// The turns that ended last. A program can go on talking after that.
    ended: VecDeque<(SessionId, TurnId)>,
    due: Option<Instant>,
}

impl Texts {
    /// Whether the history has to be asked if this turn ended, because nothing was
    /// said in it since openform started.
    pub fn is_new(&self, context: &Context) -> bool {
        let (Some(session), Some(turn)) = (&context.session_id, &context.turn_id) else {
            return false;
        };
        !self.going.contains(&(session.clone(), turn.clone()))
    }

    /// Takes text in, and gives what to show at once.
    pub fn add(&mut self, text: Text, now: jiff::Timestamp) -> Result<Vec<Preview>, HistoryError> {
        let (Some(session), Some(turn)) = (&text.context.session_id, &text.context.turn_id) else {
            return Err(HistoryError::Invalid(
                "text needs a session and a turn".into(),
            ));
        };
        if text.block.len() > NAME_LIMIT {
            return Err(HistoryError::Invalid(
                "the name of a block of text is too long".into(),
            ));
        }
        if self.ended.iter().any(|(s, t)| s == session && t == turn) {
            return Err(HistoryError::TurnEnded);
        }
        let key = Key {
            session: session.clone(),
            turn: turn.clone(),
            of: text.of as u8,
            block: text.block.clone(),
        };
        self.going.insert((session.clone(), turn.clone()));
        let next = self.next_piece.entry(key.clone()).or_default();
        let mut previews = Vec::new();
        for part in parts(&text.text) {
            let piece = *next;
            *next += 1;
            previews.push(Preview {
                session_id: key.session.clone(),
                turn_id: key.turn.clone(),
                agent_id: text.context.agent_id.clone(),
                of: text.of,
                block: text.block.clone(),
                piece,
                text: part.into(),
            });
            // Thinking is shown and never saved.
            if text.of == PreviewOf::Thinking {
                continue;
            }
            self.due.get_or_insert_with(|| Instant::now() + SAVE_AFTER);
            match self
                .waiting
                .iter_mut()
                .rev()
                .find(|w| w.key == key && w.text.len() < SAVE_AT_BYTES)
            {
                Some(waiting) => {
                    waiting.last_piece = piece;
                    waiting.text.push_str(part);
                }
                None => self.waiting.push(Waiting {
                    key: key.clone(),
                    source: text.source,
                    context: Context {
                        provider_key: None,
                        ..text.context.clone()
                    },
                    since: now,
                    first_piece: piece,
                    last_piece: piece,
                    text: part.into(),
                }),
            }
        }
        Ok(previews)
    }

    pub fn due(&self) -> Option<Instant> {
        self.due
    }

    pub fn is_large(&self) -> bool {
        self.waiting.iter().any(|w| w.text.len() >= SAVE_AT_BYTES)
    }

    /// Everything that waits, joined.
    pub fn take(&mut self) -> Result<Vec<Ready>, HistoryError> {
        self.take_where(|_| true)
    }

    /// What waits in one session. An event there must come after it.
    pub fn take_session(&mut self, session: &SessionId) -> Result<Vec<Ready>, HistoryError> {
        self.take_where(|key| key.session == *session)
    }

    /// Refuses more text in a turn, from the moment its end waits to be saved.
    pub fn end(&mut self, session: &SessionId, turn: &TurnId) {
        if self.ended.len() == TURNS_KEPT {
            self.ended.pop_front();
        }
        self.ended.push_back((session.clone(), turn.clone()));
    }

    /// Whether its end was saved. If not, the turn goes on.
    pub fn ended(&mut self, session: &SessionId, turn: &TurnId, saved: bool) {
        if saved {
            // No more text comes, so its counters can go.
            self.next_piece
                .retain(|key, _| key.session != *session || key.turn != *turn);
            self.going.remove(&(session.clone(), turn.clone()));
        } else if let Some(at) = self
            .ended
            .iter()
            .rposition(|(s, t)| s == session && t == turn)
        {
            self.ended.remove(at);
        }
    }

    fn take_where(&mut self, wanted: impl Fn(&Key) -> bool) -> Result<Vec<Ready>, HistoryError> {
        let (taken, left): (Vec<_>, Vec<_>) = self.waiting.drain(..).partition(|w| wanted(&w.key));
        self.waiting = left;
        if self.waiting.is_empty() {
            self.due = None;
        }
        taken.into_iter().map(Waiting::ready).collect()
    }
}

impl Waiting {
    fn ready(self) -> Result<Ready, HistoryError> {
        let (first_piece, last_piece, text) = (self.first_piece, self.last_piece, self.text);
        let body = if self.key.of == PreviewOf::ToolOutput as u8 {
            Body::ToolOutput(ToolOutput {
                call: self.key.block,
                first_piece,
                last_piece,
                text,
            })
        } else {
            Body::ReplyText(ReplyText {
                block: self.key.block,
                first_piece,
                last_piece,
                text,
            })
        };
        Ready::new(Draft::new(self.source, self.since, self.context, body))
    }
}

/// Cuts long text, never inside a letter.
fn parts(mut text: &str) -> impl Iterator<Item = &str> {
    std::iter::from_fn(move || {
        if text.is_empty() {
            return None;
        }
        let mut end = text.len().min(PIECE_LIMIT);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let part;
        (part, text) = text.split_at(end);
        Some(part)
    })
}
