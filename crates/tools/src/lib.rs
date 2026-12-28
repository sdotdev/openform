//! openform's own tools for AI agents, and the skills that say how to use them.
//!
//! It is a tool server in the Model Context Protocol (MCP), which every agent
//! program that openform drives can start. The program runs openform with
//! [`FLAG`] and the project's folder, and talks to it over its input and output.
//!
//! It changes nothing, and reads only that one project (decision 0035). It opens
//! no port and starts no program. The one file that it writes is a question for
//! openform's window, in openform's own folder ([`openform_core::asks`]). A
//! record changes as before: by the agent's own file tools, which ask the user,
//! or by the user's own press.

mod answers;
mod rpc;

pub use answers::{SKILLS, TOOLS};
pub use rpc::{Project, decoded, run, serve};

/// The argument that makes openform run as the tool server.
pub const FLAG: &str = "--tools";

/// The variable with the folder where questions for the window are put.
pub const ASKS: &str = "OPENFORM_ASKS";
/// The variable with the key that they are sealed with.
pub const ASKS_KEY: &str = "OPENFORM_ASKS_KEY";

/// The name under which every program gets the server. The programs put it before
/// each tool's name.
pub const SERVER: &str = "openform_app";
