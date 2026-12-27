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

struct Approval {
    /// The JSON-RPC id exactly as Codex sent it.
    id: Value,
    /// What we offered. Nothing else may be sent back.
    choices: Vec<Decision>,
}

#[derive(Default)]
pub struct Codex {
    next_id: i64,
    pending: BTreeMap<i64, Pending>,
    approvals: BTreeMap<String, Approval>,
    open_tools: BTreeSet<String>,
    /// Tools that ended during this turn.
    finished: BTreeSet<String>,
    /// What each open file edit would change. The approval itself does not say.
    edits: BTreeMap<String, Vec<FileDetail>>,
    ignored: BTreeSet<(String, IgnoredReason)>,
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

    /// Notes a message we skip, once per method and reason, so repeats do not flood the log.
    fn ignore(&mut self, method: &str, reason: IgnoredReason, out: &mut Vec<Output>) {
        if self.ignored.insert((method.into(), reason)) {
            out.push(Output::Event(Event::Ignored { method: method.into(), reason }));
        }
    }

    /// Whether a message is about our session and the current turn. Codex can run several
    /// sessions in one program, so anything that names another one is not ours to act on.
    fn not_ours(&self, params: &Value) -> Option<IgnoredReason> {
        if let Some(thread) = params["threadId"].as_str()
            && self.thread.as_deref() != Some(thread)
        {
            return Some(IgnoredReason::OtherSession);
        }
        let turn = params["turnId"].as_str().or(params["turn"]["id"].as_str())?;
        // Between our prompt and its reply the id is unknown, and the next turn seen is ours.
        let ours = self.in_turn && self.turn.as_deref().is_none_or(|t| t == turn);
        (!ours).then_some(IgnoredReason::OtherTurn)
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
            // The next two replies carry whole histories. Reading only what we need means a new
            // kind of item in an old session cannot stop us from opening it.
            Pending::Open { resumed } => {
                let session = result["thread"]["id"].as_str().ok_or("the session has no id")?.to_string();
                let model = result["model"].as_str().map(String::from);
                self.thread = Some(session.clone());
                out.push(Output::Event(Event::SessionReady { session, resumed, model }));
            }
            Pending::TurnStart => {
                let id = result["turn"]["id"].as_str().ok_or("the turn has no id")?.to_string();
                if self.in_turn && self.turn.is_none() {
                    self.turn_known(id, &mut out);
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
        self.finished.clear();
        self.edits.clear();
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
                let list =
                    changes.iter().map(|c| FileDetail { path: c.path.clone(), diff: Some(c.diff.clone()) });
                self.edits.insert(id.clone(), list.collect());
                let files: Vec<_> = changes.iter().map(|c| c.path.as_str()).collect();
                (id, ToolKind::Edit, format!("Edit {}", files.join(", ")))
            }
            t::ThreadItem::McpToolCall { id, server, tool, .. } => {
                (id, ToolKind::Other, format!("{server}: {tool}"))
            }
            t::ThreadItem::WebSearch { id, query, .. } => (id, ToolKind::Search, query),
            _ => return,
        };
        if self.finished.contains(&tool) || !self.open_tools.insert(tool.clone()) {
            return self.ignore("item/started", IgnoredReason::AlreadyFinished, out);
        }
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
        if !self.open_tools.remove(&tool) {
            return self.ignore("item/completed", IgnoredReason::AlreadyFinished, out);
        }
        self.finished.insert(tool.clone());
        out.push(Output::Event(Event::ToolEnded { tool, status }));
    }

