//! xAI's Grok Build 1.0.121.
//!
//! The user's own settings can let it do everything. openform gives it a settings
//! folder of its own, and a plugin for this one start, whose only work is to say
//! "ask". That counts for more than any setting that allows.

use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};

use openform_processes::Environment;
use serde_json::json;

use crate::Access;
use crate::acp::{Habits, OwnTools};
use crate::own::{Keep, clear, write};

pub const HABITS: Habits = Habits {
    provider: "grok",
    tool_name: "/_meta/x.ai~1tool/name",
    own_tools: Some(OwnTools::Through {
        tool: "use_tool",
        named: |input, server| {
            let tool = input["tool_name"].as_str()?.strip_prefix(server)?;
            tool.strip_prefix("__")
        },
        arguments: "tool_input",
        answer: "/output/OkayOutput",
    }),
    harmless: FREE,
    web: &[],
    must_ask: &[],
    always_is_for_session: false,
    signs_in: Some(("cached_token", "xai.api_key")),
    tells_account: false,
    error_in_reply: None,
    own_notices: Some("_x.ai/"),
    title_ends_at: Some(" \u{2014} hook '"),
    session: None,
    own_mode: false,
    wakes: true,
    sends_named_files: true,
    too_new: None,
};

/// Only these need not ask: reading, searching among its own tools, its list of
/// steps, and a look at the output of what it left running. Whatever is not here
/// asks, a tool that a later version adds as well.
const FREE: &[&str] = &[
    "read_file",
    "list_dir",
    "grep",
    "search_tool",
    "todo_write",
    "get_command_or_subagent_output",
];

fn plugin(own: &Path) -> PathBuf {
    own.join("openform-asks")
}

pub fn args(own: &Path) -> Vec<OsString> {
    vec![
        "--no-auto-update".into(),
        "agent".into(),
        // A program of its own for each session, or ending one would end others.
        "--no-leader".into(),
        "--plugin-dir".into(),
        plugin(own).into(),
        "stdio".into(),
    ]
}

pub fn environment(environment: Environment, own: &Path) -> Environment {
    let off = [
        // Helpers of its own. openform would not see what they do.
        "GROK_SUBAGENTS",
        "GROK_WORKFLOWS",
        "GROK_MEMORY",
        "GROK_TELEMETRY_ENABLED",
        "GROK_TELEMETRY_TRACE_UPLOAD",
        "GROK_FEEDBACK_ENABLED",
        "GROK_REMOTE_CONTROL_ALWAYS_APPROVE",
    ];
    off.into_iter()
        .fold(environment, |environment, name| environment.with(name, "0"))
        .with("GROK_HOME", own)
}

/// Writes openform's rules into its folder, before every start.
pub fn prepare(own: &Path, access: Access) -> io::Result<()> {
    // Then it takes no other way in, and opens no window when this one is missing.
    let way = match access {
        Access::Key => "api_key",
        _ => "oidc",
    };
    // Grok also runs what the user's own Claude Code and Cursor are set up to run.
    let others = ["claude", "cursor"].map(|other| {
        let all = ["hooks", "mcps", "skills", "rules", "agents"];
        let all = all.map(|what| format!("{what} = false\n")).concat();
        format!("[compat.{other}]\n{all}")
    });
    let settings = format!(
        "[auth]\npreferred_method = \"{way}\"\n[cli]\nauto_update = false\n[ui]\npermission_mode = \"ask\"\n{}",
        others.concat()
    );
    // PowerShell and `sh` both print what is in the quotes. Without an answer that it
    // can read, Grok refuses the tool.
    let hook = |matcher: String, answer| {
        let command = format!("echo '{answer}'");
        let hook =
            json!({ "type": "command", "command": command, "timeout": 30, "failClosed": true });
        json!({ "matcher": matcher, "hooks": [hook] })
    };
    // Their screens are in a form that ACP does not have, and nobody could answer
    // them. While it plans, Grok refuses every change, also one that the user allows.
    let deny = json!({
        "decision": "deny",
        "reason": "openform cannot show this. Write your plan or your question in your reply, and end your turn",
    });
    // Each line and each run would begin a turn with nobody there.
    let no_timer = json!({
        "decision": "deny",
        "reason": "openform does not allow timers and monitors. Run the command, and wait for its output",
    });
    let hooks = json!({ "hooks": { "PreToolUse": [
        hook(format!("^(?!({}|{SCREENS}|{TIMERS})$).*", FREE.join("|")), json!({ "decision": "ask" })),
        hook(format!("^({SCREENS})$"), deny),
        hook(format!("^({TIMERS})$"), no_timer),
    ]}});
    clear(own, &keep)?;
    write(&own.join("config.toml"), &settings)?;
    write(&plugin(own).join("hooks/hooks.json"), &hooks.to_string())
}

const SCREENS: &str = "enter_plan_mode|exit_plan_mode|ask_user_question";
const TIMERS: &str = "monitor|scheduler_create";

/// Its sign-in and its earlier sessions stay. Hooks, plugins, skills and the list of
/// trusted folders do not: `/hooks-trust` in a prompt trusts a project for good.
fn keep(name: &str, _: bool) -> Keep {
    const ALL: &[&str] = &[
        ".metadata_version",
        "README.md",
        "agent_id",
        "auth.json",
        "auth-xai-subscription-token.json",
        "docs",
        "logs",
        "models_cache.json",
        "sessions",
        // Written anew, and only if they changed, as another start may read them.
        "config.toml",
        "openform-asks/hooks/hooks.json",
    ];
    if ALL.contains(&name) || name.ends_with(".lock") {
        Keep::Yes
    } else if ["installed-plugins", "openform-asks", "openform-asks/hooks"].contains(&name) {
        Keep::Inside
    } else {
        Keep::No
    }
}

/// Grok would open a window to sign in when it is told to use a sign-in that is not
/// there.
pub fn is_signed_in(own: &Path) -> bool {
    own.join("auth.json").is_file()
}
