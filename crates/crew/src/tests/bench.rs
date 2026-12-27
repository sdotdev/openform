//! What the tests share: a project, a stand-in for the history, and agents that
//! are only a few lines each.

use std::collections::BTreeSet;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use openform_contracts::event::{Draft, Event, Source};
use openform_contracts::id::{AttemptId, ProjectId, TaskId};
use openform_contracts::kinds::{
    Asker, AttemptEnded, Body, ChangedBy, RunEnded, TaskState, TurnOutcome,
};
use openform_contracts::project::{PassCondition, Task};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::run::{AttemptState, Budget, Cost, Money, Tokens};
use openform_core::ProjectStore;

use crate::crew::{Begun, Crew, Events, Plan, Recovered};
use crate::{Limits, Outcome, Prepared};

/// Does what `docs/decisions/0007-event-history.md` promises: a repeat is passed
/// over, and what a crash left open is ended at the next start.
pub struct History {
    file: PathBuf,
    pub events: Mutex<Vec<Event>>,
    pub broken: Mutex<bool>,
}

impl History {
    pub fn open(file: PathBuf) -> Self {
        let text = fs::read_to_string(&file).unwrap_or_default();
        let mut events: Vec<Event> = Vec::new();
        for line in text.lines() {
            // The last one can be half written.
            if let Ok(event) = serde_json::from_str(line) {
                events.push(event);
            }
        }
        let whole: String = events.iter().map(line).collect();
        fs::write(&file, whole).unwrap();
        let history = Self {
            file,
            events: Mutex::new(events),
            broken: Mutex::new(false),
        };
        history.end_what_is_open();
        history
    }

    fn end_what_is_open(&self) {
        let mut endings = Vec::new();
        let mut open: Vec<Event> = Vec::new();
        for event in self.events.lock().unwrap().iter() {
            match event.known().unwrap() {
                Body::AttemptStarted(_) | Body::RunStarted(_) => open.push(event.clone()),
                Body::AttemptEnded(_) => {
                    open.retain(|e| e.context.attempt_id != event.context.attempt_id);
                }
                Body::RunEnded(_) => open.clear(),
                _ => {}
            }
        }
        for event in open.into_iter().rev() {
            let body = match event.known().unwrap() {
                Body::AttemptStarted(_) => Body::AttemptEnded(AttemptEnded {
                    state: AttemptState::Interrupted,
                    reason: None,
                    cost: Cost::Unknown { reason: "".into() },
                    tokens: Tokens::default(),
                }),
                _ => Body::RunEnded(RunEnded {
                    outcome: TurnOutcome::Failed,
                    problem: None,
                    interrupted: true,
                }),
            };
            endings.push(Draft::new(Source::Test, at(0), event.context, body));
        }
        self.add(endings).unwrap();
    }

    pub fn kinds(&self) -> Vec<&'static str> {
        let events = self.events.lock().unwrap();
        events.iter().map(|e| e.known().unwrap().kind()).collect()
    }

    pub fn count(&self, wanted: impl Fn(&Event, &Body) -> bool) -> usize {
        let events = self.events.lock().unwrap();
        events
            .iter()
            .filter(|e| wanted(e, e.known().unwrap()))
            .count()
    }
}

fn line(event: &Event) -> String {
    format!("{}\n", serde_json::to_string(event).unwrap())
}

impl Events for History {
    fn add(&self, drafts: Vec<Draft>) -> Result<(), String> {
        if *self.broken.lock().unwrap() {
            return Err("the disk is full".into());
        }
        let mut events = self.events.lock().unwrap();
        let mut file = fs::File::options()
            .create(true)
            .append(true)
            .open(&self.file)
            .unwrap();
        for draft in drafts {
            draft.check().unwrap();
            if events.iter().any(|e| e.event_id == draft.event_id) {
                continue;
            }
            let event = draft.commit(events.len() as u64 + 1);
            let text = line(&event);
            assert!(text.len() < openform_contracts::stream::EVENT_LIMIT_BYTES);
            crate::disk::step();
            file.write_all(text.as_bytes()).unwrap();
            events.push(event);
        }
        Ok(())
    }
}

