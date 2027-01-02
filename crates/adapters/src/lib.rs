//! Connects openform to AI agent programs: Codex through its app-server, and
//! others through the Agent Client Protocol (ACP).
//!
//! - An [`Adapter`] turns one program's messages into openform's events, and
//!   openform's wishes into its messages. It holds no processes, files or clocks,
//!   so a recording can stand in for a program.
//! - A [`Connection`] starts the program, joins it to its adapter, and keeps the
//!   deadlines. One program holds one session, so that ending a program that
//!   ignores Stop never ends another agent's work.
//!
//! The rules and reasons are in `docs/decisions/0011-agent-connections.md`.

mod acp;
mod attached;
mod claude;
mod codex;
mod connection;
mod gemini;
mod grok;
mod hiding;
pub mod installed;
mod limits;
pub mod local;
mod ordinary;
pub mod other;
mod own;
mod paths;
mod pick;
mod provider;
pub mod registry;
mod rpc;
pub mod setup;
mod turn;
mod usage;

use openform_contracts::kinds::{Body, Problem};
use openform_contracts::stream::PreviewOf;
use openform_contracts::{command::CommandError, event::ProviderKey};
use serde_json::Value as Json;

pub use attached::{Attached, Kind};
pub use connection::{Connection, IN_PROJECT, Judge, Limits, Record, Start, ToJudge};
pub use installed::{Installed, Launch, find};
pub use limits::clean;
pub use paths::{Disk, Files, NoFiles, Now};
pub use provider::{Access, Asks, Provider};
pub use turn::Turn;

/// What an adapter wants done, in this order.
#[derive(Debug, Clone, PartialEq)]
pub enum Output {
    /// To the program, as one line. Whatever comes before it must be saved first.
    Send(Json),
    Event(Body, Option<ProviderKey>),
    /// A piece of text on its way.
    Text {
        of: PreviewOf,
        block: String,
        text: String,
    },
    /// The small model is to look at a question that is held back.
    Judge {
        approval: openform_contracts::id::ApprovalId,
        title: String,
        details: Box<openform_contracts::kinds::ApprovalDetails>,
    },
    /// The session can take prompts. `session` is the program's own name for it.
    Ready {
        session: String,
        resumed: bool,
        model: Option<String>,
    },
    /// Whether the program took the words of the last `add`.
    Added(bool),
    /// The program cannot be used. It is ended.
    Unusable(Problem),
    /// The program did something it had to ask for. It is ended before anything
    /// else happens, and not started again.
    EndProgram(Problem),
    /// The program went on after it said that it had stopped.
    StillBusy,
}

/// How a session starts.
#[derive(Debug, Clone, PartialEq)]
pub struct Open {
    /// The folder the agent works in.
    pub folder: String,
    pub model: Option<String>,
    pub access: Access,
    /// The program's own name of an earlier session to go on with.
    pub resume: Option<String>,
    /// openform's own program, which the agent runs as its tool server, when it
    /// has one. See `openform-tools`.
    pub tools: Option<String>,
    /// Where that server puts the questions that openform's window answers.
    pub asks: Option<AsksAt>,
    /// The file that says which of the user's own skills are on in this project. The
    /// tool server reads it each time.
    pub skills: Option<String>,
    /// openform may pick the model for each request, because the user named none
    /// for this chat (0047).
    pub pick_models: bool,
    /// The models that the user switched off. With it the program is asked for its
    /// list, and none of these is used. None only in tests of other things.
    pub models_off: Option<Vec<String>>,
    /// The file in which that server notes the name of each tool that is called, for
    /// a program whose names for them openform does not know.
    pub called: Option<String>,
    /// The user's setting is "Manual", so openform answers no question
    /// of the agent's by itself. Record 0055.
    pub every_change: bool,
    /// A chat that the person talks with, whose agent only sends others to do the
    /// work. Not set for an agent of a crew, which does its task itself.
    pub chats: bool,
}

