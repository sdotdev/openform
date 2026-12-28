//! What every turn shares: the way out, the sessions, and who is waiting.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Write as _};
use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Mutex, MutexGuard, PoisonError};

use openform_fake_agent::script::Script;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Account {
    /// With a ChatGPT plan. The others that are signed in use a key.
    Plan,
    SignedIn,
    SignedOut,
    NotNeeded,
}

/// What arrives for a running turn.
pub enum Signal {
    /// Stop was asked for. Codex asks with a request, which wants a reply.
    Stop(Option<Value>),
    /// The whole reply to a question.
    Answer(Value),
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Session {
    pub cwd: PathBuf,
    pub first_prompt: Option<String>,
    /// Off when openform did not tell Codex to ask.
    #[serde(skip)]
    pub asks: bool,
    /// openform's tool server, as openform gave it: the program and its arguments.
    #[serde(skip)]
    pub tools: Vec<String>,
}

pub struct Host {
    pub account: Account,
    /// Where sessions are kept, so that a new process can resume one.
    pub state: PathBuf,
    pub default_script: Script,
    log: Option<Mutex<File>>,
    pub sessions: Mutex<HashMap<String, Session>>,
    /// The turn each session is running.
    pub turns: Mutex<HashMap<String, Sender<Signal>>>,
    /// The session behind each open question, by its JSON-RPC id.
    pub asked: Mutex<HashMap<u64, String>>,
    /// Programs that end when the agent is closed properly.
    pub children: Mutex<Vec<Child>>,
    next: AtomicU64,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Host {
    pub fn new(
        account: Account,
        state: PathBuf,
        default_script: Script,
        log: Option<File>,
    ) -> Self {
        Self {
            account,
            state,
            default_script,
            log: log.map(Mutex::new),
            sessions: Mutex::default(),
            turns: Mutex::default(),
            asked: Mutex::default(),
            children: Mutex::default(),
            next: AtomicU64::new(0),
        }
    }

    pub fn number(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed)
    }

    /// An id that no other run of the program makes.
    pub fn id(&self, kind: &str) -> String {
        let nanos = std::time::UNIX_EPOCH
            .elapsed()
            .unwrap_or_default()
            .as_nanos();
        format!(
            "{kind}-{nanos:x}-{:x}-{}",
            std::process::id(),
            self.number()
        )
    }

    /// Notes a line that came in, so that a test can check what openform sent.
    pub fn note(&self, line: &str) {
        if let Some(log) = &self.log {
            // A log that cannot be written must not change what the agent does.
            let _ = writeln!(lock(log), "{line}");
        }
    }

    pub fn complain(&self, what: &str) {
        let _ = writeln!(io::stderr(), "{}: {what}", openform_fake_agent::NAME);
    }

    pub fn send(&self, message: &Value) {
        self.write(&format!("{message}\n"));
    }

    /// Writes a message's line in two parts, with a pause between them.
    pub fn send_split(&self, message: &Value) {
        let line = format!("{message}\n");
        let (first, rest) = line.as_bytes().split_at(line.len() / 2);
        let mut out = io::stdout().lock();
        let sent = out.write_all(first).and_then(|()| out.flush());
        std::thread::sleep(std::time::Duration::from_millis(100));
        if sent
            .and_then(|()| out.write_all(rest))
            .and_then(|()| out.flush())
            .is_err()
        {
            self.close(0);
        }
    }

    /// Writes exactly these characters.
    pub fn write(&self, text: &str) {
        self.write_bytes(text.as_bytes());
    }

    pub fn write_bytes(&self, bytes: &[u8]) {
        let mut out = io::stdout().lock();
        if out.write_all(bytes).and_then(|()| out.flush()).is_err() {
            // openform has gone.
            self.close(0);
        }
    }

    /// Ends the program, and the children that are not meant to outlive it.
    pub fn close(&self, code: i32) -> ! {
        for child in lock(&self.children).iter_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
        std::process::exit(code)
    }

    pub fn save(&self, id: &str, session: Session) {
        if let Ok(text) = serde_json::to_vec(&session)
            && let Err(e) = std::fs::create_dir_all(&self.state)
                .and_then(|()| std::fs::write(self.state.join(format!("{id}.json")), text))
        {
            self.complain(&format!("could not keep the session: {e}"));
        }
        lock(&self.sessions).insert(id.into(), session);
    }

    /// A session of this run, or one that an earlier run kept.
    pub fn load(&self, id: &str) -> Option<Session> {
        // The id becomes part of a path.
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let kept = std::fs::read(self.state.join(format!("{id}.json"))).ok()?;
        serde_json::from_slice(&kept).ok()
    }
}
