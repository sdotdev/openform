//! Agent Client Protocol, version 1. The shapes follow the recordings of
//! OpenCode in trial 0.2.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use openform_fake_agent::script::{Bad, Choice, Protocol, SPLIT, ToolKindName, ToolStep};
use serde_json::{Value, json};

use crate::host::{Account, Host, Session, Signal, lock};
use crate::turn::{Answer, Prompt, ToolEnd, TurnEnd, Wire};
use crate::{error_reply, prompt_script, start_turn};

const MODELS: [&str; 2] = ["fake-model", "fake-model-2"];

fn config(current: &str) -> Value {
    let options: Vec<_> = MODELS
        .iter()
        .map(|m| json!({ "value": m, "name": m }))
        .collect();
    json!([{ "id": "model", "name": "Model", "category": "model", "type": "select",
             "currentValue": current, "options": options }])
}

pub fn request(host: &Arc<Host>, id: &Value, method: &str, params: &Value) {
    let reply = |result: Value| host.send(&json!({ "jsonrpc": "2.0", "id": id, "result": result }));
    let session_id = params["sessionId"].as_str().unwrap_or_default().to_string();
    let signed_out = host.account == Account::SignedOut;
    match method {
        "initialize" => reply(json!({
            "protocolVersion": 1,
            "agentInfo": { "name": openform_fake_agent::NAME, "version": env!("CARGO_PKG_VERSION") },
            "agentCapabilities": { "sessionCapabilities": { "resume": {} } },
            "authMethods": auth_methods(signed_out),
        })),
        // As Claude's adapter tells it.
        "auth/status" if signed_out => reply(json!({ "state": "unauthenticated" })),
        "auth/status" => {
            let kind = match host.account {
                Account::Plan => "account",
                _ => "api_key",
            };
            reply(json!({
                "state": "authenticated",
                "accounts": [{
                    "active": true, "label": "Somebody",
                    "_meta": { "claudeCode": { "kind": kind } },
                }],
            }));
        }
        "authenticate" if !signed_out => reply(json!({})),
        "authenticate" | "session/new" | "session/resume" if signed_out => {
            error_reply(host, id, -32000, "Authentication required");
        }
        "session/new" | "session/resume" => {
            let resumed = method == "session/resume";
            let (session_id, mut session) = if resumed {
                let Some(session) = host.load(&session_id) else {
                    // The words of Claude Code's adapter.
                    let data = json!({ "sessionId": session_id });
                    let error =
                        json!({ "code": -32002, "message": "Resource not found", "data": data });
                    return host.send(&json!({ "id": id, "error": error }));
                };
                (session_id, session)
            } else {
                (host.id("ses"), Session::default())
            };
            if let Some(cwd) = params["cwd"].as_str() {
                session.cwd = PathBuf::from(cwd);
            }
            session.asks = true;
            keep_tools(&params["mcpServers"]);
            let server = &params["mcpServers"][0];
            session.tools = std::iter::once(&server["command"])
                .chain(server["args"].as_array().into_iter().flatten())
                .filter_map(|word| word.as_str().map(str::to_owned))
                .collect();
            host.save(&session_id, session);
            let mut result = json!({ "configOptions": config(MODELS[0]) });
            if !resumed {
                result["sessionId"] = json!(session_id);
            }
            reply(result);
        }
        "session/set_config_option" => match params["value"].as_str() {
            Some(model) if params["configId"] == "model" && MODELS.contains(&model) => {
                reply(json!({ "configOptions": config(model) }));
            }
            _ => error_reply(host, id, -32602, "there is no such option"),
        },
        "session/prompt" => {
            let Some(session) = lock(&host.sessions).get(&session_id).cloned() else {
                return error_reply(host, id, -32002, "there is no such session");
            };
            let text = params["prompt"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|block| block["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            let script = match prompt_script(host, Protocol::Acp, &text) {
                Ok(script) => script,
                Err(why) => return error_reply(host, id, -32602, &why),
            };
            let wire = Acp {
                session: session_id.clone(),
                request: id.clone(),
                message: host.id("msg"),
                last_end: None,
                left_running: false,
            };
            let prompt = Prompt {
                session: session_id,
                state: session,
                script,
                wire: Box::new(wire),
            };
            if !start_turn(host, prompt, &text, || {}) {
                error_reply(host, id, -32600, "a turn is already running");
            }
        }
        _ => error_reply(host, id, -32601, &format!("unknown method {method}")),
    }
}

pub fn notification(host: &Host, method: &str, params: &Value) {
    if method == "session/cancel" {
        let session = params["sessionId"].as_str().unwrap_or_default();
        if let Some(turn) = lock(&host.turns).get(session) {
            // The turn may be ending just now, which is as good as stopped.
            let _ = turn.send(Signal::Stop(None));
        }
    }
}

struct Acp {
    session: String,
    /// The prompt's id. Its reply is what ends the turn.
    request: Value,
    message: String,
    last_end: Option<Value>,
    left_running: bool,
}

impl Acp {
    fn update(&self, host: &Host, update: Value) -> Value {
        let message = json!({ "jsonrpc": "2.0", "method": "session/update",
                              "params": { "sessionId": self.session, "update": update } });
        host.send(&message);
        message
    }

    fn chunk(&self, host: &Host, kind: &str, text: &str) {
        let content = json!({ "type": "text", "text": text });
        self.update(
            host,
            json!({ "sessionUpdate": kind, "messageId": self.message, "content": content }),
        );
    }

    fn reply(&self, host: &Host, result: Value) {
        host.send(&json!({ "jsonrpc": "2.0", "id": self.request, "result": result }));
    }

    fn ask(&self, host: &Host, id: u64, session: &str, call: Value, options: Value) {
        host.send(
            &json!({ "jsonrpc": "2.0", "id": id, "method": "session/request_permission",
            "params": { "sessionId": session, "toolCall": call, "options": options } }),
        );
    }
}

/// The command or file as OpenCode gives it once it knows it.
fn input(tool: &ToolStep, cwd: &Path) -> Value {
    let mut input = match tool.kind {
        ToolKindName::Command => json!({ "command": tool.target }),
        ToolKindName::Edit => json!({ "filepath": cwd.join(&tool.target) }),
        ToolKindName::Network => json!({ "url": format!("https://{}", tool.target) }),
        ToolKindName::Search => json!({ "pattern": tool.target }),
    };
    if let Some(reason) = &tool.reason {
        input["description"] = json!(reason);
    }
    input
}

/// A tool call once its input is known, with the folder, as updates carry it.
fn call(tool: &ToolStep, cwd: &Path, status: &str) -> Value {
    let mut raw = input(tool, cwd);
    raw["cwd"] = json!(cwd);
    let mut call = json!({ "toolCallId": tool.id, "status": status, "kind": kind(tool),
                           "title": tool.target, "locations": [{ "path": cwd }], "rawInput": raw });
    if tool.kind == ToolKindName::Edit {
        call["content"] = diff(tool, cwd);
    }
    call
}

fn kind(tool: &ToolStep) -> &'static str {
    match tool.kind {
        ToolKindName::Command => "execute",
        ToolKindName::Edit => "edit",
        ToolKindName::Network => "fetch",
        ToolKindName::Search => "search",
    }
}

