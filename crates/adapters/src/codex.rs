//! Codex app-server 0.180.0, v2 protocol.
//!
//! Messages are read by hand, field by field, because Codex's own schema is
//! strict: one new word in a message could make all of it unreadable, and then a
//! turn would never end.

use std::collections::HashMap;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use openform_contracts::command::{CommandError, ErrorCode};
use openform_contracts::kinds::{
    AccountChanged, AccountStatus, ApprovalDetails, Body, ConnectionOpened, Decision, FileChange,
    IgnoredReason, ModelPicked, ModelsListed, OfferedModel, Problem, ProblemKind, ToolKind,
    TurnOutcome, WorkSize,
};
use openform_contracts::stream::PreviewOf;
use serde_json::{Value as Json, json};

use crate::attached::{Attached, Kind};
use crate::ordinary;
use crate::paths::{Files, Now, cannot_show, diff, links, whole};
use crate::pick;
use crate::rpc::{Message, NOT_JSON, Rpc};
use crate::turn::{About, NewTool, Question, Said, Turn, error};
use crate::usage;
use crate::{Access, Adapter, Open, Output, limits};

pub const NAME: &str = "codex";

#[derive(Debug, Clone, Copy, PartialEq)]
enum Pending {
    /// Stop for a helper. Whatever comes back, the lead's own Stop counts.
    Helper,
    Initialize,
    Account,
    Open,
    Settings,
    Models,
    /// The session was archived, and is brought back to go on with it.
    Unarchive,
    Archive,
    Prompt,
    Add,
    Interrupt,
}

/// The names that a helper can go by, as openform's words to the lead give them.
const HELPERS: [&str; 8] = [
    "research", "brief", "model", "circuit", "code", "assembly", "brand", "test",
];

const LEAD: &str = "I ask you to use sub-agents (spawn_agent) for all work in openform. If your task begins with an agent's name and a colon, such as \"model: \", you are that sub-agent: do the task yourself. Otherwise you are the chat agent, an orchestrator: delegate every change to the product and every look into the project, however small, and read only the Brief yourself.";

#[derive(Default)]
struct Helper {
    name: Option<String>,
    /// Its turn that runs.
    turn: Option<String>,
}

pub struct Codex {
    /// The helpers that this session started, by their thread.
    helpers: HashMap<String, Helper>,
    files: Arc<dyn Files>,
    rpc: Rpc<Pending>,
    turn: Turn,
    open: Open,
    /// What Codex lists, while openform picks the model for each request.
    models: Vec<pick::Listed>,
    /// The model of the user's own, from the settings of their Codex.
    own_model: Option<String>,
    /// The largest work so far. The model never gets smaller within a chat,
    /// because another model reads the whole conversation again.
    reached: Option<WorkSize>,
    account: Option<AccountStatus>,
    /// Whether it was told to open the session.
    opening: bool,
    unarchived: bool,
    /// Whether this chat holds a request, now or from an earlier time.
    used: bool,
    /// The request to archive, until its answer comes.
    leaving: Option<Json>,
    /// Codex's own names. A thread is a session.
    thread: Option<String>,
    current: Option<String>,
    /// The pictures of the words that are sent next.
    pictures: Vec<String>,
    /// Turns that ended. Anything late from them is passed over, also while the
    /// next turn's name is not known yet.
    past: BTreeSet<String>,
    /// Stop was pressed before Codex told us the turn's name.
    stop_when_known: bool,
    /// Set once the user was told that openform's tools are missing.
    no_tools: bool,
    /// What each open edit would change. The question itself does not say.
    edits: BTreeMap<String, Json>,
    /// The command of each open tool.
    commands: BTreeMap<String, String>,
}

/// Whose a message is, when it is not about the turn that runs.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Others {
    Past(IgnoredReason),
    /// Codex began to work without a prompt.
    New,
}

const STARTED: &str = "mcpServer/startupStatus/updated";

/// Messages that openform has no use for yet.
const SKIPPED: &[&str] = &[
    "app/list/updated",
    "configWarning",
    "deprecationNotice",
    "item/commandExecution/terminalInteraction",
    "item/fileChange/outputDelta",
    "item/fileChange/patchUpdated",
    "item/reasoning/summaryPartAdded",
    "remoteControl/status/changed",
    "skills/changed",
    "thread/closed",
    "thread/goal/cleared",
    "thread/name/updated",
    "thread/settings/updated",
    "thread/started",
    "thread/status/changed",
    "thread/unarchived",
    "thread/tokenUsage/updated",
    "turn/diff/updated",
    "warning",
];
/// Parts of a turn that are not tools. What the agent says arrives as pieces.
const NOT_TOOLS: &[&str] = &[
    "agentMessage",
    "contextCompaction",
    "enteredReviewMode",
    "exitedReviewMode",
    "hookPrompt",
    "plan",
    "reasoning",
    "userMessage",
];

/// The service that a ChatGPT plan is for, as Codex names it.
const OPENAI: &str = "openai";
/// "Manual": Codex asks openform before nearly every command.
const ASK: &str = "untrusted";
/// "Auto": Codex works in its sandbox, and its own reviewer decides on what would
/// leave it (record 0060).
const OWN: &str = "on-request";
const REVIEWER: &str = "auto_review";
const SANDBOX: &str = "workspace-write";

fn text<'a>(value: &'a Json, name: &str) -> &'a str {
    value[name].as_str().unwrap_or_default()
}