/// Seconds after the start of a test.
pub fn at(seconds: i64) -> jiff::Timestamp {
    jiff::Timestamp::from_second(1_800_000_000 + seconds).unwrap()
}

pub struct Bench {
    /// Absent when the folder outlives this, as after a crash.
    _temp: Option<tempfile::TempDir>,
    pub base: PathBuf,
    pub project: ProjectStore,
    pub history: Arc<History>,
    pub crew: Crew,
    pub recovered: Recovered,
}

impl Bench {
    /// A copy of the example project, with tasks `a`, `b` and `c` to do.
    pub fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().to_owned();
        lay_out(&base);
        let mut bench = Self::open(&base);
        bench._temp = Some(temp);
        bench
    }

    /// Changes the project folder before anything opens it.
    pub fn with(prepare: impl FnOnce(&Path)) -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().to_owned();
        lay_out(&base);
        prepare(&base.join("desk arm"));
        let mut bench = Self::open(&base);
        bench._temp = Some(temp);
        bench
    }

    pub fn open(base: &Path) -> Self {
        let (mut project, _) = ProjectStore::open(&base.join("desk arm")).unwrap();
        let history = Arc::new(History::open(base.join("history.jsonl")));
        let (crew, recovered) = Crew::open(
            &base.join("data"),
            &mut project,
            Source::Test,
            history.clone(),
            at(0),
        )
        .unwrap();
        Self {
            _temp: None,
            base: base.to_owned(),
            project,
            history,
            crew,
            recovered,
        }
    }

    /// As if openform had been closed in the middle and started again.
    pub fn restart(self) -> Self {
        self.closed_with(|| {})
    }

    pub fn closed_with(self, act: impl FnOnce()) -> Self {
        let Self {
            _temp,
            base,
            project,
            crew,
            ..
        } = self;
        // The project is free again only after this.
        drop((project, crew));
        act();
        let mut bench = Self::open(&base);
        bench._temp = _temp;
        bench
    }

    pub fn root(&self) -> &Path {
        self.project.root()
    }

    pub fn start(&mut self) -> openform_contracts::id::RunId {
        self.start_with(Budget::default(), Limits::default())
    }

    pub fn start_with(&mut self, budget: Budget, limits: Limits) -> openform_contracts::id::RunId {
        let plan = Plan {
            name: "Build the desk arm".into(),
            by: Asker::User,
            budget,
            limits,
            allowed: vec![],
        };
        self.crew.start_run(&mut self.project, plan, at(0)).unwrap()
    }

    pub fn begin(&mut self, run: &openform_contracts::id::RunId, task: &str) -> Begun {
        self.crew
            .begin(
                &mut self.project,
                run,
                &id(task),
                &format!("agent-{task}").parse().unwrap(),
                Asker::User,
                at(0),
            )
            .unwrap()
    }

    pub fn hand_in(&mut self, begun: &Begun) -> crate::HandedIn {
        self.crew
            .hand_in(&mut self.project, &begun.attempt.id, at(1))
            .unwrap()
    }

    pub fn merge(&mut self, attempt: &AttemptId) -> Outcome {
        self.crew.merge(&mut self.project, attempt, at(2)).unwrap()
    }

    /// Hands in and merges, and expects a conflict.
    pub fn clash(&mut self, begun: &Begun) -> Vec<openform_contracts::run::MergeConflict> {
        self.hand_in(begun);
        match self.merge(&begun.attempt.id) {
            Outcome::NotYet(Prepared::Conflicts(conflicts)) => conflicts,
            other => panic!("{other:?}"),
        }
    }

    pub fn finish(&mut self, begun: &Begun) {
        self.hand_in(begun);
        assert_eq!(self.merge(&begun.attempt.id), Outcome::Merged);
    }

    pub fn task(&mut self, task: &str) -> Task {
        self.project.read(&[]).unwrap();
        let tasks = &self.project.project().tasks;
        tasks
            .iter()
            .find(|t| t.id.as_str() == task)
            .unwrap()
            .clone()
    }

    pub fn state(&mut self, task: &str) -> TaskState {
        self.task(task).state
    }

    /// Changes a record as the user does on the screen.
    pub fn user_changes(&mut self, target: RecordRef, change: impl FnOnce(&mut ProjectRecord)) {
        let now = self.project.read(&[target]).unwrap().records.remove(0);
        let mut record = now.record;
        change(&mut record);
        let edit = Edit::Write {
            record: Box::new(record),
            based_on: Some(now.revision),
        };
        self.project.change(&[edit], &ChangedBy::User).unwrap();
    }

    pub fn set_task(&mut self, task: &str, change: impl FnOnce(&mut Task)) {
        self.user_changes(RecordRef::Task(id(task)), |record| {
            let ProjectRecord::Task(task) = record else {
                unreachable!()
            };
            change(task);
        });
    }

    pub fn conditions(&mut self, task: &str, conditions: Vec<PassCondition>) {
        self.set_task(task, |t| t.done_when = conditions);
    }

    pub fn read(&self, path: &str) -> String {
        fs::read_to_string(crate::disk::locate(self.root(), path)).unwrap()
    }
}