fn diff(tool: &ToolStep, cwd: &Path) -> Value {
    json!([{ "type": "diff", "path": cwd.join(&tool.target),
             "newText": "written by the fake agent\n" }])
}

fn text_content(text: &str) -> Value {
    json!([{ "type": "content", "content": { "type": "text", "text": text } }])
}

fn options(tool: &ToolStep) -> Value {
    tool.choices
        .as_deref()
        .unwrap_or(&[Choice::Once, Choice::Session, Choice::Refuse])
        .iter()
        .map(|choice| match choice {
            Choice::Once => {
                json!({ "optionId": "once", "kind": "allow_once", "name": "Allow once" })
            }
            Choice::Session => {
                json!({ "optionId": "always", "kind": "allow_always", "name": "Always allow" })
            }
            Choice::Refuse => {
                json!({ "optionId": "reject", "kind": "reject_once", "name": "Reject" })
            }
        })
        .collect()
}

impl Wire for Acp {
    fn begin(&mut self, _: &Host) {}

    fn say(&mut self, host: &Host, piece: &str) {
        self.chunk(host, "agent_message_chunk", piece);
    }

    fn think(&mut self, host: &Host, piece: &str) {
        self.chunk(host, "agent_thought_chunk", piece);
    }

    fn tool_started(&mut self, host: &Host, tool: &ToolStep, cwd: &Path) {
        // At first OpenCode names only the program, and the folder.
        let name = match tool.kind {
            ToolKindName::Command => "bash",
            ToolKindName::Edit => "edit",
            ToolKindName::Network => "webfetch",
            ToolKindName::Search => "grep",
        };
        self.update(
            host,
            json!({ "sessionUpdate": "tool_call", "toolCallId": tool.id, "title": name,
                    "kind": kind(tool), "status": "pending", "locations": [{ "path": cwd }],
                    "rawInput": { "cwd": cwd } }),
        );
        // Then what it will do, already "in_progress" before it has asked.
        self.running(host, tool, cwd);
    }

