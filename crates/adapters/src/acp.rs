//! The Agent Client Protocol, version 1. Written for `opencode acp`, but nothing
//! here depends on it.
//!
//! ACP leaves much to each agent, so messages are read by hand and field by
//! field. A word that openform does not know costs that word, not the message.

use std::collections::{BTreeMap, BTreeSet};

use openform_contracts::command::CommandError;
use openform_contracts::kinds::{
    AccountChanged, AccountStatus, ApprovalDetails, Body, ConnectionOpened, Decision, FileChange,
    IgnoredReason, Problem, ProblemKind, ToolKind, TurnOutcome,
};
use openform_contracts::stream::PreviewOf;
use serde_json::{Value as Json, json};

use crate::rpc::{Message, NOT_JSON, Rpc};
use crate::turn::{NewTool, Question, Said, Turn};
use crate::{Adapter, Open, Output};

const VERSION: u64 = 1;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Pending {
    Initialize,
    Open,
    Model,
    /// Its reply is what ends the turn.
    Prompt,
}

/// What is known of a tool so far. Agents tell it bit by bit.
#[derive(Default)]
struct Known {
    title: String,
    kind: String,
    input: Json,
    files: Vec<FileChange>,
    output: String,
}

pub struct Acp {
    provider: &'static str,
    rpc: Rpc<Pending>,
    turn: Turn,
    open: Open,
    session: Option<String>,
    tools: BTreeMap<String, Known>,
    /// The agent's names for its messages, in this turn and in earlier ones. ACP
    /// does not name turns, so only these show that a piece of text came late.
    messages: BTreeSet<String>,
    past: BTreeSet<String>,
}

const SKIPPED: &[&str] = &[
    "available_commands_update",
    "config_option_update",
    "current_mode_update",
    "plan",
    "session_info_update",
    "usage_update",
    "user_message_chunk",
];

fn text<'a>(value: &'a Json, name: &str) -> &'a str {
    value[name].as_str().unwrap_or_default()
}

fn owned(value: &Json) -> Option<String> {
    value.as_str().map(str::to_owned)
}

/// What a kind of tool is to openform, and whether the agent has to ask for it.
fn kind(word: &str) -> (ToolKind, bool) {
    match word {
        "execute" => (ToolKind::Command, true),
        "edit" | "delete" | "move" => (ToolKind::Edit, true),
        "fetch" => (ToolKind::Search, true),
        "search" => (ToolKind::Search, false),
        "read" => (ToolKind::Read, false),
        _ => (ToolKind::Other, false),
    }
}

/// ACP has a code for a missing sign-in and none for a usage limit.
fn problem(error: &Json) -> Problem {
    let mut message =
        owned(&error["message"]).unwrap_or_else(|| "The agent did not say what went wrong.".into());
    if let Some(more) = error["data"]["message"].as_str() {
        message = format!("{message}: {more}");
    }
    let kind = if error["code"] == -32000 {
        ProblemKind::SignInNeeded
    } else {
        ProblemKind::Other
    };
    Problem { kind, message }
}

/// The command in a tool's input. Each agent names it as it likes, so this knows
/// the common names. The whole input is kept beside it.
fn command_in(input: &Json) -> Option<String> {
    let command = input.get("command").or_else(|| input.get("cmd"))?;
    match command {
        Json::String(command) => Some(command.clone()),
        Json::Array(words) => {
            let words = words
                .iter()
                .map(|w| w.as_str().map_or_else(|| w.to_string(), str::to_owned));
            Some(words.collect::<Vec<_>>().join(" "))
        }
        _ => None,
    }
}

/// Only a command that ran has an exit code. ACP has no field for it, so this
/// knows the names that agents use.
fn has_exit_code(output: &Json) -> bool {
    [output, &output["metadata"]].iter().any(|place| {
        ["exit", "exit_code", "exitCode"]
            .iter()
            .any(|name| place[*name].is_number())
    })
}

