//! Anthropic's Claude Code, by way of the ACP project's adapter for it,
//! `@agentclientprotocol/claude-agent-acp` 0.120.1.
//!
//! The adapter runs the user's own Claude Code, with whatever sign-in or key it
//! has. openform offers no sign-in for it and never sees one.
//!
//! Without rules it acts without asking, even with no settings at all. openform
//! sends its own with each session, and leaves out the user's and the project's:
//! both can allow everything, and run hooks and tool servers of their own.

use std::io;
use std::path::Path;

use openform_processes::Environment;
use serde_json::{Value as Json, json};

use crate::acp::Habits;

pub const HABITS: Habits = Habits {
    provider: "claude",
    tool_name: "/_meta/claudeCode/toolName",
    harmless: &[],
    own_tools: Some("mcp__openform_app__"),
    must_ask: &[],
    web: &[],
    // It offers this only for reading outside the folder, and some of its kinds are
    // kept for good.
    always_is_for_session: false,
    signs_in: None,
    error_in_reply: None,
    own_notices: Some("_auth/"),
    title_ends_at: None,
    session: Some(session),
    wakes: false,
    sends_named_files: false,
    too_new: None,
};

/// Its list of steps, which the adapter passes on as a plan.
const STEPS: &[&str] = &[
    "TodoWrite",
    "TaskCreate",
    "TaskUpdate",
    "TaskList",
    "TaskGet",
];
/// Inside the session's folder these need not ask. Outside it they do.
const READS: &[&str] = &["Read", "Glob", "Grep"];
const ACTS: &[&str] = &[
    "Bash",
    "PowerShell",
    "Edit",
    "Write",
    "NotebookEdit",
    "WebFetch",
    "WebSearch",
];

fn session() -> Json {
    // Only these exist for the model, so there are no helpers, timers or skills,
    // nor anything that a later version adds.
    let tools = [STEPS, READS, ACTS].concat();
    // A rule to ask counts for more than any way of working that does not.
    // No rule to ask for "mcp__*": it would win over the one that allows openform's
    // own tools, which only read. Every other tool server still asks by default, and
    // none is loaded but those that openform names (`strictMcpConfig`).
    let ask = [ACTS, &["Skill", "Agent", "Monitor"]].concat();
    let settings = json!({
        "disableAutoMode": "disable",
        // The adapter would shorten the conversation by itself when the user is away.
        "idleCompaction": false,
        "permissions": {
            "defaultMode": "default",
            "disableBypassPermissionsMode": "disable",
            "ask": ask,
            "allow": crate::TOOLS.map(|tool| format!("mcp__{}__{tool}", crate::TOOLS_SERVER)),
        },
    });
    json!({ "claudeCode": { "options": {
        "settingSources": [],
        "settings": settings,
        "allowDangerouslySkipPermissions": false,
        "strictMcpConfig": true,
        "tools": tools,
    }}})
}

pub fn environment(environment: Environment, own: &Path) -> Environment {
    // Its own way needs a sandbox on Linux, and where that cannot be started, each
    // command fails.
    let (name, value) = if cfg!(target_os = "linux") {
        ("CLAUDE_ENV_FILE", own.join(COMMANDS).into_os_string())
    } else {
        ("CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "1".into())
    };
    environment
        .with("CLAUDE_AGENT_ACP_PROTOCOL", "v1")
        // Commands that go on after the turn. openform could not say when they end.
        .with("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1")
        .with("CLAUDE_CODE_DISABLE_CRON", "1")
        // A file that a text names with "@" would go to the model with nobody asked. So
        // the name goes as it is, and Claude Code reads the file with its tool.
        .with("CLAUDE_CODE_DISABLE_ATTACHMENTS", "1")
        // The tool servers of the user's account.
        .with("ENABLE_CLAUDEAI_MCP_SERVERS", "false")
        // Usage reports, and changing itself in the middle of a session.
        .with("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
        // The commands that it runs do not get the user's key.
        .with(name, value)
}

/// Before each command, where the program's own way is not used.
const WITHOUT_KEY: &str = "unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN\n";
const COMMANDS: &str = "commands.sh";

pub fn prepare(own: &Path) -> io::Result<()> {
    if cfg!(target_os = "linux") {
        // A session that runs now may read it at any moment, and must never find it
        // empty. This puts it there whole, and leaves the same one alone.
        crate::own::write(&own.join(COMMANDS), WITHOUT_KEY)?;
    }
    Ok(())
}