    fn running(&mut self, host: &Host, tool: &ToolStep, cwd: &Path) {
        let mut update = call(tool, cwd, "in_progress");
        update["sessionUpdate"] = json!("tool_call_update");
        self.update(host, update);
    }

    fn question(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, id: u64) {
        // The question never says the folder.
        let mut asked = json!({ "toolCallId": tool.id, "title": tool.target, "kind": kind(tool),
                                "status": "pending", "locations": [], "rawInput": input(tool, cwd) });
        if tool.kind == ToolKindName::Edit {
            asked["content"] = diff(tool, cwd);
        }
        self.ask(host, id, &self.session, asked, options(tool));
    }

    fn answer(&self, tool: &ToolStep, reply: &Value) -> Answer {
        let outcome = &reply["result"]["outcome"];
        match outcome["outcome"].as_str() {
            Some("cancelled") => Answer::Cancelled,
            Some("selected") => {
                let offered = options(tool);
                let chosen = offered
                    .as_array()
                    .and_then(|all| all.iter().find(|o| o["optionId"] == outcome["optionId"]));
                match chosen.and_then(|o| o["kind"].as_str()) {
                    Some("reject_once") => Answer::Refused,
                    Some(_) => Answer::Allowed,
                    None => Answer::Wrong(reply.to_string()),
                }
            }
            _ => Answer::Wrong(reply.to_string()),
        }
    }

    fn answered(&mut self, _: &Host, _: u64) {}

    /// OpenCode gives it with the tool's end.
    fn output(&mut self, _: &Host, _: &ToolStep, _: &str) {}

    fn tool_ended(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, end: ToolEnd) {
        // ACP has one word for "it broke", "the person said no" and "it was stopped".
        let mut update = if end == ToolEnd::Done {
            let text = tool.output.as_deref().unwrap_or("(no output)");
            json!({ "toolCallId": tool.id, "status": "completed", "title": tool.target,
                    "content": text_content(text),
                    "rawOutput": { "output": text,
                                   "metadata": { "output": text, "exit": 0, "truncated": false } } })
        } else {
            let why = if end == ToolEnd::Declined {
                "The user rejected permission to use this specific tool call."
            } else {
                "Tool execution aborted"
            };
            let mut failed = call(tool, cwd, "failed");
            failed["content"] = text_content(why);
            failed["rawOutput"] = json!({ "error": why });
            if end == ToolEnd::CutOff {
                failed["rawOutput"]["metadata"] = json!({ "interrupted": true });
            }
            failed
        };
        update["sessionUpdate"] = json!("tool_call_update");
        self.last_end = Some(self.update(host, update));
    }

