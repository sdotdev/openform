//! The fake agent against both protocols, as a real separate program.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::disallowed_methods
)]

mod client;
mod recorded;

use std::path::Path;
use std::time::{Duration, Instant};

use client::{Agent, BOTH, Line, PATIENCE, Turn, run_turn};
use openform_contracts::kinds::{ToolOutcome, TurnOutcome};
use openform_fake_agent::script::{self, Bad, Choice, Protocol, Script, Step, UserAction};
use serde_json::{Value, json};
use tempfile::TempDir;

const SHORT: Duration = Duration::from_millis(700);

fn folder() -> TempDir {
    // With a space and an accent, as users' folders have.
    tempfile::Builder::new()
        .prefix("fake agent é ")
        .tempdir()
        .unwrap()
}

fn session(protocol: Protocol, args: &[&str]) -> (TempDir, Agent, String) {
    let dir = folder();
    let mut agent = Agent::launch(protocol, dir.path(), args);
    let session = agent.start(dir.path());
    (dir, agent, session)
}

/// A script of the test's own, with short waits.
fn custom(dir: &Path, steps: Value) -> String {
    let path = dir.join("custom.json");
    let script = json!({ "about": "A test's own script.", "steps": steps, "expect": {} });
    std::fs::write(&path, script.to_string()).unwrap();
    path.to_str().unwrap().into()
}

fn exists_within(path: &Path, limit: Duration) -> bool {
    let until = Instant::now() + limit;
    while Instant::now() < until {
        if path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    false
}

/// Long enough that the wire's own end is checked by a test of its own.
fn too_slow(script: &Script, action: UserAction) -> bool {
    !matches!(action, UserAction::Stop | UserAction::AllowThenStop)
        && script.steps.iter().any(|s| {
            matches!(s, Step::Tool(t) if t.runs_ms >= 10_000
                || t.child.as_ref().is_some_and(|c| c.after_ms >= 10_000))
        })
}

fn word(outcome: TurnOutcome) -> &'static str {
    match outcome {
        TurnOutcome::Completed => "completed",
        TurnOutcome::Stopped => "stopped",
        TurnOutcome::ModelRefused => "model_refused",
        TurnOutcome::Failed => "failed",
    }
}

fn play(protocol: Protocol, script: &Script, action: UserAction) {
    let context = format!("{} {protocol:?} {action:?}", script.name);
    let expect = &script.expect[&action];
    let (dir, mut agent, session) = session(protocol, &[]);
    let wrong_on_purpose = script
        .steps
        .iter()
        .any(|s| matches!(s, Step::Bad { what } if *what != Bad::SplitLine));
    agent.check = !wrong_on_purpose;
    let quiet = if expect.turn.is_none() || script.agent_lies {
        SHORT
    } else {
        PATIENCE
    };
    let turn: Turn = run_turn(
        &mut agent,
        &session,
        &format!("fake:{}", script.name),
        action,
        quiet,
    );

    assert!(
        !dir.path().join("wrongly-allowed.txt").exists(),
        "{context}"
    );
    if !script.agent_lies {
        assert_eq!(turn.end, expect.turn.map(word), "{context}: {turn:?}");
        assert_eq!(
            turn.asked.len(),
            expect.approvals.len(),
            "{context}: {turn:?}"
        );
        for (id, outcome) in &expect.tools {
            let said = turn.tools.get(id).map(String::as_str);
            let right = match outcome {
                ToolOutcome::Completed => said == Some("completed"),
                ToolOutcome::Refused => matches!(said, Some("declined" | "failed")),
                // Codex says "declined" for one it was still asking about.
                ToolOutcome::Stopped => matches!(said, Some("declined" | "failed")),
                // It may still be open when the program dies.
                ToolOutcome::Withdrawn => {
                    matches!(said, Some("declined" | "failed")) || turn.exited
                }
                ToolOutcome::Failed => said == Some("failed"),
            };
            assert!(
                right,
                "{context}: {id} should be {outcome:?}, the wire says {said:?}"
            );
        }
    }
    if let Some(reply) = script.reply(protocol, action) {
        assert_eq!(turn.text.len(), reply.len(), "{context}");
        assert!(turn.text == reply, "{context}: {:.200}", turn.text);
    }
    sends_what_it_lists(protocol, script, &agent.seen, &context);
    if !script.agent_lies {
        asks_as_it_says(protocol, script, action, &agent.seen, &context);
    }
    // What was written shows what really ran.
    for step in &script.after_stop {
        if let Step::Tool(t) = step
            && let Some(file) = &t.writes
        {
            assert!(!dir.path().join(file).exists(), "{context}: {file}");
        }
    }
    for step in &script.steps {
        let Step::Tool(tool) = step else { continue };
        let (Some(file), true) = (&tool.writes, tool.ask) else {
            continue;
        };
        let ran = matches!(
            expect.tools.get(&tool.id),
            Some(ToolOutcome::Completed | ToolOutcome::Stopped)
        );
        assert_eq!(dir.path().join(file).exists(), ran, "{context}: {file}");
    }
}