fn owned(value: &Json) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn problem(error: &Json) -> Problem {
    // A plain word, or an object with one field that carries more.
    let info = &error["codexErrorInfo"];
    let name = match info {
        Json::String(name) => name.as_str(),
        Json::Object(fields) => fields.keys().next().map_or("", String::as_str),
        _ => "",
    };
    let kind = match (name, info[name]["httpStatusCode"].as_u64()) {
        ("unauthorized", _) | (_, Some(401)) => ProblemKind::SignInNeeded,
        ("usageLimitExceeded" | "rateLimitExceeded" | "sessionBudgetExceeded", _)
        | (_, Some(429)) => ProblemKind::UsageLimit,
        (name, _) if name.ends_with("SpendLimitExceeded") => ProblemKind::UsageLimit,
        ("serverOverloaded" | "flexUnavailable" | "policyCapacityUnavailable", _) => {
            ProblemKind::Overloaded
        }
        ("contextWindowExceeded", _) => ProblemKind::ContextFull,
        (
            "httpConnectionFailed"
            | "responseStreamConnectionFailed"
            | "responseStreamDisconnected"
            | "responseTooManyFailedAttempts",
            _,
        ) => ProblemKind::Network,
        _ => ProblemKind::Other,
    };
    let message = owned(&error["message"]);
    Problem {
        kind,
        // It can repeat a part of the key.
        message: message.map_or_else(
            || "Codex did not say what went wrong.".into(),
            |message| limits::clean(&message),
        ),
    }
}

fn name(value: &Json) -> Option<String> {
    value.as_str().filter(|n| !n.is_empty()).map(limits::name)
}

fn protocol(message: String) -> Problem {
    Problem {
        kind: ProblemKind::Protocol,
        message,
    }
}

impl Codex {
    pub fn new(open: Open, files: Arc<dyn Files>) -> Self {
        Self {
            helpers: HashMap::new(),
            files,
            rpc: Rpc::new(false),
            turn: Turn::new(NAME),
            open,
            models: Vec::new(),
            reached: None,
            own_model: None,
            account: None,
            opening: false,
            unarchived: false,
            used: false,
            leaving: None,
            thread: None,
            current: None,
            pictures: vec![],
            past: BTreeSet::new(),
            stop_when_known: false,
            no_tools: false,
            edits: BTreeMap::new(),
            commands: BTreeMap::new(),
        }
    }

    fn request(&mut self, method: &str, params: Json, what: Pending) {
        let message = self.rpc.request(method, params, what);
        self.turn.push(Output::Send(message));
    }

    fn models_listed(&mut self, result: &Json) {
        let all = pick::listed(result);
        if all.is_empty() {
            return self.open_once();
        }
        self.turn.event(Body::ModelsListed(ModelsListed {
            provider: NAME.into(),
            models: all
                .iter()
                .map(|m| OfferedModel {
                    id: m.name.clone(),
                    name: m.title.clone(),
                })
                .collect(),
        }));
        let off = self.open.models_off.as_deref().unwrap_or_default();
        self.models = all.into_iter().filter(|m| !off.contains(&m.name)).collect();
        if self.models.is_empty() {
            return self.unusable(
                ProblemKind::Other,
                "Every model of Codex is switched off. Switch one on where Codex is set up in openform.",
            );
        }
        self.open_once();
    }

    fn off(&self, model: &str) -> bool {
        let off = self.open.models_off.as_deref().unwrap_or_default();
        off.iter().any(|one| one == model)
    }

    /// What stands in for a model that is off: what Codex would use by itself, when
    /// that may be used, and else another that may.
    fn instead(&self) -> Option<String> {
        let by_itself = self.open.model.as_ref().or(self.own_model.as_ref());
        let held = match by_itself {
            Some(model) => self.off(model),
            // Its default is off when it is not among those that may be used.
            None => !self.models.is_empty() && !self.models.iter().any(pick::Listed::is_default),
        };
        held.then(|| pick::pick(&self.models, WorkSize::Hard))
            .flatten()
            .map(|(model, _)| model)
    }

    fn approvals(&self) -> (&'static str, &'static str) {
        match self.open.every_change {
            true => (ASK, "user"),
            false => (OWN, REVIEWER),
        }
    }

    /// The limits are sent with every start. A resumed session must not fall back
    /// to looser ones from a settings file.
    fn open(&mut self) {
        let (policy, reviewer) = self.approvals();
        let mut params = json!({
            "cwd": self.open.folder,
            "approvalPolicy": policy,
            "approvalsReviewer": reviewer,
            "sandbox": SANDBOX,
        });
        // Only the chat's agent leads. Codex sends helpers only when asked to outright,
        // and helpers get these too.
        if self.open.chats {
            params["developerInstructions"] = json!(LEAD);
        }
        if let Some(model) = self.instead().or_else(|| self.open.model.clone()) {
            params["model"] = json!(model);
        }
        // openform's own tools. They only read, and say so, and then Codex runs
        // them without a question.
        // A long chat is made shorter at about this many tokens. Codex takes less for
        // a model with a smaller window.
        params["config"] = json!({ "model_auto_compact_token_limit": 170_000 });
        if let Some((program, args)) = self.open.server() {
            // A check builds shapes and runs the product, which takes longer than
            // the minute that Codex gives a tool.
            let mut server = json!({ "command": program, "args": args, "tool_timeout_sec": 300 });
            if let Some(at) = &self.open.asks {
                server["env"] = json!({
                    (crate::TOOLS_ASKS): at.folder,
                    (crate::TOOLS_ASKS_KEY): at.key,
                });
            }
            params["config"]["mcp_servers"] = json!({ (crate::TOOLS_SERVER): server });
        }
        // In "Auto" what the sandbox allows runs unseen, so the user's own Codex
        // settings may not widen it.
        if !self.open.every_change {
            params["config"]["sandbox_workspace_write"] =
                json!({ "network_access": false, "writable_roots": [] });
        }
        let method = if let Some(thread) = &self.open.resume {
            params["threadId"] = json!(thread);
            "thread/resume"
        } else {
            "thread/start"
        };
        self.request(method, params, Pending::Open);
    }

