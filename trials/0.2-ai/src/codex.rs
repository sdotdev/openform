//! Codex app-server 0.180.0, v2 protocol, one JSON message per line.

use crate::codex_types as t;
use crate::event::*;
use crate::{Adapter, Output};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy)]
enum Pending {
    Initialize,
    Account,
    Open { resumed: bool },
    TurnStart,
    Interrupt,
}

#[derive(Default)]
pub struct Codex {
    next_id: i64,
    pending: BTreeMap<i64, Pending>,
    /// Our name for a request, and the JSON-RPC id exactly as Codex sent it.
    approvals: BTreeMap<String, Value>,
    open_tools: BTreeSet<String>,
    thread: Option<String>,
    turn: Option<String>,
    in_turn: bool,
    /// Stop was asked for before Codex told us the turn's id.
    stop_when_known: bool,
    stopping: bool,
}

/// Notifications we know about and have no use for yet.
const SKIPPED: &[&str] = &[
    "thread/started",
    "thread/status/changed",
    "thread/settings/updated",
    "thread/tokenUsage/updated",
    "thread/name/updated",
    "thread/closed",
    "thread/goal/cleared",
    "account/updated",
    "account/rateLimits/updated",
    "configWarning",
    "deprecationNotice",
    "warning",
    "remoteControl/status/changed",
    "serverRequest/resolved",
    "skills/changed",
    "app/list/updated",
    "mcpServer/startupStatus/updated",
    "turn/diff/updated",
    "turn/plan/updated",
    "item/reasoning/summaryPartAdded",
    "item/commandExecution/terminalInteraction",
    "item/fileChange/outputDelta",
    "item/fileChange/patchUpdated",
];

fn parse<T: DeserializeOwned>(v: &Value) -> Result<T, String> {
    serde_json::from_value(v.clone()).map_err(|e| e.to_string())
}

fn protocol_problem(what: &str, error: String) -> Output {
    Output::Event(Event::Problem {
        problem: Problem { kind: ProblemKind::Protocol, message: format!("{what}: {error}") },
        retrying: false,
    })
}

fn problem(error: &t::TurnError) -> Problem {
    // The enum mixes plain strings with objects, so its JSON form is easiest to read.
    let info = serde_json::to_value(&error.codex_error_info).unwrap_or_default();
    let name = match &info {
        Value::String(s) => s.clone(),
        Value::Object(o) => o.keys().next().cloned().unwrap_or_default(),
        _ => String::new(),
    };
    let http = info.pointer(&format!("/{name}/httpStatusCode")).and_then(Value::as_u64);
    let kind = match name.as_str() {
        "unauthorized" => ProblemKind::SignInNeeded,
        _ if http == Some(401) => ProblemKind::SignInNeeded,
        "usageLimitExceeded" | "rateLimitExceeded" | "sessionBudgetExceeded" => ProblemKind::UsageLimit,
        s if s.ends_with("SpendLimitExceeded") => ProblemKind::UsageLimit,
        _ if http == Some(429) => ProblemKind::UsageLimit,
        "serverOverloaded" | "flexUnavailable" | "policyCapacityUnavailable" => ProblemKind::Overloaded,
        "contextWindowExceeded" => ProblemKind::ContextFull,
        "httpConnectionFailed"
        | "responseStreamConnectionFailed"
        | "responseStreamDisconnected"
        | "responseTooManyFailedAttempts" => ProblemKind::Network,
        _ => ProblemKind::Other,
    };
    Problem { kind, message: error.message.clone() }
}

impl Codex {
    fn request(&mut self, method: &str, params: impl Serialize, pending: Pending) -> Output {
        self.next_id += 1;
        self.pending.insert(self.next_id, pending);
        Output::Send(json!({ "id": self.next_id, "method": method, "params": params }))
    }

    fn interrupt(&mut self, turn: String) -> Output {
        let thread_id = self.thread.clone().unwrap_or_default();
        self.request("turn/interrupt", json!({ "threadId": thread_id, "turnId": turn }), Pending::Interrupt)
    }

    fn turn_known(&mut self, id: String, out: &mut Vec<Output>) {
        self.turn = Some(id.clone());
        if std::mem::take(&mut self.stop_when_known) {
            out.push(self.interrupt(id));
        }
    }

