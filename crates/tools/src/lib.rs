//! openform's own tools for AI agents, and the skills that say how to use them.
//!
//! It is a tool server in the Model Context Protocol (MCP), which every agent
//! program that openform drives can start. The program runs openform with
//! [`FLAG`] and the project's folder, and talks to it over its input and output.
//!
//! It only reads, and only that one project (decision 0035). It opens no port,
//! starts no program and writes no file. A record changes as before: by the
//! agent's own file tools, which ask the user, or by the user's own press.

mod answers;
mod rpc;

pub use answers::{SKILLS, TOOLS};
pub use rpc::{decoded, run, serve};

/// The argument that makes openform run as the tool server.
pub const FLAG: &str = "--tools";

/// The name under which every program gets the server. The programs put it before
/// each tool's name.
pub const SERVER: &str = "openform_app";
