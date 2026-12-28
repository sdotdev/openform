//! Anthropic's Claude Code, by way of the ACP project's adapter for it,
//! `@agentclientprotocol/claude-agent-acp` 0.120.1.
//!
//! The adapter runs the user's own Claude Code, with whatever sign-in or key it
//! has. openform offers no sign-in for it and never sees one.
//!
//! Without rules it acts without asking, even with no settings at all. openform
//! sends its own with each session, and leaves out the user's and the project's:
//! both can allow everything, and run hooks and tool servers of their own.

use openform_processes::Environment;
use serde_json::{Value as Json, json};

use crate::acp::Habits;

pub const HABITS: Habits = Habits {
    provider: "claude",
    tool_name: "/_meta/claudeCode/toolName",
    harmless: &[],
    own_tools: Some("mcp__openform__"),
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
            "allow": crate::TOOLS.map(|tool| format!("mcp__openform__{tool}")),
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

pub fn environment(environment: Environment) -> Environment {
    environment
        .with("CLAUDE_AGENT_ACP_PROTOCOL", "v1")
        // Commands that go on after the turn. openform could not say when they end.
        .with("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1")
        .with("CLAUDE_CODE_DISABLE_CRON", "1")
        // The tool servers of the user's account.
        .with("ENABLE_CLAUDEAI_MCP_SERVERS", "false")
        // Usage reports, and changing itself in the middle of a session.
        .with("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
}