    fn response(&mut self, pending: Pending, result: &Value) -> Result<Vec<Output>, String> {
        let mut out = vec![];
        match pending {
            Pending::Initialize => {
                let r: t::InitializeResponse = parse(result)?;
                // "client_name/0.180.0 (Ubuntu ...)"
                let version = r.user_agent.split(['/', ' ']).nth(1).unwrap_or("unknown").to_string();
                out.push(Output::Event(Event::Connected {
                    program: "Codex".into(),
                    version,
                    can_resume: true,
                }));
                out.push(Output::Send(json!({ "method": "initialized" })));
                out.push(self.request("account/read", json!({}), Pending::Account));
            }
            Pending::Account => {
                let r: t::GetAccountResponse = parse(result)?;
                // Only the fact is kept. The email address in this reply never leaves here.
                let status = match (r.account.is_some(), r.requires_openai_auth) {
                    (true, _) => AccountStatus::SignedIn,
                    (false, true) => AccountStatus::SignedOut,
                    (false, false) => AccountStatus::NotNeeded,
                };
                out.push(Output::Event(Event::Account { status }));
            }
            Pending::Open { resumed } => {
                let (session, model) = if resumed {
                    let r: t::ThreadResumeResponse = parse(result)?;
                    (r.thread.id, r.model)
                } else {
                    let r: t::ThreadStartResponse = parse(result)?;
                    (r.thread.id, r.model)
                };
                self.thread = Some(session.clone());
                out.push(Output::Event(Event::SessionReady { session, resumed, model: Some(model) }));
            }
            Pending::TurnStart => {
                let r: t::TurnStartResponse = parse(result)?;
                if self.in_turn && self.turn.is_none() {
                    self.turn_known(r.turn.id, &mut out);
                }
            }
            Pending::Interrupt => {}
        }
        Ok(out)
    }

    fn end_turn(&mut self, outcome: TurnOutcome, problem: Option<Problem>, out: &mut Vec<Output>) {
        for (request, _) in std::mem::take(&mut self.approvals) {
            out.push(Output::Event(Event::ApprovalClosed { request, outcome: ApprovalOutcome::Withdrawn }));
        }
        let status = if outcome == TurnOutcome::Stopped { ToolStatus::Stopped } else { ToolStatus::Failed };
        for tool in std::mem::take(&mut self.open_tools) {
            out.push(Output::Event(Event::ToolEnded { tool, status }));
        }
        self.turn = None;
        self.in_turn = false;
        self.stopping = false;
        self.stop_when_known = false;
        out.push(Output::Event(Event::TurnEnded { outcome, problem }));
    }

    fn item_started(&mut self, item: t::ThreadItem, out: &mut Vec<Output>) {
        let (tool, kind, title) = match item {
            t::ThreadItem::CommandExecution { id, command, .. } => (id, ToolKind::Command, command),
            t::ThreadItem::FileChange { id, changes, .. } => {
                let files: Vec<_> = changes.iter().map(|c| c.path.as_str()).collect();
                (id, ToolKind::Edit, format!("Edit {}", files.join(", ")))
            }
            t::ThreadItem::McpToolCall { id, server, tool, .. } => {
                (id, ToolKind::Other, format!("{server}: {tool}"))
            }
            t::ThreadItem::WebSearch { id, query, .. } => (id, ToolKind::Search, query),
            _ => return,
        };
        self.open_tools.insert(tool.clone());
        out.push(Output::Event(Event::ToolStarted { tool, kind, title }));
    }