/// Where a session's tool server asks, and the key that only it is told.
#[derive(Clone, PartialEq)]
pub struct AsksAt {
    pub folder: String,
    pub key: String,
}

impl std::fmt::Debug for AsksAt {
    /// Without the key, so that no log holds it.
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.debug_struct("AsksAt")
            .field("folder", &self.folder)
            .finish_non_exhaustive()
    }
}

impl Open {
    /// openform's program and the arguments that make it the tool server.
    pub(crate) fn server(&self) -> Option<(&str, Vec<String>)> {
        let program = self.tools.as_deref()?;
        let mut args = vec![TOOLS_FLAG.to_owned(), tools_folder(&self.folder)];
        for (flag, file) in [(SKILLS_FLAG, &self.skills), (CALLED_FLAG, &self.called)] {
            if let Some(file) = file {
                args.extend([flag.to_owned(), tools_folder(file)]);
            }
        }
        Some((program, args))
    }
}

/// The name of openform's tool server, and the argument that starts it. They are
/// those of `openform-tools`, which a test holds to these.
pub const TOOLS_SERVER: &str = "openform_app";
pub const TOOLS_FLAG: &str = "--tools";
/// The variable that tells the server where to put its questions. Not an
/// argument, which others on the computer can read.
pub const TOOLS_ASKS: &str = "OPENFORM_ASKS";
pub const TOOLS_ASKS_KEY: &str = "OPENFORM_ASKS_KEY";
pub const CALLED_FLAG: &str = "--called";
/// The argument before the file that lists the user's own skills that are on.
pub const SKILLS_FLAG: &str = "--skills";
/// The folder as the server is given it. A program may read the text of an argument:
/// Claude Code puts the value of a variable in the place of `${NAME}`, and a
/// folder can have any name. Letters that stand for bytes have none of that.
pub fn tools_folder(folder: &str) -> String {
    folder.bytes().map(|byte| format!("{byte:02x}")).collect()
}

/// The tools that it has. All only read but "brief", "save_shape", "design" and "move", which can be undone.
pub const TOOLS: [&str; 18] = [
    "skill",
    "known_parts",
    "overview",
    "check",
    "weight",
    "costs",
    "wiring",
    "fit",
    "verify",
    "shape",
    "save_shape",
    "brief",
    "design",
    "move",
    "look",
    "run",
    "build",
    "show",
];

/// Translates between one kind of program and openform. It never touches a
/// process, a clock or a file.
pub trait Adapter: Send {
    /// The first message, before anything else.
    fn connect(&mut self) -> Vec<Output>;
    /// Says no when a prompt cannot be sent now, before anything is recorded.
    fn can_prompt(&self) -> Result<(), CommandError>;
    /// The files that the next words name, before [`Adapter::prompt`] or [`Adapter::add`].
    /// The words name them too, so one that takes none need not do anything.
    fn attach(&mut self, _files: Vec<Attached>) {}
    fn prompt(&mut self, text: &str) -> Vec<Output>;
    /// Whether it takes more words while a turn runs.
    fn can_add(&self) -> bool {
        false
    }
    /// Hands it those words. What became of them is told by `Output::Added`.
    fn add(&mut self, _text: &str) -> Vec<Output> {
        vec![]
    }
    /// Stops the turn. Every open question is withdrawn first, so that nothing
    /// can be allowed after it.
    fn stop(&mut self) -> Vec<Output>;
    /// What to say before openform ends the program of an open session.
    fn leave(&mut self) -> Vec<Output> {
        vec![]
    }
    /// Looks in a line only for that answer. Nothing else of it is acted on,
    /// because a program that is being ended must not start over.
    fn hear(&mut self, _line: &[u8]) {}
    /// Whether the answer to that is still to come.
    fn leaving(&self) -> bool {
        false
    }
    /// Takes one line that the program wrote.
    fn receive(&mut self, line: &[u8]) -> Vec<Output>;
    /// The turn's bookkeeping, which works the same for every program.
    fn turn(&mut self) -> &mut Turn;
}