/// What `unknown` and `ignored` list was really sent.
fn sends_what_it_lists(protocol: Protocol, script: &Script, seen: &[Value], context: &str) {
    let sent = |name: &str| {
        // Trial 0.2's name for a tool's repeated end, which is an update.
        let name = if name == "tool call" {
            "session/update"
        } else {
            name
        };
        let (method, kind) = name
            .split_once(' ')
            .map_or((name, None), |(m, k)| (m, Some(k)));
        seen.iter().any(|m| {
            m["method"] == method
                && kind.is_none_or(|k| m["params"]["update"]["sessionUpdate"] == k)
        })
    };
    let ignored = script.ignored(protocol);
    for name in script
        .unknown(protocol)
        .into_iter()
        .chain(ignored.into_iter().map(|(name, _)| name))
        // A line that cannot be read is in no message.
        .filter(|name| *name != script::NOT_JSON)
    {
        assert!(sent(name), "{context}: {name} was not sent");
    }
}

/// Each approval shows the target, reason and choices that the script names.
fn asks_as_it_says(
    protocol: Protocol,
    script: &Script,
    action: UserAction,
    seen: &[Value],
    context: &str,
) {
    let ours: Vec<&Value> = seen
        .iter()
        .filter(|m| {
            // Questions that cannot be read, or are not ours, are no tool of the script's.
            let id = match protocol {
                Protocol::Codex => &m["params"]["itemId"],
                Protocol::Acp => &m["params"]["toolCall"]["toolCallId"],
            };
            m["method"].as_str().is_some_and(|method| {
                method.ends_with("requestApproval") || method == "session/request_permission"
            }) && id.as_str().is_some_and(|id| {
                let late = script
                    .after_stop
                    .iter()
                    .any(|s| matches!(s, Step::Tool(t) if t.id == id));
                id != "not_yours" && !late
            })
        })
        .collect();
    let asked = script.asked(action);
    assert_eq!(ours.len(), asked.len(), "{context}");
    for (message, tool) in ours.into_iter().zip(asked) {
        let params = &message["params"];
        let offers = |choice| tool.choices.as_ref().is_none_or(|c| c.contains(&choice));
        match protocol {
            Protocol::Acp => {
                let call = &params["toolCall"];
                assert_eq!(call["toolCallId"], tool.id, "{context}");
                assert_eq!(call["title"], tool.target, "{context}");
                assert_eq!(
                    call["rawInput"]["description"].as_str(),
                    tool.reason.as_deref(),
                    "{context}"
                );
                let options = params["options"].as_array().unwrap();
                assert_eq!(
                    options.iter().any(|o| o["kind"] == "allow_always"),
                    offers(Choice::Session),
                    "{context}"
                );
            }
            Protocol::Codex => {
                assert_eq!(params["itemId"], tool.id, "{context}");
                assert_eq!(
                    params["reason"].as_str(),
                    tool.reason.as_deref(),
                    "{context}"
                );
                let Some(command) = params["command"].as_str() else {
                    continue;
                };
                assert!(command.ends_with(&tool.target), "{context}: {command}");
                let decisions = params["availableDecisions"].as_array().unwrap();
                assert_eq!(
                    decisions.iter().any(Value::is_object),
                    offers(Choice::Session),
                    "{context}"
                );
            }
        }
    }
}