/// ACP sends the text before and after, not a diff.
fn diff(content: &Json) -> FileChange {
    let mut diff = String::new();
    for (sign, name) in [('-', "oldText"), ('+', "newText")] {
        for line in text(content, name).lines() {
            diff.extend([sign]);
            diff.push_str(line);
            diff.push('\n');
        }
    }
    FileChange {
        path: text(content, "path").into(),
        diff: Some(diff),
        left_out_bytes: None,
    }
}

fn content<'a>(call: &'a Json, kind: &'static str) -> impl Iterator<Item = &'a Json> {
    let all = call["content"].as_array().into_iter().flatten();
    all.filter(move |c| c["type"] == kind)
}

fn said_in(call: &Json) -> String {
    content(call, "content")
        .map(|c| text(&c["content"], "text"))
        .collect()
}

fn model_in(options: &Json) -> Option<&Json> {
    options
        .as_array()?
        .iter()
        .find(|o| o["category"] == "model")
}

impl Acp {
    pub fn new(provider: &'static str, open: Open) -> Self {
        Self {
            provider,
            rpc: Rpc::new(true),
            turn: Turn::new(provider),
            open,
            session: None,
            tools: BTreeMap::new(),
            messages: BTreeSet::new(),
            past: BTreeSet::new(),
        }
    }

    fn request(&mut self, method: &str, params: Json, what: Pending) {
        let message = self.rpc.request(method, params, what);
        self.turn.push(Output::Send(message));
    }

    fn unusable(&mut self, kind: ProblemKind, message: impl Into<String>) {
        let message = message.into();
        self.turn.push(Output::Unusable(Problem { kind, message }));
    }

    fn reply(&mut self, to: Pending, result: Result<Json, Json>) {
        let result = match result {
            Ok(result) => result,
            Err(error) => {
                let found = problem(&error);
                return match to {
                    Pending::Prompt => self.end(TurnOutcome::Failed, Some(found)),
                    _ => self.turn.push(Output::Unusable(found)),
                };
            }
        };
        match to {
            Pending::Initialize => self.initialized(&result),
            Pending::Open => {
                if self.session.is_none() {
                    self.session = owned(&result["sessionId"]);
                }
                if self.session.is_none() {
                    let message = "The agent started a session without a name.";
                    return self.unusable(ProblemKind::Protocol, message);
                }
                self.choose_model(&result["configOptions"]);
            }
            Pending::Model => {
                let now =
                    model_in(&result["configOptions"]).and_then(|m| owned(&m["currentValue"]));
                if now == self.open.model {
                    return self.ready(now);
                }
                let wanted = self.open.model.clone().unwrap_or_default();
                let now = now.unwrap_or_else(|| "another model".into());
                let message =
                    format!("openform asked for the model {wanted}, and the agent uses {now}.");
                self.unusable(ProblemKind::Other, message);
            }
            Pending::Prompt => self.finished(&result),
        }
    }

    fn initialized(&mut self, result: &Json) {
        if result["protocolVersion"].as_u64() != Some(VERSION) {
            let message = format!(
                "The agent speaks version {} of ACP, and openform speaks {VERSION}. Install the version that openform offers.",
                result["protocolVersion"]
            );
            return self.unusable(ProblemKind::Protocol, message);
        }
        let agent = &result["agentInfo"];
        let can_resume = result["agentCapabilities"]["sessionCapabilities"]["resume"].is_object();
        self.turn.event(Body::ConnectionOpened(ConnectionOpened {
            provider: self.provider.into(),
            program: owned(&agent["name"]).unwrap_or_else(|| "ACP agent".into()),
            version: owned(&agent["version"]),
            can_resume,
        }));
        self.turn.event(Body::AccountChanged(AccountChanged {
            provider: self.provider.into(),
            status: AccountStatus::NotReported,
        }));
        let mut params = json!({ "cwd": self.open.folder, "mcpServers": [] });
        match self.open.resume.clone() {
            None => self.request("session/new", params, Pending::Open),
            Some(_) if !can_resume => self.unusable(
                ProblemKind::Other,
                "This agent cannot go on with an earlier session. Start a new one.",
            ),
            Some(session) => {
                params["sessionId"] = json!(session);
                self.session = Some(session);
                self.request("session/resume", params, Pending::Open);
            }
        }
    }

