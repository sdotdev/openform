//! The engine manager: what there is to download, what is installed, and the
//! downloads that run now. `openform-engines` does the work on disk.
//!
//! An engine is fetched only with a permit from the gate. The one way to it here
//! is the user's own press of Download. An agent that needs an engine asks with
//! `Gate::ask` and `openform_engines::Engines::wanted`, which shows a card.

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

use openform_adapters::installed;
use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::engine::{Engine, EngineState, Engines};
use openform_contracts::event::Context;
use openform_engines as store;
use openform_gate::Gate;

use crate::hold;

pub(crate) struct Manager {
    store: Arc<store::Engines>,
    catalog: Vec<store::Engine>,
    downloads: Mutex<HashMap<String, Download>>,
    /// Needed by something the user started, and not asked about yet.
    wanted: Mutex<HashSet<String>>,
}

/// One that runs, or that failed.
#[derive(Default)]
struct Download {
    cancel: Arc<AtomicBool>,
    received: Arc<Mutex<u64>>,
    thread: Option<JoinHandle<Option<String>>>,
    problem: Option<String>,
}

impl Download {
    /// Takes the end of a thread that has ended.
    fn settle(&mut self) {
        if self.thread.as_ref().is_some_and(JoinHandle::is_finished)
            && let Some(thread) = self.thread.take()
        {
            let stopped = || Some("openform stopped while downloading. Try again.".into());
            self.problem = thread.join().unwrap_or_else(|_| stopped());
        }
    }

    /// Stops it, and waits for that. What has arrived is kept.
    fn stop(mut self) {
        self.cancel.store(true, SeqCst);
        if let Some(thread) = self.thread.take() {
            drop(thread.join());
        }
    }
}

/// The id of the compiler for the Arduino Uno, Nano and Mega.
pub(crate) const UNO: &str = "arduino-uno";

/// The id of the ESP32-S3 compiler.
pub(crate) const ESP32: &str = "esp32-s3";
/// The id of the Raspberry Pi Pico compiler.
pub(crate) const PICO: &str = "pico";

/// The id of the ESP32-C3 compiler.
pub(crate) const ESP32_C3: &str = "esp32-c3";

/// The engines there are for this computer.
pub(crate) fn catalog() -> Vec<store::Engine> {
    let listed = |platform| {
        vec![
            store::node(platform),
            store::ripgrep(platform),
            store::uno(platform),
            store::esp32(platform),
            store::esp32c3(platform),
            store::pico(platform),
            store::claude_adapter(),
            store::codex(platform),
            store::opencode(platform),
            store::speech(),
        ]
    };
    store::Platform::current().map(listed).unwrap_or_default()
}

/// Where the engine manager keeps them, in openform's own folder.
pub(crate) fn folder(app_data: &Path) -> PathBuf {
    app_data.join("engines")
}

/// Where the files of those engines are that agent programs need.
pub(crate) fn for_agents(folder: &Path) -> installed::Engines {
    let Some(platform) = store::Platform::current() else {
        return installed::Engines::default();
    };
    let store = store::Engines::new(folder);
    let there = |engine: &store::Engine, file: &str| {
        let file = store.find(engine)?.folder.join(file);
        file.exists().then_some(file)
    };
    let node = match platform {
        store::Platform::WindowsX64 => "bin/node.exe",
        _ => "bin/node",
    };
    installed::Engines {
        node: there(&store::node(platform), node),
        claude_adapter: store
            .find(&store::claude_adapter())
            .map(|found| found.folder)
            .filter(|folder| folder.join(installed::ADAPTER_SCRIPT).exists()),
        ripgrep: there(&store::ripgrep(platform), "bin"),
        codex: there(&store::codex(platform), &store::codex_program(platform)),
        opencode: there(
            &store::opencode(platform),
            &store::opencode_program(platform),
        ),
    }
}

impl Manager {
    pub fn new(folder: PathBuf, catalog: Vec<store::Engine>) -> Self {
        Self {
            store: Arc::new(store::Engines::new(folder)),
            catalog,
            downloads: Mutex::default(),
            wanted: Mutex::default(),
        }
    }

