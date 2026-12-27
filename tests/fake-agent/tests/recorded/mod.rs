//! The fake's messages beside the real programs': the same order, and the same
//! fields in every message about a tool.

use std::collections::BTreeSet;

use openform_fake_agent::script::{Protocol, UserAction};
use serde_json::{Value, json};

use super::client::{Agent, PATIENCE, run_turn};
use super::{custom, folder};

/// What each recording is, and what the fake plays to match it.
const CASES: &[(&str, Protocol, UserAction, Play)] = &[
    (
        "codex-scripted-approve",
        Protocol::Codex,
        UserAction::Allow,
        Play::Asks,
    ),
    (
        "codex-scripted-refuse",
        Protocol::Codex,
        UserAction::Refuse,
        Play::Asks,
    ),
    (
        "codex-scripted-stop_waiting",
        Protocol::Codex,
        UserAction::Stop,
        Play::Asks,
    ),
    (
        "codex-scripted-stop",
        Protocol::Codex,
        UserAction::Stop,
        Play::Talks,
    ),
    (
        "opencode-live-approve",
        Protocol::Acp,
        UserAction::Allow,
        Play::Asks,
    ),
    (
        "opencode-live-refuse",
        Protocol::Acp,
        UserAction::Refuse,
        Play::Asks,
    ),
    (
        "opencode-live-stop_waiting",
        Protocol::Acp,
        UserAction::Stop,
        Play::Asks,
    ),
    (
        "opencode-live-stop",
        Protocol::Acp,
        UserAction::Stop,
        Play::Talks,
    ),
    (
        "opencode-scripted-default_permissions",
        Protocol::Acp,
        UserAction::Wait,
        Play::Unasked,
    ),
];

#[derive(Clone, Copy)]
enum Play {
    Asks,
    Unasked,
    Talks,
}

/// A message's name for the order, or nothing for what the fake leaves out: the
/// text of replies and thoughts, and notices that openform does nothing with.
fn label(message: &Value) -> Option<String> {
    let params = &message["params"];
    let Some(method) = message["method"].as_str() else {
        let result = &message["result"];
        return if let Some(reason) = result["stopReason"].as_str() {
            Some(format!("prompt ends: {reason}"))
        } else if result["turn"].is_object() {
            Some("turn/start answered".into())
        } else {
            (*result == json!({})).then(|| "interrupt answered".into())
        };
    };
    match method {
        "session/update" => {
            let update = &params["update"];
            let kind = update["sessionUpdate"].as_str()?;
            kind.starts_with("tool_call")
                .then(|| format!("{kind} {}", update["status"].as_str().unwrap_or_default()))
        }
        "item/started" | "item/completed" => {
            let item = &params["item"];
            (item["type"] == "commandExecution")
                .then(|| format!("{method} {}", item["status"].as_str().unwrap_or_default()))
        }
        "turn/completed" => Some(format!(
            "{method} {}",
            params["turn"]["status"].as_str().unwrap_or_default()
        )),
        "configWarning"
        | "remoteControl/status/changed"
        | "warning"
        | "deprecationNotice"
        | "thread/started"
        | "thread/status/changed"
        | "thread/tokenUsage/updated"
        | "account/rateLimits/updated"
        | "item/agentMessage/delta" => None,
        other => Some(other.into()),
    }
}

/// The order of messages, with repeats of one kind run together.
fn order(messages: &[Value]) -> Vec<String> {
    let mut order: Vec<String> = messages.iter().filter_map(label).collect();
    order.dedup();
    order
}

fn fields(value: &Value, at: &str, into: &mut BTreeSet<String>) {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                let at = format!("{at}.{key}");
                fields(value, &at, into);
                into.insert(at);
            }
        }
        Value::Array(all) => all.iter().for_each(|v| fields(v, &format!("{at}[]"), into)),
        _ => {}
    }
}

/// The fields of the first message with each name that is about a tool.
fn shapes(messages: &[Value]) -> Vec<(String, BTreeSet<String>)> {
    let mut shapes: Vec<(String, BTreeSet<String>)> = vec![];
    for message in messages {
        let Some(name) = label(message) else { continue };
        let about_a_tool = ["tool_call", "item/", "session/request_permission"]
            .iter()
            .any(|start| name.starts_with(start));
        if about_a_tool && !shapes.iter().any(|(n, _)| *n == name) {
            let mut found = BTreeSet::new();
            fields(&message["params"], "", &mut found);
            shapes.push((name, found));
        }
    }
    shapes
}

/// What the program sent after the prompt.
fn recorded(name: &str) -> Vec<Value> {
    let path = format!(
        "{}/tests/recordings/{name}.jsonl",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = std::fs::read_to_string(path).unwrap();
    let mut prompted = false;
    let mut received = vec![];
    for line in text.lines() {
        let entry: Value = serde_json::from_str(line).unwrap();
        let method = &entry["message"]["method"];
        match entry["kind"].as_str() {
            Some("sent") if method == "turn/start" || method == "session/prompt" => {
                prompted = true;
            }
            Some("received") if prompted => received.push(entry["message"].clone()),
            // What follows a restart is another conversation.
            Some("restarted") => break,
            _ => {}
        }
    }
    received
}

fn played(protocol: Protocol, action: UserAction, play: Play) -> Vec<Value> {
    let dir = folder();
    let target = "echo yes > approved.txt";
    let steps = match play {
        Play::Asks => json!([{ "do": "tool", "id": "run", "kind": "command",
                               "target": target, "ask": true }]),
        Play::Unasked => json!([{ "do": "tool", "id": "run", "kind": "command",
                                  "target": target, "reason": "Runs the requested command" }]),
        Play::Talks => json!([{ "do": "say", "pieces": ["1\n"], "times": 500, "gap_ms": 20 }]),
    };
    let script = custom(dir.path(), steps);
    let mut agent = Agent::launch(protocol, dir.path(), &["--script-file", &script]);
    let session_id = agent.start(dir.path());
    let before = agent.seen.len();
    run_turn(&mut agent, &session_id, "go", action, PATIENCE);
    agent.seen.split_off(before)
}

#[test]
fn the_fake_sends_what_the_real_programs_sent() {
    for &(name, protocol, action, play) in CASES {
        let real = recorded(name);
        let fake = played(protocol, action, play);
        assert_eq!(order(&fake), order(&real), "{name}");
        assert_eq!(shapes(&fake), shapes(&real), "{name}");
        let choices = |messages: &[Value]| {
            messages.iter().find_map(|m| {
                let params = &m["params"];
                if params["options"].is_array() {
                    return Some(params["options"].clone());
                }
                let all = params["availableDecisions"].as_array()?;
                // The words, leaving out what each standing answer would cover.
                Some(all.iter().map(word).collect())
            })
        };
        assert_eq!(choices(&fake), choices(&real), "{name}");
    }
}

fn word(decision: &Value) -> Value {
    match decision.as_object().and_then(|d| d.keys().next()) {
        Some(key) => json!(key),
        None => decision.clone(),
    }
}
