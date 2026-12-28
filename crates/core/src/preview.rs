//! The development server of a project that is open, run for its preview.
//!
//! The server is the project's own code, so the gate asks at every start. What it
//! prints is the project's too, and is taken for no more than a port or a file name.

use std::collections::HashMap;
use std::fs;
use std::io::{self, BufRead as _, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use openform_contracts::event::Context;
use openform_contracts::id::ProjectId;
use openform_contracts::preview::PreviewState;
use openform_gate::{Asking, Gate, Refused, Wanted};
use openform_processes::{Environment, Launcher, Program, Running};
use serde::Deserialize;

use crate::hold;

/// openform's own script, which starts the project's Vite.
const SERVE: &str = include_str!("preview/serve.mjs");
/// Marks its lines among whatever the project's code prints.
const SAYS: &str = "openform-preview ";
const LINE_LIMIT: u64 = 4096;
/// A first start can take long, while Vite prepares what the project uses.
const PATIENCE: Duration = Duration::from_secs(90);

/// What a preview is started with.
pub struct On {
    pub node: Option<PathBuf>,
    pub gate: Arc<Gate>,
    pub launcher: Launcher,
}

pub struct Previews {
    /// Where the script is written.
    folder: PathBuf,
    all: Mutex<HashMap<ProjectId, Arc<Job>>>,
}

struct Job {
    asking: Asking,
    now: Mutex<Now>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

struct Now {
    state: PreviewState,
    stopped: bool,
    running: Option<Arc<Running>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Said {
    Port(u16),
    Changed(String),
    Problem(String),
}

fn off(why: impl Into<String>) -> PreviewState {
    let why = Some(why.into());
    PreviewState::Off { why }
}

impl Previews {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            all: Mutex::default(),
        }
    }

    pub fn read(&self, project: &ProjectId) -> PreviewState {
        match hold(&self.all).get(project) {
            Some(job) => hold(&job.now).state.clone(),
            None => PreviewState::Off { why: None },
        }
    }

    /// Asks the user and starts the server, in the background. One that is asked
    /// for, starting or on stays as it is.
    pub fn start(&self, project: &ProjectId, root: &Path, on: On) -> PreviewState {
        let mut all = hold(&self.all);
        if let Some(job) = all.get(project) {
            let state = hold(&job.now).state.clone();
            if !matches!(state, PreviewState::Off { .. }) {
                return state;
            }
        }
        let job = Arc::new(Job {
            asking: Asking::default(),
            now: Mutex::new(Now {
                state: PreviewState::Asking,
                stopped: false,
                running: None,
            }),
            thread: Mutex::default(),
        });
        all.insert(project.clone(), job.clone());
        match self.prepare(root, on.node.as_deref()) {
            Ok(program) => {
                let (project, mine) = (project.clone(), job.clone());
                let work = move || {
                    let end = mine.run(&project, &program, &on);
                    let mut now = hold(&mine.now);
                    now.running = None;
                    if !now.stopped {
                        now.state = end;
                    }
                };
                match thread::Builder::new().name("preview".into()).spawn(work) {
                    Ok(thread) => *hold(&job.thread) = Some(thread),
                    Err(why) => {
                        hold(&job.now).state =
                            off(format!("openform could not begin this: {why}."));
                    }
                }
            }
            Err(why) => hold(&job.now).state = off(why),
        }
        hold(&job.now).state.clone()
    }

    /// What to run, or why this project has no preview.
    fn prepare(&self, root: &Path, node: Option<&Path>) -> Result<Program, String> {
        if !root.join("node_modules/vite/package.json").is_file() {
            return Err(
                "openform cannot preview this project yet. It needs Vite installed in its folder."
                    .into(),
            );
        }
        let node = node.ok_or(
            "openform did not find Node.js on this computer. Install it from its maker, then try again.",
        )?;
        let script = self.folder.join("serve.mjs");
        fs::create_dir_all(&self.folder)
            .and_then(|()| fs::write(&script, SERVE))
            .map_err(|why| format!("openform could not write its preview script: {why}."))?;
        Ok(Program {
            path: node.to_owned(),
            args: vec![script.into(), root.into()],
            folder: root.to_owned(),
            environment: Environment::clean(),
        })
    }

    /// Returns when nothing of it runs.
    pub fn stop(&self, gate: &Gate, project: &ProjectId) {
        let job = hold(&self.all).remove(project);
        if let Some(job) = job {
            job.stop(gate);
        }
    }

    pub fn close(&self, gate: &Gate) {
        let all: Vec<_> = hold(&self.all).drain().map(|(_, job)| job).collect();
        thread::scope(|scope| {
            for job in &all {
                scope.spawn(|| job.stop(gate));
            }
        });
    }
}

impl Job {
    fn stop(&self, gate: &Gate) {
        let running = {
            let mut now = hold(&self.now);
            now.stopped = true;
            now.running.take()
        };
        gate.withdraw(&self.asking);
        if let Some(running) = running {
            running.stop();
        }
        if let Some(thread) = hold(&self.thread).take() {
            drop(thread.join());
        }
    }

    /// From the question to the end of the server. Gives what it is then.
    fn run(&self, project: &ProjectId, program: &Program, on: &On) -> PreviewState {
        let wanted = Wanted::preview("Preview this project", program)
            .because("You chose to start the preview.")
            .while_wanted(&self.asking);
        let context = Context {
            project_id: Some(project.clone()),
            ..Context::default()
        };
        let not = |why: &dyn std::fmt::Display| off(format!("The preview was not started: {why}."));
        let mut permit = match on.gate.ask(&context, wanted) {
            Ok(permit) => permit,
            Err(Refused::ByTheUser) => {
                return off("The preview was not started, because you said no.");
            }
            Err(why) => return not(&why),
        };
        let mut running = match permit.start(&on.launcher, program) {
            Ok(running) => running,
            Err(why) => return not(&why),
        };
        if let Some(mut out) = running.stderr.take() {
            thread::spawn(move || io::copy(&mut out, &mut io::sink()));
        }
        let (tell, told) = mpsc::channel();
        if let Some(out) = running.stdout.take() {
            thread::spawn(move || hear(out, &tell));
        }
        let running = Arc::new(running);
        {
            let mut now = hold(&self.now);
            if now.stopped {
                drop(now);
                running.stop();
                return PreviewState::Off { why: None };
            }
            now.state = PreviewState::Starting;
            now.running = Some(running.clone());
        }
        let mut is_on = false;
        let end = loop {
            let said = match is_on {
                true => told.recv().map_err(|_| RecvTimeoutError::Disconnected),
                false => told.recv_timeout(PATIENCE),
            };
            match said {
                Ok(Said::Port(port)) if !is_on => {
                    is_on = true;
                    hold(&self.now).state = PreviewState::On {
                        url: format!("http://127.0.0.1:{port}/"),
                    };
                }
                Ok(Said::Port(_)) => {}
                Ok(Said::Changed(file)) => {
                    break off(format!(
                        "{} changed. Start the preview again to run it as it is now.",
                        short(&file)
                    ));
                }
                Ok(Said::Problem(why)) => {
                    break off(format!("The preview did not start: {}", short(&why)));
                }
                Err(RecvTimeoutError::Timeout) => {
                    break off("The preview did not start in 90 seconds, so openform ended it.");
                }
                Err(RecvTimeoutError::Disconnected) => break off("The preview ended by itself."),
            }
        };
        running.stop();
        end
    }
}

/// The script's lines, until the server's output ends.
fn hear(out: impl Read, tell: &mpsc::Sender<Said>) {
    let mut out = BufReader::new(out);
    let mut line = Vec::new();
    loop {
        line.clear();
        match (&mut out).take(LINE_LIMIT).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }
        let said = str::from_utf8(&line)
            .ok()
            .and_then(|line| line.strip_prefix(SAYS))
            .and_then(said);
        if let Some(said) = said {
            // Read on also when nobody listens, so that the program never waits.
            drop(tell.send(said));
        }
    }
}

fn said(line: &str) -> Option<Said> {
    let value: serde_json::Value = serde_json::from_str(line).ok()?;
    let value = value.as_object()?;
    if let Some(why) = value.get("problem") {
        let why = value.get("why").unwrap_or(why);
        return Some(Said::Problem(why.as_str()?.to_owned()));
    }
    serde_json::from_value(value.clone().into()).ok()
}

/// Text of the project's, cut and with nothing that could pass for more lines.
fn short(text: &str) -> String {
    text.chars()
        .take(300)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

#[cfg(test)]
mod tests;
