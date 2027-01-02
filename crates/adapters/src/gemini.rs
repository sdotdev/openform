//! Google's Antigravity 1.6.2, for Gemini.
//!
//! It takes its rules from a settings folder. The user's own can let it do
//! everything, and neither the command line nor ACP changes that. So openform gives
//! it another folder, which holds only openform's rules and its own sign-in.

use std::path::{Path, PathBuf};
use std::{fs, io};

use serde_json::json;

use crate::Access;
use crate::acp::{Habits, OwnTools};
use crate::own::{Keep, clear, write};

pub const HABITS: Habits = Habits {
    provider: "gemini",
    tool_name: "/name",
    own_tools: Some(OwnTools::Through {
        tool: "call_mcp_tool",
        named: |input, server| {
            let given = input["ServerName"].as_str()?;
            input["ToolName"].as_str().filter(|_| given == server)
        },
        arguments: "Arguments",
        answer: "",
    }),
    // Its list of steps.
    harmless: &["update_steps"],
    // It calls the kind of its search "search", as a look through files is called.
    web: &["search_web"],
    must_ask: MUST_ASK,
    always_is_for_session: false,
    signs_in: None,
    tells_account: false,
    error_in_reply: Some("⚠ agent executor error:"),
    own_notices: None,
    title_ends_at: None,
    session: None,
    own_mode: false,
    wakes: false,
    sends_named_files: false,
    too_new: None,
};

/// Helpers of its own and timers. openform would not see what they do.
const HELPERS: &str =
    "invoke_subagent|define_subagent|manage_subagents|swarm|schedule|send_message|run_workflow";
/// These ask for nothing by themselves: a search that sends its words to Google, and
/// a tool that types into a running command or ends it.
const ASK: &str = "search_web|manage_task";
/// Antigravity lets a tool through when the hook that stops it fails. Then its use
/// ends the agent.
const MUST_ASK: &[&str] = &[
    "invoke_subagent",
    "define_subagent",
    "manage_subagents",
    "swarm",
    "schedule",
    "send_message",
    "run_workflow",
    "search_web",
    "manage_task",
];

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
    let deny = |reason: &str| json!({ "decision": "deny", "reason": reason });
    let hook = |tools: &str, answer| {
        let hooks = [json!({ "command": says(answer) })];
        json!({ "matcher": format!("^({tools})$"), "hooks": hooks })
    };
    let hooks = json!({ "openform": { "PreToolUse": [
        hook(HELPERS, &deny("openform does not let an agent start helpers of its own")),
        // Its question would come in a form that ACP does not have, and nobody
        // could answer it.
        hook("ask_question", &deny("openform cannot show this. Ask the user in your reply, and end your turn")),
        hook(ASK, &json!({ "decision": "ask" })),
    ]}});
    clear(own, &keep)?;
    write(
        &own.join("antigravity-cli/settings.json"),
        &settings.to_string(),
    )?;
    write(&own.join("config/hooks.json"), &hooks.to_string())?;
    write(&own.join("config/mcp_config.json"), "{}")
}

/// Its sign-in and its earlier sessions stay. Its own skills it checks by itself.
fn keep(name: &str, is_folder: bool) -> Keep {
    const FOLDERS: &[&str] = &[
        "annotations",
        "brain",
        "builtin",
        "cache",
        "conversations",
        "crashes",
        "implicit",
        "log",
        "media_cas",
    ];
    match name.strip_prefix("antigravity-cli/") {
        Some(name) if is_folder && FOLDERS.contains(&name) => Keep::Yes,
        Some(_) if is_folder => Keep::No,
        // Whatever it takes orders from ends in this. The name of its sign-in is not
        // written down anywhere, and depends on the system.
        Some(name) if name.ends_with(".json") && !name.contains("oauth") => Keep::No,
        Some(_) => Keep::Yes,
        None if ["antigravity-cli", "config"].contains(&name) => Keep::Inside,
        None => Keep::No,
    }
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
