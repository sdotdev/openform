//! The development server of a project that is open, run for its preview.
//!
//! The server is the project's own code, so the gate asks at every start. What it
//! prints is the project's too, and is taken for no more than a port or a file name.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{self, BufRead as _, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use openform_contracts::event::Context;
use openform_contracts::id::{CommandId, ProjectId};
use openform_contracts::preview::PreviewState;
use openform_gate::{Asking, Gate, Refused, Wanted, plain};
use openform_processes::{Environment, Launcher, Program, Running};
use serde::Deserialize;

use crate::hold;

/// openform's own script, which starts the project's Vite.
const SERVE: &str = include_str!("preview/serve.mjs");
/// Marks its lines among whatever the project's code prints, together with a word
/// that only this start knows. That keeps the project's own lines from being taken
/// by accident. Code that means to can still imitate them.
const SAYS: &str = "openform-preview ";
/// The first version that keeps other sites from reading what it serves.
const OLDEST_VITE: (u64, u64, u64) = (6, 0, 9);
const CONFIGS: [&str; 6] = [
    "vite.config.js",
    "vite.config.mjs",
    "vite.config.ts",
    "vite.config.cjs",
    "vite.config.mts",
    "vite.config.cts",
];
/// Also run by Vite, or by what it starts with, before anything is served.
const ALSO_READ: [&str; 10] = [
    "package.json",
    "postcss.config.js",
    "postcss.config.cjs",
    "postcss.config.mjs",
    "postcss.config.ts",
    ".postcssrc",
    "tailwind.config.js",
    "tailwind.config.ts",
    "node_modules/vite/package.json",
    "node_modules/vite/dist/node/index.js",
];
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
    all: Mutex<All>,
}

#[derive(Default)]
struct All {
    /// A job stays here until its server has ended.
    jobs: HashMap<ProjectId, Arc<Job>>,
    closed: bool,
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
    Problem {
        problem: String,
        why: Option<String>,
    },
}

/// The files that run before anything is served, and what they hold.
type Files = BTreeMap<PathBuf, Option<Vec<u8>>>;

/// openform's own words.
fn off(why: impl Into<String>) -> PreviewState {
    let why = Some(why.into());
    PreviewState::Off {
        why,
        project_said: None,
    }
}

const NONE: PreviewState = PreviewState::Off {
    why: None,
    project_said: None,
};

