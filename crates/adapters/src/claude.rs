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

use crate::acp::{Habits, OwnTools};

pub const HABITS: Habits = Habits {
    provider: "claude",
    tool_name: "/_meta/claudeCode/toolName",
    harmless: &[],
    own_tools: Some(OwnTools::Before("mcp__openform_app__")),
    must_ask: &[],
    web: &[],
    // It offers this only for reading outside the folder, and some of its kinds are
    // kept for good.
    always_is_for_session: false,
    signs_in: None,
    tells_account: true,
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

/// The oldest one that can be told openform's rules, by its adapter's word.
const OLDEST: [u64; 3] = [2, 1, 327];
/// The first main version that the rules were not tried with. They may do nothing
/// there.
const TOO_NEW: u64 = 3;

/// Why the user's own Claude Code cannot be used, and what helps.
/// `says` is what `program` said when it was asked for its version.
pub(crate) fn refuses(says: &str, program: &Path) -> Option<(String, &'static str)> {
    // Volta and mise put a link named `claude` to a program of their own, which goes by
    // the name that it is called with. openform follows links, so it would call it by
    // another. Anthropic's own installer names the file after its version.
    let name = program.file_name().unwrap_or_default().to_string_lossy();
    let is_claude = ["claude", "claude.exe", "cli.js"].contains(&&*name.to_lowercase());
    if !is_claude && !says.contains("Claude Code") {
        return Some((
            format!(
                "because another program, {name}, starts the Claude Code on this computer, and openform has to start it itself"
            ),
            "Install Claude Code directly from Anthropic, then try again.",
        ));
    }
    let version = says.split_whitespace().next();
    let numbers = version.and_then(|version| {
        let plain = version.split(['-', '+']).next()?;
        let numbers: Result<Vec<u64>, _> = plain.split('.').map(str::parse).collect();
        <[u64; 3]>::try_from(numbers.ok()?).ok()
    });
    let Some(numbers) = numbers else {
        return Some((
            "because it did not say which version it is, so openform does not know whether its rules for asking you hold there".into(),
            "Open Claude Code once yourself and see that it works, then try again.",
        ));
    };
    let version = version.unwrap_or_default();
    if numbers < OLDEST {
        let [a, b, c] = OLDEST;
        return Some((
            format!("because it is version {version}, and openform needs {a}.{b}.{c} or newer"),
            "Run `claude update` in a terminal, then try again.",
        ));
    }
    (numbers[0] >= TOO_NEW).then(|| {
        (
            format!("because it is version {version}, and openform does not yet know that its rules for asking you hold there"),
            "Update openform, or use another agent program for now.",
        )
    })
}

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_claude_code_that_the_rules_were_tried_with_is_used() {
        let refused = |says: &str| refuses(says, Path::new("/x/claude")).is_some();
        for good in ["2.1.327", "2.1.355", "2.2.0", "2.1.400-beta.1"] {
            assert!(!refused(good), "{good}");
        }
        let old = ["2.1.326", "2.0.999", "1.9.9"];
        let unclear = ["", "2", "2.1", "2.x.400", "openform", "2.1.355.1"];
        for bad in old.iter().chain(&unclear).chain(&["3.0.0", "3.0.0-beta"]) {
            assert!(refused(bad), "{bad}");
        }
    }

    #[test]
    fn a_program_that_only_starts_claude_code_is_named() {
        for (name, says) in [
            ("volta-shim", ""),
            // Its own version could pass for a good one.
            ("volta-shim", "2.2.0"),
            ("mise", "2026.12.0 linux-x64"),
        ] {
            let (why, next) = refuses(says, &Path::new("/x").join(name)).unwrap();
            assert!(why.contains(name) && next.contains("directly"), "{why}");
        }
        // Where Anthropic's own installer puts it.
        let own = Path::new("/x/versions/2.1.355");
        assert_eq!(refuses("2.1.355 (Claude Code)", own), None);
        let old = refuses("2.1.326 (Claude Code)", own).unwrap().0;
        assert!(old.contains("2.1.326"), "{old}");
    }
}