    fn notification(&mut self, method: &str, params: &Value) -> Result<Vec<Output>, String> {
        let mut out = vec![];
        if SKIPPED.contains(&method) {
            return Ok(out);
        }
        if let Some(reason) = self.not_ours(params) {
            self.ignore(method, reason, &mut out);
            return Ok(out);
        }
        match method {
            "turn/started" => {
                let id = params["turn"]["id"].as_str().ok_or("the turn has no id")?.to_string();
                out.push(Output::Event(Event::TurnStarted));
                if self.turn.is_none() {
                    self.turn_known(id, &mut out);
                }
            }
            "turn/completed" => {
                // Read by hand, because this message must always end the turn. If one new word in
                // it could make it unreadable, the app would wait for ever.
                let turn = &params["turn"];
                let mut found = match &turn["error"] {
                    Value::Null => None,
                    e => Some(parse::<t::TurnError>(e).map(|e| problem(&e)).unwrap_or_else(|_| Problem {
                        kind: ProblemKind::Other,
                        message: e["message"].as_str().unwrap_or("no message").into(),
                    })),
                };
                let outcome = match turn["status"].as_str().unwrap_or("missing") {
                    "completed" => TurnOutcome::Completed,
                    "interrupted" => TurnOutcome::Stopped,
                    "failed" => TurnOutcome::Failed,
                    other => {
                        let message = format!("the turn ended with a status we do not know: {other}");
                        found.get_or_insert(Problem { kind: ProblemKind::Protocol, message });
                        TurnOutcome::Failed
                    }
                };
                self.end_turn(outcome, found, &mut out);
            }
            "item/started" | "item/completed" => match parse::<t::ThreadItem>(&params["item"]) {
                Ok(item) if method == "item/started" => self.item_started(item, &mut out),
                Ok(item) => self.item_completed(item, &mut out),
                Err(_) => {
                    let kind = params["item"]["type"].as_str().unwrap_or("?");
                    out.push(Output::Event(Event::Unknown { method: format!("{method} {kind}") }));
                }
            },
            // Codex closed a question itself, for example because its turn moved on.
            "serverRequest/resolved" => {
                let request = params["requestId"].to_string();
                if self.approvals.remove(&request).is_some() {
                    let outcome = ApprovalOutcome::Withdrawn;
                    out.push(Output::Event(Event::ApprovalClosed { request, outcome }));
                }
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
            m => out.push(Output::Event(Event::Unknown { method: m.into() })),
        }
        Ok(out)
    }

    fn server_request(&mut self, id: &Value, method: &str, params: &Value) -> Vec<Output> {
        let edit = match method {
            "item/commandExecution/requestApproval" => false,
            "item/fileChange/requestApproval" => true,
            // Never leave a request hanging, and never guess an answer.
            _ => {
                let message = format!("openform does not support {method}");
                return vec![
                    Output::Send(json!({ "id": id, "error": { "code": -32601, "message": message } })),
                    Output::Event(Event::Unknown { method: method.into() }),
                ];
            }
        };
        let mut out = vec![];
        if let Some(reason) = self.not_ours(params) {
            out.push(answer(id, "decline"));
            self.ignore(method, reason, &mut out);
            return out;
        }
        if self.stopping || !self.in_turn {
            return vec![answer(id, "cancel")];
        }
        let read = if edit { self.edit_details(params) } else { command_details(params) };
        let (tool, title, details) = match read {
            Ok(read) => read,
            // A question we cannot read is a question nobody can answer safely.
            Err(e) => return vec![answer(id, "decline"), protocol_problem(method, e)],
        };
        // Codex lists the answers it will take, in a field its stable schema leaves out. Without
        // the list we offer only the narrowest pair. Refusing is always possible: "decline" is
        // never listed, but it is documented and works.
        let listed = params["availableDecisions"].as_array();
        let offers = |name: &str| listed.map(|l| l.iter().any(|d| d == name));
        let mut choices = vec![];
        if offers("accept").unwrap_or(true) {
            choices.push(Decision::Allow);
        }
        if offers("acceptForSession").unwrap_or(false) {
            choices.push(Decision::AllowForSession);
        }
        choices.push(Decision::Refuse);
        // One item can ask more than once, so the JSON-RPC id is the key.
        let request = id.to_string();
        self.approvals.insert(request.clone(), Approval { id: id.clone(), choices: choices.clone() });
        vec![Output::Event(Event::ApprovalRequested {
            request,
            tool,
            title,
            details: details.into(),
            choices,
        })]
    }

    fn edit_details(&self, params: &Value) -> Result<(String, String, ApprovalDetails), String> {
        let p: t::FileChangeRequestApprovalParams = parse(params)?;
        let files = self.edits.get(&p.item_id).cloned().unwrap_or_default();
        let title = match (&p.grant_root, files.as_slice()) {
            (Some(root), _) => format!("Write anywhere under {root}"),
            (None, []) => "Change files, without saying which".into(),
            (None, [one]) => format!("Edit {}", one.path),
            (None, many) => format!("Edit {} files", many.len()),
        };
        let extra = p.grant_root.map(|r| format!("Write anywhere under {r} for the rest of the session"));
        let details = ApprovalDetails {
            reason: p.reason,
            files,
            extra_access: extra.into_iter().collect(),
            raw: params.clone(),
            ..Default::default()
        };
        Ok((p.item_id, title, details))
    }
}

fn answer(id: &Value, decision: &str) -> Output {
    Output::Send(json!({ "id": id, "result": { "decision": decision } }))
}

fn command_details(params: &Value) -> Result<(String, String, ApprovalDetails), String> {
    let p: t::CommandExecutionRequestApprovalParams = parse(params)?;
    let network = &params["networkApprovalContext"];
    let hosts: Vec<String> = network["host"]
        .as_str()
        .map(|h| format!("{}://{h}", network["protocol"].as_str().unwrap_or("unknown")))
        .into_iter()
        .collect();
    // Also missing from the stable schema, and it widens what the command may touch.
    let extra = &params["additionalPermissions"];
    let extra_access = if extra.is_null() { vec![] } else { vec![format!("Extra permissions: {extra}")] };
    let title = match (hosts.first(), &p.command) {
        (Some(host), _) => format!("Connect to {host}"),
        (None, Some(command)) => command.clone(),
        (None, None) => "Run something, without saying what".into(),
    };
    let details = ApprovalDetails {
        command: p.command,
        folder: params["cwd"].as_str().map(String::from),
        reason: p.reason,
        hosts,
        files: vec![],
        extra_access,
        raw: params.clone(),
    };
    Ok((p.item_id, title, details))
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
                let open = self.approvals.get(request).ok_or("that request is no longer open")?;
                if !open.choices.contains(decision) {
                    return Err("Codex does not offer that choice".into());
                }
                let (word, outcome) = match decision {
                    Decision::Allow => ("accept", ApprovalOutcome::Allowed),
                    Decision::AllowForSession => ("acceptForSession", ApprovalOutcome::Allowed),
                    Decision::Refuse => ("decline", ApprovalOutcome::Refused),
                };
                let reply = answer(&open.id, word);
                self.approvals.remove(request);
                vec![reply, Output::Event(Event::ApprovalClosed { request: request.clone(), outcome })]
            }
            Command::Stop => {
                if !self.in_turn {
                    return Err("nothing is running".into());
                }
                self.stopping = true;
                let mut out = vec![];
                // Close the questions first, so that no late "allow" can slip in after a stop.
                for (request, open) in std::mem::take(&mut self.approvals) {
                    out.push(answer(&open.id, "cancel"));
                    let outcome = ApprovalOutcome::Withdrawn;
                    out.push(Output::Event(Event::ApprovalClosed { request, outcome }));
                }
                match self.turn.clone() {
                    Some(turn) => out.push(self.interrupt(turn)),
                    None => self.stop_when_known = true,
                }
                out
            }
        })
    }

    fn receive(&mut self, message: &Value) -> Vec<Output> {
        let id = message.get("id");
        if let Some(method) = message["method"].as_str() {
            let params = &message["params"];
            return match id {
                Some(id) => self.server_request(id, method, params),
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
            // "cancel" can end the turn before our interrupt arrives. Then there is nothing to report.
            if matches!(pending, Pending::Interrupt) && !self.in_turn {
                return vec![];
            }
            return vec![Output::Event(Event::Problem { problem: found, retrying: false })];
        }
        self.response(pending, &message["result"]).unwrap_or_else(|e| vec![protocol_problem("reply", e)])
    }
}
