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

/// What we know about a tool so far. Agents fill this in bit by bit.
#[derive(Default)]
struct Tool {
    title: String,
    input: Value,
    files: Vec<FileDetail>,
}

#[derive(Default)]
pub struct Acp {
    next_id: i64,
    pending: BTreeMap<i64, Pending>,
    approvals: BTreeMap<String, Approval>,
    open_tools: BTreeMap<String, Tool>,
    /// Tools that ended during this turn.
    finished: BTreeSet<String>,
    ignored: BTreeSet<(String, IgnoredReason)>,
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

/// The command in a tool's raw input. ACP leaves that field to each agent, so this knows the
/// common spellings, and `raw` carries the rest.
fn command_in(input: &Value) -> Option<String> {
    match input.get("command").or(input.get("cmd"))? {
        Value::String(s) => Some(s.clone()),
        Value::Array(a) => Some(
            a.iter().map(|v| v.as_str().map_or(v.to_string(), String::from)).collect::<Vec<_>>().join(" "),
        ),
        other => Some(other.to_string()),
    }
}

fn hosts_in(input: &Value) -> Vec<String> {
    ["url", "uri", "host"].iter().filter_map(|k| input[k].as_str()).map(String::from).collect()
}

/// A plain before-and-after listing. ACP sends both texts instead of a diff.
fn diff_text(d: &t::Diff) -> String {
    let lines = |sign: char, text: &str| text.lines().map(|l| format!("{sign}{l}\n")).collect::<String>();
    lines('-', d.old_text.as_deref().unwrap_or("")) + &lines('+', &d.new_text)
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
                    // Stopped while retrying, OpenCode says "end_turn", as if it had finished.
                    t::StopReason::EndTurn if self.stopping => (TurnOutcome::Stopped, None),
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
        self.finished.clear();
        self.in_turn = false;
        self.stopping = false;
        out.push(Output::Event(Event::TurnEnded { outcome, problem }));
        out
    }

    /// Notes a message we skip, once per method and reason, so repeats do not flood the log.
    fn ignore(&mut self, method: &str, reason: IgnoredReason, out: &mut Vec<Output>) {
        if self.ignored.insert((method.into(), reason)) {
            out.push(Output::Event(Event::Ignored { method: method.into(), reason }));
        }
    }

