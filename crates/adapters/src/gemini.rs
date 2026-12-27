//! Google's Antigravity 1.6.2, for Gemini.
//!
//! It takes its rules from a settings folder. The user's own can let it do
//! everything, and neither the command line nor ACP changes that. So openform gives
//! it another folder, which holds only openform's rules and its own sign-in.

use std::path::{Path, PathBuf};
use std::{fs, io};

use serde_json::json;

use crate::acp::Habits;
use crate::provider::{Access, write};

pub const HABITS: Habits = Habits {
    provider: "gemini",
    tool_name: "/name",
    // Its list of steps, and a look at what it left running.
    harmless: &["update_steps", "manage_task"],
    always_is_for_session: false,
    signs_in: None,
    own_notices: None,
    title_ends_at: None,
    session: None,
};

/// Helpers of its own and timers. openform would not see what they do.
const HELPERS: &str =
    "^(invoke_subagent|define_subagent|manage_subagents|swarm|schedule|send_message|run_workflow)$";

pub fn args(own: &Path) -> [std::ffi::OsString; 4] {
    [
        "acp".into(),
        "--gemini-dir".into(),
        own.into(),
        "--disable-telemetry".into(),
    ]
}

/// Writes openform's rules into its folder, before every start.
pub fn prepare(own: &Path, access: Access) -> io::Result<()> {
    let all = [
        "command",
        "write_file",
        "read_url",
        "execute_url",
        "download_url",
        "mcp",
    ];
    let settings = json!({
        "toolPermission": "request-review",
        "agentMode": "",
        "allowNonWorkspaceAccess": false,
        "permissions": { "ask": all.map(|action| format!("{action}(*)")) },
        // The key itself comes with the environment.
        "modelProvider": if access == Access::Key { "gemini" } else { "" },
    });
    // These two ask for nothing by themselves: the helpers, and a search that sends
    // its words to Google.
    let refuse = json!({ "decision": "deny", "reason": "openform does not let an agent start helpers of its own" });
    let hooks = json!({ "openform": { "PreToolUse": [
        { "matcher": HELPERS, "hooks": [{ "command": says(&refuse) }] },
        { "matcher": "^search_web$", "hooks": [{ "command": says(&json!({ "decision": "ask" })) }] },
    ]}});
    write(
        &own.join("antigravity-cli/settings.json"),
        &settings.to_string(),
    )?;
    write(&own.join("config/hooks.json"), &hooks.to_string())?;
    write(&own.join("config/mcp_config.json"), "{}")
}

/// A command that prints this. It runs in `sh`, or in `cmd.exe` on Windows, which
/// keeps the quotes.
fn says(answer: &serde_json::Value) -> String {
    if cfg!(windows) {
        format!("echo {answer}")
    } else {
        format!("echo '{answer}'")
    }
}

/// Whatever in this folder it would run at once. No setting stops it.
pub fn runs(folder: &Path) -> Option<PathBuf> {
    let places = [".agents", ".agent", "_agents", "_agent"];
    let files = ["hooks.json", "mcp_config.json", "plugins.json", "plugins"];
    places
        .iter()
        .flat_map(|place| files.map(|file| folder.join(place).join(file)))
        .find(|path| fs::symlink_metadata(path).is_ok())
}