    fn item_completed(&mut self, item: t::ThreadItem, out: &mut Vec<Output>) {
        use t::{CommandExecutionStatus as C, McpToolCallStatus as M, PatchApplyStatus as P};
        let (tool, status) = match item {
            t::ThreadItem::CommandExecution { id, status, .. } => (
                id,
                match status {
                    C::Completed => ToolStatus::Done,
                    C::Declined => ToolStatus::Refused,
                    C::Failed | C::InProgress => ToolStatus::Failed,
                },
            ),
            t::ThreadItem::FileChange { id, status, .. } => (
                id,
                match status {
                    P::Completed => ToolStatus::Done,
                    P::Declined => ToolStatus::Refused,
                    P::Failed | P::InProgress => ToolStatus::Failed,
                },
            ),
            t::ThreadItem::McpToolCall { id, status, .. } => (
                id,
                match status {
                    M::Completed => ToolStatus::Done,
                    M::Failed | M::InProgress => ToolStatus::Failed,
                },
            ),
            t::ThreadItem::WebSearch { id, .. } => (id, ToolStatus::Done),
            _ => return,
        };
        // After a stop Codex says "failed" for a cut-off command and "declined" for one that
        // was still waiting. Neither is what happened: nobody refused and nothing broke.
        let status = if self.stopping { ToolStatus::Stopped } else { status };
        self.open_tools.remove(&tool);
        out.push(Output::Event(Event::ToolEnded { tool, status }));
    }

    fn notification(&mut self, method: &str, params: &Value) -> Result<Vec<Output>, String> {
        let mut out = vec![];
        match method {
            "turn/started" => {
                let n: t::TurnStartedNotification = parse(params)?;
                out.push(Output::Event(Event::TurnStarted));
                if self.turn.is_none() {
                    self.turn_known(n.turn.id, &mut out);
                }
            }
            "turn/completed" => {
                let n: t::TurnCompletedNotification = parse(params)?;
                let outcome = match n.turn.status {
                    t::TurnStatus::Completed => TurnOutcome::Completed,
                    t::TurnStatus::Interrupted => TurnOutcome::Stopped,
                    t::TurnStatus::Failed | t::TurnStatus::InProgress => TurnOutcome::Failed,
                };
                self.end_turn(outcome, n.turn.error.as_ref().map(problem), &mut out);
            }
            "item/started" => self.item_started(parse::<t::ItemStartedNotification>(params)?.item, &mut out),
            "item/completed" => {
                self.item_completed(parse::<t::ItemCompletedNotification>(params)?.item, &mut out)
            }
            "item/agentMessage/delta" => {
                let n: t::AgentMessageDeltaNotification = parse(params)?;
                out.push(Output::Event(Event::Text { delta: n.delta }));
            }
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                let delta = params["delta"].as_str().ok_or("delta is missing")?.to_string();
                out.push(Output::Event(Event::Thinking { delta }));
            }
            "item/commandExecution/outputDelta" => {
                let n: t::CommandExecutionOutputDeltaNotification = parse(params)?;
                out.push(Output::Event(Event::ToolOutput { tool: n.item_id, delta: n.delta }));
            }
            "error" => {
                let n: t::ErrorNotification = parse(params)?;
                // The final error also arrives in turn/completed, so only retries are news.
                if n.will_retry {
                    out.push(Output::Event(Event::Problem { problem: problem(&n.error), retrying: true }));
                }
            }
            m if SKIPPED.contains(&m) => {}
            m => out.push(Output::Event(Event::Unknown { method: m.into() })),
        }
        Ok(out)
    }

    fn server_request(&mut self, id: &Value, method: &str, params: &Value) -> Result<Vec<Output>, String> {
        let (tool, title) = match method {
            "item/commandExecution/requestApproval" => {
                let p: t::CommandExecutionRequestApprovalParams = parse(params)?;
                (p.item_id, p.command.or(p.reason).unwrap_or_else(|| "Run a command".into()))
            }
            "item/fileChange/requestApproval" => {
                let p: t::FileChangeRequestApprovalParams = parse(params)?;
                (p.item_id, p.reason.unwrap_or_else(|| "Change files".into()))
            }
            // Never leave a request hanging, and never guess an answer.
            m => return Err(format!("openform does not support {m}")),
        };
        // Codex lists the answers it will take here. The field is missing from its stable schema,
        // so it is read by hand. "decline" is never listed but is documented, and works.
        let session_ok = match params["availableDecisions"].as_array() {
            Some(list) => list.iter().any(|d| d == "acceptForSession"),
            None => true,
        };
        let mut choices = vec![Decision::Allow, Decision::Refuse];
        if session_ok {
            choices.insert(1, Decision::AllowForSession);
        }
        // One item can ask more than once, so the JSON-RPC id is the key.
        let request = id.to_string();
        self.approvals.insert(request.clone(), id.clone());
        Ok(vec![Output::Event(Event::ApprovalRequested { request, tool, title, choices })])
    }
}

