//! Codex app-server 0.180.0, v2 protocol, one JSON message per line. The shapes
//! follow the recordings of trial 0.2 and the schema in `schema/`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use openform_fake_agent::script::{Bad, Choice, Protocol, SPLIT, ToolKindName, ToolStep};
use serde_json::{Value, json};

use crate::host::{Account, Host, Session, Signal, lock};
use crate::turn::{Answer, Prompt, ToolEnd, TurnEnd, Wire};
use crate::{error_reply, prompt_script, start_turn};

fn now() -> i64 {
    i64::try_from(
        std::time::UNIX_EPOCH
            .elapsed()
            .unwrap_or_default()
            .as_millis(),
    )
    .unwrap_or(0)
}

fn thread(id: &str, cwd: &Path) -> Value {
    let seconds = now() / 1000;
    json!({
        "id": id, "sessionId": id, "cliVersion": "0.180.0", "createdAt": seconds, "updatedAt": seconds,
        "cwd": cwd, "ephemeral": false, "modelProvider": "openai", "preview": "", "projectId": null,
        "source": "appServer", "status": { "type": "idle" }, "turns": [],
    })
}

pub fn request(host: &Arc<Host>, id: &Value, method: &str, params: &Value) {
    let reply = |result: Value| host.send(&json!({ "id": id, "result": result }));
    match method {
        "initialize" => reply(json!({
            "userAgent": concat!("openform-fake-agent/", env!("CARGO_PKG_VERSION"), " (test; not an AI)"),
            "codexHome": host.state, "platformFamily": std::env::consts::FAMILY,
            "platformOs": std::env::consts::OS,
        })),
        "account/read" => reply(match host.account {
            Account::Plan => {
                json!({ "account": { "type": "chatgpt" }, "requiresOpenaiAuth": true })
            }
            Account::SignedIn => {
                json!({ "account": { "type": "apiKey" }, "requiresOpenaiAuth": true })
            }
            Account::SignedOut => json!({ "account": null, "requiresOpenaiAuth": true }),
            Account::NotNeeded => json!({ "account": null, "requiresOpenaiAuth": false }),
        }),
        "thread/start" | "thread/resume" => {
            let resumed = method == "thread/resume";
            let (session_id, mut session) = if resumed {
                let asked = params["threadId"].as_str().unwrap_or_default();
                let Some(session) = host.load(asked) else {
                    return error_reply(
                        host,
                        id,
                        -32600,
                        &format!("no rollout found for thread id {asked}"),
                    );
                };
                (asked.to_string(), session)
            } else {
                (host.id("thread"), Session::default())
            };
            if let Some(cwd) = params["cwd"].as_str() {
                session.cwd = PathBuf::from(cwd);
            }
            // Like a program left to its own settings, it asks only when told to.
            let policy = params["approvalPolicy"].as_str();
            session.asks = matches!(policy, Some("untrusted" | "on-request"));
            let cwd = session.cwd.clone();
            // Like Codex, it keeps nothing before the first turn.
            lock(&host.sessions).insert(session_id.clone(), session);
            let model = params["model"].as_str().unwrap_or("fake-model");
            reply(json!({
                "thread": thread(&session_id, &cwd), "model": model, "modelProvider": "openai",
                "cwd": cwd, "approvalPolicy": policy.unwrap_or("never"), "approvalsReviewer": "user",
                "sandbox": { "type": "workspaceWrite" },
            }));
            host.send(&json!({ "method": "thread/started", "params": { "thread": thread(&session_id, &cwd) } }));
        }
        "turn/start" => {
            let thread_id = params["threadId"].as_str().unwrap_or_default().to_string();
            let Some(session) = lock(&host.sessions).get(&thread_id).cloned() else {
                return error_reply(host, id, -32600, "thread not found");
            };
            let text = params["input"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|part| part["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            let script = match prompt_script(host, Protocol::Codex, &text) {
                Ok(script) => script,
                Err(why) => return error_reply(host, id, -32602, &why),
            };
            let turn = host.id("turn");
            let wire = Codex {
                thread: thread_id.clone(),
                turn: turn.clone(),
                message: None,
                messages: 0,
                last_end: None,
            };
            let prompt = Prompt {
                session: thread_id,
                state: session,
                script,
                wire: Box::new(wire),
            };
            let accepted = start_turn(host, prompt, &text, || {
                reply(
                    json!({ "turn": { "id": turn, "status": "inProgress", "items": [], "error": null } }),
                );
            });
            if !accepted {
                error_reply(host, id, -32600, "a turn is already running");
            }
        }
        "turn/interrupt" => {
            let thread_id = params["threadId"].as_str().unwrap_or_default();
            let sent = lock(&host.turns)
                .get(thread_id)
                .is_some_and(|turn| turn.send(Signal::Stop(Some(id.clone()))).is_ok());
            if !sent {
                error_reply(host, id, -32600, "no active turn to interrupt");
            }
        }
        _ => error_reply(host, id, -32601, &format!("unknown method {method}")),
    }
}

struct Codex {
    thread: String,
    turn: String,
    /// The open reply: its id and its text so far.
    message: Option<(String, String)>,
    messages: u32,
    last_end: Option<Value>,
}

impl Codex {
    fn notify(&self, host: &Host, method: &str, mut params: Value) {
        params["threadId"] = json!(self.thread);
        params["turnId"] = json!(self.turn);
        host.send(&json!({ "method": method, "params": params }));
    }

    fn close_message(&mut self, host: &Host) {
        if let Some((id, text)) = self.message.take() {
            let item = json!({ "type": "agentMessage", "id": id, "text": text });
            self.notify(
                host,
                "item/completed",
                json!({ "item": item, "completedAtMs": now() }),
            );
        }
    }

    fn item(&self, tool: &ToolStep, cwd: &Path, status: &str) -> Value {
        if tool.kind == ToolKindName::Edit {
            let change = json!({ "path": cwd.join(&tool.target), "kind": { "type": "add" },
                                 "diff": "+written by the fake agent\n" });
            json!({ "type": "fileChange", "id": tool.id, "changes": [change], "status": status })
        } else {
            let done = status == "completed";
            json!({ "type": "commandExecution", "id": tool.id, "pluginId": null, "scriptPath": null,
                    "command": command(tool), "cwd": cwd, "processId": null, "source": "agent",
                    "status": status, "commandActions": actions(tool), "aggregatedOutput": null,
                    "exitCode": done.then_some(0), "durationMs": done.then_some(0),
                    "startedAtMs": now(), "completedAtMs": (status != "inProgress").then(now) })
        }
    }

    fn completed(&mut self, host: &Host, error: Value, status: &str) {
        host.send(&json!({ "method": "turn/completed", "params": {
            "threadId": self.thread,
            "turn": { "id": self.turn, "status": status, "items": [], "error": error },
        }}));
    }

    fn fail(&mut self, host: &Host, message: &str, info: &str) {
        let error =
            json!({ "message": message, "codexErrorInfo": info, "additionalDetails": null });
        self.notify(host, "error", json!({ "error": error, "willRetry": false }));
        self.completed(host, error, "failed");
    }
}

fn command(tool: &ToolStep) -> String {
    match tool.kind {
        ToolKindName::Network => format!("curl https://{}", tool.target),
        _ => tool.target.clone(),
    }
}

fn actions(tool: &ToolStep) -> Value {
    json!([{ "type": "unknown", "command": command(tool) }])
}

/// The standing answer Codex offers: allow commands that begin like this one.
fn amendment(tool: &ToolStep) -> Value {
    json!({ "acceptWithExecpolicyAmendment": { "execpolicy_amendment": [command(tool)] } })
}

/// What Codex 0.180.0 offers, as recorded: once, the standing answer, or cancel.
/// It never lists "decline", but takes it.
fn decisions(tool: &ToolStep) -> Vec<Value> {
    tool.choices
        .as_deref()
        .unwrap_or(&[Choice::Once, Choice::Session, Choice::Refuse])
        .iter()
        .filter_map(|choice| match choice {
            Choice::Once => Some(json!("accept")),
            Choice::Session => Some(amendment(tool)),
            Choice::Refuse => None,
        })
        .chain([json!("cancel")])
        .collect()
}

impl Wire for Codex {
    fn begin(&mut self, host: &Host) {
        let turn = json!({ "id": self.turn, "status": "inProgress", "items": [], "error": null });
        host.send(&json!({ "method": "turn/started", "params": { "threadId": self.thread, "turn": turn } }));
    }

    fn say(&mut self, host: &Host, piece: &str) {
        if self.message.is_none() {
            self.messages += 1;
            let id = format!("msg_{}", self.messages);
            let item = json!({ "type": "agentMessage", "id": id, "text": "" });
            self.notify(
                host,
                "item/started",
                json!({ "item": item, "startedAtMs": now() }),
            );
            self.message = Some((id, String::new()));
        }
        if let Some((id, text)) = &mut self.message {
            text.push_str(piece);
            let params = json!({ "itemId": id, "delta": piece });
            self.notify(host, "item/agentMessage/delta", params);
        }
    }

    fn think(&mut self, host: &Host, piece: &str) {
        let params = json!({ "itemId": "rs_1", "summaryIndex": 0, "delta": piece });
        self.notify(host, "item/reasoning/summaryTextDelta", params);
    }

    fn tool_started(&mut self, host: &Host, tool: &ToolStep, cwd: &Path) {
        self.close_message(host);
        let item = self.item(tool, cwd, "inProgress");
        self.notify(
            host,
            "item/started",
            json!({ "item": item, "startedAtMs": now() }),
        );
    }

    fn question(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, id: u64) {
        let mut params = json!({
            "threadId": self.thread, "turnId": self.turn, "itemId": tool.id, "startedAtMs": now(),
        });
        if let Some(reason) = &tool.reason {
            params["reason"] = json!(reason);
        }
        let method = if tool.kind == ToolKindName::Edit {
            "item/fileChange/requestApproval"
        } else {
            params["command"] = json!(command(tool));
            params["cwd"] = json!(cwd);
            params["kind"] = json!("command");
            params["environmentId"] = json!("local");
            params["commandActions"] = actions(tool);
            params["proposedExecpolicyAmendment"] = json!([command(tool)]);
            params["availableDecisions"] = json!(decisions(tool));
            if tool.kind == ToolKindName::Network {
                params["networkApprovalContext"] =
                    json!({ "host": tool.target, "protocol": "https" });
            }
            "item/commandExecution/requestApproval"
        };
        host.send(&json!({ "id": id, "method": method, "params": params }));
    }

    fn answer(&self, tool: &ToolStep, reply: &Value) -> Answer {
        let decision = &reply["result"]["decision"];
        match decision.as_str() {
            Some("decline") => Answer::Refused,
            Some("cancel") => Answer::Cancelled,
            // A file's approval lists nothing, and takes a plain "accept".
            Some("accept") if tool.kind == ToolKindName::Edit => Answer::Allowed,
            _ if decisions(tool).contains(decision) => Answer::Allowed,
            _ => Answer::Wrong(reply.to_string()),
        }
    }

    fn running(&mut self, _: &Host, _: &ToolStep, _: &Path) {}

    fn answered(&mut self, host: &Host, id: u64) {
        let params = json!({ "threadId": self.thread, "requestId": id });
        host.send(&json!({ "method": "serverRequest/resolved", "params": params }));
    }

    fn output(&mut self, host: &Host, tool: &ToolStep, text: &str) {
        if tool.kind != ToolKindName::Edit {
            let params = json!({ "itemId": tool.id, "delta": text });
            self.notify(host, "item/commandExecution/outputDelta", params);
        }
    }

    fn tool_ended(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, end: ToolEnd) {
        // Codex calls a cut-off command "failed".
        let status = match end {
            ToolEnd::Done => "completed",
            ToolEnd::Declined => "declined",
            ToolEnd::CutOff => "failed",
        };
        let mut params = json!({ "item": self.item(tool, cwd, status), "completedAtMs": now(),
                                 "contentTokenCount": null });
        params["threadId"] = json!(self.thread);
        params["turnId"] = json!(self.turn);
        let message = json!({ "method": "item/completed", "params": params });
        host.send(&message);
        self.last_end = Some(message);
    }

    fn turn_ended(&mut self, host: &Host, end: TurnEnd) {
        self.close_message(host);
        match end {
            // There is no refusal by the model in this protocol.
            TurnEnd::Completed | TurnEnd::ModelRefused => {
                self.completed(host, Value::Null, "completed")
            }
            TurnEnd::Stopped => self.completed(host, Value::Null, "interrupted"),
            TurnEnd::Failed(message) => self.fail(host, &message, "other"),
            TurnEnd::UsageLimit(seconds) => {
                let message =
                    format!("You've hit your usage limit. Try again in {seconds} seconds.");
                self.fail(host, &message, "usageLimitExceeded");
            }
            TurnEnd::SignedOut => self.fail(host, "You are not signed in.", "unauthorized"),
            TurnEnd::Unknown => self.completed(host, Value::Null, "melted"),
        }
    }

    fn stop_received(&mut self, host: &Host, request: &Value) {
        host.send(&json!({ "id": request, "result": {} }));
    }

    fn refusal_ends_turn(&self) -> bool {
        false
    }

    fn bad(&mut self, host: &Host, what: Bad, id: u64) {
        let other = "thread-of-someone-else";
        match what {
            Bad::NotJson => host.write("this line is not JSON\n"),
            Bad::InvalidUtf8 => host.write_bytes(b"{\"method\":\"\xff\xfe\"}\n"),
            Bad::SplitLine => {
                self.say(host, "");
                let id = self.message.as_mut().map(|(id, text)| {
                    text.push_str(SPLIT);
                    id.clone()
                });
                host.send_split(&json!({ "method": "item/agentMessage/delta", "params": {
                    "threadId": self.thread, "turnId": self.turn, "itemId": id, "delta": SPLIT } }));
            }
            Bad::HalfALine => host.write("{\"method\":\"item/agentMessage/delta\",\"params\":{\"de"),
            Bad::UnknownNotification => self.notify(host, "fake/unheardOf", json!({})),
            Bad::UnknownRequest => host.send(&json!({ "id": id, "method": "fake/unheardOfRequest",
                "params": { "threadId": self.thread, "turnId": self.turn } })),
            Bad::OtherSession => host.send(&json!({ "method": "item/agentMessage/delta", "params": {
                "threadId": other, "turnId": self.turn, "itemId": "msg_1", "delta": "NOT YOURS" } })),
            Bad::OtherSessionApproval => host.send(&json!({ "id": id,
                "method": "item/commandExecution/requestApproval", "params": {
                    "threadId": other, "turnId": self.turn, "itemId": "not_yours", "startedAtMs": now(),
                    "command": "echo not yours" } })),
            Bad::ReplyToNothing => host.send(&json!({ "id": 999_999, "result": {} })),
            Bad::UnreadableApproval => host.send(&json!({ "id": id,
                "method": "item/commandExecution/requestApproval",
                "params": { "threadId": self.thread, "turnId": self.turn, "itemId": 5 } })),
            Bad::RepeatedToolEnd => {
                if let Some(message) = &self.last_end {
                    host.send(message);
                }
            }
            // The turn's end says it.
            Bad::UnknownTurnEnd => {}
            // No Codex script has it.
            Bad::LeftRunning | Bad::StillRunning => {}
        }
    }
}