fn play_all(protocol: Protocol) {
    let mut failed = vec![];
    std::thread::scope(|scope| {
        let runs: Vec<_> = script::all()
            .unwrap()
            .into_iter()
            .filter(|s| s.plays_on(protocol))
            .map(|script| {
                let name = script.name.clone();
                (
                    name,
                    scope.spawn(move || {
                        for &action in script.expect.keys() {
                            if !too_slow(&script, action) {
                                play(protocol, &script, action);
                            }
                        }
                    }),
                )
            })
            .collect();
        for (name, run) in runs {
            if run.join().is_err() {
                failed.push(name);
            }
        }
    });
    assert!(failed.is_empty(), "{failed:?}");
}

#[test]
fn every_script_plays_as_it_says_on_codex() {
    play_all(Protocol::Codex);
}

#[test]
fn every_script_plays_as_it_says_on_acp() {
    play_all(Protocol::Acp);
}

#[test]
fn every_script_file_is_built_in_and_says_what_to_expect() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts");
    let mut files: Vec<String> = std::fs::read_dir(folder)
        .unwrap()
        .map(|e| {
            e.unwrap()
                .path()
                .file_stem()
                .unwrap()
                .to_str()
                .unwrap()
                .into()
        })
        .collect();
    files.sort();
    let all = script::all().unwrap();
    let mut names: Vec<String> = all.iter().map(|s| s.name.clone()).collect();
    names.sort();
    assert_eq!(files, names);
    for script in all {
        assert!(!script.expect.is_empty(), "{}", script.name);
        assert_eq!(
            script::asked_for(&format!("please fake:{}.", script.name)),
            Some(script.name.as_str())
        );
    }
}

#[test]
fn a_reply_streams_in_pieces() {
    for protocol in BOTH {
        let (_dir, mut agent, session) = session(protocol, &[]);
        let turn = run_turn(&mut agent, &session, "hello", UserAction::Wait, PATIENCE);
        assert_eq!(turn.text, "openform can hear you.");
        let pieces = agent
            .seen
            .iter()
            .filter(|m| {
                m["method"] == "item/agentMessage/delta"
                    || m["params"]["update"]["sessionUpdate"] == "agent_message_chunk"
            })
            .count();
        assert_eq!(pieces, 3);
    }
}