pub fn id(task: &str) -> TaskId {
    task.parse().unwrap()
}

pub const SKETCH: &str = "// Arm\nint speed = 10;\n\nvoid setup() {\n  start();\n}\n\nvoid loop() {\n  move(speed);\n  wait(5);\n}\n";

/// A project with its own identity, so that several share one crew folder.
pub fn lay_out(base: &Path) {
    let example = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects/v2");
    let root = base.join("desk arm");
    copy(&example, &root);
    let manifest = fs::read_to_string(root.join("openform.json")).unwrap();
    let mut manifest: serde_json::Value = serde_json::from_str(&manifest).unwrap();
    manifest["id"] = ProjectId::new().to_string().into();
    fs::write(root.join("openform.json"), manifest.to_string()).unwrap();
    fs::create_dir(root.join("code")).unwrap();
    fs::write(root.join("code/arm.ino"), SKETCH).unwrap();
    for task in ["a", "b", "c"] {
        let task = serde_json::json!({
            "id": task,
            "title": format!("Task {task}"),
            "detail": "",
            "state": "queued",
            "waits_for": [],
            "requirements": [],
            "done_when": [],
        });
        let file = format!("tasks/{}.json", task["id"].as_str().unwrap());
        fs::write(crate::disk::locate(&root, &file), task.to_string()).unwrap();
    }
}

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let to = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy(&entry.path(), &to);
        } else {
            fs::copy(entry.path(), to).unwrap();
        }
    }
}

/// Every file below a folder, with its contents.
pub fn everything(folder: &Path) -> BTreeSet<(PathBuf, Vec<u8>)> {
    let mut found = BTreeSet::new();
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            found.extend(everything(&path));
        } else {
            found.insert((path.clone(), fs::read(&path).unwrap_or_default()));
        }
    }
    found
}

/// Replaces some words in a file, as an agent does.
pub fn edit(folder: &Path, path: &str, old: &str, new: &str) {
    let file = crate::disk::locate(folder, path);
    let text = fs::read_to_string(&file).unwrap();
    assert_eq!(text.matches(old).count(), 1, "{old:?} in {path}");
    fs::write(file, text.replace(old, new)).unwrap();
}

pub fn put(folder: &Path, path: &str, text: &str) {
    let file = crate::disk::locate(folder, path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, text).unwrap();
}

pub fn usd(dollars: f64) -> Money {
    Money {
        millionths: (dollars * 1e6) as u64,
        currency: "USD".into(),
    }
}

/// Git as an agent would run it. It must be installed to run these tests, though
/// openform itself does not need it.
pub fn git(folder: &Path, arguments: &[&str]) -> String {
    let done = std::process::Command::new("git")
        .current_dir(folder)
        .args(arguments)
        // A test must not depend on the settings of whoever runs it.
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", folder.join(".git/no such file"))
        .output()
        .unwrap();
    assert!(
        done.status.success(),
        "git {arguments:?}: {}",
        String::from_utf8_lossy(&done.stderr)
    );
    String::from_utf8(done.stdout).unwrap()
}
