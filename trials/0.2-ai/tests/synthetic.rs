//! SYNTHETIC: every message here was written by hand, not recorded.
//! These cover cases we could not make the real programs produce on demand.

use openform_ai_trial::event::*;
use openform_ai_trial::recording::Cleaner;
use openform_ai_trial::{Adapter, Output, Provider, adapter};
use serde_json::{Value, json};

fn events(out: &[Output]) -> Vec<&Event> {
    out.iter().filter_map(|o| if let Output::Event(e) = o { Some(e) } else { None }).collect()
}

fn sent(out: &[Output]) -> Vec<&Value> {
    out.iter().filter_map(|o| if let Output::Send(v) = o { Some(v) } else { None }).collect()
}

fn prompt() -> Command {
    Command::Prompt { text: "hi".into() }
}

fn acp_in_turn() -> Box<dyn Adapter> {
    let mut a = adapter(Provider::OpenCode);
    a.command(&Command::Start { cwd: "/w".into(), model: None }).unwrap();
    a.receive(&json!({ "jsonrpc": "2.0", "id": 1, "result": { "sessionId": "s" } }));
    a.command(&prompt()).unwrap();
    a
}

fn permission(id: u64, options: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission", "params": {
        "sessionId": "s", "toolCall": { "toolCallId": "t", "title": "rm x", "kind": "execute" }, "options": options }})
}

fn codex_in_turn(turn_known: bool) -> Box<dyn Adapter> {
    let mut c = adapter(Provider::Codex);
    // The smallest thread reply is large, so resume is recorded elsewhere and a real one is reused.
    let text = include_str!("../recordings/codex-scripted-reply.jsonl");
    for line in text.lines().skip(1) {
        let v: Value = serde_json::from_str(line).unwrap();
        match v["kind"].as_str().unwrap() {
            "command" if v["command"]["do"] == "prompt" => break,
            "command" => drop(c.command(&serde_json::from_value(v["command"].clone()).unwrap()).unwrap()),
            "received" => drop(c.receive(&v["message"])),
            _ => {}
        }
    }
    c.command(&prompt()).unwrap();
    if turn_known {
        c.receive(&turn("turn/started", "inProgress", Value::Null));
    }
    c
}

fn turn(method: &str, status: &str, error: Value) -> Value {
    json!({ "method": method, "params": { "threadId": "t",
        "turn": { "id": "turn-1", "items": [], "status": status, "error": error } } })
}

#[test]
fn acp_refusal_uses_reject_once_before_a_standing_rule() {
    let mut a = acp_in_turn();
    let options = json!([
        { "optionId": "never", "name": "Never", "kind": "reject_always" },
        { "optionId": "no", "name": "No", "kind": "reject_once" },
        { "optionId": "yes", "name": "Yes", "kind": "allow_once" },
    ]);
    a.receive(&permission(9, options));
    let out = a.command(&Command::Answer { request: "9".into(), decision: Decision::Refuse }).unwrap();
    assert_eq!(sent(&out)[0]["result"]["outcome"]["optionId"], "no");
}

#[test]
fn acp_refusal_never_becomes_a_standing_rule() {
    let mut a = acp_in_turn();
    let options = json!([
        { "optionId": "never", "name": "Never", "kind": "reject_always" },
        { "optionId": "yes", "name": "Yes", "kind": "allow_once" },
    ]);
    let out = a.receive(&permission(9, options));
    let Event::ApprovalRequested { choices, .. } = events(&out).last().unwrap() else { panic!() };
    assert_eq!(choices, &[Decision::Allow, Decision::Refuse]);
    let out = a.command(&Command::Answer { request: "9".into(), decision: Decision::Refuse }).unwrap();
    assert_eq!(sent(&out)[0]["result"], json!({ "outcome": { "outcome": "cancelled" } }));
    assert!(matches!(events(&out)[0], Event::ApprovalClosed { outcome: ApprovalOutcome::Refused, .. }));
}

#[test]
fn acp_will_not_send_an_allowance_the_agent_did_not_offer() {
    let mut a = acp_in_turn();
    a.receive(&permission(9, json!([{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }])));
    let always = Command::Answer { request: "9".into(), decision: Decision::AllowForSession };
    assert!(a.command(&always).is_err());
    // The request is still open afterwards, so stopping closes it.
    let out = a.command(&Command::Stop).unwrap();
    assert_eq!(sent(&out)[1]["result"]["outcome"]["outcome"], "cancelled");
}

#[test]
fn acp_request_that_arrives_after_stop_is_cancelled_not_shown() {
    let mut a = acp_in_turn();
    a.command(&Command::Stop).unwrap();
    let out = a.receive(&permission(9, json!([{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }])));
    assert_eq!(sent(&out)[0]["result"]["outcome"]["outcome"], "cancelled");
    assert!(events(&out).is_empty());
}

#[test]
fn an_unreadable_acp_approval_is_never_allowed() {
    let mut a = acp_in_turn();
    let bad =
        json!({ "jsonrpc": "2.0", "id": 9, "method": "session/request_permission", "params": { "oops": 1 } });
    let out = a.receive(&bad);
    assert_eq!(sent(&out)[0]["result"]["outcome"]["outcome"], "cancelled");
    assert!(
        matches!(events(&out)[0], Event::Problem { problem, .. } if problem.kind == ProblemKind::Protocol)
    );
}