    fn interrupt(&mut self, turn: &str) {
        let params = json!({ "threadId": self.thread, "turnId": turn });
        self.request("turn/interrupt", params, Pending::Interrupt);
        // Stop is for the helpers as well.
        let helpers: Vec<_> = self
            .helpers
            .iter()
            .filter_map(|(thread, h)| {
                Some(json!({ "threadId": thread, "turnId": h.turn.as_ref()? }))
            })
            .collect();
        for params in helpers {
            self.request("turn/interrupt", params, Pending::Helper);
        }
    }

    /// Whether a message is about another session or another turn. Codex can run
    /// several sessions in one program, and can start turns and helpers by itself.
    fn not_ours(&self, method: &str, params: &Json) -> Option<Others> {
        let thread = params["threadId"].as_str();
        // One of its own helpers works for the turn that runs, never outside it.
        if thread.is_some_and(|thread| self.helpers.contains_key(thread)) {
            return (!self.turn.is_running()).then_some(Others::New);
        }
        if thread.is_some_and(|thread| self.thread.as_deref() != Some(thread)) {
            // openform opened no other, and no step of ours started it.
            let works = method == "turn/started" || method.starts_with("item/");
            return Some(if works {
                Others::New
            } else {
                Others::Past(IgnoredReason::OtherSession)
            });
        }
        let turn = params["turnId"]
            .as_str()
            .or(params["turn"]["id"].as_str())?;
        if self.past.contains(turn) {
            return Some(Others::Past(IgnoredReason::OtherTurn));
        }
        let ours = self.turn.is_running() && self.current.as_ref().is_none_or(|now| now == turn);
        (!ours).then_some(Others::New)
    }

    fn known(&mut self, turn: &str) {
        if self.current.is_some() || !self.turn.is_running() || self.past.contains(turn) {
            return;
        }
        self.current = Some(turn.into());
        let thread = self.thread.clone().unwrap_or_default();
        self.turn.named(&thread, turn);
        if std::mem::take(&mut self.stop_when_known) {
            self.interrupt(turn);
        }
    }

    fn end(&mut self, outcome: TurnOutcome, problem: Option<Problem>) {
        for reply in self.turn.end(outcome, problem) {
            self.turn.push(Output::Send(reply));
        }
        self.past.extend(self.current.take());
        self.stop_when_known = false;
        self.edits.clear();
        self.commands.clear();
    }

    fn unusable(&mut self, kind: ProblemKind, message: impl Into<String>) {
        let message = message.into();
        self.turn.push(Output::Unusable(Problem { kind, message }));
    }

    fn reply(&mut self, to: Pending, result: Result<Json, Json>) {
        let result = match result {
            Ok(result) => result,
            Err(error) => return self.refused(to, &error),
        };
        match to {
            Pending::Initialize => {
                // "openform/0.180.0 (Ubuntu ...)"
                let version = text(&result, "userAgent").split(['/', ' ']).nth(1);
                self.turn.event(Body::ConnectionOpened(ConnectionOpened {
                    provider: NAME.into(),
                    program: "Codex".into(),
                    version: version.map(str::to_owned),
                    can_resume: true,
                }));
                let ready = self.rpc.notice("initialized", None);
                self.turn.push(Output::Send(ready));
                // The session waits until it is clear who pays.
                self.request("account/read", json!({}), Pending::Account);
            }
            Pending::Account => {
                // Only the fact is kept. The reply also holds an email address.
                let status = match (
                    result["account"].is_object(),
                    result["requiresOpenaiAuth"].as_bool(),
                ) {
                    // An account may be there, and is not what it uses.
                    (_, Some(false)) => AccountStatus::NotNeeded,
                    (true, _) => AccountStatus::SignedIn,
                    (false, Some(true)) => AccountStatus::SignedOut,
                    (false, None) => AccountStatus::NotReported,
                };
                if self.account.replace(status) != Some(status) {
                    self.turn.event(Body::AccountChanged(AccountChanged {
                        provider: NAME.into(),
                        status,
                    }));
                }
                if let Some(why) = self.pays_otherwise(&result, status) {
                    return self.unusable(ProblemKind::SignInNeeded, why);
                }
                // Before the session, so that the first request finds the list.
                if self.open.pick_models || self.open.models_off.is_some() {
                    let folder = json!({ "cwd": self.open.folder });
                    self.request("config/read", folder, Pending::Settings);
                } else {
                    self.open_once();
                }
            }
            Pending::Open => self.opened(&result),
            Pending::Unarchive => self.open(),
            Pending::Archive => {}
            Pending::Settings => {
                self.own_model = owned(&result["config"]["model"]);
                self.request("model/list", json!({}), Pending::Models);
            }
            Pending::Models => self.models_listed(&result),
            Pending::Prompt => {
                if let Some(turn) = result["turn"]["id"].as_str() {
                    self.known(turn);
                    // Another one began just before the prompt.
                    if self.turn.is_running() && self.current.as_deref() != Some(turn) {
                        self.turn.unasked_turn();
                    }
                }
            }
            Pending::Add => self.turn.push(Output::Added(true)),
            Pending::Interrupt | Pending::Helper => {}
        }
    }

