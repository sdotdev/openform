#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::panic,
    dead_code
)]

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};

use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::id::{ApprovalId, ProjectId, RunId};
use openform_contracts::kinds::{ApprovalOutcome, ApprovalRequested, Body, Decision};
use openform_contracts::stream::EVENT_LIMIT_BYTES;
use openform_gate::{Gate, History, Permit, Refused, Wanted};
use openform_processes::{Environment, Launcher, Program};

const LONG: std::time::Duration = std::time::Duration::from_secs(30);
const SHORT: std::time::Duration = std::time::Duration::from_millis(5);

/// Set for the test program, which then makes the file that it names.
pub const MAKES: &str = "OPENFORM_TEST_MAKES";

/// The body of the test called `part`, which is the program that tests start.
pub fn part() {
    if let Some(file) = std::env::var_os(MAKES) {
        std::fs::write(file, "it ran").unwrap();
    }
}

/// Keeps events in memory, and tells the test about each question.
pub struct Log {
    pub events: Mutex<Vec<(Context, Body)>>,
    /// How many more saves work.
    pub works: AtomicUsize,
    asked: Mutex<Sender<ApprovalRequested>>,
    /// Happens while the next events are being saved.
    pub meanwhile: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

impl History for Log {
    fn save(&self, context: &Context, events: Vec<Body>) -> Result<(), String> {
        if let Some(act) = self.meanwhile.lock().unwrap().take() {
            act();
        }
        let left = |n: usize| n.checked_sub(1);
        let counted = self
            .works
            .try_update(Ordering::SeqCst, Ordering::SeqCst, left);
        counted.map_err(|_| String::from("the disk is full"))?;
        let question = match events.as_slice() {
            [Body::ApprovalRequested(asked)] => Some(asked.clone()),
            _ => None,
        };
        let mut all = self.events.lock().unwrap();
        for body in events {
            let size = serde_json::to_vec(&body).unwrap().len();
            assert!(size < EVENT_LIMIT_BYTES, "{size} is too long for an event");
            // The history refuses events that break the contract, so this does.
            let now = "2026-12-27T00:00:00Z".parse().unwrap();
            let draft = Draft::new(Source::Test, now, context.clone(), body);
            draft.check().unwrap();
            all.push((draft.context, draft.body));
        }
        drop(all);
        if let Some(question) = question {
            self.asked.lock().unwrap().send(question).unwrap();
        }
        Ok(())
    }
}

/// A question that never ends would hang the test, so this ends the tests with a
/// message. It stops watching when what it returns is dropped.
fn in_time() -> Sender<()> {
    let (kept, dropped) = channel::<()>();
    let test = std::thread::current().name().unwrap_or("?").to_owned();
    std::thread::spawn(move || {
        if dropped.recv_timeout(2 * LONG) == Err(RecvTimeoutError::Timeout) {
            // Straight to the output, because the test's own is lost at the exit.
            let say = format!("\ntest {test} ... FAILED: it still waits after a minute\n");
            let _ = std::io::Write::write_all(&mut std::io::stderr(), say.as_bytes());
            std::process::exit(1);
        }
    });
    kept
}

/// Tells the other thread of a race that it is over, also when the test fails. It
/// would go on for ever otherwise, and nobody would see why the test failed.
pub struct Done<'a>(pub &'a AtomicBool);

impl Drop for Done<'_> {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

pub struct Desk {
    pub gate: Arc<Gate>,
    pub log: Arc<Log>,
    questions: Mutex<Receiver<ApprovalRequested>>,
    _in_time: Sender<()>,
    pub dir: tempfile::TempDir,
}

impl Desk {
    pub fn new() -> Self {
        let (asked, questions) = channel();
        let log = Arc::new(Log {
            events: Mutex::default(),
            works: AtomicUsize::new(usize::MAX),
            asked: Mutex::new(asked),
            meanwhile: Mutex::default(),
        });
        Self {
            gate: Arc::new(Gate::new(log.clone())),
            log,
            questions: Mutex::new(questions),
            _in_time: in_time(),
            dir: tempfile::tempdir().unwrap(),
        }
    }