#[test]
fn unknown_requests_get_an_error_from_both() {
    for provider in [Provider::Codex, Provider::OpenCode] {
        let out = adapter(provider).receive(&json!({ "id": 5, "method": "made/up", "params": {} }));
        assert_eq!(sent(&out)[0]["error"]["code"], -32601);
        assert_eq!(events(&out), [&Event::Unknown { method: "made/up".into() }]);
    }
}

#[test]
fn acp_failed_prompt_ends_the_turn() {
    let mut a = acp_in_turn();
    let out =
        a.receive(&json!({ "jsonrpc": "2.0", "id": 2, "error": { "code": -32000, "message": "Sign in" } }));
    let Event::TurnEnded { outcome, problem: Some(p) } = events(&out)[0] else { panic!("{out:?}") };
    assert_eq!((*outcome, p.kind), (TurnOutcome::Failed, ProblemKind::SignInNeeded));
    assert!(a.command(&prompt()).is_ok(), "a new turn can start");
}

#[test]
fn codex_stop_waits_until_the_turn_has_an_id() {
    let mut c = codex_in_turn(false);
    assert!(sent(&c.command(&Command::Stop).unwrap()).is_empty());
    let out = c.receive(&turn("turn/started", "inProgress", Value::Null));
    assert_eq!(sent(&out)[0]["method"], "turn/interrupt");
    assert_eq!(sent(&out)[0]["params"]["turnId"], "turn-1");
}

#[test]
fn codex_offers_allow_for_session_only_when_listed() {
    for (listed, want) in [
        (json!(["accept", "cancel"]), vec![Decision::Allow, Decision::Refuse]),
        (
            json!(["accept", "acceptForSession"]),
            vec![Decision::Allow, Decision::AllowForSession, Decision::Refuse],
        ),
    ] {
        let mut c = codex_in_turn(true);
        let out = c.receive(&json!({ "id": 0, "method": "item/commandExecution/requestApproval", "params": {
            "threadId": "t", "turnId": "turn-1", "itemId": "i", "startedAtMs": 0, "command": "x",
            "availableDecisions": listed }}));
        let Event::ApprovalRequested { choices, .. } = events(&out)[0] else { panic!() };
        assert_eq!(choices, &want);
    }
}

#[test]
fn codex_file_edit_can_be_refused() {
    let mut c = codex_in_turn(true);
    let item = |status: &str| {
        json!({ "type": "fileChange", "id": "f", "status": status,
                "changes": [{ "path": "/w/a.txt", "diff": "+x", "kind": { "type": "add" } }] })
    };
    let ids = |extra: Value| {
        let mut p = json!({ "threadId": "t", "turnId": "turn-1", "startedAtMs": 0, "completedAtMs": 0 });
        p.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        p
    };
    let out =
        c.receive(&json!({ "method": "item/started", "params": ids(json!({ "item": item("inProgress") })) }));
    assert!(
        matches!(events(&out)[0], Event::ToolStarted { kind: ToolKind::Edit, title, .. } if title == "Edit /w/a.txt")
    );
    c.receive(&json!({ "id": 0, "method": "item/fileChange/requestApproval", "params": ids(json!({ "itemId": "f" })) }));
    let out = c.command(&Command::Answer { request: "0".into(), decision: Decision::Refuse }).unwrap();
    assert_eq!(sent(&out)[0]["result"]["decision"], "decline");
    let out =
        c.receive(&json!({ "method": "item/completed", "params": ids(json!({ "item": item("declined") })) }));
    assert_eq!(events(&out), [&Event::ToolEnded { tool: "f".into(), status: ToolStatus::Refused }]);
}

#[test]
fn codex_errors_become_shared_kinds() {
    for (info, want) in [
        (json!("usageLimitExceeded"), ProblemKind::UsageLimit),
        (json!("organizationSpendLimitExceeded"), ProblemKind::UsageLimit),
        (json!("unauthorized"), ProblemKind::SignInNeeded),
        (json!("serverOverloaded"), ProblemKind::Overloaded),
        (json!("contextWindowExceeded"), ProblemKind::ContextFull),
        (json!({ "responseStreamConnectionFailed": { "httpStatusCode": 401 } }), ProblemKind::SignInNeeded),
        (json!({ "httpConnectionFailed": { "httpStatusCode": null } }), ProblemKind::Network),
        (json!("badRequest"), ProblemKind::Other),
    ] {
        let mut c = codex_in_turn(true);
        let out =
            c.receive(&turn("turn/completed", "failed", json!({ "message": "m", "codexErrorInfo": info })));
        let Event::TurnEnded { problem: Some(p), .. } = events(&out)[0] else { panic!("{info}: {out:?}") };
        assert_eq!(p.kind, want, "{info}");
    }
}

#[test]
fn a_second_prompt_or_a_stale_answer_is_an_error_not_a_message() {
    for mut a in [acp_in_turn(), codex_in_turn(true)] {
        assert!(a.command(&prompt()).is_err());
        assert!(a.command(&Command::Answer { request: "77".into(), decision: Decision::Allow }).is_err());
    }
}

#[test]
fn private_data_is_removed_before_saving() {
    let cleaner = Cleaner { replace: vec![("/home/someone".into(), "/home/user".into())] };
    let clean = cleaner.value(&json!({
        "account": { "email": "a@example.com", "planType": "plus" }, "access_token": "x",
        "path": "/home/someone/p", "usage": { "tokens": 3 },
    }));
    assert_eq!(
        clean,
        json!({
            "account": { "email": "[removed]", "planType": "plus" }, "access_token": "[removed]",
            "path": "/home/user/p", "usage": { "tokens": 3 },
        })
    );
}