impl Previews {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            all: Mutex::default(),
        }
    }

    pub fn read(&self, project: &ProjectId) -> PreviewState {
        match hold(&self.all).jobs.get(project) {
            Some(job) => hold(&job.now).state.clone(),
            None => NONE,
        }
    }

    /// Asks the user and starts the server, in the background. One that is asked
    /// for, starting, on or stopping stays as it is.
    pub fn start(&self, project: &ProjectId, root: &Path, on: On) -> PreviewState {
        let mut all = hold(&self.all);
        if all.closed {
            return NONE;
        }
        if let Some(job) = all.jobs.get(project) {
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
        all.jobs.insert(project.clone(), job.clone());
        match self.prepare(root, on.node.as_deref()) {
            Ok((program, files)) => {
                let (project, mine) = (project.clone(), job.clone());
                let script = self.script();
                let work = move || {
                    let end = mine.run(&project, &script, &program, &files, &on);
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

    fn script(&self) -> PathBuf {
        self.folder.join("serve.mjs")
    }

    /// What to run and what it will read, or why this project has no preview.
    fn prepare(&self, root: &Path, node: Option<&Path>) -> Result<(Program, Files), String> {
        let vite = fs::read(root.join("node_modules/vite/package.json")).map_err(
            |_| "openform cannot preview this project yet. It needs Vite installed in its folder.",
        )?;
        if version(&vite).is_none_or(|found| found < OLDEST_VITE) {
            let (major, minor, patch) = OLDEST_VITE;
            return Err(format!(
                "openform needs Vite {major}.{minor}.{patch} or newer to preview a project. Update it, then try again."
            ));
        }
        let node = node.ok_or(
            "openform did not find Node.js on this computer. Install it from its maker, then try again.",
        )?;
        let program = Program {
            path: node.to_owned(),
            args: vec![self.script().into(), root.into()],
            folder: root.to_owned(),
            environment: Environment::clean(),
        };
        Ok((program, seen(root)))
    }

    /// Returns when nothing of it runs.
    pub fn stop(&self, gate: &Gate, project: &ProjectId) {
        let job = hold(&self.all).jobs.get(project).cloned();
        let Some(job) = job else {
            return;
        };
        job.stop(gate);
        let mut all = hold(&self.all);
        if all
            .jobs
            .get(project)
            .is_some_and(|now| Arc::ptr_eq(now, &job))
        {
            all.jobs.remove(project);
        }
    }

    /// Ends them all, and starts none after this.
    pub fn close(&self, gate: &Gate) {
        let jobs: Vec<_> = {
            let mut all = hold(&self.all);
            all.closed = true;
            all.jobs.values().cloned().collect()
        };
        thread::scope(|scope| {
            for job in &jobs {
                scope.spawn(|| job.stop(gate));
            }
        });
        hold(&self.all).jobs.clear();
    }
}

fn version(package: &[u8]) -> Option<(u64, u64, u64)> {
    let package: serde_json::Value = serde_json::from_slice(package).ok()?;
    let version = package.get("version")?.as_str()?;
    let mut parts = version.split(['.', '-', '+']).map(str::parse);
    let mut next = || parts.next()?.ok();
    Some((next()?, next()?, next()?))
}

/// The configs, what they name by a path of their own, and Vite's way in.
fn seen(root: &Path) -> Files {
    const ENDINGS: [&str; 10] = [
        "",
        ".js",
        ".mjs",
        ".ts",
        ".cjs",
        ".mts",
        ".cts",
        ".json",
        "/index.js",
        "/index.ts",
    ];
    let mut files = Files::new();
    let mut next: Vec<PathBuf> = CONFIGS.iter().map(|name| root.join(name)).collect();
    for name in ALSO_READ {
        files.insert(root.join(name), fs::read(root.join(name)).ok());
    }
    while let Some(path) = next.pop() {
        if files.len() > 500 || files.contains_key(&path) {
            continue;
        }
        let held = fs::read(&path).ok();
        if let (Some(held), Some(folder)) = (&held, path.parent()) {
            // Whatever is quoted and starts with a dot and a slash may be run by it.
            for named in String::from_utf8_lossy(held).split(['"', '\'', '`']) {
                if !(named.starts_with("./") || named.starts_with("../")) || named.len() > 300 {
                    continue;
                }
                for ending in ENDINGS {
                    let found = folder.join(format!("{named}{ending}"));
                    if found.is_file() {
                        next.push(found);
                    }
                }
            }
        }
        files.insert(path, held);
    }
    files
}

impl Job {
    /// Returns when nothing of it runs, also when another caller stops it already.
    fn stop(&self, gate: &Gate) {
        // Held to the end, so that a second caller waits here.
        let mut thread = hold(&self.thread);
        let running = {
            let mut now = hold(&self.now);
            now.stopped = true;
            now.state = PreviewState::Stopping;
            now.running.take()
        };
        gate.withdraw(&self.asking);
        if let Some(running) = running {
            running.stop();
        }
        if let Some(thread) = thread.take() {
            drop(thread.join());
        }
    }

    /// From the question to the end of the server. Gives what it is then.
    fn run(
        &self,
        project: &ProjectId,
        script: &Path,
        program: &Program,
        files: &Files,
        on: &On,
    ) -> PreviewState {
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
        // Written now, so that nothing could change it while the question was open.
        let written = script
            .parent()
            .map_or(Ok(()), fs::create_dir_all)
            .and_then(|()| fs::write(script, SERVE));
        if let Err(why) = written {
            return off(format!(
                "openform could not write its preview script: {why}."
            ));
        }
        // The yes was for these files as they were when it was asked.
        if seen(&program.folder) != *files {
            return off(
                "The preview was not started, because a file that Vite reads first changed while openform was asking. Start it again.",
            );
        }
        let mut running = match permit.start(&on.launcher, program) {
            Ok(running) => running,
            Err(why) => return not(&why),
        };
        if let Some(mut out) = running.stderr.take() {
            thread::spawn(move || io::copy(&mut out, &mut io::sink()));
        }
        let word = CommandId::new();
        let (tell, told) = mpsc::channel();
        if let Some(out) = running.stdout.take() {
            let mark = format!("{SAYS}{} ", word.as_str());
            thread::spawn(move || hear(out, &mark, &tell));
        }
        let running = Arc::new(running);
        {
            let mut now = hold(&self.now);
            if now.stopped {
                drop(now);
                running.stop();
                return NONE;
            }
            now.state = PreviewState::Starting;
            now.running = Some(running.clone());
        }
        // A program that has ended already is seen below, by its output.
        drop(running.send(format!("{}\n", word.as_str()).as_bytes()));
        let mut is_on = false;
        let end = loop {
            let said = match is_on {
                true => told.recv().map_err(|_| RecvTimeoutError::Disconnected),
                false => told.recv_timeout(PATIENCE),
            };
            match said {
                Ok(Said::Port(port)) if !is_on => {
                    is_on = true;
                    let mut now = hold(&self.now);
                    if !now.stopped {
                        now.state = PreviewState::On {
                            url: format!("http://127.0.0.1:{port}/"),
                        };
                    }
                }
                Ok(Said::Port(_)) => {}
                Ok(Said::Changed(file)) => break changed(&file),
                Ok(Said::Problem { problem, why }) => break trouble(&problem, why.as_deref()),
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

/// Only a name that openform knows goes into its own sentence.
fn changed(file: &str) -> PreviewState {
    let what = CONFIGS
        .iter()
        .find(|name| **name == file)
        .copied()
        .unwrap_or("A file that the Vite config uses");
    off(format!(
        "{what} changed. Start the preview again to run it as it is now."
    ))
}

fn trouble(problem: &str, said: Option<&str>) -> PreviewState {
    let why = match problem {
        "network" => {
            "The project's settings would put the preview on your network, so openform did not start it."
        }
        "no_vite" => {
            "openform cannot preview this project yet. It needs Vite installed in its folder."
        }
        _ => "The preview did not start.",
    };
    PreviewState::Off {
        why: Some(why.into()),
        project_said: said.map(short),
    }
}

/// The script's lines, until the server's output ends.
fn hear(out: impl Read, mark: &str, tell: &mpsc::Sender<Said>) {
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
            .and_then(|line| line.strip_prefix(mark))
            .and_then(said);
        if let Some(said) = said {
            // Read on also when nobody listens, so that the program never waits.
            drop(tell.send(said));
        }
    }
}

fn said(line: &str) -> Option<Said> {
    let value: serde_json::Value = serde_json::from_str(line).ok()?;
    if value.get("problem").is_some() {
        let text = |name| value.get(name).and_then(serde_json::Value::as_str);
        return Some(Said::Problem {
            problem: text("problem")?.to_owned(),
            why: text("why").map(str::to_owned),
        });
    }
    serde_json::from_value(value).ok()
}

/// Text of the project's, cut, and with nothing hidden or passing for more lines.
fn short(text: &str) -> String {
    let cut: String = text
        .chars()
        .take(300)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    plain(&cut)
}

#[cfg(test)]
mod tests;