    fn choose_model(&mut self, options: &Json) {
        let option = model_in(options);
        let now = option.and_then(|m| owned(&m["currentValue"]));
        let Some(wanted) = self.open.model.clone().filter(|w| Some(w) != now.as_ref()) else {
            return self.ready(now);
        };
        let Some(id) = option.map(|o| o["id"].clone()) else {
            let message = "This agent does not let openform choose the model.";
            return self.unusable(ProblemKind::Other, message);
        };
        let params = json!({ "sessionId": self.session, "configId": id, "value": wanted });
        self.request("session/set_config_option", params, Pending::Model);
    }

    fn ready(&mut self, model: Option<String>) {
        self.turn.push(Output::Ready {
            session: self.session.clone().unwrap_or_default(),
            resumed: self.open.resume.is_some(),
            model,
        });
    }

    fn finished(&mut self, result: &Json) {
        let failed = |kind, message: String| Some(Problem { kind, message });
        let (outcome, problem) = match text(result, "stopReason") {
            "end_turn" => (TurnOutcome::Completed, None),
            "cancelled" => (TurnOutcome::Stopped, None),
            "refusal" => (TurnOutcome::ModelRefused, None),
            "max_tokens" => (
                TurnOutcome::Failed,
                failed(ProblemKind::ContextFull, "The agent ran out of room for its answer. Start a new session, or ask for less at once.".into()),
            ),
            "max_turn_requests" => (
                TurnOutcome::Failed,
                failed(ProblemKind::Other, "The agent reached its limit of steps for one prompt. Send another to go on.".into()),
            ),
            other => (
                TurnOutcome::Failed,
                failed(ProblemKind::Protocol, format!("The agent ended the turn in a way that openform does not know: {other}")),
            ),
        };
        self.end(outcome, problem);
    }

    fn end(&mut self, outcome: TurnOutcome, problem: Option<Problem>) {
        for reply in self.turn.end(outcome, problem) {
            self.turn.push(Output::Send(reply));
        }
        self.tools.clear();
        self.past.append(&mut self.messages);
    }

    fn notice(&mut self, method: &str, params: &Json) {
        if method != "session/update" {
            return self.turn.unknown(method, params.clone());
        }
        if self.session.is_none() || params["sessionId"].as_str() != self.session.as_deref() {
            return self.turn.ignore(method, IgnoredReason::OtherSession);
        }
        let update = &params["update"];
        match text(update, "sessionUpdate") {
            "agent_message_chunk" => self.piece(PreviewOf::Reply, update),
            "agent_thought_chunk" => self.piece(PreviewOf::Thinking, update),
            "tool_call" => self.tool(update, true),
            "tool_call_update" => self.tool(update, false),
            skipped if SKIPPED.contains(&skipped) => {}
            other => self
                .turn
                .unknown(&format!("session/update {other}"), update.clone()),
        }
    }

    fn piece(&mut self, of: PreviewOf, update: &Json) {
        let message = text(update, "messageId");
        if !self.turn.is_running() || self.past.contains(message) {
            return self
                .turn
                .ignore("session/update text", IgnoredReason::OtherTurn);
        }
        if !message.is_empty() {
            self.messages.insert(message.into());
        }
        // Pictures and links have no place in a reply yet.
        self.turn
            .text(of, message, text(&update["content"], "text"));
    }

