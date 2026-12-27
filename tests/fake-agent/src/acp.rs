//! Agent Client Protocol, version 1. The shapes follow the recordings of
//! OpenCode in trial 0.2.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use openform_fake_agent::script::{Bad, Choice, Protocol, ToolKindName, ToolStep};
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
            "authMethods": [],
        })),
        "session/new" | "session/resume" if signed_out => {
            error_reply(host, id, -32000, "Authentication required");
        }
        "session/new" | "session/resume" => {
            let resumed = method == "session/resume";
            let (session_id, mut session) = if resumed {
                let Some(session) = host.load(&session_id) else {
                    return error_reply(host, id, -32002, "there is no such session");
                };
                (session_id, session)
            } else {
                (host.id("ses"), Session::default())
            };
            if let Some(cwd) = params["cwd"].as_str() {
                session.cwd = PathBuf::from(cwd);
            }
            session.asks = true;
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

/// What a tool call looks like, without its status.
fn call(tool: &ToolStep, cwd: &Path) -> Value {
    let (kind, input) = match tool.kind {
        ToolKindName::Command => ("execute", json!({ "command": tool.target, "cwd": cwd })),
        ToolKindName::Edit => ("edit", json!({ "filepath": cwd.join(&tool.target) })),
        ToolKindName::Network => (
            "fetch",
            json!({ "url": format!("https://{}", tool.target) }),
        ),
    };
    let mut call =
        json!({ "toolCallId": tool.id, "title": tool.target, "kind": kind, "rawInput": input });
    if let Some(reason) = &tool.reason {
        call["rawInput"]["description"] = json!(reason);
    }
    if tool.kind == ToolKindName::Edit {
        call["content"] = json!([{ "type": "diff", "path": cwd.join(&tool.target),
                                   "newText": "written by the fake agent\n" }]);
    }
    call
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
        let mut update = call(tool, cwd);
        update["sessionUpdate"] = json!("tool_call");
        update["status"] = json!("pending");
        self.update(host, update);
    }

    fn question(&mut self, host: &Host, tool: &ToolStep, cwd: &Path, id: u64) {
        let mut asked = call(tool, cwd);
        asked["status"] = json!("pending");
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

    fn output(&mut self, host: &Host, tool: &ToolStep, text: &str) {
        let content = json!([{ "type": "content", "content": { "type": "text", "text": text } }]);
        self.update(
            host,
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": tool.id,
                                  "status": "in_progress", "content": content }),
        );
    }

    fn tool_ended(&mut self, host: &Host, tool: &ToolStep, _: &Path, end: ToolEnd) {
        // ACP has one word for "it broke", "the person said no" and "it was stopped".
        let status = if end == ToolEnd::Done {
            "completed"
        } else {
            "failed"
        };
        let update =
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": tool.id, "status": status });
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
            // The turn's end says it.
            Bad::UnknownTurnEnd => {}
        }
    }
}
