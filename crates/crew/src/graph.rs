//! Which tasks can start. The core has made sure that they form no ring.

use std::collections::{BTreeMap, BTreeSet};

use openform_contracts::id::TaskId;
use openform_contracts::kinds::TaskState;
use openform_contracts::project::Task;

fn is_dead(state: TaskState) -> bool {
    matches!(state, TaskState::Failed | TaskState::Cancelled)
}

/// Queued, and everything it waits for is done.
pub fn ready(tasks: &[Task]) -> Vec<TaskId> {
    let done: BTreeSet<&TaskId> = tasks
        .iter()
        .filter(|t| t.state == TaskState::Accepted)
        .map(|t| &t.id)
        .collect();
    tasks
        .iter()
        .filter(|t| t.state == TaskState::Queued && t.waits_for.iter().all(|w| done.contains(w)))
        .map(|t| t.id.clone())
        .collect()
}

/// What a task waits for and does not have yet.
pub fn missing(tasks: &[Task], task: &Task) -> Vec<TaskId> {
    task.waits_for
        .iter()
        .filter(|w| {
            tasks
                .iter()
                .any(|t| t.id == **w && t.state != TaskState::Accepted)
        })
        .cloned()
        .collect()
}

/// Queued tasks that can never start, each with the title of what stops it.
pub fn stuck(tasks: &[Task]) -> Vec<(TaskId, String)> {
    let by_id: BTreeMap<&TaskId, &Task> = tasks.iter().map(|t| (&t.id, t)).collect();
    tasks
        .iter()
        .filter(|t| t.state == TaskState::Queued)
        .filter_map(|t| Some((t.id.clone(), stopped_by(&by_id, t)?.title.clone())))
        .collect()
}

/// Blocked tasks behind `task` that nothing stops any more, once it is not dead.
pub fn freed(tasks: &[Task], task: &TaskId) -> Vec<TaskId> {
    let by_id: BTreeMap<&TaskId, &Task> = tasks.iter().map(|t| (&t.id, t)).collect();
    tasks
        .iter()
        .filter(|t| t.state == TaskState::Blocked && behind(&by_id, t, task))
        .filter(|t| stopped_by(&by_id, t).is_none())
        .map(|t| t.id.clone())
        .collect()
}

/// The first dead task that this one waits for, however far away.
fn stopped_by<'a>(by_id: &BTreeMap<&TaskId, &'a Task>, task: &'a Task) -> Option<&'a Task> {
    walk(by_id, task, |t| is_dead(t.state))
}

fn behind(by_id: &BTreeMap<&TaskId, &Task>, task: &Task, other: &TaskId) -> bool {
    walk(by_id, task, |t| t.id == *other).is_some()
}

fn walk<'a>(
    by_id: &BTreeMap<&TaskId, &'a Task>,
    from: &Task,
    found: impl Fn(&Task) -> bool,
) -> Option<&'a Task> {
    let mut seen = BTreeSet::new();
    let mut next: Vec<&TaskId> = from.waits_for.iter().rev().collect();
    while let Some(id) = next.pop() {
        let Some(task) = by_id.get(id).copied().filter(|t| seen.insert(&t.id)) else {
            continue;
        };
        if found(task) {
            return Some(task);
        }
        next.extend(task.waits_for.iter().rev());
    }
    None
}