    /// The first sight of a tool starts it, whichever message that is. Gives false
    /// when it has no place in this turn.
    fn see(&mut self, name: &str, call: &str, update: &Json, new: bool) -> bool {
        if self.turn.is_late(name, call, new) {
            if matches!(text(update, "status"), "in_progress" | "completed") {
                self.turn.still_moves();
            }
            return false;
        }
        let first = !self.tools.contains_key(call);
        let known = self.tools.entry(call.into()).or_default();
        if let Some(input) = update.get("rawInput").filter(|i| !i.is_null()) {
            // Later messages often repeat only a part. OpenCode's question leaves
            // out the folder, for example. The newest value of each field counts.
            match (&mut known.input, input) {
                (Json::Object(old), Json::Object(new)) => old.extend(new.clone()),
                (old, new) => *old = new.clone(),
            }
        }
        let files: Vec<_> = content(update, "diff").map(diff).collect();
        if !files.is_empty() {
            known.files = files;
        }
        // The real command counts for more than what the agent calls it.
        let title = command_in(&known.input).or_else(|| owned(&update["title"]));
        if let Some(title) = title {
            known.title = title;
        }
        let title = if known.title.is_empty() {
            "A tool without a name".into()
        } else {
            known.title.clone()
        };
        if let Some(kind) = update["kind"].as_str() {
            known.kind = kind.into();
        }
        // Grok Build says what kind it is only after the first message.
        let (kind, must_ask) = kind(match &*known.kind {
            "" if command_in(&known.input).is_some() => "execute",
            known => known,
        });
        if first {
            self.turn.tool_started(NewTool {
                call: call.into(),
                kind,
                label: title,
                must_ask,
            });
        } else {
            self.turn.tool_renamed(call, &title);
            self.turn.tool_is(call, kind, must_ask);
        }
        true
    }

    fn tool(&mut self, update: &Json, new: bool) {
        let Some(call) = update["toolCallId"].as_str().filter(|c| !c.is_empty()) else {
            let message = "The agent used a tool without giving it a name.";
            return self.turn.problem(ProblemKind::Protocol, message, false);
        };
        if !self.see("tool call", call, update, new) {
            return;
        }
        let status = text(update, "status");
        let said = said_in(update);
        let runs = self
            .tools
            .get(call)
            .is_some_and(|k| command_in(&k.input).is_some());
        if runs && matches!(status, "in_progress" | "completed") {
            self.output(call, &said);
        }
        match status {
            "in_progress" => self.turn.tool_works(call),
            "completed" => {
                let files = self.tools.remove(call).map(|k| k.files);
                let files = files.filter(|f| !f.is_empty());
                self.turn.tool_ended(call, Said::Completed, files, None);
            }
            "failed" => {
                self.tools.remove(call);
                let why = Some(said).filter(|s| !s.is_empty());
                // Without a sign that it ran, the program itself may have said no.
                let ran = has_exit_code(&update["rawOutput"]);
                self.turn.tool_ended(call, Said::Failed { ran }, None, why);
            }
            _ => {}
        }
    }

    /// Each message carries all of the output so far, so only the rest is new.
    fn output(&mut self, call: &str, all: &str) {
        let Some(known) = self.tools.get_mut(call) else {
            return;
        };
        if let Some(new) = all.strip_prefix(&known.output) {
            let new = new.to_owned();
            known.output = all.into();
            self.turn.tool_output(call, &new);
        }
    }

