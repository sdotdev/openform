//! The envelope around everything that happens.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::id::{AgentId, AttemptId, EventId, ProjectId, RunId, SessionId, TaskId, TurnId};
use crate::kinds::{Body, Field};

/// Goes up when the meaning of the envelope or of a kind changes.
pub const EVENT_SCHEMA_VERSION: u32 = 1;

/// Where an event came from, so that no view can mistake a sample for real work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Live,
    Replay,
    Sample,
    Test,
}

/// There are two streams: one for the app, and one for each project. Each
/// counts its own `sequence`, with no gaps.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(tag = "stream", rename_all = "snake_case")]
pub enum StreamId {
    /// Accounts, connections and engines.
    App,
    Project {
        project_id: ProjectId,
    },
}

/// Who and what an event is about. [`Body::needs`] says which are required.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(optional_fields)]
pub struct Context {
    /// Present on every event in a project's stream, and on no other.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<ProjectId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<RunId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<TaskId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempt_id: Option<AttemptId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<AgentId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<SessionId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub turn_id: Option<TurnId>,
    /// See [`ProviderKey`]. Absent when the provider gives no stable identity.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_key: Option<ProviderKey>,
}

/// Something that happened and is not saved yet. It has no `sequence`, because
/// a number is given only when the event is committed.
#[derive(Debug, Clone, PartialEq)]
pub struct Draft {
    pub event_id: EventId,
    pub timestamp: jiff::Timestamp,
    pub source: Source,
    pub context: Context,
    pub body: Body,
}

/// A committed event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct Event {
    pub event_id: EventId,
    /// Counts 1, 2, 3 within its stream. JavaScript holds it exactly up to 2^53.
    #[ts(type = "number")]
    pub sequence: u64,
    /// UTC, as in "2026-12-27T04:00:00Z".
    #[ts(type = "string")]
    pub timestamp: jiff::Timestamp,
    pub source: Source,
    pub schema_version: u32,
    #[serde(flatten)]
    pub context: Context,
    #[serde(flatten)]
    pub body: Body,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BadEvent {
    #[error("{kind} needs {field:?}, and it is missing")]
    Missing { kind: &'static str, field: Field },
    #[error("{kind} belongs in the app stream, but it names a project")]
    AppEventInProject { kind: &'static str },
    #[error("this event uses schema {found}, and this version of openform reads up to {known}")]
    TooNew { found: u32, known: u32 },
}

impl Draft {
    pub fn new(source: Source, timestamp: jiff::Timestamp, context: Context, body: Body) -> Self {
        Self {
            event_id: EventId::new(),
            timestamp,
            source,
            context,
            body,
        }
    }

    /// Refuses an event that lacks the ids its kind needs.
    pub fn check(&self) -> Result<StreamId, BadEvent> {
        check(&self.context, &self.body)
    }

    /// Only the store that saves events may call this, after the save.
    pub fn commit(self, sequence: u64) -> Event {
        Event {
            event_id: self.event_id,
            sequence,
            timestamp: self.timestamp,
            source: self.source,
            schema_version: EVENT_SCHEMA_VERSION,
            context: self.context,
            body: self.body,
        }
    }
}

impl Event {
    pub fn check(&self) -> Result<StreamId, BadEvent> {
        if self.schema_version > EVENT_SCHEMA_VERSION {
            return Err(BadEvent::TooNew {
                found: self.schema_version,
                known: EVENT_SCHEMA_VERSION,
            });
        }
        check(&self.context, &self.body)
    }
}

fn check(context: &Context, body: &Body) -> Result<StreamId, BadEvent> {
    let kind = body.kind();
    if let Some(&field) = body.needs().iter().find(|f| !context.has(**f)) {
        return Err(BadEvent::Missing { kind, field });
    }
    match &context.project_id {
        Some(_) if body.is_app_only() => Err(BadEvent::AppEventInProject { kind }),
        Some(id) => Ok(StreamId::Project {
            project_id: id.clone(),
        }),
        None => Ok(StreamId::App),
    }
}

impl Context {
    pub fn has(&self, field: Field) -> bool {
        match field {
            Field::ProjectId => self.project_id.is_some(),
            Field::RunId => self.run_id.is_some(),
            Field::TaskId => self.task_id.is_some(),
            Field::AgentId => self.agent_id.is_some(),
            Field::SessionId => self.session_id.is_some(),
            Field::TurnId => self.turn_id.is_some(),
        }
    }
}

/// Recognises a message the provider sends twice.
///
/// Build it only from names the provider guarantees. Where there are none,
/// leave the key out: a repeat shown twice is better than real work hidden.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(transparent)]
pub struct ProviderKey(String);

/// The names are the provider's own, except `kind`.
#[derive(Debug, Clone, Copy)]
pub struct ProviderKeyParts<'a> {
    pub provider: &'a str,
    pub session: &'a str,
    /// Tool names are unique only within a turn, so a missing turn means no key.
    pub turn: Option<&'a str>,
    pub kind: &'a str,
    pub item: Option<&'a str>,
    /// For pieces that repeat under one item, such as output. Zero for the rest.
    pub position: u64,
}

impl ProviderKey {
    pub fn new(parts: ProviderKeyParts<'_>) -> Option<Self> {
        let turn = parts.turn.filter(|t| !t.is_empty())?;
        let item = parts.item.filter(|i| !i.is_empty())?;
        // A JSON list keeps "a" + "bc" apart from "ab" + "c", whatever the names hold.
        let list = serde_json::json!([
            parts.provider,
            parts.session,
            turn,
            parts.kind,
            item,
            parts.position
        ]);
        Some(Self(list.to_string()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}
