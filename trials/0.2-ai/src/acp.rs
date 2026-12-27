//! Agent Client Protocol, version 1. Written for `opencode acp`, but nothing here names it.

use crate::event::*;
use crate::{Adapter, Output};
use agent_client_protocol_schema::{ProtocolVersion, v1 as t};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone)]
enum Pending {
    Initialize,
    New {
        model: Option<String>,
    },
    SetModel {
        model: String,
    },
    Resume,
    /// Its reply is what ends the turn.
    Prompt,
}

struct Approval {
    id: Value,
    tool: String,
    options: Vec<t::PermissionOption>,
}

#[derive(Default)]
pub struct Acp {
    next_id: i64,
    pending: BTreeMap<i64, Pending>,
    approvals: BTreeMap<String, Approval>,
    open_tools: BTreeMap<String, String>,
    refused: BTreeSet<String>,
    session: Option<String>,
    in_turn: bool,
    stopping: bool,
}

fn parse<T: DeserializeOwned>(v: &Value) -> Result<T, String> {
    serde_json::from_value(v.clone()).map_err(|e| e.to_string())
}

fn protocol_problem(what: &str, error: String) -> Output {
    Output::Event(Event::Problem {
        problem: Problem { kind: ProblemKind::Protocol, message: format!("{what}: {error}") },
        retrying: false,
    })
}

fn kind(kind: t::ToolKind) -> ToolKind {
    match kind {
        t::ToolKind::Execute => ToolKind::Command,
        t::ToolKind::Edit | t::ToolKind::Delete | t::ToolKind::Move => ToolKind::Edit,
        t::ToolKind::Read => ToolKind::Read,
        t::ToolKind::Search | t::ToolKind::Fetch => ToolKind::Search,
        _ => ToolKind::Other,
    }
}

fn option_kind(decision: Decision) -> t::PermissionOptionKind {
    match decision {
        Decision::Allow => t::PermissionOptionKind::AllowOnce,
        Decision::AllowForSession => t::PermissionOptionKind::AllowAlways,
        Decision::Refuse => t::PermissionOptionKind::RejectOnce,
    }
}

/// ACP has no codes for sign-in or usage limits beyond -32000, so the rest is Other.
fn problem(error: &Value) -> Problem {
    let mut message = error["message"].as_str().unwrap_or("no message").to_string();
    if let Some(detail) = error.pointer("/data/message").and_then(Value::as_str) {
        message = format!("{message}: {detail}");
    }
    let kind = match error["code"].as_i64() {
        Some(-32000) => ProblemKind::SignInNeeded,
        _ => ProblemKind::Other,
    };
    Problem { kind, message }
}

fn current_model(options: &Value) -> Option<String> {
    let model = options.as_array()?.iter().find(|o| o["category"] == "model")?;
    model["currentValue"].as_str().map(String::from)
}