    /// Asks, and does something as soon as the question is there.
    pub fn when_asked(
        &self,
        context: &Context,
        wanted: Wanted,
        then: impl FnOnce(&ApprovalRequested),
    ) -> Result<Permit, Refused> {
        std::thread::scope(|scope| {
            let _end = self.until_a_panic();
            let asking = scope.spawn(|| self.gate.ask(context, wanted));
            // An earlier yes, or a refusal, ends it without a question.
            loop {
                let next = self.questions.lock().unwrap().recv_timeout(SHORT);
                if let Ok(question) = next {
                    then(&question);
                    break;
                }
                if asking.is_finished() {
                    break;
                }
            }
            asking.join().unwrap()
        })
    }

    pub fn ask(
        &self,
        context: &Context,
        wanted: Wanted,
        answer: Decision,
    ) -> Result<Permit, Refused> {
        self.when_asked(context, wanted, |question| {
            self.gate.answer(&question.approval_id, answer).unwrap();
        })
    }

    pub fn question_soon(&self) -> Option<ApprovalRequested> {
        self.questions.lock().unwrap().recv_timeout(SHORT).ok()
    }

    pub fn next_question(&self) -> ApprovalRequested {
        self.questions.lock().unwrap().recv_timeout(LONG).unwrap()
    }

    /// A test that fails must not go on waiting for whoever still asks.
    pub fn until_a_panic(&self) -> impl Drop {
        struct End(Arc<Gate>);
        impl Drop for End {
            fn drop(&mut self) {
                if std::thread::panicking() {
                    self.0.close();
                }
            }
        }
        End(self.gate.clone())
    }

    /// How each question ended. Every one has to.
    pub fn closed(&self) -> Vec<(ApprovalOutcome, Option<Decision>)> {
        let all = self.log.events.lock().unwrap();
        let mut open: Vec<ApprovalId> = vec![];
        let mut closed = vec![];
        for (_, body) in all.iter() {
            match body {
                Body::ApprovalRequested(asked) => open.push(asked.approval_id.clone()),
                Body::ApprovalClosed(end) => {
                    let at = open.iter().position(|id| *id == end.approval_id).unwrap();
                    open.remove(at);
                    closed.push((end.outcome, end.decision));
                }
                other => panic!("{other:?}"),
            }
        }
        assert!(open.is_empty(), "a question was never closed");
        closed
    }

    pub fn last_question(&self) -> ApprovalRequested {
        let all = self.log.events.lock().unwrap();
        let last = all.iter().rev().find_map(|(_, body)| match body {
            Body::ApprovalRequested(asked) => Some(asked.clone()),
            _ => None,
        });
        last.unwrap()
    }

    pub fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    pub fn folder(&self, name: &str) -> PathBuf {
        let path = self.path(name);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    pub fn launcher(&self) -> Launcher {
        let name = format!("examples/supervisor{}", std::env::consts::EXE_SUFFIX);
        let here = std::env::current_exe().unwrap();
        // Cargo builds it for these tests, some folders up from this one.
        let supervisor = here
            .ancestors()
            .map(|up| up.join(&name))
            .find(|p| p.exists());
        Launcher {
            supervisor: supervisor.unwrap(),
            notes: self.path("notes"),
        }
    }

    /// A program that makes the file `ran`.
    pub fn program(&self) -> Program {
        Program {
            path: std::env::current_exe().unwrap(),
            args: ["--exact", "part"].map(Into::into).into(),
            folder: self.dir.path().into(),
            environment: Environment::clean().with(MAKES, self.path("ran")),
        }
    }

    pub fn ran(&self) -> bool {
        std::fs::remove_file(self.path("ran")).is_ok()
    }
}

pub fn in_run(project: &str, run: &str) -> Context {
    Context {
        project_id: Some(project.parse::<ProjectId>().unwrap()),
        run_id: Some(run.parse::<RunId>().unwrap()),
        ..Default::default()
    }
}

/// A link to a folder. On Windows it is a junction, which needs no rights.
pub fn link_folder(to: &Path, at: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(to, at).unwrap();
    #[cfg(windows)]
    {
        // It takes a part that begins with "/" for an option.
        let [at, to] = [at, to].map(|p| p.to_str().unwrap().replace('/', "\\"));
        let done = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([at, to])
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
    }
}

pub fn unlink_folder(at: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    return std::fs::remove_file(at);
    #[cfg(windows)]
    return std::fs::remove_dir(at);
}
