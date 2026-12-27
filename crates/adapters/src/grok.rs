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

use crate::acp::Habits;
use crate::provider::write;

pub const HABITS: Habits = Habits {
    provider: "grok",
    tool_name: "/_meta/x.ai~1tool/name",
    harmless: FREE,
    always_is_for_session: false,
    signs_in: Some(("cached_token", "xai.api_key")),
    own_notices: Some("_x.ai/"),
    title_ends_at: Some(" \u{2014} hook '"),
    session: None,
};

/// Only these need not ask: reading, searching among its own tools, its list of
/// steps, its planning, and a look at what it left running. Whatever is not here
/// asks, a tool that a later version adds as well.
const FREE: &[&str] = &[
    "read_file",
    "list_dir",
    "grep",
    "search_tool",
    "todo_write",
    "enter_plan_mode",
    "exit_plan_mode",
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
pub fn prepare(own: &Path) -> io::Result<()> {
    // Grok also runs what the user's own Claude Code and Cursor are set up to run.
    let others = ["claude", "cursor"].map(|other| {
        let all = ["hooks", "mcps", "skills", "rules", "agents"];
        let all = all.map(|what| format!("{what} = false\n")).concat();
        format!("[compat.{other}]\n{all}")
    });
    let settings = format!(
        "[cli]\nauto_update = false\n[ui]\npermission_mode = \"ask\"\n{}",
        others.concat()
    );
    // PowerShell and `sh` both print what is in the quotes. Without an answer that it
    // can read, Grok refuses the tool.
    let ask = json!({ "type": "command", "command": "echo '{\"decision\":\"ask\"}'", "timeout": 30, "failClosed": true });
    let matcher = format!("^(?!({})$).*", FREE.join("|"));
    let hooks = json!({ "hooks": { "PreToolUse": [{ "matcher": matcher, "hooks": [ask] }] } });
    write(&own.join("config.toml"), &settings)?;
    write(&plugin(own).join("hooks/hooks.json"), &hooks.to_string())
}