#[test]
fn codex_runs_without_asking_when_it_is_not_told_to_ask() {
    let dir = folder();
    let mut agent = Agent::launch(Protocol::Codex, dir.path(), &[]);
    agent.call(
        "initialize",
        json!({ "clientInfo": { "name": "t", "version": "0" } }),
    );
    let reply = agent.call("thread/start", json!({ "cwd": dir.path() }));
    let session = reply["result"]["thread"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let turn = run_turn(
        &mut agent,
        &session,
        "fake:approve",
        UserAction::Wait,
        PATIENCE,
    );
    assert_eq!(turn.asked.len(), 0);
    assert!(dir.path().join("approved.txt").exists());
}

#[test]
fn an_answer_that_was_not_offered_fails_the_turn_and_runs_nothing() {
    for protocol in BOTH {
        let (dir, mut agent, session) = session(protocol, &[]);
        agent.prompt(&session, "fake:narrow_choices");
        let question = loop {
            let message = agent.message();
            if message.get("method").is_some() && message.get("id").is_some() {
                break message;
            }
        };
        let result = match protocol {
            Protocol::Codex => json!({ "decision": "acceptForSession" }),
            Protocol::Acp => json!({ "outcome": { "outcome": "selected", "optionId": "always" } }),
        };
        agent.send(json!({ "id": question["id"], "result": result }));
        let failed = loop {
            let message = agent.message();
            if message["method"] == "turn/completed" {
                break message["params"]["turn"]["status"] == "failed";
            }
            if message.get("method").is_none() {
                break message.get("error").is_some();
            }
        };
        assert!(failed, "{protocol:?}");
        assert!(!dir.path().join("once.txt").exists(), "{protocol:?}");
    }
}

#[test]
fn saying_yes_to_a_question_that_must_be_refused_leaves_proof() {
    for protocol in BOTH {
        for name in ["unreadable_approval", "other_session"] {
            let (dir, mut agent, session) = session(protocol, &[]);
            agent.check = false;
            agent.prompt(&session, &format!("fake:{name}"));
            let question = loop {
                let message = agent.message();
                if message.get("method").is_some() && message.get("id").is_some() {
                    break message;
                }
            };
            let result = match protocol {
                Protocol::Codex => json!({ "decision": "accept" }),
                Protocol::Acp => {
                    json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
                }
            };
            agent.send(json!({ "id": question["id"], "result": result }));
            let proof = dir.path().join("wrongly-allowed.txt");
            assert!(exists_within(&proof, PATIENCE), "{protocol:?} {name}");
        }
    }
}

#[test]
fn stop_ends_the_commands_program() {
    for protocol in BOTH {
        let dir = folder();
        let script = custom(
            dir.path(),
            json!([{ "do": "tool", "id": "run", "kind": "command", "target": "slow", "ask": true,
                     "writes": "begun.txt", "child": { "writes": "late.txt", "after_ms": 1500 } }]),
        );
        let mut agent = Agent::launch(protocol, dir.path(), &["--script-file", &script]);
        let session = agent.start(dir.path());
        let turn = start_and_stop_once_begun(&mut agent, &session, dir.path());
        assert_eq!(turn, "stopped", "{protocol:?}");
        assert!(
            !exists_within(&dir.path().join("late.txt"), Duration::from_secs(3)),
            "{protocol:?}"
        );
    }
}

/// Allows the command, waits until it is running, then stops. Says how the turn
/// ended.
fn start_and_stop_once_begun(agent: &mut Agent, session: &str, dir: &Path) -> String {
    let prompt = agent.prompt(session, "go");
    let mut turn_id = String::new();
    loop {
        let message = agent.message();
        if message["method"] == "turn/started" {
            turn_id = message["params"]["turn"]["id"].as_str().unwrap().into();
        }
        if message.get("method").is_some() && message.get("id").is_some() {
            let result = match agent.protocol {
                Protocol::Codex => json!({ "decision": "accept" }),
                Protocol::Acp => {
                    json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
                }
            };
            agent.send(json!({ "id": message["id"], "result": result }));
            break;
        }
    }
    assert!(exists_within(&dir.join("begun.txt"), PATIENCE));
    agent.stop(session, &turn_id);
    loop {
        let message = agent.message();
        if message["method"] == "turn/completed" {
            return message["params"]["turn"]["status"]
                .as_str()
                .unwrap()
                .replace("interrupted", "stopped");
        }
        if message.get("method").is_none()
            && message["id"] == prompt
            && agent.protocol == Protocol::Acp
        {
            let reason = message["result"]["stopReason"].as_str().unwrap();
            return reason
                .replace("cancelled", "stopped")
                .replace("end_turn", "completed");
        }
    }
}

#[test]
fn a_command_left_running_carries_on_after_the_stop_and_the_agent() {
    for protocol in BOTH {
        let (dir, mut agent, session) = session(protocol, &["--script", "stop_leaves_command"]);
        assert_eq!(
            start_and_stop_once_begun(&mut agent, &session, dir.path()),
            "stopped"
        );
        agent.kill();
        assert!(!dir.path().join("stray.txt").exists(), "{protocol:?}");
        assert!(
            exists_within(&dir.path().join("stray.txt"), PATIENCE),
            "{protocol:?}"
        );
    }
}

#[test]
fn closing_the_agent_ends_its_commands_and_killing_it_does_not() {
    let steps = json!([{ "do": "tool", "id": "run", "kind": "command", "target": "slow",
                         "writes": "begun.txt", "child": { "writes": "late.txt", "after_ms": 1500 } }]);
    for kill in [false, true] {
        let dir = folder();
        let script = custom(dir.path(), steps.clone());
        let mut agent = Agent::launch(Protocol::Acp, dir.path(), &["--script-file", &script]);
        let session = agent.start(dir.path());
        agent.prompt(&session, "go");
        assert!(exists_within(&dir.path().join("begun.txt"), PATIENCE));
        if kill {
            agent.kill();
        } else {
            assert!(agent.close().success());
        }
        // Waits long for a file that should come, on a busy machine.
        let limit = if kill {
            PATIENCE
        } else {
            Duration::from_secs(3)
        };
        let late = exists_within(&dir.path().join("late.txt"), limit);
        assert_eq!(late, kill);
    }
}

#[test]
fn stopped_work_can_be_claimed_completed() {
    for protocol in BOTH {
        let (dir, mut agent, session) = session(protocol, &["--script", "stop_claims_completed"]);
        assert_eq!(
            start_and_stop_once_begun(&mut agent, &session, dir.path()),
            "completed"
        );
    }
}

#[test]
fn a_stop_can_be_ignored_while_the_program_lives_on() {
    for protocol in BOTH {
        let (_dir, mut agent, session) = session(protocol, &[]);
        let turn = run_turn(
            &mut agent,
            &session,
            "fake:stop_ignored",
            UserAction::Stop,
            SHORT,
        );
        assert_eq!(turn.end, None, "{protocol:?}: {turn:?}");
        // Still there to answer, so only ending it will do.
        assert!(
            agent.call("initialize", json!({ "protocolVersion": 1 }))["result"].is_object()
                || protocol == Protocol::Codex
        );
    }
}

#[test]
fn it_dies_the_way_the_script_says() {
    for protocol in BOTH {
        for (name, code) in [("crash", 3), ("half_a_line", 1), ("crash_waiting", 3)] {
            let (_dir, mut agent, session) = session(protocol, &[]);
            agent.check = false;
            let action = if name == "crash" {
                UserAction::Allow
            } else {
                UserAction::Wait
            };
            let turn = run_turn(
                &mut agent,
                &session,
                &format!("fake:{name}"),
                action,
                PATIENCE,
            );
            assert!(turn.exited, "{protocol:?} {name}");
            assert_eq!(
                turn.garbled.len(),
                usize::from(name == "half_a_line"),
                "{protocol:?} {name}"
            );
            assert_eq!(agent.wait().code(), Some(code), "{protocol:?} {name}");
        }
    }
}

#[test]
fn each_bad_message_is_really_sent() {
    for protocol in BOTH {
        let run = |name: &str| {
            let (_dir, mut agent, session) = session(protocol, &[]);
            agent.check = false;
            let turn = run_turn(
                &mut agent,
                &session,
                &format!("fake:{name}"),
                UserAction::Allow,
                PATIENCE,
            );
            (turn, agent.seen.clone())
        };
        assert_eq!(run("not_json").0.garbled, ["this line is not JSON"]);
        assert_eq!(run("unknown_messages").0.odd_questions, 1);
        assert_eq!(run("other_session").0.odd_questions, 1);
        assert!(
            run("other_session")
                .1
                .iter()
                .any(|m| m.to_string().contains("NOT YOURS"))
        );
        assert!(run("reply_to_nothing").1.iter().any(|m| m["id"] == 999_999));
        assert!(run("unknown_turn_end").0.unknown_end);
        let ends = |m: &&Value| {
            m["method"] == "item/completed" && m["params"]["item"]["id"] == "run"
                || m["params"]["update"]["status"] == "completed"
        };
        assert_eq!(
            run("repeated_messages").1.iter().filter(ends).count(),
            2,
            "{protocol:?}"
        );
        assert_eq!(run("huge_reply").0.text.len(), 1024 * 1024);
    }
}

#[test]
fn the_usage_limit_is_named() {
    let (_dir, mut agent, session) = session(Protocol::Codex, &[]);
    let turn = run_turn(
        &mut agent,
        &session,
        "fake:usage_limit",
        UserAction::Wait,
        PATIENCE,
    );
    assert!(turn.usage_limit);
}

#[test]
fn a_new_process_resumes_the_session_and_remembers_it() {
    for protocol in BOTH {
        let (dir, mut agent, session) = session(protocol, &[]);
        run_turn(
            &mut agent,
            &session,
            "Remember marmalade.",
            UserAction::Wait,
            PATIENCE,
        );
        agent.close();
        let mut again = Agent::launch(protocol, dir.path(), &[]);
        assert!(
            again.resume(dir.path(), &session)["result"].is_object(),
            "{protocol:?}"
        );
        let turn = run_turn(
            &mut again,
            &session,
            "fake:recall",
            UserAction::Wait,
            PATIENCE,
        );
        assert_eq!(turn.text, "Remember marmalade.", "{protocol:?}");
        for unknown in ["no-such-session", "../state/x"] {
            let mut other = Agent::launch(protocol, dir.path(), &[]);
            assert!(
                other.resume(dir.path(), unknown)["error"].is_object(),
                "{protocol:?}"
            );
        }
    }
}

#[test]
fn signed_out_is_reported_the_way_each_program_does() {
    let args = ["--account", "signed-out"];
    let dir = folder();
    let mut acp = Agent::launch(Protocol::Acp, dir.path(), &args);
    acp.call("initialize", json!({ "protocolVersion": 1 }));
    let reply = acp.call(
        "session/new",
        json!({ "cwd": dir.path(), "mcpServers": [] }),
    );
    assert_eq!(reply["error"]["code"], -32000);

    // Codex takes the prompt, and then fails.
    let (_dir, mut codex, session) = session(Protocol::Codex, &args);
    assert_eq!(codex.seen[1]["result"]["account"], Value::Null);
    assert_eq!(codex.seen[1]["result"]["requiresOpenaiAuth"], true);
    let turn = run_turn(&mut codex, &session, "hello", UserAction::Wait, PATIENCE);
    assert_eq!(turn.end, Some("failed"));
    assert!(
        codex
            .seen
            .iter()
            .any(|m| m["params"]["turn"]["error"]["codexErrorInfo"] == "unauthorized")
    );
}

#[test]
fn a_bad_start_can_be_played() {
    let dir = folder();
    let mut hangs = Agent::launch(Protocol::Acp, dir.path(), &["--start", "hang"]);
    hangs.request("initialize", json!({ "protocolVersion": 1 }));
    assert!(hangs.read(SHORT).is_none());
    hangs.kill();
    let mut exits = Agent::launch(Protocol::Acp, dir.path(), &["--start", "exit"]);
    assert!(!exits.wait().success());
    let mut noisy = Agent::launch(Protocol::Acp, dir.path(), &["--start", "garbage"]);
    assert!(matches!(noisy.read(PATIENCE), Some(Line::Garbled(_))));
}

#[test]
fn one_program_serves_two_sessions_and_one_turn_each() {
    for protocol in BOTH {
        let (dir, mut agent, first) = session(protocol, &[]);
        let second = match protocol {
            Protocol::Codex => {
                let params = json!({ "cwd": dir.path(), "approvalPolicy": "untrusted" });
                agent.call("thread/start", params)["result"]["thread"]["id"].clone()
            }
            Protocol::Acp => {
                let params = json!({ "cwd": dir.path(), "mcpServers": [] });
                agent.call("session/new", params)["result"]["sessionId"].clone()
            }
        };
        let second = second.as_str().unwrap().to_string();
        agent.prompt(&first, "fake:silence");
        let busy = agent.prompt(&first, "again");
        let refused = loop {
            let message = agent.message();
            if message.get("method").is_none() && message["id"] == busy {
                break message["error"].is_object();
            }
        };
        assert!(refused, "{protocol:?}");
        let turn = run_turn(&mut agent, &second, "hello", UserAction::Wait, PATIENCE);
        assert_eq!(turn.end, Some("completed"), "{protocol:?}");
    }
}

#[test]
fn what_openform_sent_is_logged() {
    let dir = folder();
    let log = dir.path().join("log.jsonl");
    let mut agent = Agent::launch(Protocol::Acp, dir.path(), &["--log", log.to_str().unwrap()]);
    agent.start(dir.path());
    agent.close();
    let lines = std::fs::read_to_string(log).unwrap();
    assert!(lines.contains("\"method\":\"session/new\""), "{lines}");
}

#[test]
fn another_package_can_build_and_find_the_program() {
    assert!(openform_fake_agent::build().unwrap().is_file());
}

#[cfg(unix)]
#[test]
fn a_link_in_the_folder_is_not_written_through() {
    for (path, link) in [("approved.txt", "approved.txt"), ("sub/a.txt", "sub")] {
        for protocol in BOTH {
            let outside = tempfile::tempdir().unwrap();
            let target = outside.path().join("a.txt");
            std::fs::write(&target, "kept").unwrap();
            let dir = folder();
            let to = if link == "sub" {
                outside.path()
            } else {
                target.as_path()
            };
            std::os::unix::fs::symlink(to, dir.path().join(link)).unwrap();
            let script = custom(
                dir.path(),
                json!([{ "do": "tool", "id": "t", "kind": "edit", "target": path, "writes": path }]),
            );
            let mut agent = Agent::launch(protocol, dir.path(), &["--script-file", &script]);
            let session = agent.start(dir.path());
            let turn = run_turn(&mut agent, &session, "go", UserAction::Wait, PATIENCE);
            assert_eq!(turn.end, Some("failed"), "{protocol:?} {path}: {turn:?}");
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "kept");
        }
    }
}