    pub fn list(&self) -> Engines {
        let mut downloads = hold(&self.downloads);
        let list = self.catalog.iter().map(|engine| {
            let download = downloads.get_mut(&engine.id).map(|d| {
                d.settle();
                &*d
            });
            let total = store::download_bytes(engine);
            let running = download.filter(|d| d.thread.is_some());
            let (state, received_bytes, problem) = if self.store.find(engine).is_some() {
                (EngineState::Installed, total, None)
            } else if let Some(running) = running {
                (EngineState::Downloading, *hold(&running.received), None)
            } else {
                let problem = download.and_then(|d| d.problem.clone());
                let state = match &problem {
                    Some(_) => EngineState::Failed,
                    None => EngineState::Absent,
                };
                let wanted =
                    state == EngineState::Absent && hold(&self.wanted).contains(&engine.id);
                let state = if wanted { EngineState::Wanted } else { state };
                (state, self.store.received(engine), problem)
            };
            // While it downloads, what is half made is not left over.
            let leftover_bytes = match state {
                EngineState::Downloading => 0,
                _ => self.store.leftovers(engine).unwrap_or(0),
            };
            Engine {
                id: engine.id.clone(),
                name: engine.name.clone(),
                version: engine.version.clone(),
                licence: engine.licence.clone(),
                source: engine.source.clone(),
                programs: store::programs(engine),
                hosts: store::hosts(engine).into_iter().map(|(h, _)| h).collect(),
                download_bytes: total,
                installed_bytes: engine.installed_bytes,
                state,
                received_bytes,
                leftover_bytes,
                problem,
            }
        });
        Engines {
            list: list.collect(),
            // openform keeps none yet. Unfinished downloads count to their engine.
            cache_bytes: 0,
        }
    }

    /// The folder and the version of a compiler, once it is installed.
    pub fn compiler(&self, id: &str) -> Option<(PathBuf, String)> {
        let engine = self.catalog.iter().find(|e| e.id == id)?;
        Some((self.store.find(engine)?.folder, engine.version.clone()))
    }

    /// Something the user started needs it. The screen then asks once.
    pub fn want(&self, id: &str) {
        if self.find(id).is_ok() {
            hold(&self.wanted).insert(id.to_owned());
        }
    }

    /// The user pressed Download. Returns once it has begun.
    pub fn install(&self, gate: &Gate, id: &str) -> Result<(), CommandError> {
        let engine = self.find(id)?.clone();
        hold(&self.wanted).remove(id);
        let mut downloads = hold(&self.downloads);
        let download = downloads.entry(engine.id.clone()).or_default();
        download.settle();
        if download.thread.is_some() || self.store.find(&engine).is_some() {
            return Ok(());
        }
        let permit = gate
            .fetch_by_hand(&Context::default(), store::Engines::wanted(&engine))
            .map_err(|why| error(ErrorCode::NotAllowed, why.to_string(), "Try again."))?;
        let (cancel, received) = (Arc::default(), Arc::default());
        let shared: (Arc<AtomicBool>, Arc<Mutex<u64>>) =
            (Arc::clone(&cancel), Arc::clone(&received));
        let store = Arc::clone(&self.store);
        let thread = thread::Builder::new()
            .name("download".into())
            .spawn(move || {
                let (cancel, received) = shared;
                let done = store.install(&engine, &permit, &cancel, |progress| {
                    *hold(&received) = progress.done;
                });
                match done {
                    Ok(_) | Err(store::Error::Cancelled) => None,
                    Err(failed) => Some(failed.to_string()),
                }
            })
            .map_err(|why| error(ErrorCode::Internal, why.to_string(), "Try again."))?;
        *download = Download {
            cancel,
            received,
            thread: Some(thread),
            problem: None,
        };
        Ok(())
    }

    /// Stops a download. For one that was only asked about, it is the "not now".
    pub fn cancel(&self, id: &str) -> Result<(), CommandError> {
        self.find(id)?;
        hold(&self.wanted).remove(id);
        let download = hold(&self.downloads).remove(id);
        download.into_iter().for_each(Download::stop);
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<(), CommandError> {
        self.cancel(id)?;
        self.store.remove(self.find(id)?).map_err(not_removed)
    }

    /// Older versions, and what a removal that was cut off left behind.
    pub fn remove_leftovers(&self, id: &str) -> Result<(), CommandError> {
        let engine = self.find(id)?;
        self.store.remove_leftovers(engine).map_err(not_removed)
    }

    /// Ends every download, and keeps what has arrived. For when openform closes.
    pub fn stop(&self) {
        let running: Vec<_> = hold(&self.downloads).drain().collect();
        running.into_iter().for_each(|(_, d)| d.stop());
    }

    /// Every engine and every unfinished download. Projects are not touched.
    pub fn remove_all(&self) -> Result<(), CommandError> {
        self.stop();
        hold(&self.wanted).clear();
        self.store.remove_all().map_err(not_removed)
    }

    fn find(&self, id: &str) -> Result<&store::Engine, CommandError> {
        let found = self.catalog.iter().find(|e| e.id == id);
        found.ok_or_else(|| {
            let message = "openform has no such engine for this computer.";
            error(ErrorCode::NotFound, message.into(), "Update openform.")
        })
    }
}

fn not_removed(why: store::Error) -> CommandError {
    let code = match why {
        store::Error::DiskFull => ErrorCode::DiskFull,
        _ => ErrorCode::Internal,
    };
    error(code, why.to_string(), "Try again.")
}

fn error(code: ErrorCode, message: String, next_step: &str) -> CommandError {
    CommandError {
        code,
        message,
        next_step: next_step.into(),
        conflicts: vec![],
    }
}
