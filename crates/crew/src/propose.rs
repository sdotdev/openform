//! Tasks that a planning agent proposes. A task of the discipline "lead" is planning:
//! its agent changes nothing, and writes one file that openform reads and never puts
//! into the project. Only what the user says yes to becomes a task.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::io::Read as _;
use std::path::Path;

use openform_contracts::id::{AttemptId, TaskId};
use openform_contracts::kinds::{ChangedBy, Discipline, TaskState};
use openform_contracts::project::{Checker, PassCondition, Project, Task};
use openform_contracts::record::{Edit, ProjectRecord};
use openform_contracts::run::AttemptState;
use openform_core::ProjectStore;
use serde::Deserialize;

use crate::crew::Crew;
use crate::disk;
use crate::error::CrewError;
use crate::work::Outcome;

/// Where the agent writes them, in its own copy.
pub const FILE: &str = "proposed-tasks.json";
/// More than a person reads through is no plan.
const MOST_TASKS: usize = 40;
const MOST_BYTES: u64 = 64 * 1024;
const LONGEST_TITLE: usize = 120;

pub fn plans(task: &Task) -> bool {
    task.discipline == Some(Discipline::Lead)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Written {
    /// Only for `after` in this same file.
    name: String,
    title: String,
    detail: String,
    kind: Discipline,
    #[serde(default)]
    after: Vec<String>,
    #[serde(default)]
    requirements: Vec<String>,
    done_when: Vec<Check>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Check {
    text: String,
    /// The program and its arguments. Without it, the user judges.
    #[serde(default)]
    command: Option<Vec<String>>,
}

/// The text of the proposal in a copy.
pub fn read(copy: &Path) -> Result<String, CrewError> {
    let missing = || CrewError::Proposal(format!("There is no file {FILE} in your folder."));
    let at = disk::locate(copy, FILE);
    if !disk::no_link(copy, FILE)? {
        return Err(missing());
    }
    let mut text = Vec::new();
    // The agent's program still runs, and can put something else there at any moment.
    disk::open_no_link(&at)
        .and_then(|file| file.take(MOST_BYTES + 1).read_to_end(&mut text))
        .map_err(|_| missing())?;
    if text.len() as u64 > MOST_BYTES {
        let most = MOST_BYTES / 1024;
        return Err(CrewError::Proposal(format!(
            "{FILE} is longer than {most} KB."
        )));
    }
    String::from_utf8(text)
        .map_err(|_| CrewError::Proposal(format!("{FILE} is not text in UTF-8.")))
}

/// Makes tasks of what the agent wrote, with ids of their own. Whatever is unclear is
/// said to the agent, and not put right in silence.
pub fn tasks(text: &str, project: &Project) -> Result<Vec<Task>, CrewError> {
    let wrong = |why: String| Err(CrewError::Proposal(why));
    let written: Vec<Written> = match serde_json::from_str(text) {
        Ok(written) => written,
        Err(why) => return wrong(format!("{FILE} cannot be read: {why}")),
    };
    if written.is_empty() || written.len() > MOST_TASKS {
        return wrong(format!("Propose from 1 to {MOST_TASKS} tasks."));
    }
    let mut ids = BTreeMap::new();
    for one in &written {
        if ids.insert(one.name.as_str(), TaskId::new()).is_some() {
            return wrong(format!(
                "Two tasks have the name \u{201C}{}\u{201D}.",
                one.name
            ));
        }
    }
    let mut made = Vec::new();
    for one in &written {
        let title = one.title.trim();
        let of = |what: &str| {
            Err(CrewError::Proposal(format!(
                "The task \u{201C}{}\u{201D} {what}",
                one.name
            )))
        };
        if title.is_empty() || title.chars().count() > LONGEST_TITLE || title.contains('\n') {
            return of(&format!(
                "needs a title of one line, with at most {LONGEST_TITLE} characters."
            ));
        }
        if one.kind == Discipline::Lead {
            return of("is planning. Propose work of another kind.");
        }
        let mut waits_for = BTreeSet::new();
        for name in &one.after {
            let known = project.tasks.iter().find(|t| t.id.as_str() == name);
            let Some(id) = ids.get(name.as_str()).or(known.map(|t| &t.id)) else {
                return of(&format!(
                    "comes after \u{201C}{name}\u{201D}, which is no task."
                ));
            };
            if known.is_some_and(|t| t.state == TaskState::Cancelled) {
                return of(&format!(
                    "comes after \u{201C}{name}\u{201D}, which was dropped, so it could never start."
                ));
            }
            waits_for.insert(id.clone());
        }
        let mut requirements = Vec::new();
        for name in &one.requirements {
            let known = project.requirements.iter().find(|r| r.id.as_str() == name);
            let Some(known) = known else {
                return of(&format!(
                    "names the requirement \u{201C}{name}\u{201D}, which does not exist."
                ));
            };
            if !requirements.contains(&known.id) {
                requirements.push(known.id.clone());
            }
        }
        if requirements.is_empty() && !project.requirements.is_empty() {
            return of("does not name the id of the requirement that it is for.");
        }
        let mut done_when: Vec<PassCondition> = Vec::new();
        for check in &one.done_when {
            let text = check.text.trim();
            let checked_by = match check.command.as_deref() {
                None => Checker::User,
                // The user says yes to a command that they can read in one line.
                Some(words) if words.iter().any(|w| w.contains(char::is_control)) => {
                    return of(
                        "has a command with a line break or another control character in it. Let an earlier task put it into a file of the project, and name that.",
                    );
                }
                Some([program, arguments @ ..]) if !program.trim().is_empty() => Checker::Command {
                    program: program.clone(),
                    arguments: arguments.to_vec(),
                },
                Some(_) => return of("has a check with an empty command."),
            };
            if text.is_empty() || done_when.iter().any(|c| c.text == text) {
                return of("needs a text of its own for each check.");
            }
            done_when.push(PassCondition {
                text: text.into(),
                checked_by,
            });
        }
        if done_when.is_empty() {
            return of("does not say in done_when how anybody can tell that it is done.");
        }
        made.push(Task {
            id: ids[one.name.as_str()].clone(),
            title: title.into(),
            detail: one.detail.trim().into(),
            state: TaskState::Queued,
            waits_for: waits_for.into_iter().collect(),
            requirements,
            discipline: Some(one.kind),
            done_when,
            budget: None,
        });
    }
    if let Some(title) = in_a_ring(&made) {
        return wrong(format!(
            "\u{201C}{title}\u{201D} waits for itself, through the tasks that it comes after."
        ));
    }
    Ok(made)
}

/// The title of a task that can never start.
fn in_a_ring(tasks: &[Task]) -> Option<&str> {
    let mut left: Vec<&Task> = tasks.iter().collect();
    loop {
        let waits = |t: &&Task| t.waits_for.iter().any(|w| left.iter().any(|l| l.id == *w));
        let next: Vec<&Task> = left.iter().copied().filter(waits).collect();
        if next.len() == left.len() {
            return next.first().map(|t| t.title.as_str());
        }
        left = next;
    }
}

/// What the agent is told on top of its task.
pub fn how(project: &Project, before: Option<&str>) -> String {
    let mut text = format!(
        r#"
## How to plan

You only propose. Read brief.md and the records in this folder, and change none of them. Other agents do the work later, each in a copy of its own, and know nothing but their task and the project. The user reads your tasks, changes them, and decides which of them count.

Write the tasks into a new file {FILE} in this folder. It is a list like this one:

[
  {{
    "name": "lid",
    "title": "Print the lid",
    "detail": "What the agent has to know, in plain words, with measures and names of parts.",
    "kind": "mechanical",
    "after": ["name of a task in this list, or id of a task that exists"],
    "requirements": ["id of the requirement that it is for"],
    "done_when": [
      {{ "text": "The lid is 2 mm thick", "command": ["program", "argument"] }},
      {{ "text": "It looks right" }}
    ]
  }}
]

- kind is one of mechanical, electronics, firmware, software, brand, packaging or tester.
- Before you split the work, look up what you are not sure of: which parts exist, what their datasheets say, how others have made such a thing. Put what the agent needs of it into detail, with where you found it.
- Give each task to one agent, for one thing that can be checked. Tasks that wait for nothing are done at the same time, so two of them must not change the same thing. Say in detail which parts or files each one changes.
- Each requirement needs at least one task. The user is told which have none.
- Where the brief leaves something open, do not decide it in silence. Write what you assumed into the detail of the task.
- Each task says in done_when how anybody can tell that it is done. Name a command only when it exists on every computer or in this project, or when an earlier task makes it. Without a command, the user judges it.
- Do not propose what exists already.
- Do not commit. End your turn when the file is complete.
"#
    );
    if !project.requirements.is_empty() {
        text += "\n## Requirements, with their ids\n\n";
        for one in &project.requirements {
            let _ = writeln!(text, "- {}: {}", one.id, one.text.trim().replace('\n', " "));
        }
    }
    let others: Vec<&Task> = project.tasks.iter().filter(|t| !plans(t)).collect();
    if !others.is_empty() {
        text += "\n## Tasks that exist, with their ids\n\n";
        for one in others {
            let state = serde_json::json!(one.state);
            let state = state.as_str().unwrap_or_default();
            let _ = writeln!(text, "- {} ({state}): {}", one.id, one.title.trim());
        }
    }
    if let Some(before) = before {
        let _ = write!(
            text,
            "\n## What was proposed before\n\nGo on from this list.\n\n{}\n",
            before.trim()
        );
    }
    text
}

impl Crew {
    /// The proposal that this task goes on from.
    pub(crate) fn proposed_before(&self, attempt: &AttemptId) -> Result<Option<String>, CrewError> {
        Ok(self.attempt(attempt)?.proposal)
    }

    /// Makes tasks of what the user said yes to, as they changed it. The others are
    /// dropped, and the planning is done.
    pub(crate) fn take_tasks(
        &self,
        project: &mut ProjectStore,
        attempt: &AttemptId,
        seen: &str,
        tasks: Vec<Task>,
        now: jiff::Timestamp,
    ) -> Result<(), CrewError> {
        let not = |why: &str| Err(CrewError::NotNow(why.into()));
        let fits = self.still(project, attempt, seen, now)?;
        // Said before anything is written: it is all of this or nothing.
        if !fits.settled() {
            return not("Something about this work is still open. Decide that first.");
        }
        let mut row = self.attempt(attempt)?;
        if row.proposed.is_empty() {
            return not("No proposed tasks wait here.");
        }
        let taken: BTreeSet<TaskId> = tasks.iter().map(|t| t.id.clone()).collect();
        let there: BTreeSet<TaskId> = {
            let all = &project.project().tasks;
            all.iter().map(|t| t.id.clone()).collect()
        };
        if taken.len() != tasks.len() {
            return not("One of these tasks is there twice.");
        }
        if in_a_ring(&tasks).is_some() {
            return not("Some of these tasks wait for each other, so none of them could start.");
        }
        let mut edits = Vec::new();
        for mut task in tasks {
            if !row.proposed.iter().any(|p| p.id == task.id) {
                return not("One of these tasks was not proposed here.");
            }
            if task.title.trim().is_empty() {
                return not("Each task needs a title.");
            }
            if plans(&task) {
                return not("A proposed task cannot be planning itself.");
            }
            let known = |id: &TaskId| taken.contains(id) || there.contains(id);
            if !task.waits_for.iter().all(known) {
                return not("One of these tasks waits for a task that is left out.");
            }
            task.state = TaskState::Queued;
            // A crash can have come after they were added. What is there stays as it is.
            if !there.contains(&task.id) {
                edits.push(Edit::Write {
                    record: Box::new(ProjectRecord::Task(task)),
                    based_on: None,
                });
            }
        }
        if !edits.is_empty() {
            let done = project.change(&edits, &ChangedBy::User)?;
            self.note(done.notices);
        }
        let proposed = std::mem::take(&mut row.proposed);
        self.book
            .change(|page| page.save_attempt(&self.project, &row))?;
        let merged = self.merge(project, attempt, now);
        if matches!(merged, Ok(Outcome::Merged)) {
            return Ok(());
        }
        // The same yes again then ends it, and adds none of them twice.
        let mut row = self.attempt(attempt)?;
        if row.attempt.state == AttemptState::Submitted {
            row.proposed = proposed;
            self.book
                .change(|page| page.save_attempt(&self.project, &row))?;
        }
        merged?;
        not(
            "The project changed just now. The tasks are in it, and the planning is not finished yet. Press once more.",
        )
    }
}