    /// First sight of a tool starts it, whichever message that is.
    /// Returns false if the tool already ended, or no turn is running.
    fn tool(&mut self, id: &str, fields: t::ToolCallUpdateFields, out: &mut Vec<Output>) -> bool {
        let reason = match (self.in_turn, self.finished.contains(id)) {
            (false, _) => Some(IgnoredReason::OtherTurn),
            (true, true) => Some(IgnoredReason::AlreadyFinished),
            _ => None,
        };
        if let Some(reason) = reason {
            self.ignore("tool call", reason, out);
            return false;
        }
        let new = !self.open_tools.contains_key(id);
        let tool = self.open_tools.entry(id.into()).or_default();
        if let Some(input) = fields.raw_input {
            // Later messages often repeat only part of the input. OpenCode's approval request
            // leaves out the folder, for example. The newest value of each field wins.
            match (&mut tool.input, input) {
                (Value::Object(old), Value::Object(new)) => old.extend(new),
                (old, new) => *old = new,
            }
        }
        let mut files: Vec<FileDetail> = vec![];
        for c in fields.content.iter().flatten() {
            if let t::ToolCallContent::Diff(d) = c {
                files.push(FileDetail { path: d.path.display().to_string(), diff: Some(diff_text(d)) });
            }
        }
        if !files.is_empty() {
            tool.files = files;
        }
        // The real command beats whatever the agent chose to call it.
        let title = command_in(&tool.input)
            .or(fields.title)
            .unwrap_or_else(|| if new { "Tool".into() } else { tool.title.clone() });
        if new {
            tool.title = title.clone();
            let kind = fields.kind.map_or(ToolKind::Other, kind);
            out.push(Output::Event(Event::ToolStarted { tool: id.into(), kind, title }));
        } else if tool.title != title {
            tool.title = title.clone();
            out.push(Output::Event(Event::ToolRenamed { tool: id.into(), title }));
        }
        true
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
            self.finished.insert(id.into());
            out.push(Output::Event(Event::ToolEnded { tool: id.into(), status }));
        }
    }

    fn update(&mut self, params: &Value) -> Result<Vec<Output>, String> {
        let mut out = vec![];
        if params["sessionId"].as_str() != self.session.as_deref() {
            self.ignore("session/update", IgnoredReason::OtherSession, &mut out);
            return Ok(out);
        }
        // Looked at before the strict types, which reject words they do not know.
        let name = params["update"]["sessionUpdate"].as_str().unwrap_or("?");
        const USED: &[&str] =
            &["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update"];
        const SKIPPED: &[&str] = &[
            "user_message_chunk",
            "available_commands_update",
            "usage_update",
            "plan",
            "current_mode_update",
            "config_option_update",
            "session_info_update",
        ];
        if !USED.contains(&name) {
            if !SKIPPED.contains(&name) {
                out.push(Output::Event(Event::Unknown { method: format!("session/update {name}") }));
            }
            return Ok(out);
        }
        let n: t::SessionNotification = parse(params)?;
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
                let u: t::ToolCallUpdate = c.into();
                let (id, status) = (u.tool_call_id.to_string(), u.fields.status);
                if self.tool(&id, u.fields, &mut out) {
                    self.tool_status(&id, status, &mut out);
                }
            }
            t::SessionUpdate::ToolCallUpdate(u) => {
                let (id, status) = (u.tool_call_id.to_string(), u.fields.status);
                if self.tool(&id, u.fields, &mut out) {
                    self.tool_status(&id, status, &mut out);
                }
            }
            _ => {}
        }
        Ok(out)
    }

    fn permission(&mut self, id: &Value, params: &Value) -> Result<Vec<Output>, String> {
        if params["sessionId"].as_str() != self.session.as_deref() {
            let mut out = vec![cancelled(id)];
            self.ignore("session/request_permission", IgnoredReason::OtherSession, &mut out);
            return Ok(out);
        }
        let p: t::RequestPermissionRequest = parse(params)?;
        if self.stopping || !self.in_turn {
            return Ok(vec![cancelled(id)]);
        }
        let mut out = vec![];
        let tool = p.tool_call.tool_call_id.to_string();
        let kind = p.tool_call.fields.kind;
        let locations = p.tool_call.fields.locations.clone().unwrap_or_default();
        if !self.tool(&tool, p.tool_call.fields, &mut out) {
            out.insert(0, cancelled(id));
            return Ok(out);
        }
        let known = &self.open_tools[&tool];
        let title = known.title.clone();
        let command = command_in(&known.input);
        let mut files = known.files.clone();
        // For a command, a location is only the folder it runs in.
        if command.is_none() && kind != Some(t::ToolKind::Execute) {
            for l in locations {
                let path = l.path.display().to_string();
                if !files.iter().any(|f| f.path == path) {
                    files.push(FileDetail { path, diff: None });
                }
            }
        }
        let details = ApprovalDetails {
            command,
            folder: known.input["cwd"].as_str().map(String::from),
            reason: known.input["description"].as_str().map(String::from),
            hosts: hosts_in(&known.input),
            files,
            extra_access: vec![],
            raw: json!({ "request": params["toolCall"], "input": known.input }),
        };
        // A person can always refuse, even when the agent offers no way to refuse just once.
        let choices = [Decision::Allow, Decision::AllowForSession, Decision::Refuse]
            .into_iter()
            .filter(|d| *d == Decision::Refuse || p.options.iter().any(|o| o.kind == option_kind(*d)))
            .collect();
        let request = id.to_string();
        self.approvals
            .insert(request.clone(), Approval { id: id.clone(), tool: tool.clone(), options: p.options });
        out.push(Output::Event(Event::ApprovalRequested {
            request,
            tool,
            title,
            details: details.into(),
            choices,
        }));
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