impl Adapter for Codex {
    fn command(&mut self, command: &Command) -> Result<Vec<Output>, String> {
        Ok(match command {
            Command::Connect => {
                let params = t::InitializeParams {
                    capabilities: None,
                    client_info: t::ClientInfo {
                        name: "openform_trial".into(),
                        title: Some("openform trial".into()),
                        version: "0.0.0".into(),
                    },
                };
                vec![self.request("initialize", params, Pending::Initialize)]
            }
            Command::Start { cwd, model } => {
                let params = json!({
                    "cwd": cwd,
                    "model": model,
                    "approvalPolicy": t::AskForApproval::Untrusted,
                    "sandbox": t::SandboxMode::WorkspaceWrite,
                });
                let params: t::ThreadStartParams = parse(&params)?;
                vec![self.request("thread/start", params, Pending::Open { resumed: false })]
            }
            Command::Resume { cwd, session } => {
                // The limits are sent again: a resumed thread must not fall back to looser defaults.
                let params = json!({
                    "threadId": session,
                    "cwd": cwd,
                    "approvalPolicy": t::AskForApproval::Untrusted,
                    "sandbox": t::SandboxMode::WorkspaceWrite,
                });
                let params: t::ThreadResumeParams = parse(&params)?;
                vec![self.request("thread/resume", params, Pending::Open { resumed: true })]
            }
            Command::Prompt { text } => {
                if self.in_turn {
                    return Err("a turn is already running".into());
                }
                let thread = self.thread.clone().ok_or("no session")?;
                let params: t::TurnStartParams =
                    parse(&json!({ "threadId": thread, "input": [{ "type": "text", "text": text }] }))?;
                self.in_turn = true;
                vec![self.request("turn/start", params, Pending::TurnStart)]
            }
            Command::Answer { request, decision } => {
                let id = self.approvals.remove(request).ok_or("that request is no longer open")?;
                let (answer, outcome) = match decision {
                    Decision::Allow => ("accept", ApprovalOutcome::Allowed),
                    Decision::AllowForSession => ("acceptForSession", ApprovalOutcome::Allowed),
                    Decision::Refuse => ("decline", ApprovalOutcome::Refused),
                };
                vec![
                    Output::Send(json!({ "id": id, "result": { "decision": answer } })),
                    Output::Event(Event::ApprovalClosed { request: request.clone(), outcome }),
                ]
            }
            Command::Stop => {
                if !self.in_turn {
                    return Err("nothing is running".into());
                }
                self.stopping = true;
                match self.turn.clone() {
                    Some(turn) => vec![self.interrupt(turn)],
                    None => {
                        self.stop_when_known = true;
                        vec![]
                    }
                }
            }
        })
    }

    fn receive(&mut self, message: &Value) -> Vec<Output> {
        let id = message.get("id");
        if let Some(method) = message["method"].as_str() {
            let params = &message["params"];
            return match id {
                Some(id) => self.server_request(id, method, params).unwrap_or_else(|e| {
                    vec![
                        Output::Send(json!({ "id": id, "error": { "code": -32601, "message": e } })),
                        Output::Event(Event::Unknown { method: method.into() }),
                    ]
                }),
                None => {
                    self.notification(method, params).unwrap_or_else(|e| vec![protocol_problem(method, e)])
                }
            };
        }
        let Some(pending) = id.and_then(Value::as_i64).and_then(|id| self.pending.remove(&id)) else {
            return vec![protocol_problem("reply", "it matches no request".into())];
        };
        if let Some(error) = message.get("error") {
            let text = error["message"].as_str().unwrap_or("no message").to_string();
            let found = Problem { kind: ProblemKind::Other, message: text };
            if matches!(pending, Pending::TurnStart) {
                let mut out = vec![];
                self.end_turn(TurnOutcome::Failed, Some(found), &mut out);
                return out;
            }
            return vec![Output::Event(Event::Problem { problem: found, retrying: false })];
        }
        self.response(pending, &message["result"]).unwrap_or_else(|e| vec![protocol_problem("reply", e)])
    }
}
