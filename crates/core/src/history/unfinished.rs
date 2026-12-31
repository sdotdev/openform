//! Knows what starts and what ends it, so that nothing stays open after a crash.
//!
//! This is the only file that looks inside an event. A new kind is stored
//! without a change here. A new kind that must be closed after a crash needs a
//! line in each of the three functions below.

use openform_contracts::event::{Context, Draft, Event};
use openform_contracts::kinds::{
    ApprovalAsker, ApprovalClosed, ApprovalOutcome, AttemptEnded, Body, CloseReason,
    ConnectionClosed, Field, Problem, ProblemKind, RunEnded, ToolEnded, ToolOutcome, TurnEnded,
    TurnOutcome,
};
use openform_contracts::run::{AttemptState, Cost, Tokens};
use rusqlite::{Connection, params};
use serde_json::json;

use super::db;
use super::error::HistoryError;

enum Change {
    Starts(String),
    Ends(String),
}

fn turn(of: &Context) -> String {
    json!(["turn", of.session_id, of.turn_id]).to_string()
}

fn change(event: &Event, writer: &str) -> Option<Change> {
    use Change::{Ends, Starts};
    let Context {
        session_id,
        turn_id,
        attempt_id,
        run_id,
        ..
    } = &event.context;
    let turn = || turn(&event.context);
    // The same tool name can come back in another turn.
    let tool = |call: &str| json!(["tool", session_id, turn_id, call]).to_string();
    let approval = |id: &_| json!(["approval", id]).to_string();
    let attempt = || json!(["attempt", attempt_id]).to_string();
    let run = || json!(["run", run_id]).to_string();
    // Two windows can each have their own.
    let connection = |provider: &str| json!(["connection", provider, writer]).to_string();
    Some(match event.known()? {
        Body::TurnStarted(_) => Starts(turn()),
        Body::TurnEnded(_) => Ends(turn()),
        Body::ToolStarted(x) => Starts(tool(&x.call)),
        Body::ToolEnded(x) => Ends(tool(&x.call)),
        Body::ApprovalRequested(x) => Starts(approval(&x.approval_id)),
        Body::ApprovalClosed(x) => Ends(approval(&x.approval_id)),
        Body::AttemptStarted(_) => Starts(attempt()),
        Body::AttemptEnded(_) => Ends(attempt()),
        Body::RunStarted(_) => Starts(run()),
        Body::RunEnded(_) => Ends(run()),
        Body::ConnectionOpened(x) => Starts(connection(&x.provider)),
        Body::ConnectionClosed(x) => Ends(connection(&x.provider)),
        _ => return None,
    })
}

/// What is said about something that openform never saw the end of, and its place
/// in the order: a turn, an attempt and a run end after everything in them.
fn closing(event: &Event) -> Option<(u8, Body)> {
    let problem = || Problem {
        kind: ProblemKind::Other,
        message: "openform closed before this finished. Nothing was sent again.".into(),
    };
    Some(match event.known()? {
        Body::ApprovalRequested(x) => (
            0,
            Body::ApprovalClosed(ApprovalClosed {
                approval_id: x.approval_id.clone(),
                asked_by: x.asked_by,
                outcome: ApprovalOutcome::Withdrawn,
                decision: None,
                interrupted: true,
                by_rule: false,
            }),
        ),
        Body::ToolStarted(x) => (
            1,
            Body::ToolEnded(ToolEnded {
                call: x.call.clone(),
                outcome: ToolOutcome::Failed,
                summary: Some(
                    "openform closed before this finished. It may or may not have done its work."
                        .into(),
                ),
                files: None,
                interrupted: true,
                show: None,
            }),
        ),
        Body::TurnStarted(_) => (
            2,
            Body::TurnEnded(TurnEnded {
                outcome: TurnOutcome::Failed,
                problem: Some(problem()),
                interrupted: true,
            }),
        ),
        // The task itself is in the project folder. Whether it goes back to the
        // queue is for whoever runs the crew to decide.
        Body::AttemptStarted(_) => (
            3,
            Body::AttemptEnded(AttemptEnded {
                state: AttemptState::Interrupted,
                reason: Some(problem().message),
                cost: Cost::Unknown {
                    reason: "openform closed before the cost was known.".into(),
                },
                tokens: Tokens::default(),
            }),
        ),
        Body::RunStarted(_) => (
            4,
            Body::RunEnded(RunEnded {
                outcome: TurnOutcome::Failed,
                problem: Some(problem()),
                interrupted: true,
            }),
        ),
        Body::ConnectionOpened(x) => (
            5,
            Body::ConnectionClosed(ConnectionClosed {
                provider: x.provider.clone(),
                reason: CloseReason::Closed,
                problem: Some(problem()),
            }),
        ),
        _ => return None,
    })
}

/// Whether an event belongs inside a turn that has ended, as from a command that
/// an agent left running.
pub fn is_too_late(db: &Connection, event: &Event) -> Result<bool, HistoryError> {
    let inside = match event.known() {
        Some(
            Body::TurnStarted(_)
            | Body::TurnAdded(_)
            | Body::TurnEnded(_)
            | Body::ReplyText(_)
            | Body::ToolStarted(_)
            | Body::ToolRenamed(_)
            | Body::ToolOutput(_)
            | Body::ToolEnded(_),
        ) => true,
        // openform itself may ask at any time.
        Some(body @ (Body::ApprovalRequested(_) | Body::ApprovalClosed(_))) => {
            body.needs().contains(&Field::TurnId)
        }
        _ => false,
    };
    if !inside {
        return Ok(false);
    }
    has_ended(db, &event.context)
}