    /// Whether Codex would use something else than what the user chose. openform cannot
    /// tell it which, as only the user's own Codex holds the sign-in and the key.
    fn pays_otherwise(&self, read: &Json, status: AccountStatus) -> Option<&'static str> {
        // Then nothing is paid, and the user is told to sign in.
        if status == AccountStatus::SignedOut {
            return None;
        }
        let plan = status == AccountStatus::SignedIn && read["account"]["type"] == "chatgpt";
        let key = status == AccountStatus::SignedIn && read["account"]["type"] == "apiKey";
        match self.open.access {
            // Its settings can name an address of the user's own, which no plan covers.
            Access::Key if key || status == AccountStatus::NotNeeded => None,
            Access::Key => Some(
                "You chose to use a key, and your Codex would use its ChatGPT account. Sign in with the key in Codex, as its card under AI connections says, or choose your plan.",
            ),
            Access::Account if plan => None,
            _ => Some(
                "You chose your ChatGPT plan, and your Codex would use something else. Press Sign in under AI connections, or choose the key.",
            ),
        }
    }

    fn open_once(&mut self) {
        if !self.opening {
            self.opening = true;
            self.open();
        }
    }

    /// The reply also carries the whole earlier conversation, which is not read.
    fn opened(&mut self, result: &Json) {
        let Some(thread) = result["thread"]["id"].as_str() else {
            return self.unusable(
                ProblemKind::Protocol,
                "Codex started a session without a name.",
            );
        };
        // What was asked for is not proof. A company's settings can overrule it.
        let sandbox = text(&result["sandbox"], "type");
        // A company may keep the reviewer to the user, and then Codex asks openform.
        let (policy, reviewer) = self.approvals();
        let got = &result["approvalsReviewer"];
        let asks = result["approvalPolicy"] == policy && (got == reviewer || got == "user");
        let open_net = !self.open.every_change && result["sandbox"]["networkAccess"] == true;
        let held = matches!(sandbox, "workspaceWrite" | "readOnly") && !open_net;
        if !asks || !held {
            let what = if asks {
                "stay inside its sandbox"
            } else {
                "ask the user first"
            };
            return self.unusable(
                ProblemKind::Other,
                format!("Codex did not agree to {what}, so openform did not start it. Look in Codex's settings for a rule that overrules this, or ask whoever manages this computer."),
            );
        }
        self.turn.own_checks(!self.open.every_change);
        // Its settings can name a service of the user's own that also takes the ChatGPT
        // sign-in. Then the account looks right, and that service can use its own key.
        if self.open.access == Access::Account && result["modelProvider"] != OPENAI {
            return self.unusable(
                ProblemKind::Other,
                "You chose your ChatGPT plan, and the settings of your Codex name another service than OpenAI's. Take `model_provider` out of them, or choose the key.",
            );
        }
        self.thread = Some(thread.into());
        // A model of the user's own, from the settings of their Codex, stays.
        self.turn.push(Output::Ready {
            session: thread.into(),
            resumed: self.open.resume.is_some(),
            model: owned(&result["model"]),
        });
    }

    /// Whether Codex keeps nothing of the session to go on with. It writes a session
    /// down at its first turn, so that is so for one that nobody has used. The words are
    /// those of 0.167.0 and 0.180.0, and any other refusal stays one.
    fn has_nothing(&self, error: &Json) -> bool {
        self.open.resume.as_ref().is_some_and(|thread| {
            error["code"] == -32600
                && error["message"] == format!("no rollout found for thread id {thread}")
        })
    }

    /// The words are those of 0.167.0 for a session that the user archived in Codex.
    fn is_archived(&self, error: &Json) -> bool {
        self.open.resume.as_ref().is_some_and(|thread| {
            let said = format!("session {thread} is archived.");
            error["code"] == -32600 && text(error, "message").starts_with(&said)
        })
    }

    /// Another Codex program writes to it. Beginning anew would split the chat.
    fn is_open_elsewhere(&self, error: &Json) -> bool {
        self.open.resume.as_ref().is_some_and(|thread| {
            let said = format!("thread {thread} already has an active writer");
            error["code"] == -32600 && error["message"] == said
        })
    }

    fn refused(&mut self, to: Pending, error: &Json) {
        if matches!(to, Pending::Open) && self.is_archived(error) && !self.unarchived {
            self.unarchived = true;
            let params = json!({ "threadId": self.open.resume });
            return self.request("thread/unarchive", params, Pending::Unarchive);
        }
        if matches!(to, Pending::Open) && self.is_open_elsewhere(error) {
            return self.unusable(
                ProblemKind::Other,
                "This chat is open in another Codex window or program. Close it there, then try again.",
            );
        }
        if matches!(to, Pending::Open) && self.has_nothing(error) {
            // With the same limits, model and payer as before.
            self.open.resume = None;
            return self.open();
        }
        let found = problem(error);
        match to {
            Pending::Initialize | Pending::Open | Pending::Unarchive => {
                self.turn.push(Output::Unusable(found));
            }
            Pending::Prompt => self.end(TurnOutcome::Failed, Some(found)),
            Pending::Account => self.unusable(
                found.kind,
                format!(
                    "Codex does not say whether it uses your plan or a key: {}",
                    found.message
                ),
            ),
            // The turn can end before the interrupt arrives. If it did not, the
            // deadline for Stop sees to it.
            // No turn runs, or one that takes nothing more, such as a review.
            Pending::Add => self.turn.push(Output::Added(false)),
            Pending::Archive => {}
            Pending::Interrupt | Pending::Helper => {}
            // With a model switched off, its own might be that one.
            Pending::Settings | Pending::Models
                if self
                    .open
                    .models_off
                    .as_ref()
                    .is_some_and(|off| !off.is_empty()) =>
            {
                let why = found.message;
                self.unusable(
                    found.kind,
                    format!("Codex does not say which models it has, so openform cannot keep off the ones you switched off: {why}"),
                );
            }
            // Without them Codex goes on with its own model.
            Pending::Settings | Pending::Models => self.open_once(),
        }
    }

    fn notice(&mut self, method: &str, params: &Json) {
        if method == STARTED {
            let ours = self.open.tools.is_some() && params["name"] == crate::TOOLS_SERVER;
            if ours && params["status"] == "failed" && !std::mem::replace(&mut self.no_tools, true)
            {
                let message = "openform's tools did not start, so the agent works without them.";
                self.turn.problem(ProblemKind::Other, message, false);
            }
            return;
        }
        if SKIPPED.contains(&method) {
            return;
        }
        // A helper can still be closing when the lead's turn is over, above all after
        // Stop. Only new work of its own counts against it.
        if !self.turn.is_running()
            && !matches!(method, "turn/started" | "item/started")
            && let Some(helper) = params["threadId"]
                .as_str()
                .and_then(|thread| self.helpers.get_mut(thread))
        {
            if method == "turn/completed" {
                helper.turn = None;
            }
            return;
        }
        if let Some(others) = self.not_ours(method, params) {
            let Others::Past(reason) = others else {
                return self.turn.unasked_turn();
            };
            self.turn.ignore(method, reason);
            let item = text(&params["item"], "type");
            let tool = method == "item/commandExecution/outputDelta"
                || matches!(item, "commandExecution" | "fileChange");
            if reason == IgnoredReason::OtherTurn && tool {
                self.turn.still_moves();
            }
            if method == "item/completed" {
                self.turn
                    .is_over(&limits::name(text(&params["item"], "id")));
            }
            return;
        }
        let delta = text(params, "delta");
        let item = &*limits::name(text(params, "itemId"));
        let thread = params["threadId"].as_str().unwrap_or_default();
        if let Some(helper) = self.helpers.get_mut(thread) {
            // Only its steps are shown. What it says and its turns are for the lead.
            match method {
                "turn/started" => helper.turn = owned(&params["turn"]["id"]),
                "turn/completed" => helper.turn = None,
                "item/started" | "item/completed" => {
                    let kind = text(&params["item"], "type");
                    if matches!(
                        kind,
                        "commandExecution" | "fileChange" | "mcpToolCall" | "webSearch"
                    ) {
                        let name = helper.name.clone();
                        self.item(&params["item"], method == "item/completed", name);
                    }
                }
                "item/commandExecution/outputDelta" => self.turn.tool_output(item, delta),
                "serverRequest/resolved" => {
                    let id = &params["requestId"];
                    self.turn.withdrawn(|reply| reply["id"] == *id);
                }
                _ => {}
            }
            return;
        }
        match method {
            "account/updated" => self.request("account/read", json!({}), Pending::Account),
            "account/rateLimits/updated" => {
                // With a key there is no plan to count.
                if self.open.access == Access::Account
                    && let Some(used) = usage::codex(NAME, &params["rateLimits"])
                {
                    self.turn.event(Body::UsageReported(used));
                }
            }
            "turn/started" => {
                if let Some(turn) = params["turn"]["id"].as_str() {
                    self.known(turn);
                }
            }
            "turn/plan/updated" => self.turn.plan(&params["plan"], "step"),
            // This must always end the turn, whatever it says.
            "turn/completed" => self.completed(&params["turn"]),
            "item/started" | "item/completed" => {
                self.item(&params["item"], method == "item/completed", None);
            }
            // Codex closed a question itself, for example because its turn moved on.
            "serverRequest/resolved" => {
                let id = &params["requestId"];
                self.turn.withdrawn(|reply| reply["id"] == *id);
            }
            "item/agentMessage/delta" => self.turn.text(PreviewOf::Reply, item, delta),
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                self.turn.text(PreviewOf::Thinking, item, delta);
            }
            "item/commandExecution/outputDelta" => self.turn.tool_output(item, delta),
            "error" => {
                // The last error also comes with the turn's end.
                if params["willRetry"] == true {
                    let Problem { kind, message } = problem(&params["error"]);
                    self.turn.problem(kind, &message, true);
                }
            }
            // Its reviewer at work. What it allows or refuses shows on the step.
            "item/autoApprovalReview/started" | "item/autoApprovalReview/completed" => {}
            _ => self.turn.unknown(method, params.clone()),
        }
    }

    fn completed(&mut self, turn: &Json) {
        // Stop can come before anything named it.
        self.past.extend(owned(&turn["id"]));
        let found = (!turn["error"].is_null()).then(|| problem(&turn["error"]));
        match text(turn, "status") {
            "completed" => self.end(TurnOutcome::Completed, found),
            "interrupted" => self.end(TurnOutcome::Stopped, found),
            "failed" => self.end(TurnOutcome::Failed, found),
            other => {
                let unknown =
                    format!("Codex ended the turn in a way that openform does not know: {other}");
                let found = found.unwrap_or_else(|| protocol(unknown));
                self.end(TurnOutcome::Failed, Some(found));
            }
        }
    }

    fn item(&mut self, item: &Json, ended: bool, agent: Option<String>) {
        let kind = text(item, "type");
        if kind == "collabAgentToolCall" {
            // Its threads are known from here on. The lead begins a helper's task
            // with the name that it goes by, such as "model:".
            let task = text(item, "prompt");
            let name = task
                .split_once(':')
                .map(|(name, _)| name.trim().to_lowercase());
            let name = name.filter(|name| HELPERS.contains(&name.as_str()));
            for thread in item["receiverThreadIds"].as_array().into_iter().flatten() {
                if let Some(thread) = owned(thread) {
                    let helper = self.helpers.entry(thread).or_default();
                    helper.name = helper.name.take().or_else(|| name.clone());
                }
            }
            return;
        }
        if NOT_TOOLS.contains(&kind) {
            return;
        }
        let (tool, label, must_ask) = match kind {
            "commandExecution" => (ToolKind::Command, text(item, "command").to_owned(), true),
            "fileChange" => {
                let (title, _) = changes(&item["changes"], &|_| false)
                    .unwrap_or_else(|| ("Change files".into(), vec![]));
                (ToolKind::Edit, title, true)
            }
            "mcpToolCall" => {
                let label = format!("{}: {}", text(item, "server"), text(item, "tool"));
                (ToolKind::Other, label, false)
            }
            "webSearch" => (ToolKind::Web, text(item, "query").to_owned(), false),
            other => return self.turn.unknown(&format!("item {other}"), item.clone()),
        };
        let Some(call) = &name(&item["id"]) else {
            let message = "Codex used a tool without giving it a name.";
            return self.turn.problem(ProblemKind::Protocol, message, false);
        };
        let message = if ended {
            "item/completed"
        } else {
            "item/started"
        };
        if self.turn.is_late(message, call, !ended) {
            return;
        }
        if !self.turn.has_open(call) {
            // An old name can be used again.
            self.edits.remove(call);
            self.commands.remove(call);
            self.turn.tool_started(NewTool {
                call: call.clone(),
                kind: tool,
                label,
                must_ask,
                agent,
            });
        }
        let changed = match tool {
            ToolKind::Edit => {
                let now = item["changes"].clone();
                let before = self.edits.insert(call.clone(), now.clone());
                before.is_some_and(|before| before != now)
            }
            ToolKind::Command => {
                let now = text(item, "command").to_owned();
                let before = self.commands.insert(call.clone(), now.clone());
                before.is_some_and(|before| before != now)
            }
            _ => false,
        };
        if changed && self.turn.changed(call) {
            return;
        }
        if !ended {
            return self.turn.tool_works(call);
        }
        let exit = item["exitCode"].as_i64();
        let said = match text(item, "status") {
            "completed" => Said::Completed,
            "declined" => Said::Declined,
            _ if kind == "webSearch" => Said::Completed,
            // Only a command that ran has an exit code.
            _ => Said::Failed {
                ran: exit.is_some(),
            },
        };
        let changed = (said == Said::Completed && tool == ToolKind::Edit)
            .then(|| changes(&item["changes"], &|_| false))
            .flatten()
            .map(|(_, files)| files);
        let summary = exit
            .filter(|code| *code != 0)
            .map(|c| format!("Exit code {c}"))
            .or_else(|| own_answer(item));
        // A server of the user's own by this name moves nothing on screen.
        let ours = self.open.tools.is_some() && item["server"] == crate::TOOLS_SERVER;
        if ours && item["tool"] == "show" {
            self.turn.tool_shows(call, &item["arguments"]);
        }
        self.edits.remove(call);
        self.commands.remove(call);
        self.turn.tool_ended(call, said, changed, summary);
    }

    fn asked(&mut self, id: &Json, method: &str, params: &Json) {
        let edit = match method {
            "item/commandExecution/requestApproval" => false,
            "item/fileChange/requestApproval" => true,
            _ => {
                let reply = self.rpc.not_supported(id, method);
                self.turn.push(Output::Send(reply));
                return self.turn.unknown(method, params.clone());
            }
        };
        let say = |rpc: &Rpc<Pending>, word: &str| rpc.answer(id, json!({ "decision": word }));
        let no = say(&self.rpc, "decline");
        if let Some(others) = self.not_ours(method, params) {
            self.turn.push(Output::Send(no));
            let Others::Past(reason) = others else {
                return self.turn.unasked_turn();
            };
            self.turn.ignore(method, reason);
            if reason == IgnoredReason::OtherTurn {
                self.turn.still_moves();
            }
            return;
        }
        let Some(call) = &name(&params["itemId"]) else {
            return self.turn.refuse(None, no, "openform cannot read");
        };
        if self.turn.is_late(method, call, false) {
            return self.turn.push(Output::Send(no));
        }
        let read = if edit {
            self.edit(call, params)
        } else {
            command(params)
        };
        let Some((title, details)) = read else {
            let why = "does not say what it wants to do";
            return self.turn.refuse(Some(call), no, why);
        };
        if let Some(command) = &details.command {
            let known = self.commands.entry(call.clone());
            if known.or_insert_with(|| command.clone()) != command {
                let why = "is not what it had said it would run";
                return self.turn.refuse(Some(call), no, why);
            }
        }
        if !self.turn.has_open(call) {
            let kind = if edit {
                ToolKind::Edit
            } else {
                ToolKind::Command
            };
            self.turn.tool_started(NewTool {
                call: call.clone(),
                kind,
                label: title.clone(),
                must_ask: true,
                agent: params["threadId"]
                    .as_str()
                    .and_then(|thread| self.helpers.get(thread)?.name.clone()),
            });
        }
        // The last two come while the command runs, or after its first try.
        // One that is both means more than the network alone.
        let about = if is_retry(params) {
            About::Retry
        } else if details.hosts.is_some() {
            About::Network
        } else {
            About::Use
        };
        // Codex lists the answers that it takes, in a field that its schema leaves
        // out. Without the list only the narrowest are offered. "decline" is never
        // listed, but it is documented and works.
        //
        // It also offers to allow every command that begins like this one. That
        // answer is kept in Codex's own settings for good, so it is not offered.
        let listed = params["availableDecisions"].as_array();
        let offers = |word: &str, unlisted: bool| {
            listed.map_or(unlisted, |all| all.iter().any(|d| d == word))
        };
        let mut answers = vec![];
        if offers("accept", true) {
            answers.push((Decision::AllowOnce, say(&self.rpc, "accept")));
        }
        if offers("acceptForSession", false) {
            answers.push((
                Decision::AllowForSession,
                say(&self.rpc, "acceptForSession"),
            ));
        }
        answers.push((Decision::Refuse, no));
        let mut details = details;
        let check = self.judge(call, edit, about, &mut details);
        // A file that is moved or deleted on the way is not one that the agent made.
        let makes = if edit {
            ordinary::makes(&self.open.folder, &details)
        } else {
            vec![]
        };
        let makes = if self.removes(call) && check != ordinary::Check::Yes {
            vec![]
        } else {
            makes
        };
        self.turn.asked(Question {
            call: call.clone(),
            title,
            details,
            about,
            check,
            makes,
            answers,
            // Refuses, and stops the turn as well.
            withdraw: say(&self.rpc, "cancel"),
        });
    }

    /// Whether openform may say yes by itself (record 0055). Where it may not, the
    /// question gets the reason.
    fn judge(
        &self,
        call: &str,
        edit: bool,
        about: About,
        details: &mut ApprovalDetails,
    ) -> ordinary::Check {
        // In Manual the card says what it always said.
        if self.open.every_change {
            return ordinary::Check::Ask(ordinary::Why::Unsure);
        }
        let wish = ordinary::Wish {
            kind: if edit {
                ToolKind::Edit
            } else {
                ToolKind::Command
            },
            details,
            folder: &self.open.folder,
            removes: self.removes(call),
            made: &self.turn.made,
            searches_web: false,
        };
        // A way out of the sandbox, the network and a whole folder are the user's.
        // An edit also puts harmless notes there.
        let wider = !edit && details.extra_access.is_some();
        let checked = if about != About::Use || wider || !details.raw["grantRoot"].is_null() {
            ordinary::Check::Ask(ordinary::Why::Outside)
        } else {
            ordinary::check(&wish)
        };
        let summary = ordinary::summary(&wish);
        ordinary::explain(details, summary, &checked);
        checked
    }

    /// A change also removes when it deletes or moves a file.
    fn removes(&self, call: &str) -> bool {
        self.edits.get(call).is_some_and(|edit| {
            edit.as_array().into_iter().flatten().any(|change| {
                text(&change["kind"], "type") == "delete" || !change["kind"]["move_path"].is_null()
            })
        })
    }

    /// Codex says "create" also of a file that is there already. This shows what the
    /// user would lose, and where links lead.
    fn replaced(&self, edit: &Json, shown: &mut [FileChange]) -> Vec<String> {
        let folder = &self.open.folder;
        let mut said = vec![];
        let changes = edit.as_array().into_iter().flatten();
        let created = changes.filter_map(|change| Some((text(change, "path"), created(change)?)));
        let created: BTreeMap<_, _> = created.collect();
        for file in shown.iter_mut() {
            // Without a change it is where another file is moved to.
            let new = match &file.diff {
                Some(_) => created.get(&*file.path).copied(),
                None => Some(""),
            };
            let Some(new) = new else {
                continue;
            };
            match self.files.now(&whole(&file.path, folder)) {
                Now::Missing => {}
                Now::Text(old) => {
                    said.push(format!("Replace {}, which is there already", file.path));
                    file.diff = diff(&old, new);
                }
                Now::Other => said.push(cannot_show(&file.path)),
            }
        }
        let paths = shown.iter().map(|file| &*file.path);
        said.extend(links(&*self.files, folder, paths));
        said
    }

    fn edit(&self, call: &str, params: &Json) -> Option<(String, ApprovalDetails)> {
        let mut extra = vec![];
        let (mut title, files) = match self.edits.get(call) {
            Some(edit) => {
                let there =
                    |path: &str| self.files.now(&whole(path, &self.open.folder)) != Now::Missing;
                let (title, mut files) = changes(edit, &there)?;
                extra = self.replaced(edit, &mut files);
                (title, Some(files))
            }
            None => (String::new(), None),
        };
        let root = owned(&params["grantRoot"]);
        if let Some(root) = &root {
            title = format!("Write anywhere in {root}");
        }
        if title.is_empty() {
            return None;
        }
        extra.extend(root.map(|r| format!("Write anywhere in {r} for the rest of the session")));
        let details = ApprovalDetails {
            reason: owned(&params["reason"]),
            files,
            extra_access: (!extra.is_empty()).then_some(extra),
            raw: params.clone(),
            ..ApprovalDetails::default()
        };
        Some((title, details))
    }
}