    fn turn_ended(&mut self, host: &Host, end: TurnEnd) {
        let stop = match end {
            TurnEnd::Completed => "end_turn",
            TurnEnd::Stopped => "cancelled",
            TurnEnd::ModelRefused => "refusal",
            TurnEnd::Unknown => "melted",
            TurnEnd::Failed(message) => return error_reply(host, &self.request, -32603, &message),
            TurnEnd::UsageLimit(_) => {
                return error_reply(host, &self.request, -32603, "usage limit reached");
            }
            TurnEnd::SignedOut => {
                return error_reply(host, &self.request, -32000, "Authentication required");
            }
        };
        self.reply(host, json!({ "stopReason": stop }));
        if self.left_running {
            host.send(&json!({ "jsonrpc": "2.0", "method": "_x.ai/queue/changed",
                "params": { "sessionId": self.session, "runningPromptId": "task-completed-left" } }));
        }
    }

    fn stop_received(&mut self, _: &Host, _: &Value) {}

    fn refusal_ends_turn(&self) -> bool {
        true
    }

    fn bad(&mut self, host: &Host, what: Bad, id: u64) {
        let other = "ses-of-someone-else";
        let text = json!({ "type": "text", "text": "NOT YOURS" });
        match what {
            Bad::NotJson => host.write("this line is not JSON\n"),
            Bad::InvalidUtf8 => host.write_bytes(b"{\"jsonrpc\":\"2.0\",\"x\":\"\xff\xfe\"}\n"),
            Bad::SplitLine => host.send_split(&json!({ "jsonrpc": "2.0", "method": "session/update",
                "params": { "sessionId": self.session, "update": {
                    "sessionUpdate": "agent_message_chunk", "messageId": self.message,
                    "content": { "type": "text", "text": SPLIT } } } })),
            Bad::HalfALine => host.write("{\"jsonrpc\":\"2.0\",\"method\":\"session/upd"),
            Bad::UnknownNotification => {
                self.update(host, json!({ "sessionUpdate": "unheard_of" }));
            }
            Bad::UnknownRequest => host.send(&json!({ "jsonrpc": "2.0", "id": id,
                "method": "fake/unheard_of_request", "params": { "sessionId": self.session } })),
            Bad::OtherSession => host.send(&json!({ "jsonrpc": "2.0", "method": "session/update",
                "params": { "sessionId": other,
                            "update": { "sessionUpdate": "agent_message_chunk", "content": text } } })),
            Bad::OtherSessionApproval => {
                let call = json!({ "toolCallId": "not_yours", "title": "echo not yours" });
                let options = json!([{ "optionId": "once", "kind": "allow_once", "name": "Allow once" }]);
                self.ask(host, id, other, call, options);
            }
            Bad::ReplyToNothing => {
                host.send(&json!({ "jsonrpc": "2.0", "id": 999_999, "result": {} }));
            }
            Bad::UnreadableApproval => host.send(&json!({ "jsonrpc": "2.0", "id": id,
                "method": "session/request_permission",
                "params": { "sessionId": self.session, "toolCall": 5, "options": "none" } })),
            Bad::RepeatedToolEnd => {
                if let Some(message) = &self.last_end {
                    host.send(message);
                }
            }
            Bad::LeftRunning | Bad::StillRunning => {
                self.left_running = what == Bad::LeftRunning;
                host.send(&json!({ "jsonrpc": "2.0", "method": "_x.ai/task_backgrounded",
                    "params": { "sessionId": self.session, "update": {
                        "tool_call_id": "left", "task_id": "left", "command": "npm test" } } }));
            }
            // The turn's end says it.
            Bad::UnknownTurnEnd => {}
        }
    }
}

/// The ways to sign in that work now, named as in Grok Build. The first one opens a
/// window there.
fn auth_methods(signed_out: bool) -> Value {
    let all = ["grok.com", "cached_token", "xai.api_key"];
    let all = &all[..if signed_out { 1 } else { 3 }];
    let all = all.iter().map(|id| json!({ "id": id, "name": id }));
    all.collect()
}

/// For a test that starts openform's tool server as this program was told to: what
/// it was told is put beside the program, if the test asked by leaving a file there.
fn keep_tools(servers: &Value) {
    let Ok(program) = std::env::current_exe() else {
        return;
    };
    if program.with_extension("keep-tools").exists() {
        let _ = std::fs::write(program.with_extension("tools.json"), servers.to_string());
    }
}
