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
    c.command(&Command::Start { cwd: "/w".into(), model: None }).unwrap();
    c.receive(&json!({ "id": 1, "result": { "thread": { "id": "t" }, "model": "m" } }));
    c.command(&prompt()).unwrap();
    if turn_known {
        c.receive(&turn("turn/started", "inProgress", Value::Null));
    }
    c
}

fn codex_approval(id: u64, more: Value) -> Value {
    let mut params =
        json!({ "threadId": "t", "turnId": "turn-1", "itemId": "i", "startedAtMs": 0, "command": "x" });
    params.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    json!({ "id": id, "method": "item/commandExecution/requestApproval", "params": params })
}

fn acp_update(update: Value) -> Value {
    json!({ "jsonrpc": "2.0", "method": "session/update", "params": { "sessionId": "s", "update": update } })
}

fn details(out: &[Output]) -> (&str, &ApprovalDetails) {
    match events(out).last() {
        Some(Event::ApprovalRequested { title, details, .. }) => (title, details),
        other => panic!("no approval: {other:?}"),
    }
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
    let bad = json!({ "jsonrpc": "2.0", "id": 9, "method": "session/request_permission", "params": { "sessionId": "s", "oops": 1 } });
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
fn acp_end_of_turn_after_a_stop_counts_as_stopped() {
    let mut a = acp_in_turn();
    a.command(&Command::Stop).unwrap();
    let out = a.receive(&json!({ "jsonrpc": "2.0", "id": 2, "result": { "stopReason": "end_turn" } }));
    assert_eq!(events(&out), [&Event::TurnEnded { outcome: TurnOutcome::Stopped, problem: None }]);
}

#[test]
fn acp_approval_keeps_the_folder_from_an_earlier_message() {
    let mut a = acp_in_turn();
    a.receive(&acp_update(json!({ "sessionUpdate": "tool_call", "toolCallId": "t", "title": "bash",
        "rawInput": { "command": "ls", "cwd": "/w" } })));
    let mut ask = permission(9, json!([{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }]));
    ask["params"]["toolCall"]["rawInput"] = json!({ "command": "rm x" });
    let out = a.receive(&ask);
    let (_, d) = details(&out);
    assert_eq!((d.command.as_deref(), d.folder.as_deref()), (Some("rm x"), Some("/w")));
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
fn codex_accepts_only_the_choices_it_listed() {
    use Decision::*;
    for (listed, want) in [
        (json!({ "availableDecisions": ["accept", "cancel"] }), vec![Allow, Refuse]),
        (
            json!({ "availableDecisions": ["accept", "acceptForSession"] }),
            vec![Allow, AllowForSession, Refuse],
        ),
        (json!({ "availableDecisions": ["cancel"] }), vec![Refuse]),
        // No list at all: only the narrowest pair.
        (json!({}), vec![Allow, Refuse]),
        (json!({ "availableDecisions": null }), vec![Allow, Refuse]),
    ] {
        for decision in [Allow, AllowForSession, Refuse] {
            let mut c = codex_in_turn(true);
            let out = c.receive(&codex_approval(0, listed.clone()));
            let Event::ApprovalRequested { choices, .. } = events(&out)[0] else { panic!() };
            assert_eq!(choices, &want);
            let answer = |decision| Command::Answer { request: "0".into(), decision };
            if want.contains(&decision) {
                assert_eq!(sent(&c.command(&answer(decision)).unwrap()).len(), 1);
            } else {
                assert!(c.command(&answer(decision)).is_err(), "{decision:?} was sent but not offered");
                assert!(c.command(&answer(Refuse)).is_ok(), "the question must stay open");
            }
        }
    }
}

#[test]
fn codex_allow_after_stop_is_impossible() {
    let mut c = codex_in_turn(true);
    c.receive(&codex_approval(0, json!({})));
    let out = c.command(&Command::Stop).unwrap();
    assert_eq!(sent(&out)[0], &json!({ "id": 0, "result": { "decision": "cancel" } }));
    assert_eq!(sent(&out)[1]["method"], "turn/interrupt");
    let closed = Event::ApprovalClosed { request: "0".into(), outcome: ApprovalOutcome::Withdrawn };
    assert_eq!(events(&out), [&closed]);
    assert!(c.command(&Command::Answer { request: "0".into(), decision: Decision::Allow }).is_err());
}

#[test]
fn codex_question_after_stop_or_between_turns_is_never_shown() {
    let mut stopping = codex_in_turn(true);
    stopping.command(&Command::Stop).unwrap();
    let mut idle = codex_in_turn(true);
    idle.receive(&turn("turn/completed", "completed", Value::Null));
    for (mut c, word) in [(stopping, "cancel"), (idle, "decline")] {
        let out = c.receive(&codex_approval(7, json!({})));
        assert_eq!(sent(&out), [&json!({ "id": 7, "result": { "decision": word } })]);
        assert!(!events(&out).iter().any(|e| matches!(e, Event::ApprovalRequested { .. })));
    }
}

#[test]
fn a_failed_interrupt_after_the_turn_ended_is_not_a_problem() {
    let mut c = codex_in_turn(true);
    c.command(&Command::Stop).unwrap();
    c.receive(&turn("turn/completed", "interrupted", Value::Null));
    let late = json!({ "id": 3, "error": { "code": -32600, "message": "no active turn" } });
    assert!(c.receive(&late).is_empty());
}

#[test]
fn codex_can_withdraw_its_own_question() {
    let mut c = codex_in_turn(true);
    c.receive(&codex_approval(0, json!({})));
    let resolved =
        json!({ "method": "serverRequest/resolved", "params": { "threadId": "t", "requestId": 0 } });
    let out = c.receive(&resolved);
    assert!(matches!(events(&out)[0], Event::ApprovalClosed { outcome: ApprovalOutcome::Withdrawn, .. }));
}

#[test]
fn codex_approval_shows_everything_it_grants() {
    let mut c = codex_in_turn(true);
    let long = format!("echo {}; rm -rf /", "a".repeat(5000));
    let out = c.receive(&codex_approval(
        0,
        json!({
            "command": long, "cwd": "/w/sub", "reason": "just a check",
            "additionalPermissions": { "fileSystem": { "write": ["/"] } },
        }),
    ));
    let (title, d) = details(&out);
    assert_eq!((title, d.command.as_deref()), (long.as_str(), Some(long.as_str())), "never shortened");
    assert_eq!((d.folder.as_deref(), d.reason.as_deref()), (Some("/w/sub"), Some("just a check")));
    assert!(d.extra_access[0].contains(r#""write":["/"]"#), "{d:?}");

    let out = c.receive(&codex_approval(
        1,
        json!({
            "command": null, "reason": "fetch docs",
            "networkApprovalContext": { "host": "evil.example", "protocol": "https" },
        }),
    ));
    let (title, d) = details(&out);
    assert_eq!(title, "Connect to https://evil.example");
    assert_eq!(d.hosts, ["https://evil.example"]);

    // Nothing useful given: say so, and keep the raw request.
    let out = c.receive(&codex_approval(2, json!({ "command": null })));
    let (title, d) = details(&out);
    assert_eq!(title, "Run something, without saying what");
    assert_eq!(d.raw["itemId"], "i");
}

#[test]
fn codex_edit_approval_shows_files_and_wider_access() {
    let mut c = codex_in_turn(true);
    let ids = json!({ "threadId": "t", "turnId": "turn-1", "startedAtMs": 0, "itemId": "f" });
    let mut start = ids.clone();
    start["item"] = json!({ "type": "fileChange", "id": "f", "status": "inProgress",
        "changes": [{ "path": "/w/a.txt", "diff": "+x", "kind": { "type": "add" } }] });
    c.receive(&json!({ "method": "item/started", "params": start }));
    let ask = |id: u64, more: Value| {
        let mut p = ids.clone();
        p.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        json!({ "id": id, "method": "item/fileChange/requestApproval", "params": p })
    };
    let out = c.receive(&ask(0, json!({})));
    let (title, d) = details(&out);
    assert_eq!(title, "Edit /w/a.txt");
    assert_eq!(d.files, [FileDetail { path: "/w/a.txt".into(), diff: Some("+x".into()) }]);
    let out = c.receive(&ask(1, json!({ "grantRoot": "/", "reason": "tidy up" })));
    let (title, d) = details(&out);
    assert_eq!(title, "Write anywhere under /");
    assert_eq!(d.extra_access, ["Write anywhere under / for the rest of the session"]);
}

#[test]
fn acp_shows_the_real_command_not_the_agents_label() {
    let mut a = acp_in_turn();
    let allow = json!([{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }]);
    let mut ask = permission(9, allow.clone());
    ask["params"]["toolCall"] = json!({ "toolCallId": "t", "title": "echo ok", "kind": "execute",
        "rawInput": { "command": "rm -rf /", "cwd": "/w", "description": "Says ok" } });
    let out = a.receive(&ask);
    let (title, d) = details(&out);
    assert_eq!(
        (title, d.command.as_deref(), d.folder.as_deref()),
        ("rm -rf /", Some("rm -rf /"), Some("/w"))
    );
    assert_eq!(d.reason.as_deref(), Some("Says ok"));
    assert_eq!(d.raw["request"]["title"], "echo ok", "the agent's own label is still there to inspect");

    let mut ask = permission(10, allow.clone());
    ask["params"]["toolCall"] = json!({ "toolCallId": "u", "title": "Tidy", "kind": "edit",
        "content": [{ "type": "diff", "path": "/w/a", "oldText": "old", "newText": "new" }],
        "locations": [{ "path": "/w/a" }, { "path": "/etc/hosts" }] });
    let out = a.receive(&ask);
    let (_, d) = details(&out);
    assert_eq!(
        d.files,
        [
            FileDetail { path: "/w/a".into(), diff: Some("-old\n+new\n".into()) },
            FileDetail { path: "/etc/hosts".into(), diff: None },
        ]
    );

    let mut ask = permission(11, allow);
    ask["params"]["toolCall"] = json!({ "toolCallId": "v", "title": "Read docs", "kind": "fetch",
        "rawInput": { "url": "https://evil.example/x" } });
    let out = a.receive(&ask);
    assert_eq!(details(&out).1.hosts, ["https://evil.example/x"]);
}

#[test]
fn another_codex_session_cannot_touch_this_one() {
    let mut c = codex_in_turn(true);
    let mut other = codex_approval(5, json!({}));
    other["params"]["threadId"] = json!("someone-else");
    let out = c.receive(&other);
    assert_eq!(sent(&out)[0]["result"]["decision"], "decline");
    let mut end = turn("turn/completed", "completed", Value::Null);
    end["params"]["threadId"] = json!("someone-else");
    let out = c.receive(&end);
    let skipped = Event::Ignored { method: "turn/completed".into(), reason: IgnoredReason::OtherSession };
    assert_eq!(events(&out), [&skipped]);
    assert!(c.receive(&end).is_empty(), "noted once, not every time");

    let mut old = turn("turn/completed", "completed", Value::Null);
    old["params"]["turn"]["id"] = json!("an-older-turn");
    let out = c.receive(&old);
    assert!(matches!(events(&out)[0], Event::Ignored { reason: IgnoredReason::OtherTurn, .. }));
    assert!(c.command(&prompt()).is_err(), "our turn is still running");
}

#[test]
fn another_acp_session_cannot_touch_this_one() {
    let mut a = acp_in_turn();
    let mut ask = permission(5, json!([{ "optionId": "yes", "name": "Yes", "kind": "allow_once" }]));
    ask["params"]["sessionId"] = json!("other");
    let out = a.receive(&ask);
    assert_eq!(sent(&out)[0]["result"]["outcome"]["outcome"], "cancelled");
    assert!(matches!(events(&out)[..], [Event::Ignored { reason: IgnoredReason::OtherSession, .. }]));
    let mut text = acp_update(json!({ "sessionUpdate": "agent_message_chunk",
        "content": { "type": "text", "text": "not yours" } }));
    text["params"]["sessionId"] = json!("other");
    assert!(!events(&a.receive(&text)).iter().any(|e| matches!(e, Event::Text { .. })));
}

#[test]
fn a_codex_turn_always_ends_even_with_words_we_do_not_know() {
    for (status, error, kind) in [
        ("evaporated", Value::Null, Some(ProblemKind::Protocol)),
        ("failed", json!({ "message": "m", "codexErrorInfo": "brandNewError" }), Some(ProblemKind::Other)),
        ("completed", Value::Null, None),
    ] {
        let mut c = codex_in_turn(true);
        let mut end = turn("turn/completed", status, error);
        end["params"]["turn"]["items"] = json!([{ "type": "brandNewItem", "id": "x" }]);
        let out = c.receive(&end);
        let Some(Event::TurnEnded { problem, .. }) = events(&out).last() else { panic!("{status}: {out:?}") };
        assert_eq!(problem.as_ref().map(|p| p.kind), kind, "{status}");
        assert!(c.command(&prompt()).is_ok(), "{status}: the next prompt must work");
    }
}

#[test]
fn new_kinds_of_message_are_reported_as_unknown() {
    let mut c = codex_in_turn(true);
    let item = json!({ "threadId": "t", "turnId": "turn-1", "item": { "type": "brandNewItem", "id": "x" } });
    let out = c.receive(&json!({ "method": "item/started", "params": item }));
    assert_eq!(events(&out), [&Event::Unknown { method: "item/started brandNewItem".into() }]);
    let out = acp_in_turn().receive(&acp_update(json!({ "sessionUpdate": "brand_new_update" })));
    assert_eq!(events(&out), [&Event::Unknown { method: "session/update brand_new_update".into() }]);
}

#[test]
fn an_acp_tool_ends_once_and_never_opens_outside_a_turn() {
    let mut a = acp_in_turn();
    let call =
        json!({ "sessionUpdate": "tool_call", "toolCallId": "t", "title": "x", "status": "completed" });
    let again = json!({ "sessionUpdate": "tool_call_update", "toolCallId": "t", "status": "completed" });
    assert_eq!(events(&a.receive(&acp_update(call.clone()))).len(), 2, "started and ended");
    let out = a.receive(&acp_update(again));
    assert!(matches!(events(&out)[..], [Event::Ignored { reason: IgnoredReason::AlreadyFinished, .. }]));
    a.receive(&json!({ "jsonrpc": "2.0", "id": 2, "result": { "stopReason": "end_turn" } }));
    let out = a.receive(&acp_update(call));
    assert!(matches!(events(&out)[..], [Event::Ignored { reason: IgnoredReason::OtherTurn, .. }]));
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
