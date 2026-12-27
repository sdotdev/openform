//! Runs a program and joins it to an adapter. Everything here touches the real world.

use crate::event::{Command, Event};
use crate::recording::{Cleaner, Entry};
use crate::{Adapter, Output, Provider, adapter};
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone)]
pub struct Program {
    pub provider: Provider,
    pub path: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// The whole environment. Nothing else is passed on, so stray keys cannot leak in.
    pub env: Vec<(String, String)>,
}

pub struct Session {
    program: Program,
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<Value>,
    stderr: Arc<Mutex<Vec<String>>>,
    adapter: Box<dyn Adapter>,
    cleaner: Cleaner,
    pub log: Vec<Entry>,
    /// Print events as they arrive.
    pub verbose: bool,
}

type Running = (Child, ChildStdin, Receiver<Value>, Arc<Mutex<Vec<String>>>);

fn launch(p: &Program) -> Result<Running, String> {
    let mut command = std::process::Command::new(&p.path);
    command
        .args(&p.args)
        .current_dir(&p.cwd)
        .env_clear()
        .envs(p.env.iter().cloned())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command.spawn().map_err(|e| format!("could not start {}: {e}", p.path.display()))?;
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let errors = child.stderr.take().unwrap();
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            // Anything on stdout that is not JSON breaks the protocol. Say so instead of hiding it.
            let value = serde_json::from_str(&line)
                .unwrap_or_else(|_| serde_json::json!({ "method": "openform/not-json" }));
            if tx.send(value).is_err() {
                break;
            }
        }
    });
    let stderr = Arc::new(Mutex::new(vec![]));
    let keep = stderr.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(errors).lines().map_while(Result::ok) {
            let mut keep = keep.lock().unwrap();
            keep.push(line);
            if keep.len() > 200 {
                keep.remove(0);
            }
        }
    });
    Ok((child, stdin, rx, stderr))
}

/// Ends the program and the programs it started, as far as the system lets us.
fn kill_tree(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: the child was started as leader of its own group, so this reaches only that group.
    unsafe {
        libc::kill(-(child.id() as i32), libc::SIGKILL);
    }
    #[cfg(windows)]
    let _ = std::process::Command::new("taskkill")
        .args(["/T", "/F", "/PID", &child.id().to_string()])
        .output();
    let _ = child.kill();
    let _ = child.wait();
}

impl Session {
    pub fn open(program: Program, cleaner: Cleaner) -> Result<Self, String> {
        let (child, stdin, lines, stderr) = launch(&program)?;
        Ok(Session {
            adapter: adapter(program.provider),
            program,
            child,
            stdin: Some(stdin),
            lines,
            stderr,
            cleaner,
            log: vec![],
            verbose: false,
        })
    }

    pub fn restart(&mut self) -> Result<(), String> {
        self.close();
        let (child, stdin, lines, stderr) = launch(&self.program)?;
        (self.child, self.stdin, self.lines, self.stderr) = (child, Some(stdin), lines, stderr);
        self.adapter = adapter(self.program.provider);
        self.log.push(Entry::Restarted);
        Ok(())
    }

    pub fn stderr(&self) -> String {
        self.stderr.lock().unwrap().join("\n")
    }

    fn handle(&mut self, outputs: Vec<Output>) -> Result<Vec<Event>, String> {
        let mut events = vec![];
        for output in outputs {
            match output {
                Output::Send(message) => {
                    let stdin = self.stdin.as_mut().ok_or("the program is closed")?;
                    writeln!(stdin, "{message}").and_then(|_| stdin.flush()).map_err(|e| e.to_string())?;
                    self.log.push(Entry::Sent { message: self.cleaner.value(&message) });
                }
                Output::Event(event) => {
                    if self.verbose {
                        eprintln!("  {}", serde_json::to_string(&event).unwrap());
                    }
                    let clean = self.cleaner.value(&serde_json::to_value(&event).unwrap());
                    let clean = serde_json::from_value(clean).map_err(|e| e.to_string())?;
                    self.log.push(Entry::Event { event: clean });
                    events.push(event);
                }
            }
        }
        Ok(events)
    }

    pub fn command(&mut self, command: Command) -> Result<Vec<Event>, String> {
        let outputs = self.adapter.command(&command)?;
        let clean = self.cleaner.value(&serde_json::to_value(&command).unwrap());
        self.log.push(Entry::Command { command: serde_json::from_value(clean).unwrap() });
        self.handle(outputs)
    }

    /// Reads until an event passes `done`, and returns everything seen on the way.
    pub fn until(&mut self, limit: Duration, done: impl Fn(&Event) -> bool) -> Result<Vec<Event>, String> {
        let end = Instant::now() + limit;
        let mut seen = vec![];
        loop {
            let left = end.saturating_duration_since(Instant::now());
            let message = match self.lines.recv_timeout(left) {
                Ok(m) => m,
                Err(RecvTimeoutError::Timeout) => return Err(format!("timed out; saw {seen:?}")),
                Err(RecvTimeoutError::Disconnected) => {
                    return Err(format!("the program closed.\n{}", self.stderr()));
                }
            };
            self.log.push(Entry::Received { message: self.cleaner.value(&message) });
            let outputs = self.adapter.receive(&message);
            let events = self.handle(outputs)?;
            let finished = events.iter().any(&done);
            seen.extend(events);
            if finished {
                return Ok(seen);
            }
        }
    }

    pub fn check(&mut self, what: &str, passed: bool) -> Result<(), String> {
        self.log.push(Entry::Check { what: what.into(), passed });
        if passed { Ok(()) } else { Err(format!("check failed: {what}")) }
    }

    /// Asks politely by closing its input, then forces it.
    pub fn close(&mut self) {
        self.stdin = None;
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        kill_tree(&mut self.child);
    }

    /// Ends the program at once, as if openform itself had been forced to quit.
    pub fn kill(&mut self) {
        kill_tree(&mut self.child);
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        kill_tree(&mut self.child);
    }
}