/// The text of a file that Codex would create, line by line.
fn created(change: &Json) -> Option<&str> {
    (change["kind"]["type"] == "add").then(|| text(change, "diff"))
}

/// What an edit does, in words and file by file. Nothing when openform cannot tell,
/// because to delete a file is not the same as to write one with the same text.
/// `there` tells whether a file to create is there already. What takes something
/// away comes first, where nobody can miss it.
fn changes(all: &Json, there: &dyn Fn(&str) -> bool) -> Option<(String, Vec<FileChange>)> {
    let (mut said, mut files) = (vec![], vec![]);
    for change in all.as_array()? {
        let path = text(change, "path");
        let signed = |sign: char| {
            let lines = change["diff"].as_str()?.lines();
            Some(lines.map(|line| format!("{sign}{line}\n")).collect())
        };
        let to = change["kind"]["move_path"].as_str();
        let (what, diff): (_, String) = match text(&change["kind"], "type") {
            "add" if there(path) => (format!("Replace {path}"), signed('+')?),
            "add" => (format!("Create {path}"), signed('+')?),
            "delete" => (format!("Delete {path}"), signed('-')?),
            "update" => {
                let what = to.map_or_else(
                    || format!("Edit {path}"),
                    |to| format!("Move {path} to {to}"),
                );
                (what, owned(&change["diff"])?)
            }
            _ => return None,
        };
        if path.is_empty() {
            return None;
        }
        said.push(what);
        let file = |path: &str, diff| FileChange {
            path: path.into(),
            diff,
            left_out_bytes: None,
        };
        files.push(file(path, Some(diff)));
        files.extend(to.map(|to| file(to, None)));
    }
    said.sort_by_key(|what| {
        let first = ["Delete ", "Move ", "Replace "];
        !first.iter().any(|word| what.starts_with(word))
    });
    (!said.is_empty()).then(|| (said.join(", "), files))
}

