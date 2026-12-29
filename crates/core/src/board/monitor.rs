//! Listens to one board, and keeps the last of what it said.

use std::io::{self, Read as _, Write as _};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

use openform_contracts::board::BoardSaid;

use super::Line;
use crate::hold;

/// The most that is kept of what a board said. A board can talk for days.
const KEPT: usize = 64 * 1024;

#[derive(Default)]
struct Heard {
    /// The place of the first byte that is kept, counted over every listening, so
    /// that a place that was asked for stays one.
    start: u64,
    bytes: Vec<u8>,
    problem: Option<String>,
}

impl Heard {
    fn end(&self) -> u64 {
        self.start + self.bytes.len() as u64
    }

    fn add(&mut self, more: &[u8]) {
        self.bytes.extend_from_slice(more);
        let over = self.bytes.len().saturating_sub(KEPT);
        self.bytes.drain(..over);
        self.start += over as u64;
    }
}

#[derive(Default)]
pub(crate) struct Monitor {
    heard: Arc<Mutex<Heard>>,
    listening: Option<Listening>,
}

struct Listening {
    port: String,
    /// The project whose screen started it.
    project: String,
    stop: Arc<AtomicBool>,
    say: Sender<Vec<u8>>,
    thread: JoinHandle<()>,
}

impl Monitor {
    pub(crate) fn listen(&mut self, port: &str, project: &str, mut line: Box<dyn Line>) {
        self.leave();
        {
            let mut heard = hold(&self.heard);
            heard.start = heard.end();
            heard.bytes.clear();
            heard.problem = None;
        }
        let stop = Arc::new(AtomicBool::new(false));
        let (heard, stopped) = (self.heard.clone(), stop.clone());
        let (say, said) = mpsc::channel::<Vec<u8>>();
        let thread = thread::spawn(move || {
            // The restart that shows the program from its start.
            let _ = line.reset_wires(false);
            let _ = line.reset_wires(true);
            let mut buffer = [0; 1024];
            while !stopped.load(Ordering::SeqCst) {
                for bytes in said.try_iter() {
                    // A board that is gone is seen by the read below.
                    drop(line.write_all(&bytes));
                }
                match line.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(read) => hold(&heard).add(&buffer[..read]),
                    Err(error)
                        if matches!(
                            error.kind(),
                            io::ErrorKind::TimedOut | io::ErrorKind::Interrupted
                        ) => {}
                    Err(_) => break,
                }
            }
            if !stopped.load(Ordering::SeqCst) {
                hold(&heard).problem =
                    Some("openform lost the board. Was the cable taken out?".into());
            }
        });
        self.listening = Some(Listening {
            port: port.to_owned(),
            project: project.to_owned(),
            stop,
            say,
            thread,
        });
    }

    /// Sends bytes to the board, if this project listens to one.
    pub(crate) fn say(&self, project: &str, bytes: Vec<u8>) -> bool {
        self.listening
            .as_ref()
            .filter(|l| l.project == project)
            .is_some_and(|l| l.say.send(bytes).is_ok())
    }

    /// Lets the port go, and returns when it is free.
    pub(crate) fn leave(&mut self) {
        if let Some(listening) = self.listening.take() {
            listening.stop.store(true, Ordering::SeqCst);
            let _ = listening.thread.join();
        }
    }

    /// As [`Monitor::leave`], if it was started for this project.
    pub(crate) fn leave_of(&mut self, project: &str) {
        if self
            .listening
            .as_ref()
            .is_some_and(|l| l.project == project)
        {
            self.leave();
        }
    }

    pub(crate) fn said(&self, after: u64) -> BoardSaid {
        let heard = hold(&self.heard);
        let from = after.clamp(heard.start, heard.end()) - heard.start;
        let rest = &heard.bytes[usize::try_from(from).unwrap_or(0)..];
        // A letter whose last bytes have not arrived waits for them.
        let whole = match std::str::from_utf8(rest) {
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            _ => rest.len(),
        };
        let listening = self.listening.as_ref();
        BoardSaid {
            port: listening
                .filter(|_| heard.problem.is_none())
                .map(|l| l.port.clone()),
            text: String::from_utf8_lossy(&rest[..whole]).into_owned(),
            next: heard.start + from + whole as u64,
            problem: heard.problem.clone(),
        }
    }
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.leave();
    }
}
