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
    #[cfg(windows)]
    job: Option<crate::job::Job>,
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

/// A running program: its number, its parent's number, and when it started.
/// The start time tells it apart from a later program that was given the same number.
#[cfg(unix)]
type Process = (u32, u32, String);

#[cfg(unix)]
fn processes() -> Vec<Process> {
    let ps = std::process::Command::new("ps").args(["-A", "-o", "pid=,ppid=,lstart="]).output();
    let Ok(out) = ps else { return vec![] };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut words = l.split_whitespace();
            let pid = words.next()?.parse().ok()?;
            let parent = words.next()?.parse().ok()?;
            Some((pid, parent, words.collect::<Vec<_>>().join(" ")))
        })
        .collect()
}

/// Everything started by `root`, directly or not.
#[cfg(unix)]
fn descendants(root: u32) -> Vec<Process> {
    let list = processes();
    let mut parents = vec![root];
    let mut found = vec![];
    while let Some(now) = parents.pop() {
        for p in list.iter().filter(|(_, parent, _)| *parent == now) {
            parents.push(p.0);
            found.push(p.clone());
        }
    }
    found
}

/// Ends those of `family` that are still running.
#[cfg(unix)]
fn end_all(family: &[Process]) {
    for (pid, _, started) in processes() {
        if family.iter().any(|(p, _, s)| *p == pid && *s == started) {
            // SAFETY: plain system call, on a program we just confirmed belongs to our child's tree.
            unsafe {
                libc::kill(pid as i32, libc::SIGKILL);
            }
        }
    }
}

/// Ends the program and the programs it started, as far as the system lets us.
///
/// Ending its process group is not enough: OpenCode puts each command in a group of its
/// own, and those commands outlive it. So the family tree is read first, then ended.
fn kill_tree(child: &mut Child) {
    if matches!(child.try_wait(), Ok(Some(_))) {
        // Already gone, and its number may belong to another program by now.
        return;
    }
    #[cfg(unix)]
    end_all(&descendants(child.id()));
    let _ = child.kill();
    let _ = child.wait();
}

impl Session {
    pub fn open(program: Program, cleaner: Cleaner) -> Result<Self, String> {
        let (child, stdin, lines, stderr) = launch(&program)?;
        Ok(Session {
            #[cfg(windows)]
            job: Some(crate::job::Job::around(&child)?),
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
        #[cfg(windows)]
        {
            self.job = Some(crate::job::Job::around(&child)?);
        }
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

    /// Stops the turn and makes sure of it. Returns true if the program had to be started
    /// again, in which case the caller must resume the session.
    ///
    /// A plain stop is a request. Codex sometimes leaves the command running, and OpenCode
    /// may not answer at all while it waits out a usage limit.
    pub fn stop_for_sure(&mut self, command_running: bool) -> Result<(bool, Vec<Event>), String> {
        // Listed before the stop. Afterwards a command may have lost its parent, and with it
        // the only trace that it was ours.
        #[cfg(unix)]
        let family = descendants(self.child.id());
        let mut seen = self.command(Command::Stop)?;
        let ended = self.until(Duration::from_secs(10), |e| matches!(e, Event::TurnEnded { .. }));
        let trusted = !(command_running && self.program.provider == Provider::Codex);
        match ended {
            Ok(rest) => seen.extend(rest),
            Err(_) => {
                self.kill();
                #[cfg(unix)]
                end_all(&family);
                self.restart()?;
                return Ok((true, seen));
            }
        }
        if !trusted {
            self.close();
            #[cfg(unix)]
            end_all(&family);
            self.restart()?;
        }
        Ok((!trusted, seen))
    }

    pub fn check(&mut self, what: &str, passed: bool) -> Result<(), String> {
        self.log.push(Entry::Check { what: what.into(), passed });
        if passed { Ok(()) } else { Err(format!("check failed: {what}")) }
    }

    /// Asks politely by closing its input, then forces it.
    ///
    /// The family is listed first: once the program is gone, what it left behind can no
    /// longer be traced to it. On Windows the job object keeps track instead.
    pub fn close(&mut self) {
        #[cfg(unix)]
        let family = descendants(self.child.id());
        self.stdin = None;
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        kill_tree(&mut self.child);
        #[cfg(unix)]
        end_all(&family);
        #[cfg(windows)]
        drop(self.job.take());
    }

    /// Ends the program at once, while openform itself keeps running.
    pub fn kill(&mut self) {
        #[cfg(windows)]
        drop(self.job.take());
        kill_tree(&mut self.child);
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.kill();
    }
}