/// What openform's own tool answered, so that the user can read it.
fn own_answer(item: &Json) -> Option<String> {
    if item["server"] != crate::TOOLS_SERVER {
        return None;
    }
    let text = item["result"]["content"][0]["text"].as_str()?;
    Some(text.chars().take(2000).collect())
}

/// Where Codex's sandbox does not work, it asks for the same command again.
fn is_retry(params: &Json) -> bool {
    text(params, "approvalId").starts_with("sandbox-retry")
}

fn command(params: &Json) -> Option<(String, ApprovalDetails)> {
    let command = match &params["command"] {
        Json::Null => None,
        Json::String(command) => Some(command.clone()),
        _ => return None,
    };
    let network = &params["networkApprovalContext"];
    let hosts = network["host"].as_str().map(|host| {
        let protocol = network["protocol"].as_str().unwrap_or("unknown");
        vec![format!("{protocol}://{host}")]
    });
    let permissions = &params["additionalPermissions"];
    let mut extra = vec![];
    // Nothing else in the question would show that this yes means much more.
    if is_retry(params) {
        extra.push(
            "Run it outside Codex's sandbox, where it can change any of your files and use the network"
                .into(),
        );
    }
    if !permissions.is_null() {
        extra.push(format!("More permissions: {permissions}"));
    }
    let title = match (&hosts, &command) {
        (Some(_), Some(command)) if is_retry(params) => command.clone(),
        (Some(hosts), _) => format!("Connect to {}", hosts.join(", ")),
        (None, Some(command)) => command.clone(),
        (None, None) => return None,
    };
    let details = ApprovalDetails {
        command,
        folder: owned(&params["cwd"]),
        reason: owned(&params["reason"]),
        hosts,
        files: None,
        extra_access: (!extra.is_empty()).then_some(extra),
        raw: params.clone(),
        raw_left_out_bytes: None,
        ..Default::default()
    };
    Some((title, details))
}

