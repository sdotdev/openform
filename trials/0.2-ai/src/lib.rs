//! Phase 0.2 trial. See docs/findings/0.2.md.

pub mod acp;
pub mod codex;
#[allow(clippy::all, dead_code)]
pub mod codex_types;
pub mod event;
#[cfg(windows)]
mod job;
pub mod recording;
pub mod scenario;
pub mod scripted_model;
pub mod session;

use event::{Command, Event};
use serde_json::Value;

/// What an adapter wants done after it is given a command or a message.
#[derive(Debug, Clone, PartialEq)]
pub enum Output {
    Send(Value),
    Event(Event),
}

/// Translates between one provider's protocol and openform's shared shape.
///
/// An adapter never touches a process, clock or file. The same code therefore
/// runs against a live program and against a recording.
pub trait Adapter {
    fn command(&mut self, command: &Command) -> Result<Vec<Output>, String>;
    fn receive(&mut self, message: &Value) -> Vec<Output>;
}

pub fn adapter(provider: Provider) -> Box<dyn Adapter> {
    match provider {
        Provider::Codex => Box::new(codex::Codex::default()),
        Provider::OpenCode => Box::new(acp::Acp::default()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Codex,
    OpenCode,
}

impl Provider {
    pub fn name(self) -> &'static str {
        match self {
            Provider::Codex => "codex",
            Provider::OpenCode => "opencode",
        }
    }
}