impl Acp {
    fn request(&mut self, method: &str, params: impl Serialize, pending: Pending) -> Output {
        self.next_id += 1;
        self.pending.insert(self.next_id, pending);
        Output::Send(json!({ "jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params }))
    }

    fn ready(&mut self, resumed: bool, model: Option<String>) -> Output {
        let session = self.session.clone().unwrap_or_default();
        Output::Event(Event::SessionReady { session, resumed, model })
    }

    fn response(&mut self, pending: Pending, result: &Value) -> Result<Vec<Output>, String> {
        Ok(match pending {
            Pending::Initialize => {
                let r: t::InitializeResponse = parse(result)?;
                if r.protocol_version != ProtocolVersion::V1 {
                    return Err(format!("the agent wants ACP version {:?}, we speak 1", r.protocol_version));
                }
                let (program, version) = match r.agent_info {
                    Some(i) => (i.name, i.version),
                    None => ("ACP agent".into(), "unknown".into()),
                };
                let can_resume = r.agent_capabilities.session_capabilities.resume.is_some();
                vec![
                    Output::Event(Event::Connected { program, version, can_resume }),
                    Output::Event(Event::Account { status: AccountStatus::NotReported }),
                ]
            }
            Pending::New { model } => {
                let r: t::NewSessionResponse = parse(result)?;
                self.session = Some(r.session_id.to_string());
                match model {
                    Some(model) => {
                        let options = result["configOptions"].as_array().cloned().unwrap_or_default();
                        let id = options.iter().find(|o| o["category"] == "model").map(|o| o["id"].clone());
                        let id = id.ok_or("this agent does not let us choose a model")?;
                        let params = json!({ "sessionId": self.session, "configId": id, "value": model });
                        vec![self.request("session/set_config_option", params, Pending::SetModel { model })]
                    }
                    None => vec![self.ready(false, current_model(&result["configOptions"]))],
                }
            }
            Pending::SetModel { model } => {
                let now = current_model(&result["configOptions"]);
                if now.as_ref() != Some(&model) {
                    return Err(format!("asked for model {model}, got {now:?}"));
                }
                vec![self.ready(false, now)]
            }
            Pending::Resume => vec![self.ready(true, current_model(&result["configOptions"]))],
            Pending::Prompt => {
                let r: t::PromptResponse = parse(result)?;
                let (outcome, problem) = match r.stop_reason {
                    t::StopReason::EndTurn => (TurnOutcome::Completed, None),
                    t::StopReason::Cancelled => (TurnOutcome::Stopped, None),
                    t::StopReason::Refusal => (TurnOutcome::ModelRefused, None),
                    other => (
                        TurnOutcome::Failed,
                        Some(Problem {
                            kind: ProblemKind::Other,
                            message: format!("the agent stopped early: {other:?}"),
                        }),
                    ),
                };
                self.end_turn(outcome, problem)
            }
        })
    }

    fn end_turn(&mut self, outcome: TurnOutcome, problem: Option<Problem>) -> Vec<Output> {
        let mut out = vec![];
        for (request, a) in std::mem::take(&mut self.approvals) {
            out.push(cancelled(&a.id));
            out.push(Output::Event(Event::ApprovalClosed { request, outcome: ApprovalOutcome::Withdrawn }));
        }
        let status = if outcome == TurnOutcome::Stopped { ToolStatus::Stopped } else { ToolStatus::Failed };
        for (tool, _) in std::mem::take(&mut self.open_tools) {
            let status = if self.refused.contains(&tool) { ToolStatus::Refused } else { status };
            out.push(Output::Event(Event::ToolEnded { tool, status }));
        }
        self.refused.clear();
        self.in_turn = false;
        self.stopping = false;
        out.push(Output::Event(Event::TurnEnded { outcome, problem }));
        out
    }

    /// First sight of a tool starts it, whichever message that is.
    fn tool(&mut self, id: &str, k: Option<t::ToolKind>, title: Option<String>, out: &mut Vec<Output>) {
        match self.open_tools.get_mut(id) {
            None => {
                let title = title.unwrap_or_else(|| "Tool".into());
                self.open_tools.insert(id.into(), title.clone());
                let kind = k.map_or(ToolKind::Other, kind);
                out.push(Output::Event(Event::ToolStarted { tool: id.into(), kind, title }));
            }
            Some(old) => {
                if let Some(title) = title.filter(|t| t != old) {
                    *old = title.clone();
                    out.push(Output::Event(Event::ToolRenamed { tool: id.into(), title }));
                }
            }
        }
    }

    fn tool_status(&mut self, id: &str, status: Option<t::ToolCallStatus>, out: &mut Vec<Output>) {
        let status = match status {
            // ACP has one word for "it broke", "the person said no" and "it was stopped".
            Some(t::ToolCallStatus::Failed) if self.refused.contains(id) => ToolStatus::Refused,
            // OpenCode calls a command it cut off "completed", so after a stop we trust neither word.
            Some(t::ToolCallStatus::Completed | t::ToolCallStatus::Failed) if self.stopping => {
                ToolStatus::Stopped
            }
            Some(t::ToolCallStatus::Completed) => ToolStatus::Done,
            Some(t::ToolCallStatus::Failed) => ToolStatus::Failed,
            _ => return,
        };
        if self.open_tools.remove(id).is_some() {
            out.push(Output::Event(Event::ToolEnded { tool: id.into(), status }));
        }
    }

    fn update(&mut self, params: &Value) -> Result<Vec<Output>, String> {
        let n: t::SessionNotification = parse(params)?;
        let mut out = vec![];
        let text = |c: &t::ContentChunk| match &c.content {
            t::ContentBlock::Text(t) => Some(t.text.clone()),
            _ => None,
        };
        match n.update {
            t::SessionUpdate::AgentMessageChunk(c) => {
                if let Some(delta) = text(&c) {
                    out.push(Output::Event(Event::Text { delta }));
                }
            }
            t::SessionUpdate::AgentThoughtChunk(c) => {
                if let Some(delta) = text(&c) {
                    out.push(Output::Event(Event::Thinking { delta }));
                }
            }
            t::SessionUpdate::ToolCall(c) => {
                let id = c.tool_call_id.to_string();
                self.tool(&id, Some(c.kind), Some(c.title), &mut out);
                self.tool_status(&id, Some(c.status), &mut out);
            }
            t::SessionUpdate::ToolCallUpdate(u) => {
                let id = u.tool_call_id.to_string();
                self.tool(&id, u.fields.kind, u.fields.title, &mut out);
                self.tool_status(&id, u.fields.status, &mut out);
            }
            _ => {
                let name = params["update"]["sessionUpdate"].as_str().unwrap_or("?");
                const SKIPPED: &[&str] = &[
                    "user_message_chunk",
                    "available_commands_update",
                    "usage_update",
                    "plan",
                    "current_mode_update",
                    "config_option_update",
                    "session_info_update",
                ];
                if !SKIPPED.contains(&name) {
                    out.push(Output::Event(Event::Unknown { method: format!("session/update {name}") }));
                }
            }
        }
        Ok(out)
    }

    fn permission(&mut self, id: &Value, params: &Value) -> Result<Vec<Output>, String> {
        let p: t::RequestPermissionRequest = parse(params)?;
        if self.stopping || !self.in_turn {
            return Ok(vec![cancelled(id)]);
        }
        let mut out = vec![];
        let tool = p.tool_call.tool_call_id.to_string();
        self.tool(&tool, p.tool_call.fields.kind, p.tool_call.fields.title, &mut out);
        let title = self.open_tools.get(&tool).cloned().unwrap_or_default();
        // A person can always refuse, even when the agent offers no way to refuse just once.
        let choices = [Decision::Allow, Decision::AllowForSession, Decision::Refuse]
            .into_iter()
            .filter(|d| *d == Decision::Refuse || p.options.iter().any(|o| o.kind == option_kind(*d)))
            .collect();
        let request = id.to_string();
        self.approvals
            .insert(request.clone(), Approval { id: id.clone(), tool: tool.clone(), options: p.options });
        out.push(Output::Event(Event::ApprovalRequested { request, tool, title, choices }));
        Ok(out)
    }
}

fn cancelled(id: &Value) -> Output {
    Output::Send(json!({ "jsonrpc": "2.0", "id": id, "result": { "outcome": { "outcome": "cancelled" } } }))
}

impl Adapter for Acp {
    fn command(&mut self, command: &Command) -> Result<Vec<Output>, String> {
        Ok(match command {
            Command::Connect => {
                // We offer no file or terminal access, so the agent uses its own tools and asks us first.
                let params = t::InitializeRequest::new(ProtocolVersion::V1)
                    .client_info(t::Implementation::new("openform-trial", "0.0.0"));
                vec![self.request("initialize", params, Pending::Initialize)]
            }
            Command::Start { cwd, model } => {
                let params = t::NewSessionRequest::new(cwd);
                vec![self.request("session/new", params, Pending::New { model: model.clone() })]
            }
            Command::Resume { cwd, session } => {
                self.session = Some(session.clone());
                let params = t::ResumeSessionRequest::new(session.clone(), cwd);
                vec![self.request("session/resume", params, Pending::Resume)]
            }
            Command::Prompt { text } => {
                if self.in_turn {
                    return Err("a turn is already running".into());
                }
                let session = self.session.clone().ok_or("no session")?;
                let params = t::PromptRequest::new(session, vec![text.as_str().into()]);
                self.in_turn = true;
                // ACP has no "turn started" message. Sending the prompt is the start.
                vec![
                    self.request("session/prompt", params, Pending::Prompt),
                    Output::Event(Event::TurnStarted),
                ]
            }
            Command::Answer { request, decision } => {
                let approval = self.approvals.remove(request).ok_or("that request is no longer open")?;
                let option = approval.options.iter().find(|o| o.kind == option_kind(*decision));
                let reply = match option {
                    Some(o) => {
                        let result = json!({ "outcome": { "outcome": "selected", "optionId": o.option_id } });
                        Output::Send(json!({ "jsonrpc": "2.0", "id": approval.id, "result": result }))
                    }
                    // Never pick "reject always" for them: one refusal must not become a standing rule.
                    None if *decision == Decision::Refuse => cancelled(&approval.id),
                    None => {
                        self.approvals.insert(request.clone(), approval);
                        return Err("the agent does not offer that choice".into());
                    }
                };
                let outcome = if *decision == Decision::Refuse {
                    self.refused.insert(approval.tool);
                    ApprovalOutcome::Refused
                } else {
                    ApprovalOutcome::Allowed
                };
                vec![reply, Output::Event(Event::ApprovalClosed { request: request.clone(), outcome })]
            }
            Command::Stop => {
                if !self.in_turn {
                    return Err("nothing is running".into());
                }
                self.stopping = true;
                let params = json!({ "sessionId": self.session });
                let mut out = vec![Output::Send(
                    json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": params }),
                )];
                // The protocol requires us to answer every open request after a cancel.
                for (request, a) in std::mem::take(&mut self.approvals) {
                    out.push(cancelled(&a.id));
                    let outcome = ApprovalOutcome::Withdrawn;
                    out.push(Output::Event(Event::ApprovalClosed { request, outcome }));
                }
                out
            }
        })
    }

    fn receive(&mut self, message: &Value) -> Vec<Output> {
        let id = message.get("id");
        if let Some(method) = message["method"].as_str() {
            let params = &message["params"];
            let done = match (method, id) {
                ("session/update", None) => self.update(params),
                ("session/request_permission", Some(id)) => self.permission(id, params),
                _ => {
                    let mut out = vec![Output::Event(Event::Unknown { method: method.into() })];
                    if let Some(id) = id {
                        let error = json!({ "code": -32601, "message": format!("openform does not support {method}") });
                        out.insert(0, Output::Send(json!({ "jsonrpc": "2.0", "id": id, "error": error })));
                    }
                    return out;
                }
            };
            return done.unwrap_or_else(|e| {
                let mut out = vec![protocol_problem(method, e)];
                // An approval we cannot read is refused, never left hanging or allowed.
                if let Some(id) = id {
                    out.push(cancelled(id));
                }
                out
            });
        }
        let Some(pending) = id.and_then(Value::as_i64).and_then(|id| self.pending.remove(&id)) else {
            return vec![protocol_problem("reply", "it matches no request".into())];
        };
        if let Some(error) = message.get("error") {
            let found = problem(error);
            if matches!(pending, Pending::Prompt) {
                let outcome = if self.stopping { TurnOutcome::Stopped } else { TurnOutcome::Failed };
                return self.end_turn(outcome, Some(found));
            }
            return vec![Output::Event(Event::Problem { problem: found, retrying: false })];
        }
        let was_prompt = matches!(pending, Pending::Prompt);
        self.response(pending, &message["result"]).unwrap_or_else(|e| {
            let found = protocol_problem("reply", e);
            if was_prompt {
                let mut out = vec![found];
                out.extend(self.end_turn(TurnOutcome::Failed, None));
                return out;
            }
            vec![found]
        })
    }
}