impl Codex {
    fn input(&mut self, text: &str) -> Json {
        let mut input = vec![json!({ "type": "text", "text": text })];
        input.extend(
            self.pictures
                .drain(..)
                .map(|path| json!({ "type": "localImage", "path": path })),
        );
        Json::Array(input)
    }
}

impl Adapter for Codex {
    fn connect(&mut self) -> Vec<Output> {
        let version = env!("CARGO_PKG_VERSION");
        let client = json!({ "name": "openform", "title": "openform", "version": version });
        self.request(
            "initialize",
            json!({ "clientInfo": client }),
            Pending::Initialize,
        );
        self.turn.take()
    }

    fn can_prompt(&self) -> Result<(), CommandError> {
        // Codex would take the prompt and try for a while before it fails.
        if self.account == Some(AccountStatus::SignedOut) {
            return Err(error(
                ErrorCode::NotAllowed,
                "Codex is not signed in, so the prompt was not sent.",
                "Sign in to Codex, then send it again.",
            ));
        }
        Ok(())
    }

    fn attach(&mut self, files: Vec<Attached>) {
        // Codex takes a picture by its path, and leaves it out for a model that sees none.
        // The words name every file, and it reads the others with its own tools.
        let pictures = files.into_iter().filter(|f| f.kind == Kind::Picture);
        self.pictures = pictures.map(|f| f.path).collect();
    }

