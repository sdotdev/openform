//! Knows whom each session works for.
//!
//! An agent program knows nothing of runs and crews, so its events name only a
//! session and a turn. What `session.ready` said holds for all of them.

use std::collections::HashMap;

use openform_contracts::event::{Context, Event};
use openform_contracts::id::SessionId;
use openform_contracts::kinds::Body;
use rusqlite::{Connection, params};

use super::db;
use super::error::HistoryError;

#[derive(Default, Clone)]
pub struct Sessions(HashMap<SessionId, Context>);

impl Sessions {
    pub fn load(db: &Connection) -> Result<Self, HistoryError> {
        let mut query = db.prepare("SELECT ready_at FROM sessions")?;
        let ready: Vec<i64> = query
            .query_map([], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        let mut sessions = Self::default();
        for sequence in ready {
            if let Some(event) = db::read_one(db, sequence)? {
                sessions.learn(&event);
            }
        }
        Ok(sessions)
    }

    /// Adds the ids that an event leaves out, and refuses one that names others.
    pub fn fill(&self, context: &mut Context, body: Option<&Body>) -> Result<(), HistoryError> {
        let Some(known) = context.session_id.as_ref().and_then(|id| self.0.get(id)) else {
            return Ok(());
        };
        // A session can be resumed for another attempt, or even another run.
        if matches!(body, Some(Body::SessionReady(_))) && names_anyone(context) {
            return Ok(());
        }
        fn one<T: Clone + PartialEq>(
            what: &str,
            known: &Option<T>,
            given: &mut Option<T>,
        ) -> Result<(), HistoryError> {
            match (known, &given) {
                (_, None) => *given = known.clone(),
                // What it was not told cannot be contradicted.
                (None, _) => {}
                (known, given) if known == *given => {}
                _ => {
                    return Err(HistoryError::Invalid(format!(
                        "it names another {what} than its session was started for"
                    )));
                }
            }
            Ok(())
        }
        one("run", &known.run_id, &mut context.run_id)?;
        one("task", &known.task_id, &mut context.task_id)?;
        one("attempt", &known.attempt_id, &mut context.attempt_id)?;
        one("agent", &known.agent_id, &mut context.agent_id)
    }

    /// Takes in what a saved event says about its session.
    pub fn learn(&mut self, event: &Event) {
        if let (Some(Body::SessionReady(_)), Some(id)) = (event.known(), &event.context.session_id)
        {
            self.0.insert(id.clone(), event.context.clone());
        }
    }
}

fn names_anyone(context: &Context) -> bool {
    context.run_id.is_some()
        || context.task_id.is_some()
        || context.attempt_id.is_some()
        || context.agent_id.is_some()
}

/// Remembers where a session was last made ready, in the same transaction.
pub fn note(db: &Connection, sequence: u64, event: &Event) -> Result<(), HistoryError> {
    if let (Some(Body::SessionReady(_)), Some(id)) = (event.known(), &event.context.session_id) {
        db.execute(
            "INSERT OR REPLACE INTO sessions (session_id, ready_at) VALUES (?1, ?2)",
            params![id.as_str(), db::signed(sequence)],
        )?;
    }
    Ok(())
}