    fn asked(&mut self, id: &Json, method: &str, params: &Json) {
        if method != "session/request_permission" {
            let reply = self.rpc.not_supported(id, method);
            self.turn.push(Output::Send(reply));
            return self.turn.unknown(method, params.clone());
        }
        let outcome =
            |rpc: &Rpc<Pending>, outcome: Json| rpc.answer(id, json!({ "outcome": outcome }));
        let no = outcome(&self.rpc, json!({ "outcome": "cancelled" }));
        if self.session.is_none() || params["sessionId"].as_str() != self.session.as_deref() {
            self.turn.push(Output::Send(no));
            // One that names no session at all cannot be read either.
            return self.turn.ignore(method, IgnoredReason::OtherSession);
        }
        let asked = &params["toolCall"];
        let call = asked["toolCallId"].as_str().filter(|c| !c.is_empty());
        let (Some(call), Some(options)) = (call, params["options"].as_array()) else {
            self.turn.push(Output::Send(no));
            let message =
                "The agent asked something that openform cannot read. openform refused it.";
            return self.turn.problem(ProblemKind::Protocol, message, false);
        };
        if !self.see(method, call, asked, false) {
            self.turn.push(Output::Send(no));
            return self.turn.still_moves();
        }
        let Some(known) = self.tools.get(call) else {
            return;
        };
        let command = command_in(&known.input);
        let mut files = known.files.clone();
        // For a command, a location is only the folder that it runs in.
        if command.is_none() && asked["kind"] != "execute" {
            for place in asked["locations"].as_array().into_iter().flatten() {
                let path = text(place, "path");
                if !files.iter().any(|f| f.path == path) {
                    files.push(FileChange {
                        path: path.into(),
                        diff: None,
                        left_out_bytes: None,
                    });
                }
            }
        }
        let hosts: Vec<_> = ["url", "uri", "host"]
            .iter()
            .filter_map(|name| owned(&known.input[*name]))
            .collect();
        let details = ApprovalDetails {
            command,
            folder: owned(&known.input["cwd"]),
            reason: owned(&known.input["description"]),
            hosts: (!hosts.is_empty()).then_some(hosts),
            files: (!files.is_empty()).then_some(files),
            extra_access: None,
            raw: json!({ "request": asked, "input": known.input }),
            raw_left_out_bytes: None,
        };
        let option = |kind: &str| {
            let option = options.iter().find(|o| o["kind"] == kind)?;
            let chosen = json!({ "outcome": "selected", "optionId": option["optionId"] });
            Some(outcome(&self.rpc, chosen))
        };
        let mut answers = vec![];
        for (decision, kind) in [
            (Decision::AllowOnce, "allow_once"),
            (Decision::AllowForSession, "allow_always"),
        ] {
            answers.extend(option(kind).map(|reply| (decision, reply)));
        }
        // A person can always say no. "reject_always" is never used for that: one
        // no must not become a rule.
        let refuse = option("reject_once").unwrap_or_else(|| no.clone());
        answers.push((Decision::Refuse, refuse));
        self.turn.asked(Question {
            call: call.into(),
            title: known.title.clone(),
            details,
            answers,
            withdraw: no,
        });
    }
}

impl Adapter for Acp {
    fn connect(&mut self) -> Vec<Output> {
        // No file or terminal access is offered, so the agent uses its own tools,
        // and asks first.
        let params = json!({
            "protocolVersion": VERSION,
            "clientCapabilities": {},
            "clientInfo": { "name": "openform", "version": env!("CARGO_PKG_VERSION") },
        });
        self.request("initialize", params, Pending::Initialize);
        self.turn.take()
    }

    fn can_prompt(&self) -> Result<(), CommandError> {
        Ok(())
    }

    fn prompt(&mut self, text: &str) -> Vec<Output> {
        self.turn.begin();
        let prompt = json!([{ "type": "text", "text": text }]);
        let params = json!({ "sessionId": self.session, "prompt": prompt });
        self.request("session/prompt", params, Pending::Prompt);
        self.turn.take()
    }

    fn stop(&mut self) -> Vec<Output> {
        // Every open question must still be answered after a cancel.
        let replies = self.turn.stop();
        let cancel = self
            .rpc
            .notice("session/cancel", Some(json!({ "sessionId": self.session })));
        self.turn.push(Output::Send(cancel));
        for reply in replies {
            self.turn.push(Output::Send(reply));
        }
        self.turn.take()
    }

    fn receive(&mut self, line: &[u8]) -> Vec<Output> {
        match self.rpc.read(line) {
            Message::Request { id, method, params } => self.asked(&id, &method, &params),
            Message::Notice { method, params } => self.notice(&method, &params),
            Message::Reply { to, result } => self.reply(to, result),
            Message::NotJson(line) => self.turn.unknown(NOT_JSON, line),
            Message::Stray => {
                let message = "The agent answered a question that openform never asked. openform passed over the answer.";
                self.turn.problem(ProblemKind::Protocol, message, false);
            }
        }
        self.turn.take()
    }

    fn turn(&mut self) -> &mut Turn {
        &mut self.turn
    }
}