    fn prompt(&mut self, text: &str) -> Vec<Output> {
        self.used = true;
        self.turn.begin();
        let input = self.input(text);
        let mut params = json!({ "threadId": self.thread, "input": input });
        let size = pick::size(text);
        let size = match self.reached.max(Some(size)) {
            Some(reached) => (reached, size),
            None => (size, size),
        };
        self.reached = Some(size.0);
        // A model that the user named, here or in the settings of their Codex, stays.
        let picks = self.open.pick_models && self.own_model.is_none();
        let model = match self.instead() {
            Some(other) if !picks => Some(other),
            _ => picks
                .then(|| pick::pick(&self.models, size.0).map(|(model, _)| model))
                .flatten(),
        };
        let effort = pick::pick(&self.models, size.1)
            .and_then(|(_, effort)| effort)
            .filter(|_| picks);
        if let Some(model) = model {
            params["model"] = json!(model);
            if let Some(effort) = &effort {
                params["effort"] = json!(effort);
            }
            self.turn.event(Body::ModelPicked(ModelPicked {
                model,
                effort,
                size: size.1,
            }));
        }
        self.request("turn/start", params, Pending::Prompt);
        self.turn.take()
    }

    fn can_add(&self) -> bool {
        self.current.is_some()
    }

    fn add(&mut self, text: &str) -> Vec<Output> {
        if let Some(turn) = self.current.clone() {
            let input = self.input(text);
            let params = json!({ "threadId": self.thread, "expectedTurnId": turn, "input": input });
            self.request("turn/steer", params, Pending::Add);
        }
        self.turn.take()
    }

    fn stop(&mut self) -> Vec<Output> {
        for reply in self.turn.stop() {
            self.turn.push(Output::Send(reply));
        }
        match self.current.clone() {
            Some(turn) => self.interrupt(&turn),
            None => self.stop_when_known = true,
        }
        self.turn.take()
    }

    /// An archived chat is out of the lists of Codex's own apps and ChatGPT's.
    /// Opening it again brings it back, see `refused`.
    fn leave(&mut self) -> Vec<Output> {
        if let Some(thread) = self.thread.clone()
            && (self.used || self.open.resume.is_some())
        {
            let params = json!({ "threadId": thread });
            let message = self.rpc.request("thread/archive", params, Pending::Archive);
            self.leaving = Some(message["id"].clone());
            self.turn.push(Output::Send(message));
        }
        self.turn.take()
    }

    fn hear(&mut self, line: &[u8]) {
        if let Ok(said) = serde_json::from_slice::<Json>(line)
            && said.get("method").is_none()
            && said.get("id") == self.leaving.as_ref()
        {
            self.leaving = None;
        }
    }

    fn leaving(&self) -> bool {
        self.leaving.is_some()
    }

    fn receive(&mut self, line: &[u8]) -> Vec<Output> {
        match self.rpc.read(line) {
            Message::Request { id, method, params } => self.asked(&id, &method, &params),
            Message::Notice { method, params } => self.notice(&method, &params),
            Message::Reply { to, result } => self.reply(to, result),
            Message::NotJson(line) => self.turn.unknown(NOT_JSON, line),
            Message::Stray => {
                let message = "Codex answered a question that openform never asked. openform passed over the answer.";
                self.turn.problem(ProblemKind::Protocol, message, false);
            }
        }
        self.turn.take()
    }

    fn turn(&mut self) -> &mut Turn {
        &mut self.turn
    }
}
