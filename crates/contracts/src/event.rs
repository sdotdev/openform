//! The envelope around everything that happens.

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use ts_rs::TS;

use crate::id::{AgentId, AttemptId, EventId, ProjectId, RunId, SessionId, TaskId, TurnId};
use crate::kinds::{Body, Field, TurnOutcome};

/// Goes up when an old reader would misunderstand: a field or a kind changes its
/// meaning, or something required is removed.
///
/// It does not go up for a new kind, a new optional field or a new choice in a
/// list. An old reader keeps what it cannot read as an [`UnknownBody`], shows it
/// as unknown and counts its `sequence`, so it is never taken for a gap.
pub const EVENT_SCHEMA_VERSION: u32 = 1;

/// Where an event came from, so that no view can mistake a sample for real work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Live,
    Replay,
    Sample,
    Test,
    /// From a newer openform. Never show it as live.
    #[serde(other)]
    Other,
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
///
/// In TypeScript this is an event of a known kind. A batch holds
/// `ReceivedEvent`, which may also be an `UnknownEvent`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(from = "Stored")]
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
    pub body: EventBody,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum EventBody {
    Known(Body),
    Unknown(UnknownBody),
}

/// TypeScript sees only the known kinds here. `typescript.rs` adds the rest.
impl TS for EventBody {
    type WithoutGenerics = Self;
    type OptionInnerType = Self;

    fn name(config: &ts_rs::Config) -> String {
        Body::name(config)
    }

    fn inline(config: &ts_rs::Config) -> String {
        Body::inline(config)
    }

    fn inline_flattened(config: &ts_rs::Config) -> String {
        Body::inline_flattened(config)
    }

    fn visit_dependencies(visitor: &mut impl ts_rs::TypeVisitor) {
        Body::visit_dependencies(visitor);
    }
}

/// A kind this version does not know, or a payload it cannot read. Kept whole.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UnknownBody {
    pub kind: String,
    pub payload: Json,
    /// Always there, and true. Only Rust can tell whether it understood a payload,
    /// so it says so, and TypeScript does not have to guess.
    unreadable: True,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct True;

impl Serialize for True {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(true)
    }
}

/// An event as it was written, before the kind is looked at.
#[derive(Deserialize)]
struct Stored {
    event_id: EventId,
    sequence: u64,
    timestamp: jiff::Timestamp,
    source: Source,
    schema_version: u32,
    #[serde(flatten)]
    context: Context,
    kind: String,
    payload: Json,
}

impl From<Stored> for Event {
    fn from(stored: Stored) -> Self {
        let Stored {
            kind,
            payload,
            schema_version,
            ..
        } = stored;
        let whole = serde_json::json!({ "kind": kind, "payload": payload });
        // From a newer version, a familiar name may no longer mean the same.
        let known = (schema_version <= EVENT_SCHEMA_VERSION)
            .then(|| serde_json::from_value(whole).ok())
            .flatten();
        Self {
            event_id: stored.event_id,
            sequence: stored.sequence,
            timestamp: stored.timestamp,
            source: stored.source,
            schema_version,
            context: stored.context,
            body: match known {
                Some(body) => EventBody::Known(body),
                None => EventBody::Unknown(UnknownBody {
                    kind,
                    payload,
                    unreadable: True,
                }),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BadEvent {
    #[error("{kind} needs {field:?}, and it is missing")]
    Missing { kind: &'static str, field: Field },
    #[error("{kind} belongs in the app stream, but it names a project")]
    AppEventInProject { kind: &'static str },
    #[error("{kind} is about a whole run, and this one names a part of it or a provider")]
    NotFromTheCore { kind: &'static str },
    #[error("a run cannot end as `model_refused`, which is about one turn")]
    RunRefused,
    #[error(
        "an approval offers \"allow for this run\" without a run, or without saying its limits"
    )]
    NoRunLimits,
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
            body: EventBody::Known(self.body),
        }
    }
}

impl Event {
    pub fn check(&self) -> Result<StreamId, BadEvent> {
        match &self.body {
            EventBody::Known(body) => check(&self.context, body),
            // Its needs are not known either, so only the stream can be told.
            EventBody::Unknown(_) => Ok(self.context.stream()),
        }
    }

    /// The body, or nothing when this version cannot read it.
    pub fn known(&self) -> Option<&Body> {
        match &self.body {
            EventBody::Known(body) => Some(body),
            EventBody::Unknown(_) => None,
        }
    }
}

fn check(context: &Context, body: &Body) -> Result<StreamId, BadEvent> {
    let kind = body.kind();
    if let Some(&field) = body.needs().iter().find(|f| !context.has(**f)) {
        return Err(BadEvent::Missing { kind, field });
    }
    if let Body::ApprovalRequested(asked) = body {
        let offered = asked.choices.contains(&crate::kinds::Decision::AllowForRun);
        if offered != asked.for_run.is_some() || (offered && context.run_id.is_none()) {
            return Err(BadEvent::NoRunLimits);
        }
    }
    let outside = context.provider_key.is_some()
        || context.session_id.is_some()
        || context.agent_id.is_some()
        || context.turn_id.is_some()
        || context.task_id.is_some()
        || context.attempt_id.is_some();
    if body.is_core_only() && outside {
        return Err(BadEvent::NotFromTheCore { kind });
    }
    if matches!(body, Body::RunEnded(ended) if ended.outcome == TurnOutcome::ModelRefused) {
        return Err(BadEvent::RunRefused);
    }
    if context.project_id.is_some() && body.is_app_only() {
        return Err(BadEvent::AppEventInProject { kind });
    }
    Ok(context.stream())
}

impl Context {
    pub fn stream(&self) -> StreamId {
        match &self.project_id {
            Some(id) => StreamId::Project {
                project_id: id.clone(),
            },
            None => StreamId::App,
        }
    }

    pub fn has(&self, field: Field) -> bool {
        match field {
            Field::ProjectId => self.project_id.is_some(),
            Field::RunId => self.run_id.is_some(),
            Field::TaskId => self.task_id.is_some(),
            Field::AttemptId => self.attempt_id.is_some(),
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