/// Whether the turn that this names has ended.
pub fn has_ended(db: &Connection, of: &Context) -> Result<bool, HistoryError> {
    Ok(db
        .prepare_cached("SELECT 1 FROM ended_turns WHERE turn = ?1")?
        .exists([turn(of)])?)
}

/// When an event ends a turn: the ends of the tools and the agent's questions that
/// are still open in it. Nobody can add those later.
pub fn left_in_turn(db: &Connection, end: &Event) -> Result<Vec<db::Ready>, HistoryError> {
    let Some(Body::TurnEnded(turn_ended)) = end.known() else {
        return Ok(vec![]);
    };
    let outcome = match turn_ended.outcome {
        TurnOutcome::Failed => ToolOutcome::Failed,
        _ => ToolOutcome::Stopped,
    };
    let mut query = db.prepare_cached("SELECT sequence FROM unfinished ORDER BY sequence DESC")?;
    let open: Vec<i64> = query
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    let mut endings = Vec::new();
    for sequence in open {
        let Some(event) = db::read_one(db, sequence)? else {
            continue;
        };
        if turn(&event.context) != turn(&end.context) {
            continue;
        }
        let (order, body) = match event.known() {
            Some(Body::ApprovalRequested(x)) if x.asked_by == ApprovalAsker::Agent => (
                0,
                Body::ApprovalClosed(ApprovalClosed {
                    approval_id: x.approval_id.clone(),
                    asked_by: x.asked_by,
                    outcome: ApprovalOutcome::Withdrawn,
                    decision: None,
                    interrupted: turn_ended.interrupted,
                    by_rule: false,
                }),
            ),
            Some(Body::ToolStarted(x)) => (
                1,
                Body::ToolEnded(ToolEnded {
                    call: x.call.clone(),
                    outcome,
                    summary: Some(
                        "The turn ended before this did. It may or may not have done its work."
                            .into(),
                    ),
                    files: None,
                    interrupted: turn_ended.interrupted,
                    show: None,
                }),
            ),
            _ => continue,
        };
        let mut context = event.context;
        context.provider_key = None;
        let draft = Draft::new(event.source, end.timestamp, context, body);
        endings.push((order, db::Ready::new(draft)?));
    }
    endings.sort_by_key(|(order, _)| *order);
    Ok(endings.into_iter().map(|(_, ready)| ready).collect())
}

/// Keeps the list of open things in step with an event, in the same transaction.
pub fn note(
    db: &Connection,
    sequence: u64,
    event: &Event,
    writer: &str,
) -> Result<(), HistoryError> {
    match change(event, writer) {
        Some(Change::Starts(item)) => db
            .prepare_cached(
                "INSERT OR REPLACE INTO unfinished (item, sequence, writer) VALUES (?1, ?2, ?3)",
            )?
            .execute(params![item, db::signed(sequence), writer])?,
        Some(Change::Ends(item)) => db
            .prepare_cached("DELETE FROM unfinished WHERE item = ?1")?
            .execute([item])?,
        None => 0,
    };
    if matches!(event.known(), Some(Body::TurnEnded(_))) {
        db.prepare_cached("INSERT OR IGNORE INTO ended_turns (turn) VALUES (?1)")?
            .execute([turn(&event.context)])?;
    }
    Ok(())
}

/// Everyone who left something open.
pub fn writers(db: &Connection) -> Result<Vec<String>, HistoryError> {
    let mut query = db.prepare("SELECT DISTINCT writer FROM unfinished")?;
    let writers = query
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(writers)
}

/// Ends what a writer that is gone left open. Call it inside a transaction.
/// It never asks an agent for anything.
///
/// What this version cannot read stays on the list, for a newer one to end.
pub fn close(db: &Connection, writer: &str, now: jiff::Timestamp) -> Result<usize, HistoryError> {
    let mut query =
        db.prepare("SELECT sequence FROM unfinished WHERE writer = ?1 ORDER BY sequence DESC")?;
    let started: Vec<i64> = query
        .query_map([writer], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    // The newest first, so that a helper ends before the agent it helps.
    let mut endings = Vec::new();
    for sequence in started {
        let Some(event) = db::read_one(db, sequence)? else {
            continue;
        };
        if let Some((order, body)) = closing(&event) {
            let mut context = event.context;
            // It named the provider's message, and this one is openform's.
            context.provider_key = None;
            endings.push((order, Draft::new(event.source, now, context, body)));
            db.execute("DELETE FROM unfinished WHERE sequence = ?1", [sequence])?;
        }
    }
    endings.sort_by_key(|(order, _)| *order);
    let mut head = db::head(db)?;
    let count = endings.len();
    for (_, draft) in endings {
        db::add(db, &mut head, &db::Ready::new(draft)?, writer)?;
    }
    Ok(count)
}
