//! Writing, cleaning and replaying recordings. One JSON object per line.

use crate::event::{Command, Event};
use crate::{Output, Provider, adapter};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Entry {
    Header(Header),
    Command {
        command: Command,
    },
    Sent {
        message: Value,
    },
    Received {
        message: Value,
    },
    /// What the adapter reported. Kept so a changed adapter shows up as a difference.
    Event {
        event: Event,
    },
    /// The program was closed and started again.
    Restarted,
    /// Something checked outside the protocol, such as whether a file exists.
    Check {
        what: String,
        passed: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Header {
    pub provider: Provider,
    pub scenario: String,
    /// The real program and version, or "none" for hand-written messages.
    pub program: String,
    pub source: Source,
    pub system: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    /// A real program talking to its provider's real service.
    Live,
    /// A real program talking to our scripted stand-in on this computer. Not a real reply.
    ScriptedModel,
    /// Messages written by hand.
    Synthetic,
}

/// Removes private data before anything reaches the disk.
#[derive(Default, Clone)]
pub struct Cleaner {
    pub replace: Vec<(String, String)>,
}

const PRIVATE_KEYS: &[&str] = &[
    "email",
    "userid",
    "accountid",
    "accesstoken",
    "refreshtoken",
    "idtoken",
    "apikey",
    "token",
    "authorization",
    "installationid",
    "servername",
    "workspacename",
    "branch",
    "originurl",
    "sha",
    "remotes",
];

impl Cleaner {
    pub fn text(&self, s: &str) -> String {
        // Provider errors end with request numbers that could be traced back to a person.
        let s = s.split(", cf-ray:").next().unwrap_or(s);
        self.replace.iter().fold(s.to_string(), |s, (from, to)| s.replace(from, to))
    }

    pub fn value(&self, v: &Value) -> Value {
        match v {
            Value::String(s) => Value::String(self.text(s)),
            Value::Array(a) => a.iter().map(|v| self.value(v)).collect(),
            Value::Object(o) => o
                .iter()
                .map(|(k, v)| {
                    let private = PRIVATE_KEYS.contains(&k.replace(['_', '-'], "").to_lowercase().as_str());
                    let v = match v {
                        Value::String(_) if private => Value::String("[removed]".into()),
                        v => self.value(v),
                    };
                    (self.text(k), v)
                })
                .collect::<serde_json::Map<_, _>>()
                .into(),
            v => v.clone(),
        }
    }
}

pub fn parse(text: &str) -> Result<Vec<Entry>, String> {
    text.lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(n, l)| serde_json::from_str(l).map_err(|e| format!("line {}: {e}", n + 1)))
        .collect()
}

/// Runs a recording through a fresh adapter.
///
/// Fails if the adapter would now send different messages or report different
/// events. Returns the events, so a test can also check what they mean.
pub fn replay(entries: &[Entry]) -> Result<Vec<Event>, String> {
    let Some(Entry::Header(header)) = entries.first() else {
        return Err("the first line must be the header".into());
    };
    let mut adapter = adapter(header.provider);
    let mut waiting: std::collections::VecDeque<Output> = Default::default();
    let mut events = vec![];
    for (n, entry) in entries.iter().enumerate().skip(1) {
        let line = n + 1;
        match entry {
            Entry::Command { command } => {
                nothing_left(&waiting, line)?;
                waiting.extend(adapter.command(command).map_err(|e| format!("line {line}: {e}"))?);
            }
            Entry::Received { message } => {
                nothing_left(&waiting, line)?;
                waiting.extend(adapter.receive(message));
            }
            Entry::Sent { message } => expect(&mut waiting, Output::Send(message.clone()), line)?,
            Entry::Event { event } => {
                expect(&mut waiting, Output::Event(event.clone()), line)?;
                events.push(event.clone());
            }
            Entry::Restarted => {
                nothing_left(&waiting, line)?;
                adapter = crate::adapter(header.provider);
            }
            Entry::Check { what, passed } => {
                if !passed {
                    return Err(format!("line {line}: this recording holds a failed check: {what}"));
                }
            }
            Entry::Header(_) => return Err(format!("line {line}: a second header")),
        }
    }
    nothing_left(&waiting, entries.len())?;
    Ok(events)
}

/// Works out the events again after a deliberate change to the shared shape.
///
/// The real messages are kept as they are. If the adapter would now send anything different,
/// the recording no longer describes this code and must be made again instead.
pub fn update_events(entries: &[Entry]) -> Result<Vec<Entry>, String> {
    let Some(Entry::Header(header)) = entries.first() else {
        return Err("the first line must be the header".into());
    };
    let mut adapter = adapter(header.provider);
    let mut out = vec![entries[0].clone()];
    let mut due = std::collections::VecDeque::new();
    for (n, entry) in entries.iter().enumerate().skip(1) {
        let line = n + 1;
        if !matches!(entry, Entry::Sent { .. } | Entry::Event { .. }) && !due.is_empty() {
            return Err(format!("line {line}: the adapter would now also send {due:?}"));
        }
        let outputs = match entry {
            Entry::Event { .. } => continue,
            Entry::Sent { message } => match due.pop_front() {
                Some(new) if new == *message => continue,
                new => return Err(format!("line {line}: recorded {message}, the adapter now sends {new:?}")),
            },
            Entry::Command { command } => {
                adapter.command(command).map_err(|e| format!("line {line}: {e}"))?
            }
            Entry::Received { message } => adapter.receive(message),
            Entry::Restarted => {
                adapter = crate::adapter(header.provider);
                vec![]
            }
            Entry::Check { .. } | Entry::Header(_) => vec![],
        };
        out.push(entry.clone());
        for o in outputs {
            out.push(match o {
                Output::Send(message) => {
                    due.push_back(message.clone());
                    Entry::Sent { message }
                }
                Output::Event(event) => Entry::Event { event },
            });
        }
    }
    if due.is_empty() { Ok(out) } else { Err(format!("the adapter would now also send {due:?}")) }
}

fn nothing_left(waiting: &std::collections::VecDeque<Output>, line: usize) -> Result<(), String> {
    match waiting.front() {
        None => Ok(()),
        Some(o) => Err(format!("line {line}: the adapter also produced {o:?}")),
    }
}

fn expect(waiting: &mut std::collections::VecDeque<Output>, want: Output, line: usize) -> Result<(), String> {
    match waiting.pop_front() {
        Some(got) if got == want => Ok(()),
        got => Err(format!("line {line}: recorded {want:?}, the adapter now gives {got:?}")),
    }
}
