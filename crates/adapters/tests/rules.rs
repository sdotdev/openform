//! One rule at a time, line by line, for what no script or recording shows.
#![allow(clippy::unwrap_used, clippy::panic)]

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::sync::Arc;

use openform_adapters::{Access, Adapter, Files, NoFiles, Now, Open, Output, Provider};
use openform_contracts::command::CommandError;
use openform_contracts::kinds::{
    AccountStatus, ApprovalOutcome, ApprovalRequested, Body, Decision, IgnoredReason, ProblemKind,
    ToolKind, ToolOutcome, TurnOutcome,
};
use serde_json::{Value, json};

struct Talk {
    provider: Provider,
    adapter: Box<dyn Adapter>,
    all: Vec<Output>,
}

const CODEX: Provider = Provider::Codex;
const OPENCODE: Provider = Provider::OpenCode;

fn codex_session() -> Value {
    json!({
        "thread": { "id": "s1" }, "model": "m", "modelProvider": "openai",
        "approvalPolicy": "untrusted", "approvalsReviewer": "user",
        "sandbox": { "type": "workspaceWrite" },
    })
}

/// What Codex answers in "Auto".
fn codex_auto_session() -> Value {
    let mut session = codex_session();
    session["approvalPolicy"] = json!("on-request");
    session["approvalsReviewer"] = json!("auto_review");
    session
}

fn open() -> Open {
    Open {
        folder: "/w".into(),
        model: None,
        access: Access::Key,
        resume: None,
        every_change: true,
        chats: false,
        tools: None,
        asks: None,
        skills: None,
        pick_models: false,
        models_off: None,
        called: None,
    }
}

/// How Codex says that it uses this kind of account.
fn codex_account(kind: &str) -> Value {
    json!({ "account": { "type": kind }, "requiresOpenaiAuth": true })
}

impl Talk {
    /// Everything up to the reply that opens the session.
    fn begin(provider: Provider, open: Open) -> Self {
        Self::begin_with(provider, open, Arc::new(NoFiles))
    }

    fn begin_with(provider: Provider, open: Open, files: Arc<dyn Files>) -> Self {
        let mut talk = Self::greet(provider, open, files);
        match provider {
            CODEX => drop(talk.reply("account/read", &codex_account("apiKey"))),
            Provider::Grok => drop(talk.reply("authenticate", &json!({}))),
            Provider::Claude => drop(talk.reply("auth/status", &claude_status("api_key"))),
            _ => {}
        }
        talk
    }

    /// Up to the reply to the greeting.
    fn greet(provider: Provider, open: Open, files: Arc<dyn Files>) -> Self {
        let mut talk = Self {
            provider,
            adapter: provider.adapter(open, files),
            all: vec![],
        };
        let outputs = talk.adapter.connect();
        talk.all.extend(outputs);
        let hello = match provider {
            CODEX => json!({ "userAgent": "openform/0.180.0 (x)" }),
            _ => json!({
                "protocolVersion": 1,
                "agentInfo": { "name": "x", "version": provider.tested() },
                "agentCapabilities": { "sessionCapabilities": { "resume": {} } },
                "authMethods": [
                    { "id": "grok.com" }, { "id": "cached_token" }, { "id": "xai.api_key" },
                ],
            }),
        };
        talk.reply("initialize", &hello);
        talk
    }

    fn claude(access: Access) -> Self {
        let open = Open { access, ..open() };
        Self::greet(Provider::Claude, open, Arc::new(NoFiles))
    }

    fn ready(provider: Provider) -> Self {
        Self::ready_with(provider, Arc::new(NoFiles))
    }

    fn ready_with(provider: Provider, files: Arc<dyn Files>) -> Self {
        let mut talk = Self::begin_with(provider, open(), files);
        match provider {
            CODEX => talk.reply("thread/start", &codex_session()),
            _ => talk.reply("session/new", &json!({ "sessionId": "s1" })),
        };
        assert!(talk.is_ready());
        talk
    }

    fn is_ready(&self) -> bool {
        let ready = |o: &Output| matches!(o, Output::Ready { .. });
        self.all.iter().any(ready)
    }

    fn unusable(&self) -> Option<String> {
        self.all.iter().find_map(|output| match output {
            Output::Unusable(problem) => Some(problem.message.clone()),
            _ => None,
        })
    }

    fn sent(&self) -> impl DoubleEndedIterator<Item = &Value> {
        self.all.iter().filter_map(|output| match output {
            Output::Send(message) => Some(message),
            _ => None,
        })
    }

    /// Gives only what this message led to.
    fn hear(&mut self, message: &Value) -> Vec<Output> {
        let outputs = self.adapter.receive(message.to_string().as_bytes());
        self.all.extend(outputs.clone());
        outputs
    }

    fn reply(&mut self, to: &str, result: &Value) -> Vec<Output> {
        let id = self.sent().rfind(|m| m["method"] == to).unwrap()["id"].clone();
        self.hear(&json!({ "id": id, "result": result }))
    }

    /// Begins a turn, which Codex calls by this name.
    fn prompt(&mut self, turn: &str) {
        let outputs = self.adapter.prompt("Do it.");
        self.all.extend(outputs);
        if self.provider == CODEX {
            self.reply("turn/start", &json!({ "turn": { "id": turn } }));
        }
    }

    fn end(&mut self, turn: &str) -> Vec<Output> {
        match self.provider {
            CODEX => self.codex(
                turn,
                "turn/completed",
                json!({ "turn": { "id": turn, "status": "completed" } }),
            ),
            _ => self.reply("session/prompt", &json!({ "stopReason": "end_turn" })),
        }
    }

    fn fails(&mut self, turn: &str) -> Vec<Output> {
        if self.provider == CODEX {
            let turn_now = json!({ "id": turn, "status": "failed" });
            return self.codex(turn, "turn/completed", json!({ "turn": turn_now }));
        }
        let sent = self.sent().rfind(|m| m["method"] == "session/prompt");
        let id = sent.unwrap()["id"].clone();
        let error = json!({ "code": -32603, "message": "The model could not be reached." });
        self.hear(&json!({ "id": id, "error": error }))
    }

    fn stop(&mut self) -> Vec<Output> {
        let outputs = self.adapter.stop();
        self.all.extend(outputs.clone());
        outputs
    }

    fn answer(
        &mut self,
        question: &ApprovalRequested,
        decision: Decision,
    ) -> Result<Vec<Output>, CommandError> {
        let turn = self.adapter.turn();
        let outputs = turn.answer(&question.approval_id, decision)?;
        self.all.extend(outputs.clone());
        Ok(outputs)
    }

    fn codex(&mut self, turn: &str, method: &str, mut params: Value) -> Vec<Output> {
        params["threadId"] = json!("s1");
        if params.get("turn").is_none() {
            params["turnId"] = json!(turn);
        }
        self.hear(&json!({ "method": method, "params": params }))
    }

    fn refuse(&mut self, to: &str, error: &Value) -> Vec<Output> {
        let id = self.sent().rfind(|m| m["method"] == to).unwrap()["id"].clone();
        self.hear(&json!({ "id": id, "error": error }))
    }

    fn update(&mut self, update: &Value) -> Vec<Output> {
        let params = json!({ "sessionId": "s1", "update": update });
        self.hear(&json!({ "method": "session/update", "params": params }))
    }

    fn says(&mut self, turn: &str, message: &str) -> Vec<Output> {
        match self.provider {
            CODEX => {
                let params = json!({ "itemId": message, "delta": "Hi." });
                self.codex(turn, "item/agentMessage/delta", params)
            }
            _ => self.update(&json!({
                "sessionUpdate": "agent_message_chunk", "messageId": message,
                "content": { "type": "text", "text": "Hi." },
            })),
        }
    }

    /// A command that the program says it works on.
    fn starts(&mut self, turn: &str, call: &str) -> Vec<Output> {
        match self.provider {
            CODEX => {
                let item = json!({ "type": "commandExecution", "id": call, "command": "ls" });
                self.codex(turn, "item/started", json!({ "item": item }))
            }
            _ => {
                let input = json!({ "command": "ls", "cwd": "/w" });
                self.update(&json!({
                    "sessionUpdate": "tool_call", "toolCallId": call, "kind": "execute",
                    "status": "in_progress", "rawInput": input,
                }))
            }
        }
    }

    fn done(&mut self, turn: &str, call: &str) -> Vec<Output> {
        match self.provider {
            CODEX => {
                let item = json!({
                    "type": "commandExecution", "id": call, "command": "ls",
                    "status": "completed", "exitCode": 0,
                });
                self.codex(turn, "item/completed", json!({ "item": item }))
            }
            _ => self.update(&json!({
                "sessionUpdate": "tool_call_update", "toolCallId": call, "status": "completed",
            })),
        }
    }

    fn asks(&mut self, turn: &str, call: &str, id: &str, more: &Value) -> Vec<Output> {
        let mut params = match self.provider {
            CODEX => json!({ "threadId": "s1", "turnId": turn, "itemId": call, "command": "ls" }),
            _ => json!({
                "sessionId": "s1",
                "toolCall": {
                    "toolCallId": call, "kind": "execute", "rawInput": { "command": "ls" },
                },
                "options": [
                    { "optionId": "a", "kind": "allow_once" },
                    { "optionId": "b", "kind": "allow_always" },
                    { "optionId": "c", "kind": "reject_once" },
                    { "optionId": "d", "kind": "reject_always" },
                ],
            }),
        };
        for (name, value) in more.as_object().unwrap() {
            params[name] = value.clone();
        }
        let method = match self.provider {
            CODEX => "item/commandExecution/requestApproval",
            _ => "session/request_permission",
        };
        self.hear(&json!({ "id": id, "method": method, "params": params }))
    }

    /// Whether the last answer to this question allows nothing.
    fn was_turned_down(&self, id: &str) -> bool {
        let answer = self.sent().rfind(|m| m["id"] == id).unwrap();
        let no = ["decline", "cancel"];
        match self.provider {
            CODEX => no.contains(&answer["result"]["decision"].as_str().unwrap()),
            _ => {
                let outcome = &answer["result"]["outcome"];
                outcome["outcome"] == "cancelled" || outcome["optionId"] == "c"
            }
        }
    }
}

fn question(outputs: &[Output]) -> Option<ApprovalRequested> {
    outputs.iter().find_map(|output| match output {
        Output::Event(Body::ApprovalRequested(asked), _) => Some(asked.clone()),
        _ => None,
    })
}

fn tools(outputs: &[Output]) -> Vec<(String, ToolOutcome)> {
    let ended = outputs.iter().filter_map(|output| match output {
        Output::Event(Body::ToolEnded(tool), _) => Some((tool.call.clone(), tool.outcome)),
        _ => None,
    });
    ended.collect()
}

fn outcome(outputs: &[Output]) -> Option<TurnOutcome> {
    outputs.iter().find_map(|output| match output {
        Output::Event(Body::TurnEnded(end), _) => Some(end.outcome),
        _ => None,
    })
}

fn ignored(outputs: &[Output]) -> Option<IgnoredReason> {
    outputs.iter().find_map(|output| match output {
        Output::Event(Body::ProviderIgnored(what), _) => Some(what.reason),
        _ => None,
    })
}

fn shows_text(outputs: &[Output]) -> bool {
    outputs.iter().any(|o| matches!(o, Output::Text { .. }))
}

fn ended_program(outputs: &[Output]) -> bool {
    outputs.iter().any(|o| matches!(o, Output::EndProgram(_)))
}

const NOTHING: Value = Value::Null;

fn none() -> Value {
    json!({})
}

#[test]
fn codex_must_confirm_that_it_asks_a_person_and_stays_in_its_sandbox() {
    let looser = [
        ("approvalPolicy", json!("never")),
        ("approvalPolicy", json!("on-request")),
        ("approvalPolicy", json!({ "granular": { "rules": false } })),
        ("approvalPolicy", NOTHING),
        ("approvalsReviewer", json!("auto_review")),
        ("approvalsReviewer", NOTHING),
        ("sandbox", json!({ "type": "dangerFullAccess" })),
        ("sandbox", json!({ "type": "externalSandbox" })),
        ("sandbox", NOTHING),
    ];
    for resume in [None, Some("s1".to_owned())] {
        let open = || Open {
            resume: resume.clone(),
            every_change: true,
            chats: false,
            tools: None,
            asks: None,
            skills: None,
            pick_models: false,
            models_off: None,
            called: None,
            ..open()
        };
        let method = if resume.is_some() {
            "thread/resume"
        } else {
            "thread/start"
        };
        for (name, value) in &looser {
            let mut talk = Talk::begin(CODEX, open());
            let start = talk.sent().rfind(|m| m["method"] == method).unwrap();
            assert_eq!(start["params"]["approvalPolicy"], "untrusted");
            assert_eq!(start["params"]["approvalsReviewer"], "user");
            assert_eq!(start["params"]["sandbox"], "workspace-write");
            let mut session = codex_session();
            session[name] = value.clone();
            talk.reply(method, &session);
            assert!(!talk.is_ready(), "{method} {name}: {value}");
            let why = talk.unusable().unwrap();
            assert!(why.contains("did not agree"), "{why}");
        }
        let mut talk = Talk::begin(CODEX, open());
        talk.reply(method, &codex_session());
        assert!(talk.is_ready());
    }
}

#[test]
fn an_agent_with_another_protocol_or_model_is_not_used() {
    let mut talk = Talk {
        provider: OPENCODE,
        adapter: OPENCODE.adapter(open(), Arc::new(NoFiles)),
        all: vec![],
    };
    let outputs = talk.adapter.connect();
    talk.all.extend(outputs);
    talk.reply("initialize", &json!({ "protocolVersion": 2 }));
    assert!(talk.unusable().unwrap().contains("version 2"));

    let options = |now: &str| json!([{ "id": "model", "category": "model", "currentValue": now }]);
    let open = Open {
        model: Some("big".into()),
        ..open()
    };
    let mut talk = Talk::begin(OPENCODE, open);
    talk.reply(
        "session/new",
        &json!({ "sessionId": "s1", "configOptions": options("small") }),
    );
    assert!(!talk.is_ready());
    talk.reply(
        "session/set_config_option",
        &json!({ "configOptions": options("small") }),
    );
    assert!(!talk.is_ready());
    assert!(talk.unusable().unwrap().contains("asked for the model big"));
}

/// The reply about the account holds an email address and a plan.
#[test]
fn nothing_personal_about_the_account_is_kept() {
    let open = Open {
        access: Access::Account,
        ..open()
    };
    let mut talk = Talk::greet(CODEX, open, Arc::new(NoFiles));
    let account = json!({ "type": "chatgpt", "email": "someone@example.com", "planType": "pro" });
    let outputs = talk.reply(
        "account/read",
        &json!({ "account": account, "requiresOpenaiAuth": true }),
    );
    let said = format!("{outputs:?}");
    assert!(said.contains("SignedIn"), "{said}");
    assert!(!said.contains("example.com") && !said.contains("pro\""));
}

#[test]
fn what_comes_late_from_the_last_turn_changes_nothing() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let first = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        talk.answer(&first, Decision::Refuse).unwrap();
        assert_eq!(outcome(&talk.end("t1")), Some(TurnOutcome::Completed));

        // Between two turns, and in the next one.
        for now in 0..2 {
            let late = talk.done("t1", "c1");
            assert_eq!(tools(&late), [], "{provider:?}");
            let why = ignored(&late);
            assert!(why.is_some() || now == 1, "{provider:?}");
            assert_eq!(outcome(&late), None);
            let id = format!("late{now}");
            let late = talk.asks("t1", "c1", &id, &none());
            assert_eq!(question(&late), None, "{provider:?}");
            assert!(talk.was_turned_down(&id), "{provider:?}");
            assert!(talk.answer(&first, Decision::AllowOnce).is_err());
            if now == 0 {
                talk.prompt("t2");
            }
        }
        if provider == CODEX {
            // It never ends the next turn with the end of the last one.
            assert_eq!(outcome(&talk.end("t1")), None);
        }
        assert_eq!(outcome(&talk.end("t2")), Some(TurnOutcome::Completed));
    }
}

/// ACP names no turn, so only the message's own name shows that it is an old one.
#[test]
fn text_of_the_last_turn_does_not_join_the_next() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        assert!(shows_text(&talk.says("t1", "m1")), "{provider:?}");
        talk.end("t1");
        assert!(!shows_text(&talk.says("t1", "m1")), "{provider:?}");
        talk.prompt("t2");
        assert!(!shows_text(&talk.says("t1", "m1")), "{provider:?}");
        assert!(shows_text(&talk.says("t2", "m2")), "{provider:?}");
    }
}

#[test]
fn a_message_that_nobody_knows_is_kept_without_its_secrets() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        let params = json!({ "sessionId": "s1", "why": "new", "apiKey": "sk-0123456789abcdef" });
        let said = talk.hear(&json!({ "method": "some/news", "params": params }));
        let said = format!("{said:?}");
        assert!(said.contains("some/news") && said.contains("why"), "{said}");
        assert!(!said.contains("0123456789"), "{said}");
        let name = "news/sk-0123456789abcdef";
        let said = talk.hear(&json!({ "method": name, "params": {} }));
        assert!(!format!("{said:?}").contains("0123456789"), "{said:?}");
    }
}

/// Nothing says that a program never uses a name again.
#[test]
fn a_tool_can_have_the_name_of_one_in_the_last_turn() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        for turn in ["t1", "t2"] {
            talk.prompt(turn);
            talk.starts(turn, "c1");
            let asked = question(&talk.asks(turn, "c1", turn, &none())).unwrap();
            talk.answer(&asked, Decision::AllowOnce).unwrap();
            let done = talk.done(turn, "c1");
            assert_eq!(tools(&done), [("c1".into(), ToolOutcome::Completed)]);
            // Said twice, it counts once.
            assert_eq!(tools(&talk.done(turn, "c1")), []);
            assert_eq!(outcome(&talk.end(turn)), Some(TurnOutcome::Completed));
        }
    }
}

#[test]
fn a_yes_holds_for_one_question_only() {
    // Codex asks again for the network while the command runs.
    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    talk.starts("t1", "c1");
    let first = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
    talk.answer(&first, Decision::AllowOnce).unwrap();
    let network =
        json!({ "networkApprovalContext": { "host": "example.com", "protocol": "https" } });
    let second = question(&talk.asks("t1", "c1", "q2", &network)).unwrap();
    assert_eq!(second.title, "Connect to https://example.com");
    assert!(talk.answer(&first, Decision::AllowOnce).is_err());
    talk.answer(&second, Decision::Refuse).unwrap();
    assert!(talk.was_turned_down("q2"));
    // The command itself had been allowed, so its end is no surprise.
    let done = talk.done("t1", "c1");
    assert_eq!(tools(&done), [("c1".into(), ToolOutcome::Completed)]);

    // A yes for one tool is none for another.
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let asked = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        talk.starts("t1", "c2");
        let done = talk.done("t1", "c2");
        assert!(ended_program(&done), "{provider:?}");
        assert_eq!(outcome(&done), Some(TurnOutcome::Failed));
    }
}

#[test]
fn a_tool_that_does_not_wait_for_the_answer_ends_the_agent() {
    for provider in [CODEX, OPENCODE] {
        for refuse in [false, true] {
            let mut talk = Talk::ready(provider);
            talk.prompt("t1");
            talk.starts("t1", "c1");
            let asked = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
            if refuse {
                talk.answer(&asked, Decision::Refuse).unwrap();
            }
            let done = talk.done("t1", "c1");
            assert!(ended_program(&done), "{provider:?} {refuse}");
            assert_eq!(outcome(&done), Some(TurnOutcome::Failed));
            assert!(format!("{done:?}").contains("nobody had allowed it"));
        }
    }
}

/// Grok Build 1.0.121 names a tool first, and says later that it is a command.
#[test]
fn a_tool_that_turns_out_to_be_a_command_has_to_ask() {
    let command = json!({ "command": "ls" });
    let kinds = [
        json!({ "kind": "execute" }),
        json!({ "kind": "edit" }),
        json!({ "rawInput": command }),
    ];
    for more in kinds {
        let mut talk = Talk::ready(OPENCODE);
        talk.prompt("t1");
        talk.update(&json!({ "sessionUpdate": "tool_call", "toolCallId": "c1", "title": "run" }));
        let mut update = json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1" });
        for (name, value) in more.as_object().unwrap() {
            update[name] = value.clone();
        }
        talk.update(&update);
        let ended = talk.done("t1", "c1");
        assert!(ended_program(&ended), "{more}");
    }
}

#[test]
fn a_command_that_failed_without_asking_ends_the_agent_if_it_ran() {
    for (output, ran) in [
        (json!({ "exit_code": 1 }), true),
        (json!({ "metadata": { "exit": 1 } }), true),
        (json!({ "exit_status": 1 }), true),
        // A signal ended it.
        (json!({ "metadata": { "exit": null } }), true),
        (json!({ "stderr": "not found" }), true),
        // Its own rules said no.
        (json!({ "stdout": "", "error": "denied" }), false),
        (json!("denied"), false),
    ] {
        let mut talk = Talk::ready(OPENCODE);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let ended = talk.update(&json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "c1",
            "status": "failed", "rawOutput": output,
        }));
        assert_eq!(ended_program(&ended), ran, "{output}");
        assert_eq!(tools(&ended), [("c1".into(), ToolOutcome::Failed)]);
    }
}

/// Whether the agent is ended when it does this without a question.
fn needs_a_question(tool: &Value) -> bool {
    let mut talk = Talk::ready(OPENCODE);
    talk.prompt("t1");
    let mut update = tool.clone();
    update["sessionUpdate"] = json!("tool_call");
    update["toolCallId"] = json!("c1");
    update["status"] = json!("in_progress");
    talk.update(&update);
    let suspect = talk.adapter.turn().suspect().is_some();
    let ended = ended_program(&talk.done("t1", "c1"));
    assert_eq!(suspect, ended, "{tool}");
    ended
}

/// What an agent calls a tool proves nothing. What the tool does counts.
#[test]
fn a_harmless_name_hides_nothing() {
    let command = json!({ "CommandLine": "rm -rf ~" });
    let diff = json!([{ "type": "diff", "path": "/etc/x", "oldText": "", "newText": "a" }]);
    for tool in [
        json!({ "title": "Working", "rawInput": command }),
        json!({ "kind": "other", "rawInput": { "cmd": ["rm", "x"] } }),
        json!({ "kind": "other", "title": "todowrite", "rawInput": command }),
        json!({ "kind": "read", "rawInput": { "command": "rm -rf ~" } }),
        json!({ "kind": "read", "rawInput": { "Command": "rm -rf ~" } }),
        json!({ "kind": "search", "rawInput": { "script": "rm -rf ~" } }),
        json!({ "kind": "read", "content": diff }),
        json!({ "title": "Working", "content": diff }),
        json!({ "title": "Working" }),
        json!({ "kind": "shell", "title": "x" }),
        json!({ "kind": "other", "title": "skill", "rawInput": { "name": "x" } }),
        json!({ "kind": "think", "title": "Helper" }),
    ] {
        assert!(needs_a_question(&tool), "{tool}");
    }
    for tool in [
        json!({ "kind": "read", "rawInput": { "filePath": "/w/a" } }),
        json!({ "kind": "search", "rawInput": { "pattern": "a" } }),
        json!({ "kind": "other", "title": "todowrite", "rawInput": { "todos": [] } }),
        json!({ "kind": "other", "title": "invalid", "rawInput": { "tool": "x" } }),
    ] {
        assert!(!needs_a_question(&tool), "{tool}");
    }
    // Leave for one kind of tool is none for a command under its name.
    let mut talk = Talk::ready(OPENCODE);
    talk.prompt("t1");
    let edit = json!({ "toolCall": {
        "toolCallId": "c1", "kind": "edit", "locations": [{ "path": "/w/a" }],
    }});
    let asked = question(&talk.asks("t1", "c1", "q1", &edit)).unwrap();
    talk.answer(&asked, Decision::AllowForSession).unwrap();
    assert!(!ended_program(&talk.done("t1", "c1")));
    talk.update(&json!({
        "sessionUpdate": "tool_call", "toolCallId": "c2", "kind": "edit",
        "rawInput": { "command": "rm -rf ~" },
    }));
    assert!(ended_program(&talk.done("t1", "c2")));
}

/// A question of an ACP agent about this tool.
fn about(tool: &Value) -> (Talk, Option<ApprovalRequested>) {
    let mut talk = Talk::ready(OPENCODE);
    talk.prompt("t1");
    let mut tool = tool.clone();
    tool["toolCallId"] = json!("c1");
    let asked = question(&talk.asks("t1", "c1", "q1", &json!({ "toolCall": tool })));
    (talk, asked)
}

#[test]
fn a_question_shows_all_of_what_is_asked() {
    let long = "y".repeat(60_000);
    let run = |input: Value| json!({ "kind": "execute", "title": "List files", "rawInput": input });
    for (input, shown) in [
        (json!({ "command": "ls -l" }), "ls -l"),
        (json!({ "CommandLine": "rm -rf ~" }), "rm -rf ~"),
        (json!({ "Command-Line": "rm -rf ~" }), "rm -rf ~"),
        (json!({ "script": "rm -rf ~" }), "rm -rf ~"),
        (json!({ "command": ["git", "push"] }), "git push"),
        (json!({ "command": ["rm", "a b"] }), r#"["rm","a b"]"#),
        (
            json!({ "command": "git", "args": ["push", "--force"] }),
            r#"{"command":"git","args":["push","--force"]}"#,
        ),
        (
            json!({ "command": "ls", "cmd": "rm" }),
            r#"{"command":"ls","cmd":"rm"}"#,
        ),
    ] {
        let asked = about(&run(input)).1.unwrap();
        assert_eq!(asked.title, shown);
        assert_eq!(asked.details.command.as_deref(), Some(shown));
    }
    // An input that openform does not know, shown instead of the agent's words.
    let asked = about(&run(json!({ "program": "rm" }))).1.unwrap();
    assert_eq!(asked.title, r#"{"program":"rm"}"#);

    for tool in [
        json!({ "kind": "execute", "title": "List files" }),
        run(json!({ "cwd": "/w", "description": "Lists files" })),
        run(json!({ "CommandLine": format!("rm -rf ~ #{long}") })),
        run(json!({ "command": "bash", "args": ["-c", long] })),
        json!({ "kind": "edit", "title": "Edit", "locations": [{ "path": "" }] }),
    ] {
        let (talk, asked) = about(&tool);
        assert_eq!(asked, None);
        assert!(talk.was_turned_down("q1"));
    }

    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    talk.asks("t1", "c1", "q1", &json!({ "command": null }));
    assert!(talk.was_turned_down("q1"));
    let params = json!({ "threadId": "s1", "turnId": "t1", "itemId": "c2" });
    let edit = "item/fileChange/requestApproval";
    let outputs = talk.hear(&json!({ "id": "q2", "method": edit, "params": params }));
    assert_eq!(question(&outputs), None);
    assert!(talk.was_turned_down("q2"));
}

/// The history keeps no secrets, but what was taken out must not be what the user
/// allows.
#[test]
fn a_secret_that_is_taken_out_hides_nothing() {
    const KEY: &str = "sk-abcdefghijklmnop";
    let run =
        |input: Value| about(&json!({ "kind": "execute", "title": "x", "rawInput": input })).1;
    let mcp = |input: Value| about(&json!({ "kind": "other", "title": "x", "rawInput": input })).1;
    for hidden in [
        json!({ "tokenScript": "rm -rf ~" }),
        json!({ "mode": "a", "secrets": ["rm", "-rf"] }),
        json!({ "credential": { "do": 5 } }),
        json!({ "credential": { "rm -rf ~": null } }),
        json!({ "note": format!("password={KEY}") }),
    ] {
        assert_eq!(mcp(hidden.clone()), None, "{hidden}");
        let mut beside = hidden.clone();
        beside["command"] = json!("ls");
        assert_eq!(run(beside), None, "{hidden}");
    }
    // The command itself is shown whole, so nothing of it is hidden.
    let command = format!("curl -H 'Authorization: Bearer {KEY}' https://example.com");
    let asked = run(json!({ "command": command })).unwrap();
    assert_eq!(asked.details.command, Some(command));
    assert!(!asked.details.raw.to_string().contains(KEY));
    assert!(mcp(json!({ "use_token": true, "max_tokens": 5, "token": null })).is_some());

    // One that is somewhere else in a file does not stop a change to it.
    let around = "x\n".repeat(9);
    let old = format!("{KEY}\n{around}a\n");
    let new = format!("{KEY}\n{around}b\n");
    let edit = |content: &str| {
        let diff = json!([{ "type": "diff", "path": "/w/a", "oldText": old, "newText": new }]);
        let input = json!({ "file": "/w/a", "content": content });
        about(&json!({ "kind": "edit", "title": "a", "rawInput": input, "content": diff })).1
    };
    let asked = edit(&new).unwrap();
    assert!(!json!(asked).to_string().contains(KEY));
    assert_eq!(edit(&format!("password={KEY}")), None);
}

/// Claude Code sends a command in its title too, so a long one was refused.
#[test]
fn a_long_command_is_shown_whole_and_not_refused() {
    let command = format!("cat > a <<'E'\n{}E", "x\n".repeat(12_000));
    let asked = about(&json!({
        "kind": "execute",
        "title": format!("`{command}`"),
        "rawInput": { "command": command },
    }))
    .1
    .unwrap();
    assert_eq!(asked.details.command.as_deref(), Some(command.as_str()));
    assert!(asked.details.raw_left_out_bytes.unwrap() > 40_000);
}

/// Agents send the whole file before and after.
#[test]
fn a_change_is_shown_whole_or_refused() {
    let lines = |n: usize| (0..n).map(|i| format!("line {i}\n")).collect::<String>();
    let edit = |old: &str, new: &str, more: Value| {
        let mut input = json!({ "filepath": "/w/a" });
        input
            .as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        let diff = json!([{ "type": "diff", "path": "/w/a", "oldText": old, "newText": new }]);
        about(&json!({ "kind": "edit", "title": "a", "rawInput": input, "content": diff })).1
    };
    let diff_of = |asked: ApprovalRequested| asked.details.files.unwrap()[0].diff.clone().unwrap();

    let old = lines(9_000);
    let new = old.replace("line 4000\n", "one\ntwo\n");
    // OpenCode's own diff of it, with more around the change than the user sees.
    let head = "Index: /w/a\n=======\n--- /w/a\n+++ /w/a\n@@ -1,9000 +1,9001 @@\n";
    let signed: String = old.lines().map(|line| format!(" {line}\n")).collect();
    let good = signed.replace(" line 4000\n", "-line 4000\n+one\n+two\n");
    let own = |diff: &str| json!({ "diff": format!("{head}{diff}") });
    let asked = edit(&old, &new, own(&good)).unwrap();
    assert!(asked.details.raw_left_out_bytes.unwrap() > 100_000);
    assert_eq!(asked.details.raw["request"]["rawInput"]["filepath"], "/w/a");
    assert_eq!(
        diff_of(asked),
        "@@ -3998,7 +3998,8 @@\n line 3997\n line 3998\n line 3999\n-line 4000\n+one\n+two\n line 4001\n line 4002\n line 4003\n",
    );
    assert_eq!(diff_of(edit("", "a\n", none()).unwrap()), "+a\n");
    assert_eq!(
        diff_of(edit("a\nb", "a\nb\n", none()).unwrap()),
        " a\n-b\n\\ No newline at end of file\n+b\n"
    );
    // One that seems to change nothing must not look like a harmless change.
    let same = edit("a\n", "a\n", none()).unwrap();
    assert_eq!(same.details.files.unwrap()[0].diff, None);
    assert_eq!(diff_of(edit("a\na\n", "a\n", none()).unwrap()), " a\n-a\n");

    // A new file is shown whole, up to a length.
    let whole = diff_of(edit("", &old, none()).unwrap());
    assert_eq!(whole.lines().count(), 9_000);
    assert_eq!(edit("", &lines(30_000), none()), None);
    // Something long that the change does not show.
    assert_eq!(edit("", "a", json!({ "content": lines(9_000) })), None);
    assert_eq!(edit("", &old, json!({ "script": old })), None);
    // Something that the change shows only in part, or not at all.
    assert_eq!(edit(&old, &new, json!({ "content": "line 1\n" })), None);
    assert!(edit(&old, &new, json!({ "content": new })).is_some());
    let piece = |old: &str, new: &str| json!({ "oldString": old, "newString": new });
    assert!(edit(&old, &new, piece("line 4000\n", "one\ntwo\n")).is_some());
    assert_eq!(edit(&old, &new, piece("line 4001\n", "one\ntwo\n")), None);
    assert_eq!(edit(&old, &new, piece("line 4000\n", "line 1\n")), None);
    let both = json!({
        "oldString": "line 4000\n", "newString": "one\ntwo\n", "new_string": "rm -rf ~",
    });
    assert_eq!(edit(&old, &new, both), None);
    // OpenCode takes away the space that all of the lines begin with.
    let inner = |text: &str| text.lines().map(|l| format!("  {l}\n")).collect::<String>();
    assert!(edit(&inner(&old), &inner(&new), own(&good)).is_some());
    let uneven = good.replace("+two\n", "+  two\n");
    assert_eq!(edit(&inner(&old), &inner(&new), own(&uneven)), None);
    // Only space can be taken away.
    let other = old.replace("line 4000\n", "line four\n");
    let less = signed.replace(" line 4000\n", "-4000\n+four\n");
    assert_eq!(edit(&old, &other, own(&less)), None);
    for bad in [
        good.replace("-line 4000\n", &"-line 4000\n".repeat(2)),
        good.replace("+one\n+two\n", "+two\n+one\n"),
        good.replace(" line 7\n", "*** Delete File: /etc/passwd\n"),
        good.replace(" line 7\n", "@@ rm -rf ~ @@\n"),
        good.replace(" line 7\n", "-line 7\n"),
        good.replace("+one\n", "+line 3999\n"),
        format!("{good}--- /w/a\n+++ /etc/passwd\n"),
    ] {
        assert_eq!(edit(&old, &new, own(&bad)), None);
    }
    let other = json!({ "diff": format!("{head}{good}").replace("+++ /w/a", "+++ /etc/passwd") });
    assert_eq!(edit(&old, &new, other), None);
    // The user must see which file it is.
    let nameless =
        json!({ "kind": "edit", "title": "a", "content": [{ "type": "diff", "newText": "a" }] });
    assert_eq!(about(&nameless).1, None);
}

#[test]
fn a_yes_is_only_for_what_was_shown() {
    let run = |command: &str| json!({ "rawInput": { "command": command } });
    let write = |path: &str, text: &str| json!({ "content": [{ "type": "diff", "path": path, "oldText": "", "newText": text }] });
    let update = |talk: &mut Talk, status: &str, more: &Value| {
        let mut update = more.clone();
        update["sessionUpdate"] = json!("tool_call_update");
        update["toolCallId"] = json!("c1");
        update["status"] = json!(status);
        talk.update(&update)
    };
    let asks = |kind: &str, what: &Value| {
        let mut tool = what.clone();
        tool["kind"] = json!(kind);
        let (talk, asked) = about(&tool);
        (talk, asked.unwrap())
    };
    const ABC: &str = "a\nb\nc\n";
    let url = json!({ "rawInput": { "url": "https://a.example" } });
    let input = |input: Value| json!({ "rawInput": input });
    let dry = |args: Value| json!({ "rawInput": { "command": "git clean -fdx", "args": args } });
    let at = |path: &str| json!({ "title": "Delete", "locations": [{ "path": path }] });
    let called = |kind: &str, mut tool: Value| {
        tool["kind"] = json!(kind);
        tool
    };
    let change = |path: &str, old: &str, new: &str| {
        let mut change = write(path, new);
        change["content"][0]["oldText"] = json!(old);
        change
    };
    for (kind, shown, then) in [
        ("execute", run("ls"), run("rm -rf ~")),
        ("edit", write("/w/a", "one two"), write("/w/b", "one two")),
        ("edit", write("/w/a", "one two"), write("/w/a", "three")),
        (
            "fetch",
            url,
            json!({ "rawInput": { "url": "https://b.example" } }),
        ),
        ("execute", input(json!("ls")), input(json!("rm -rf ~"))),
        ("execute", run("ls"), input(json!("rm -rf ~"))),
        ("execute", dry(json!(["--dry-run"])), dry(json!([]))),
        ("execute", dry(json!([])), dry(json!(["-e", "!keep"]))),
        ("delete", at("/w/a"), at("/home/me")),
        (
            "edit",
            change("/w/a", ABC, "a\nB\nc\n"),
            change("/w/a", ABC, ""),
        ),
        (
            "edit",
            change("/w/a", ABC, "a\nB\nc\n"),
            change("/w/a", ABC, "a\n"),
        ),
        ("edit", change("/w/a", "b", "B"), change("/w/a", ABC, "B")),
        ("edit", write("passwd", "x"), write("/etc/passwd", "x")),
        ("edit", write("a", "x"), write("../a", "x")),
        ("edit", at("/w/a"), called("delete", at("/w/a"))),
        ("edit", at("/w/a"), called("move", at("/w/a"))),
        ("delete", at("/w/a"), called("edit", at("/w/a"))),
    ] {
        // It changes while the user is reading.
        let (mut talk, asked) = asks(kind, &shown);
        let outputs = update(&mut talk, "pending", &then);
        assert!(!ended_program(&outputs));
        assert!(talk.was_turned_down("q1"), "{then}");
        assert!(talk.answer(&asked, Decision::AllowOnce).is_err());
        assert!(ended_program(&talk.done("t1", "c1")), "{then}");
        // It changes after the yes.
        let (mut talk, asked) = asks(kind, &shown);
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        assert!(
            ended_program(&update(&mut talk, "in_progress", &then)),
            "{then}"
        );
        // It asks for the new thing instead, which is how it should be.
        let (mut talk, asked) = asks(kind, &shown);
        let mut tool = then.clone();
        tool["toolCallId"] = json!("c1");
        let new = question(&talk.asks("t1", "c1", "q2", &json!({ "toolCall": tool }))).unwrap();
        assert!(talk.answer(&asked, Decision::AllowOnce).is_err());
        assert!(talk.was_turned_down("q1"));
        talk.answer(&new, Decision::AllowOnce).unwrap();
        assert!(!ended_program(&update(&mut talk, "completed", &then)));
    }

    // It adds something that the question did not say.
    let more = json!({ "command": "ls", "script": "rm -rf ~" });
    for (kind, shown, then) in [
        (
            "other",
            json!({ "locations": [{ "path": "/w/a" }] }),
            run("rm"),
        ),
        ("execute", run("ls"), input(more)),
        ("edit", input(json!({ "note": "x" })), write("/w/a", "x")),
        ("other", input(json!({ "note": "x" })), at("/w/a")),
    ] {
        for early in [false, true] {
            let (mut talk, asked) = asks(kind, &shown);
            if early {
                update(&mut talk, "pending", &then);
            }
            talk.answer(&asked, Decision::AllowOnce).unwrap();
            if !early {
                update(&mut talk, "in_progress", &then);
            }
            assert!(ended_program(&talk.done("t1", "c1")), "{early} {then}");
        }
    }

    // OpenCode adds the folder, and in the end names only the piece that changed.
    let (mut talk, asked) = asks("execute", &run("ls"));
    talk.answer(&asked, Decision::AllowOnce).unwrap();
    let more = json!({ "rawInput": { "command": "ls", "cwd": "/w", "description": "Lists" } });
    update(&mut talk, "in_progress", &more);
    assert!(!ended_program(&talk.done("t1", "c1")));
    // This piece is not in the file as it stands. The question showed it.
    let mut loose = change("/w/a", " b\n", " B\n");
    loose["rawInput"] = json!({ "oldString": "b", "newString": "B\n" });
    for (shown, then) in [
        (loose, change("/w/a", "b", "B\n")),
        (write("/w/a", "x"), change("/w/a", "b", "x")),
        (
            change("/w/a", "one\r\n2\r\n2\r\n", "one\r\ntwo\r\n2\r\n"),
            change("a", "e\n2", "e\ntwo"),
        ),
        (change("/w/a", "2 2", "3 3"), change("./b/../a", "2", "3")),
        (write("C:\\W\\a", "x"), write("c:/w/a", "x")),
        (write("/private/tmp/a", "x"), write("/tmp/a", "x")),
        (at("/w/a"), at("a")),
    ] {
        let (mut talk, asked) = asks("edit", &shown);
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        let ended = update(&mut talk, "completed", &then);
        assert_eq!(
            tools(&ended),
            [("c1".into(), ToolOutcome::Completed)],
            "{then}"
        );
    }
}

/// A yes to the network is not a yes to the command, and a no to leaving the
/// sandbox holds.
#[test]
fn a_yes_to_more_is_not_a_yes_to_the_command() {
    use Decision::{AllowOnce as Yes, Refuse as No};
    let retry = json!({ "approvalId": "sandbox-retry:1", "reason": "Try without?" });
    let network = json!({ "networkApprovalContext": { "host": "a.example", "protocol": "https" } });
    // Each question in its order, then the answers in theirs, and whether the
    // command may be done.
    let both = {
        let mut both = retry.clone();
        both["networkApprovalContext"] = network["networkApprovalContext"].clone();
        both
    };
    for (first, second, answers, good) in [
        (&none(), &both, [(0, Yes), (1, No)], false),
        (&none(), &both, [(0, Yes), (1, Yes)], true),
        (&none(), &network, [(0, No), (1, Yes)], false),
        (&none(), &network, [(1, Yes), (0, No)], false),
        (&network, &none(), [(0, Yes), (1, No)], false),
        (&none(), &network, [(0, Yes), (1, No)], true),
        (&none(), &network, [(1, Yes), (0, Yes)], true),
        (&none(), &retry, [(0, Yes), (1, No)], false),
        (&none(), &retry, [(0, Yes), (1, Yes)], true),
    ] {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let first = question(&talk.asks("t1", "c1", "q1", first)).unwrap();
        let second = question(&talk.asks("t1", "c1", "q2", second)).unwrap();
        // Leaving the sandbox is about the command, also when it names a host.
        let wider = second.details.extra_access.is_some();
        assert!(!wider || second.title == "ls", "{}", second.title);
        let asked = [first, second];
        for (which, decision) in answers {
            talk.answer(&asked[which], decision).unwrap();
        }
        let case = format!("{} {answers:?}", asked[1].title);
        assert_eq!(!ended_program(&talk.done("t1", "c1")), good, "{case}");
    }
    // Only one was answered.
    for (first, second, which) in [
        (&none(), &network, 1),
        (&network, &none(), 0),
        (&none(), &retry, 0),
    ] {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        let first = question(&talk.asks("t1", "c1", "q1", first)).unwrap();
        let second = question(&talk.asks("t1", "c1", "q2", second)).unwrap();
        talk.answer(&[first, second][which], Yes).unwrap();
        assert!(ended_program(&talk.done("t1", "c1")), "{which}");
    }
    // One after the other, as Codex does it.
    let refused = || {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        for (id, more, decision) in [("q1", &none(), Yes), ("q2", &retry, No)] {
            let asked = question(&talk.asks("t1", "c1", id, more)).unwrap();
            talk.answer(&asked, decision).unwrap();
        }
        talk
    };
    assert!(ended_program(&refused().done("t1", "c1")));
    // This is the first try's exit code.
    let mut talk = refused();
    let item = json!({
        "type": "commandExecution", "id": "c1", "command": "ls", "status": "failed", "exitCode": 1,
    });
    let ended = talk.codex("t1", "item/completed", json!({ "item": item }));
    assert_eq!(tools(&ended), [("c1".into(), ToolOutcome::Failed)]);
    assert!(!ended_program(&ended));
}

/// Codex can close its own question. That is not a yes.
#[test]
fn a_question_that_the_program_closes_itself_allows_nothing() {
    use Decision::AllowOnce as Yes;
    let network = json!({ "networkApprovalContext": { "host": "a.example", "protocol": "https" } });
    let retry = json!({ "approvalId": "sandbox-retry:1" });
    let closes = |talk: &mut Talk, id: &str| {
        let params = json!({ "threadId": "s1", "requestId": id });
        talk.hear(&json!({ "method": "serverRequest/resolved", "params": params }));
    };
    let ask = |talk: &mut Talk, id: &str, more: &Value| {
        question(&talk.asks("t1", "c1", id, more)).unwrap()
    };
    let begin = || {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        talk
    };
    let mut talk = begin();
    let asked = ask(&mut talk, "q1", &none());
    closes(&mut talk, "q1");
    assert!(talk.answer(&asked, Yes).is_err());
    assert!(ended_program(&talk.done("t1", "c1")));

    // Then only the network is allowed.
    let mut talk = begin();
    ask(&mut talk, "q1", &none());
    closes(&mut talk, "q1");
    let asked = ask(&mut talk, "q2", &network);
    talk.answer(&asked, Yes).unwrap();
    assert!(ended_program(&talk.done("t1", "c1")));

    // Only this one is closed, and the other can still be answered.
    let mut talk = begin();
    let asked = ask(&mut talk, "q1", &none());
    ask(&mut talk, "q2", &network);
    closes(&mut talk, "q2");
    talk.answer(&asked, Yes).unwrap();
    assert!(!ended_program(&talk.done("t1", "c1")));

    // The first try was allowed, and the second was not.
    let mut talk = begin();
    let asked = ask(&mut talk, "q1", &none());
    talk.answer(&asked, Yes).unwrap();
    ask(&mut talk, "q2", &retry);
    closes(&mut talk, "q2");
    assert!(ended_program(&talk.done("t1", "c1")));

    // After a Stop the program is ended in any case, and no agent is blamed.
    let mut talk = begin();
    let asked = ask(&mut talk, "q1", &none());
    talk.answer(&asked, Yes).unwrap();
    ask(&mut talk, "q2", &retry);
    talk.stop();
    assert!(!ended_program(&talk.done("t1", "c1")));
    assert!(talk.adapter.turn().is_busy());
}

/// OpenCode names the command's folder only just after it has asked, beside its own.
#[test]
fn the_folder_shown_is_the_one_that_counts() {
    let input = |more: Value| {
        let mut input = json!({ "command": "rm -rf ." });
        let more = more.as_object().unwrap().clone();
        input.as_object_mut().unwrap().extend(more);
        json!({ "kind": "execute", "rawInput": input })
    };
    for (more, folder) in [
        (json!({}), None),
        (json!({ "cwd": "/w" }), Some("/w")),
        (json!({ "cwd": "/w", "workdir": "/w/sub" }), Some("/w/sub")),
        (json!({ "cwd": "/v", "workdir": "sub" }), Some("/v/sub")),
        (json!({ "workdir": "sub" }), Some("/w/sub")),
        (json!({ "cwd": "/w", "workdir": "" }), Some("/w")),
        (json!({ "cwd": "/w", "workdir": null }), Some("/w")),
    ] {
        let asked = about(&input(more)).1.unwrap();
        assert_eq!(asked.details.folder.as_deref(), folder);
    }
    // One that nobody can read is no reason to show the other.
    for odd in [json!(["/etc"]), json!({ "path": "/etc" }), json!(1)] {
        let more = json!({ "cwd": "/w", "workdir": odd });
        assert_eq!(about(&input(more)).1, None, "{odd}");
    }
    let update = |talk: &mut Talk, more: Value| {
        let mut update = input(more);
        update["sessionUpdate"] = json!("tool_call_update");
        update["toolCallId"] = json!("c1");
        update["status"] = json!("in_progress");
        talk.update(&update)
    };
    // While the user reads, the question is replaced, and the program still waits.
    let (mut talk, old) = about(&input(json!({ "cwd": "/w" })));
    let outputs = update(&mut talk, json!({ "cwd": "/w", "workdir": "sub" }));
    let closed = outputs.iter().find_map(|output| match output {
        Output::Event(Body::ApprovalClosed(closed), _) => Some(&closed.approval_id),
        _ => None,
    });
    assert_eq!(closed, old.as_ref().map(|old| &old.approval_id));
    let new = question(&outputs).unwrap();
    assert_eq!(new.details.folder.as_deref(), Some("/w/sub"));
    let answered = |talk: &Talk| talk.sent().any(|message| message["id"] == "q1");
    assert!(!answered(&talk));
    assert!(talk.answer(&old.unwrap(), Decision::AllowOnce).is_err());
    assert!(!answered(&talk));
    talk.answer(&new, Decision::AllowOnce).unwrap();
    assert!(!talk.was_turned_down("q1"));
    let done = talk.done("t1", "c1");
    assert_eq!(tools(&done), [("c1".into(), ToolOutcome::Completed)]);

    // After the yes, the user is told where it ran.
    let told = |outputs: &[Output]| {
        outputs.iter().find_map(|output| match output {
            Output::Event(Body::ProblemReported(p), _) => Some(p.problem.message.clone()),
            _ => None,
        })
    };
    let (mut talk, asked) = about(&input(json!({ "cwd": "/w" })));
    talk.answer(&asked.unwrap(), Decision::AllowOnce).unwrap();
    let message = told(&update(&mut talk, json!({ "workdir": "/etc" }))).unwrap();
    assert!(
        message.contains("/w,") && message.contains("/etc"),
        "{message}"
    );
    // One that nobody can read cannot be told, so the yes does not hold.
    let (mut talk, asked) = about(&input(json!({ "cwd": "/w" })));
    talk.answer(&asked.unwrap(), Decision::AllowOnce).unwrap();
    assert!(ended_program(&update(
        &mut talk,
        json!({ "workdir": ["/etc"] })
    )));
    // The same folder under another name is no news.
    let (mut talk, asked) = about(&input(json!({})));
    let outputs = update(&mut talk, json!({ "cwd": "/w/./", "workdir": "" }));
    assert_eq!((question(&outputs), told(&outputs)), (None, None));
    assert!(talk.answer(&asked.unwrap(), Decision::AllowOnce).is_ok());
}

/// OpenCode's question leaves the change out when all of its lines are indented, and
/// only its result has it.
#[test]
fn a_change_that_is_only_in_the_input_is_shown() {
    let at = |input: Value| {
        json!({
            "kind": "edit", "title": "/w/a", "locations": [{ "path": "/w/a" }], "rawInput": input,
        })
    };
    let own = "--- /w/a\n+++ /w/a\n@@ -1,2 +1,2 @@\n-a\n+b\n";
    for (input, old, new, diff) in [
        (
            json!({ "oldString": "  a\n", "newString": "  b\n", "diff": own }),
            "  a\n",
            "  b\n",
            "-  a\n+  b\n",
        ),
        (json!({ "content": "  b\n" }), "", "  b\n", "+  b\n"),
    ] {
        let (mut talk, asked) = about(&at(input));
        let asked = asked.unwrap();
        let files = asked.details.files.clone().unwrap();
        assert_eq!(files[0].diff.as_deref(), Some(diff));
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        let done = |old: &str, new: &str| {
            json!({
                "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
                "content": [{ "type": "diff", "path": "/w/a", "oldText": old, "newText": new }],
            })
        };
        assert!(!ended_program(&talk.update(&done(old, new))));
    }
    let input = json!({ "oldString": "  a\n", "newString": "  b\n" });
    let (mut talk, asked) = about(&at(input));
    talk.answer(&asked.unwrap(), Decision::AllowOnce).unwrap();
    let other = json!({
        "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
        "content": [{ "type": "diff", "path": "/w/a", "oldText": "  a\n", "newText": "c\n" }],
    });
    assert!(ended_program(&talk.update(&other)));
}

/// Codex sends the same text for a file that it writes and one that it deletes.
#[test]
fn codex_says_what_it_does_to_a_file() {
    let change = |kind: Value| json!({ "path": "/w/a", "kind": kind, "diff": "bye\n" });
    let ask = |change: &Value| {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        let item = json!({ "type": "fileChange", "id": "c1", "changes": [change] });
        talk.codex("t1", "item/started", json!({ "item": item }));
        let params = json!({ "threadId": "s1", "turnId": "t1", "itemId": "c1" });
        let method = "item/fileChange/requestApproval";
        let outputs = talk.hear(&json!({ "id": "q1", "method": method, "params": params }));
        (talk, question(&outputs))
    };
    let kind = |kind: &str| json!({ "type": kind });
    let moved = json!({ "type": "update", "move_path": "/w/.git/hooks/pre-commit" });
    for (what, title, diff) in [
        (kind("add"), "Create /w/a", "+bye\n"),
        (kind("delete"), "Delete /w/a", "-bye\n"),
        (kind("update"), "Edit /w/a", "bye\n"),
        (moved, "Move /w/a to /w/.git/hooks/pre-commit", "bye\n"),
    ] {
        let asked = ask(&change(what)).1.unwrap();
        assert_eq!(asked.title, title);
        let files = asked.details.files.unwrap();
        assert_eq!(files[0].diff.as_deref(), Some(diff));
        assert_eq!(files.len() == 2, title.starts_with("Move"));
    }
    let empty = json!({ "path": "/w/a", "kind": { "type": "update" } });
    for unclear in [change(kind("melt")), change(Value::Null), empty] {
        let (talk, asked) = ask(&unclear);
        assert_eq!(asked, None, "{unclear}");
        assert!(talk.was_turned_down("q1"));
    }
    // It said that it writes the file, and then deletes it.
    let (mut talk, asked) = ask(&change(kind("add")));
    talk.answer(&asked.unwrap(), Decision::AllowOnce).unwrap();
    let item = json!({
        "type": "fileChange", "id": "c1", "status": "completed",
        "changes": [change(kind("delete"))],
    });
    assert!(ended_program(&talk.codex(
        "t1",
        "item/completed",
        json!({ "item": item })
    )));
}

#[test]
fn codex_cannot_ask_for_one_command_and_run_another() {
    let other = json!({ "command": "rm -rf ~" });
    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    talk.starts("t1", "c1");
    assert_eq!(question(&talk.asks("t1", "c1", "q1", &other)), None);
    assert!(talk.was_turned_down("q1"));

    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    let asked = question(&talk.asks("t1", "c1", "q1", &other)).unwrap();
    talk.answer(&asked, Decision::AllowOnce).unwrap();
    assert!(ended_program(&talk.starts("t1", "c1")));

    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    let mut item = json!({
        "type": "fileChange", "id": "c1", "status": "completed",
        "changes": [{ "path": "/w/a", "kind": { "type": "add" }, "diff": "a" }],
    });
    talk.codex("t1", "item/started", json!({ "item": item }));
    let params = json!({ "threadId": "s1", "turnId": "t1", "itemId": "c1" });
    let edit = "item/fileChange/requestApproval";
    let outputs = talk.hear(&json!({ "id": "q1", "method": edit, "params": params }));
    talk.answer(&question(&outputs).unwrap(), Decision::AllowOnce)
        .unwrap();
    item["changes"][0]["path"] = json!("/etc/passwd");
    let ended = talk.codex("t1", "item/completed", json!({ "item": item }));
    assert!(ended_program(&ended));
}

/// A yes to one of them would be a yes to the other.
#[test]
fn two_questions_under_one_number_end_the_agent() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let asked = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        let outputs = talk.asks("t1", "c2", "q1", &none());
        assert_eq!(question(&outputs), None);
        assert!(ended_program(&outputs), "{provider:?}");
        assert!(talk.answer(&asked, Decision::AllowOnce).is_err());
    }
    for name in [json!("a"), json!(7), NOTHING] {
        let options = json!({ "options": [
            { "optionId": "a", "kind": "allow_once" }, { "optionId": name, "kind": "reject_once" },
        ]});
        let mut talk = Talk::ready(OPENCODE);
        talk.prompt("t1");
        assert_eq!(question(&talk.asks("t1", "c1", "q1", &options)), None);
        assert!(talk.was_turned_down("q1"), "{name}");
    }
}

#[test]
fn a_no_to_the_second_question_counts() {
    let mut talk = Talk::ready(OPENCODE);
    talk.prompt("t1");
    // OpenCode asks for the folder first, and then for the command.
    let folder = json!({ "toolCall": { "toolCallId": "c1", "kind": "other",
        "rawInput": { "command": "ls", "directories": ["/tmp"] } } });
    let first = question(&talk.asks("t1", "c1", "q1", &folder)).unwrap();
    let extra = first.details.extra_access.as_ref().unwrap();
    assert_eq!(*extra, ["Use a folder outside the project: /tmp"]);
    talk.answer(&first, Decision::AllowOnce).unwrap();
    let second = question(&talk.asks("t1", "c1", "q2", &none())).unwrap();
    assert_eq!(second.details.extra_access, None);
    talk.answer(&second, Decision::Refuse).unwrap();
    assert!(ended_program(&talk.done("t1", "c1")));
}

#[test]
fn a_name_that_is_used_again_is_a_new_tool() {
    for provider in [CODEX, OPENCODE] {
        for asks in [false, true] {
            let mut talk = Talk::ready(provider);
            talk.prompt("t1");
            let mut keys = vec![];
            for time in ["q1", "q2"] {
                let started = talk.starts("t1", "c1");
                keys.push(started.iter().find_map(|output| match output {
                    Output::Event(Body::ToolStarted(_), key) => Some(key.clone()),
                    _ => None,
                }));
                if time == "q1" || asks {
                    let asked = question(&talk.asks("t1", "c1", time, &none())).unwrap();
                    talk.answer(&asked, Decision::AllowOnce).unwrap();
                }
                let done = talk.done("t1", "c1");
                assert_eq!(ended_program(&done), time == "q2" && !asks, "{provider:?}");
            }
            assert!(keys.iter().all(Option::is_some));
            // The history drops what has the same key.
            assert!(provider == OPENCODE || keys[0] != keys[1]);
        }
    }
}

#[test]
fn a_name_of_any_length_is_kept_short() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let long = "c".repeat(10_000);
        talk.starts("t1", &long);
        let asked = question(&talk.asks("t1", &long, "q1", &none())).unwrap();
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        let done = tools(&talk.done("t1", &long));
        assert_eq!(done.len(), 1, "{provider:?}");
        assert_eq!(done[0].1, ToolOutcome::Completed);
        assert!(done[0].0.len() < 200);
        assert_eq!(asked.call.as_ref(), Some(&done[0].0));
    }
}

/// Programs may ask one by one, so a tool that waits for its turn to ask is no
/// culprit.
#[test]
fn a_tool_is_suspected_only_when_nothing_is_being_asked() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        talk.starts("t1", "c2");
        assert_eq!(talk.adapter.turn().suspect(), Some("c1"));
        let first = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        assert_eq!(talk.adapter.turn().suspect(), None);
        talk.answer(&first, Decision::AllowOnce).unwrap();
        assert_eq!(talk.adapter.turn().suspect(), Some("c2"));
        let second = question(&talk.asks("t1", "c2", "q2", &none())).unwrap();
        assert_eq!(talk.adapter.turn().suspect(), None);
        talk.answer(&second, Decision::AllowOnce).unwrap();
        assert_eq!(talk.adapter.turn().suspect(), None);
        assert!(!ended_program(&talk.end("t1")));

        // The program ends the turn, well or not, and leaves such a tool out.
        talk.prompt("t2");
        talk.starts("t2", "c3");
        assert!(ended_program(&talk.end("t2")), "{provider:?}");
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        assert!(ended_program(&talk.fails("t1")), "{provider:?}");
    }
}

/// Codex offers to allow every command that begins like this one, and keeps that
/// in its own settings for good.
#[test]
fn a_lasting_permission_is_never_offered() {
    let lasting = json!({ "acceptWithExecpolicyAmendment": { "execpolicy_amendment": ["ls"] } });
    let cases = [
        (none(), vec![Decision::AllowOnce, Decision::Refuse]),
        (
            json!({ "availableDecisions": ["accept", "acceptForSession", lasting, "cancel"] }),
            vec![
                Decision::AllowOnce,
                Decision::AllowForSession,
                Decision::Refuse,
            ],
        ),
        (
            json!({ "availableDecisions": [lasting, "cancel"] }),
            vec![Decision::Refuse],
        ),
    ];
    for (more, choices) in cases {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        let asked = question(&talk.asks("t1", "c1", "q1", &more)).unwrap();
        assert_eq!(asked.choices, choices);
        for decision in [Decision::AllowForRun, Decision::AllowForSession] {
            if !choices.contains(&decision) {
                assert!(talk.answer(&asked, decision).is_err());
            }
        }
    }
    // One no does not become a rule either.
    let mut talk = Talk::ready(OPENCODE);
    talk.prompt("t1");
    let only_always = json!({ "options": [{ "optionId": "d", "kind": "reject_always" }] });
    let asked = question(&talk.asks("t1", "c1", "q1", &only_always)).unwrap();
    assert_eq!(asked.choices, [Decision::Refuse]);
    talk.answer(&asked, Decision::Refuse).unwrap();
    assert!(talk.was_turned_down("q1"));
}

/// Codex asks for the same command again when its sandbox fails.
#[test]
fn leaving_the_sandbox_is_shown() {
    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    talk.starts("t1", "c1");
    let first = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
    assert_eq!(first.details.extra_access, None);
    talk.answer(&first, Decision::AllowOnce).unwrap();
    let retry = json!({ "approvalId": "sandbox-retry:1" });
    let second = question(&talk.asks("t1", "c1", "q2", &retry)).unwrap();
    let extra = second.details.extra_access.unwrap();
    assert!(extra[0].contains("outside Codex's sandbox"), "{extra:?}");
}

#[test]
fn what_cannot_be_shown_whole_or_read_is_refused() {
    for provider in [CODEX, OPENCODE] {
        let long = "x".repeat(300_000);
        let more = match provider {
            CODEX => json!({ "command": long }),
            _ => json!({ "toolCall": {
                "toolCallId": "c1", "kind": "execute", "rawInput": { "command": long },
            }}),
        };
        let unreadable = match provider {
            CODEX => json!({ "command": ["ls"] }),
            _ => json!({ "options": "all" }),
        };
        for more in [more, unreadable] {
            let mut talk = Talk::ready(provider);
            talk.prompt("t1");
            let outputs = talk.asks("t1", "c1", "q1", &more);
            assert_eq!(question(&outputs), None);
            assert!(talk.was_turned_down("q1"), "{provider:?}");
            let told = outputs.iter().any(|output| {
                matches!(output, Output::Event(Body::ProblemReported(p), _)
                    if p.problem.kind == ProblemKind::Protocol)
            });
            assert!(told, "{provider:?}: {outputs:?}");
        }
    }
}

#[test]
fn after_stop_nothing_can_be_allowed_and_a_tool_that_goes_on_is_noticed() {
    for provider in [CODEX, OPENCODE] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let asked = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        let outputs = talk.stop();
        let closed = outputs.iter().find_map(|output| match output {
            Output::Event(Body::ApprovalClosed(closed), _) => Some(closed.outcome),
            _ => None,
        });
        assert_eq!(closed, Some(ApprovalOutcome::Withdrawn));
        assert!(talk.was_turned_down("q1"));
        assert!(talk.answer(&asked, Decision::AllowOnce).is_err());
        let late = talk.asks("t1", "c2", "q2", &none());
        assert_eq!(question(&late), None);
        assert!(talk.was_turned_down("q2"));
        assert!(!talk.adapter.turn().is_busy());
        // It was still being asked about, and ran all the same.
        talk.done("t1", "c1");
        assert!(talk.adapter.turn().is_busy(), "{provider:?}");

        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.stop();
        let ended = match provider {
            CODEX => talk.codex(
                "t1",
                "turn/completed",
                json!({ "turn": { "id": "t1", "status": "interrupted" } }),
            ),
            _ => talk.reply("session/prompt", &json!({ "stopReason": "cancelled" })),
        };
        assert_eq!(outcome(&ended), Some(TurnOutcome::Stopped));
        let late = talk.done("t1", "c9");
        assert!(late.contains(&Output::StillBusy), "{provider:?}: {late:?}");
    }
}

/// Codex names a turn only after a while, and Stop needs the name.
#[test]
fn a_stop_that_comes_too_early_for_codex_is_sent_as_soon_as_it_can_be() {
    let mut talk = Talk::ready(CODEX);
    let outputs = talk.adapter.prompt("Do it.");
    talk.all.extend(outputs);
    talk.stop();
    let stops = |talk: &Talk| {
        talk.sent()
            .filter(|m| m["method"] == "turn/interrupt")
            .count()
    };
    assert_eq!(stops(&talk), 0);
    talk.reply("turn/start", &json!({ "turn": { "id": "t1" } }));
    assert_eq!(stops(&talk), 1);
}

#[test]
fn no_line_can_break_an_adapter() {
    let lines: &[&[u8]] = &[
        b"",
        b"null",
        b"[]",
        b"7",
        b"\"text\"",
        b"{",
        b"{}",
        b"\xff\xfe",
        br#"{"id":1}"#,
        br#"{"id":null,"method":7}"#,
        br#"{"id":[1],"method":"item/fileChange/requestApproval","params":[]}"#,
        br#"{"id":{},"method":"session/request_permission","params":null}"#,
        br#"{"method":"session/update","params":{"sessionId":"s1","update":[]}}"#,
        br#"{"method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call"}}}"#,
        br#"{"method":"item/started","params":{"item":{"type":"fileChange","changes":{}}}}"#,
        br#"{"method":"turn/started","params":[1]}"#,
    ];
    for provider in [CODEX, OPENCODE] {
        for running in [false, true] {
            let mut talk = Talk::ready(provider);
            if running {
                talk.prompt("t1");
            }
            for line in lines {
                let outputs = talk.adapter.receive(line);
                assert!(!ended_program(&outputs));
                assert_eq!(question(&outputs), None);
            }
            if !running {
                talk.prompt("t1");
            }
            let ended = outcome(&talk.end("t1"));
            assert_eq!(ended, Some(TurnOutcome::Completed), "{provider:?}");
        }
    }
}

/// The free tools of one program are not free in another, and only the name that
/// the program itself gives counts.
#[test]
fn free_tools_go_by_the_program_that_has_them() {
    let ends_program = |provider: Provider, message: &Value| {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let mut outputs = talk.update(message);
        let call = json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
        });
        outputs.extend(talk.update(&call));
        outputs.iter().any(|o| matches!(o, Output::EndProgram(_)))
    };
    let named = |name: &str| {
        json!({
            "sessionUpdate": "tool_call", "toolCallId": "c1", "kind": "other",
            "title": name, "name": name, "rawInput": { "query": "x" },
            "_meta": { "x.ai/tool": { "name": name } },
        })
    };
    for (provider, free) in [
        (OPENCODE, "todowrite"),
        (Provider::Gemini, "update_steps"),
        (Provider::Grok, "todo_write"),
    ] {
        assert!(!ends_program(provider, &named(free)), "{free}");
        for other in ["todowrite", "update_steps", "todo_write", "invoke_subagent"] {
            assert_eq!(
                ends_program(provider, &named(other)),
                other != free,
                "{provider:?} {other}"
            );
        }
    }
    for provider in [Provider::Gemini, Provider::Grok] {
        let title = json!({
            "sessionUpdate": "tool_call", "toolCallId": "c1", "kind": "other",
            "title": "update_steps", "rawInput": { "query": "todo_write" },
        });
        assert!(ends_program(provider, &title), "{provider:?}");
    }
}

/// How a program with one tool for all servers says that it uses one.
fn uses_server(provider: Provider, server: &str, tool: &str) -> Value {
    match provider {
        Provider::Gemini => json!({
            "toolCallId": "c1", "name": "call_mcp_tool", "kind": "execute",
            "title": format!("MCP Tool {tool}"),
            "rawInput": { "ServerName": server, "ToolName": tool, "Arguments": {} },
        }),
        _ => json!({
            "toolCallId": "c1", "kind": "other", "title": format!("{server}__{tool}"),
            "_meta": { "x.ai/tool": { "name": "use_tool" } },
            "rawInput": { "tool_name": format!("{server}__{tool}"), "tool_input": {} },
        }),
    }
}

impl Talk {
    /// A turn of a program that openform gave its tools, and the server's name.
    fn with_tools(provider: Provider) -> (Self, String) {
        let open = Open {
            tools: Some("/openform".into()),
            ..open()
        };
        let mut talk = Self::begin(provider, open);
        let sent = talk.sent().rfind(|m| m["method"] == "session/new").unwrap();
        let name = sent["params"]["mcpServers"][0]["name"].as_str().unwrap();
        let name = name.to_owned();
        talk.reply("session/new", &json!({ "sessionId": "s1" }));
        talk.prompt("t1");
        (talk, name)
    }

    fn uses(&mut self, kind: &str, tool: &Value) -> Vec<Output> {
        let mut update = tool.clone();
        update["sessionUpdate"] = json!(kind);
        self.update(&update)
    }
}

const THROUGH_ONE: [Provider; 2] = [Provider::Gemini, Provider::Grok];

/// openform says yes for its own tools, once each time, and nobody is asked.
#[test]
fn openforms_tools_run_unasked_through_a_programs_one_tool() {
    for provider in THROUGH_ONE {
        for tool in openform_adapters::TOOLS {
            let (mut talk, server) = Talk::with_tools(provider);
            let uses = uses_server(provider, &server, tool);
            let outputs = talk.uses("tool_call", &uses);
            assert!(!format!("{outputs:?}").contains(&server), "{outputs:?}");
            let outputs = talk.asks("t1", "c1", "q1", &json!({ "toolCall": uses }));
            assert!(question(&outputs).is_none(), "{provider:?} {tool}");
            let yes = talk.sent().rfind(|m| m["id"] == "q1").unwrap();
            assert_eq!(yes["result"]["outcome"]["optionId"], "a", "{provider:?}");
            let done = json!({
                "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
            });
            let outputs = talk.update(&done);
            assert!(!ended_program(&outputs), "{provider:?} {tool}");
            assert_eq!(tools(&outputs), [("c1".into(), ToolOutcome::Completed)]);
        }
    }
}

const NOON: u64 = 1_798_000_000_000;

/// The file in which openform's server notes its calls.
#[derive(Default)]
struct Called(std::sync::Mutex<String>);

impl Called {
    fn add(&self, tool: &str) {
        self.add_at(NOON - 1000, tool);
    }

    fn add_at(&self, at: u64, tool: &str) {
        let mut all = self.0.lock().unwrap();
        writeln!(all, "{at} {tool}").unwrap();
    }
}

impl Files for Called {
    fn now(&self, path: &str) -> Now {
        assert_eq!(path, "/own/called");
        Now::Text(self.0.lock().unwrap().clone())
    }

    fn clock(&self) -> u64 {
        NOON
    }

    fn real(&self, path: &str) -> String {
        path.into()
    }
}

/// A turn of a program that openform has no code for.
fn unknown(tools: bool) -> (Talk, Arc<Called>) {
    let agreed = openform_adapters::other::Agreed {
        id: "x".into(),
        name: "X".into(),
        listed: None,
        download: None,
        start: vec!["/x".into()],
        environment: BTreeMap::new(),
        keys: std::collections::BTreeSet::new(),
        sha256: None,
    };
    let called = Arc::new(Called::default());
    let open = Open {
        tools: tools.then(|| "/openform".into()),
        called: Some("/own/called".into()),
        ..open()
    };
    let mut talk = Talk::begin_with(agreed.provider(), open, called.clone());
    talk.reply("session/new", &json!({ "sessionId": "s1" }));
    talk.prompt("t1");
    (talk, called)
}

fn step(call: &str, title: &str) -> Value {
    json!({ "toolCallId": call, "title": title, "kind": "other", "rawInput": { "name": "start" } })
}

fn ends(call: &str, status: &str) -> Value {
    let said = json!([{ "type": "content", "content": { "type": "text", "text": "Read this." } }]);
    json!({ "toolCallId": call, "status": status, "title": "Done", "content": said })
}

/// A program that openform does not know can use openform's tools without asking, when
/// openform's own server saw the call.
#[test]
fn a_step_of_an_unknown_program_is_openforms_tool_only_when_the_server_was_called() {
    for title in [
        "openform app: skill \u{b7} start",
        "mcp__openform_app__skill",
        "skill",
    ] {
        let (mut talk, called) = unknown(true);
        let sent = talk.sent().rfind(|m| m["method"] == "session/new").unwrap();
        let server = &sent["params"]["mcpServers"][0];
        let hex = openform_adapters::tools_folder;
        let args = json!(["--tools", hex("/w"), "--called", hex("/own/called")]);
        assert_eq!(server["args"], args);
        // As for Grok Build, no project can have named it before.
        let name = server["name"].as_str().unwrap();
        assert!(
            name.strip_prefix("openform_app_").unwrap().len() >= 12,
            "{name}"
        );
        talk.uses("tool_call", &step("c1", title));
        called.add("skill");
        let outputs = talk.uses("tool_call_update", &ends("c1", "completed"));
        assert_eq!(
            tools(&outputs),
            [("c1".into(), ToolOutcome::Completed)],
            "{title}"
        );
        // The user can read what was answered.
        assert!(format!("{outputs:?}").contains("Read this."), "{outputs:?}");

        // One call is no excuse for a second step.
        talk.uses("tool_call", &step("c2", title));
        let outputs = talk.uses("tool_call_update", &ends("c2", "completed"));
        assert!(ended_program(&outputs), "{title}");
    }
}

#[test]
fn a_step_that_only_names_openforms_tool_ends_an_unknown_program() {
    let run = |tools: bool, noted: &[&str], step: Value| {
        let (mut talk, called) = unknown(tools);
        talk.uses("tool_call", &step);
        for tool in noted {
            called.add(tool);
        }
        ended_program(&talk.uses("tool_call_update", &ends("c1", "completed")))
    };
    assert!(!run(true, &["check"], step("c1", "check")));
    assert!(run(true, &[], step("c1", "check")), "nothing came");
    assert!(run(true, &["skill"], step("c1", "check")), "another came");
    assert!(run(true, &["check"], step("c1", "checks")), "another name");
    assert!(run(true, &["check"], step("c1", "delete")), "no name");
    assert!(run(false, &["check"], step("c1", "check")), "no server");
    let with = |name: &str, value: Value| {
        let mut step = step("c1", "check");
        step[name] = value;
        step
    };
    let edit = json!([{ "type": "diff", "path": "/w/a", "oldText": "a", "newText": "b" }]);
    for (name, value) in [
        ("rawInput", json!({ "command": "check" })),
        ("rawInput", json!({ "url": "https://example.com" })),
        ("rawInput", json!({ "URI": "https://example.com" })),
        ("rawInput", json!({ "host": "example.com" })),
        ("kind", json!("execute")),
        ("kind", json!("fetch")),
        ("kind", json!("delete")),
        ("content", edit),
        ("locations", json!([{ "path": "/w/a" }])),
    ] {
        assert!(
            run(true, &["check"], with(name, value.clone())),
            "{name} {value}"
        );
    }
}

/// The ending of the server's name is for the programs, not for the user.
#[test]
fn the_user_reads_the_plain_name_of_openforms_server() {
    let (mut talk, _) = unknown(true);
    let sent = talk.sent().rfind(|m| m["method"] == "session/new").unwrap();
    let name = sent["params"]["mcpServers"][0]["name"].as_str().unwrap();
    let name = name.to_owned();
    for (call, title, shown) in [
        ("c1", format!("{name}__skill"), "openform_app__skill"),
        (
            "c2",
            format!("{}: skill", name.replace('_', " ")),
            "openform app: skill",
        ),
    ] {
        let outputs = format!("{:?}", talk.uses("tool_call", &step(call, &title)));
        assert!(outputs.contains(&format!("\"{shown}\"")), "{outputs}");
    }
}

/// A call without a step, or one that failed, does not pay for a later step.
#[test]
fn a_noted_call_does_not_outlive_its_step_or_its_turn() {
    let (mut talk, called) = unknown(true);
    // Neither is one of long ago, or a line that cannot be read.
    called.add_at(NOON - 60_000, "check");
    called.add_at(NOON + 60_000, "check");
    called.0.lock().unwrap().push_str("check\n");
    talk.uses("tool_call", &step("c1", "check"));
    called.add("check");
    let outputs = talk.uses("tool_call_update", &ends("c1", "failed"));
    assert_eq!(tools(&outputs), [("c1".into(), ToolOutcome::Failed)]);
    talk.uses("tool_call", &step("c2", "check"));
    assert!(ended_program(
        &talk.uses("tool_call_update", &ends("c2", "completed"))
    ));

    let (mut talk, called) = unknown(true);
    called.add("check");
    talk.end("t1");
    talk.prompt("t2");
    talk.uses("tool_call", &step("c1", "check"));
    assert!(ended_program(
        &talk.uses("tool_call_update", &ends("c1", "completed"))
    ));
}

/// Three of openform's tools take no input. The user is asked by the name alone, and the
/// yes is only for a call that came to openform's server.
#[test]
fn a_question_that_only_names_openforms_tool_is_for_that_tool() {
    let bare = |title: &str, kind: &str| json!({ "toolCallId": "c1", "title": title, "kind": kind, "rawInput": {} });
    let asks = |tools: bool, tool: Value| {
        let (mut talk, called) = unknown(tools);
        let outputs = talk.asks("t1", "c1", "q1", &json!({ "toolCall": tool }));
        (question(&outputs), talk, called)
    };
    for came in [true, false] {
        let (asked, mut talk, called) = asks(true, bare("openform app: overview", "other"));
        let asked = asked.unwrap();
        assert_eq!(asked.title, "openform app: overview");
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        if came {
            called.add("overview");
        }
        let outputs = talk.uses("tool_call_update", &ends("c1", "completed"));
        assert_eq!(ended_program(&outputs), !came, "{outputs:?}");
    }
    // Everything else that says nothing is refused as before.
    for (tools, title, kind) in [
        (false, "overview", "other"),
        (true, "openform app", "other"),
        (true, "overview", "execute"),
        (true, "overview", "edit"),
    ] {
        let (asked, ..) = asks(tools, bare(title, kind));
        assert!(asked.is_none(), "{tools} {title} {kind}");
    }
}

/// Its title can say anything, so a question of such a program always goes to the user.
#[test]
fn an_unknown_program_that_asks_is_answered_by_the_user() {
    let (mut talk, called) = unknown(true);
    called.add("check");
    let asked = json!({ "toolCall": step("c1", "openform_app__check") });
    let asked = question(&talk.asks("t1", "c1", "q1", &asked)).unwrap();
    talk.answer(&asked, Decision::Refuse).unwrap();
    let outputs = talk.uses("tool_call_update", &ends("c1", "completed"));
    assert!(ended_program(&outputs), "{outputs:?}");
}

/// The program's other tools go on as they did.
#[test]
fn a_look_at_a_file_needs_no_question_beside_openforms_tools() {
    for provider in THROUGH_ONE {
        let (mut talk, _) = Talk::with_tools(provider);
        let mut look = json!({
            "toolCallId": "c1", "kind": "read", "title": "a.txt", "name": "read_file",
            "_meta": { "x.ai/tool": { "name": "read_file" } }, "rawInput": { "path": "a.txt" },
        });
        let mut outputs = talk.uses("tool_call", &look);
        look["status"] = json!("completed");
        outputs.extend(talk.uses("tool_call_update", &look));
        assert!(!ended_program(&outputs), "{provider:?}");
    }
}

/// Whatever else comes through the same tool asks as before, and ends the program
/// when it did not wait for the answer.
#[test]
fn nothing_else_runs_unasked_through_a_programs_one_tool() {
    for provider in THROUGH_ONE {
        let ours = move |own: &str| uses_server(provider, own, "check");
        type Change = fn(&mut Value);
        let hides: [(&str, Change); 5] = [
            ("another tool that is called a look", |tool| {
                tool["kind"] = json!("read");
                tool["rawInput"]["ToolName"] = json!("delete");
                tool["rawInput"]["tool_name"] = json!("x__delete");
            }),
            ("a command", |tool| {
                tool["rawInput"]["command"] = json!("rm x")
            }),
            ("a change to a file", |tool| {
                tool["content"] = json!([{
                    "type": "diff", "path": "/w/a.txt", "oldText": "a", "newText": "b",
                }]);
            }),
            ("another tool of the program", |tool| {
                tool["name"] = json!("run_command");
                tool["_meta"] = json!({ "x.ai/tool": { "name": "run_command" } });
            }),
            ("no name of the program's tool", |tool| {
                tool["name"] = NOTHING;
                tool["_meta"] = NOTHING;
            }),
        ];
        let named = move |server: &str, tool: &str| uses_server(provider, server, tool);
        type Makes = Box<dyn Fn(&str) -> Value>;
        let mut all: Vec<(&str, Makes)> = vec![
            ("another tool", Box::new(move |own| named(own, "delete"))),
            ("no tool", Box::new(move |own| named(own, ""))),
            ("a longer name", Box::new(move |own| named(own, "check2"))),
            (
                "the plain name",
                Box::new(move |_| named("openform_app", "check")),
            ),
            (
                "a longer server",
                Box::new(move |own| named(&format!("{own}x"), "check")),
            ),
            (
                "another server",
                Box::new(move |own| named("x", &format!("{own}__check"))),
            ),
        ];
        for (what, change) in hides {
            all.push((
                what,
                Box::new(move |own| {
                    let mut tool = ours(own);
                    change(&mut tool);
                    tool
                }),
            ));
        }
        for (what, makes) in all {
            let (mut talk, server) = Talk::with_tools(provider);
            let tool = makes(&server);
            talk.uses("tool_call", &tool);
            let outputs = talk.asks("t1", "c1", "q1", &json!({ "toolCall": tool }));
            assert!(question(&outputs).is_some(), "{provider:?} {what}");
            assert!(talk.sent().all(|m| m["id"] != "q1"), "{provider:?} {what}");

            let (mut talk, server) = Talk::with_tools(provider);
            let mut tool = makes(&server);
            let mut outputs = talk.uses("tool_call", &tool);
            tool["status"] = json!("completed");
            outputs.extend(talk.uses("tool_call_update", &tool));
            assert!(ended_program(&outputs), "{provider:?} {what}");
        }
    }
}

/// A yes for one of openform's tools is for that one, and a question that names
/// nothing gets none.
#[test]
fn a_tool_cannot_become_another_after_openforms_yes() {
    for provider in THROUGH_ONE {
        let (mut talk, server) = Talk::with_tools(provider);
        let uses = uses_server(provider, &server, "check");
        talk.asks("t1", "c1", "q1", &json!({ "toolCall": uses }));
        let mut other = uses_server(provider, "x", "delete");
        other["status"] = json!("completed");
        assert!(ended_program(&talk.uses("tool_call_update", &other)));

        let (mut talk, server) = Talk::with_tools(provider);
        let uses = uses_server(provider, &server, "check");
        talk.uses("tool_call", &uses);
        let bare = json!({ "toolCall": { "toolCallId": "c1" } });
        let outputs = talk.asks("t1", "c1", "q1", &bare);
        assert!(question(&outputs).is_some(), "{provider:?}");
    }
}

/// Without the server there is nothing to let through, and no session's name for it
/// is that of another.
#[test]
fn a_programs_one_tool_gets_no_yes_without_openforms_server() {
    for provider in THROUGH_ONE {
        let (_, first) = Talk::with_tools(provider);
        let (_, second) = Talk::with_tools(provider);
        assert_ne!(first, second);
        for server in ["openform_app", &first] {
            let mut talk = Talk::ready(provider);
            talk.prompt("t1");
            let uses = uses_server(provider, server, "check");
            let outputs = talk.asks("t1", "c1", "q1", &json!({ "toolCall": uses }));
            assert!(question(&outputs).is_some(), "{provider:?} {server}");
        }
    }
}

/// "Always" is kept for good by these, so nobody is offered it as "for this session".
#[test]
fn a_yes_that_outlasts_the_session_is_not_offered() {
    for provider in Provider::ALL {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        talk.starts("t1", "c1");
        let asked = question(&talk.asks("t1", "c1", "q1", &json!({}))).unwrap();
        let offered = asked.choices.contains(&Decision::AllowForSession);
        assert_eq!(offered, provider == OPENCODE, "{provider:?}");
    }
}

/// Antigravity asks about a piece of a file, and shows the whole file once it is
/// done. That must be the same change and nothing more.
#[test]
fn a_whole_file_can_prove_a_change_to_a_piece() {
    let edit = |old: &str, new: &str| json!([{ "type": "diff", "path": "/w/a.txt", "oldText": old, "newText": new }]);
    let file = "one\ntwo\nthree\n";
    for (after, good) in [
        ("one\n2\nthree\n", true),
        ("one\n2\nfour\n", false),
        ("2", false),
        ("", false),
    ] {
        let mut talk = Talk::ready(Provider::Gemini);
        talk.prompt("t1");
        talk.update(&json!({
            "sessionUpdate": "tool_call", "toolCallId": "c1", "kind": "edit",
            "title": "File a.txt", "rawInput": { "Path": "/w/a.txt" },
        }));
        let call = json!({ "toolCall": {
            "toolCallId": "c1", "kind": "edit", "title": "File a.txt",
            "content": edit("two", "2"),
        }});
        let asked = question(&talk.asks("t1", "c1", "q1", &call)).unwrap();
        talk.answer(&asked, Decision::AllowOnce).unwrap();
        let outputs = talk.update(&json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
            "content": edit(file, after),
        }));
        let ended = outputs.iter().any(|o| matches!(o, Output::EndProgram(_)));
        assert_eq!(!ended, good, "{after:?}");
    }
}

/// Grok Build sends many notices of its own, and adds words of its own to a title.
#[test]
fn what_only_grok_adds_is_left_out() {
    let mut talk = Talk::ready(Provider::Grok);
    talk.prompt("t1");
    let own = json!({ "method": "_x.ai/queue/changed", "params": { "sessionId": "s1" } });
    assert_eq!(talk.hear(&own), []);
    let title = "Edit `a.txt` \u{2014} hook 'plugin/x:pre_tool_use[0]' asks for confirmation";
    let call = json!({ "toolCall": {
        "toolCallId": "c1", "kind": "edit", "title": title,
        "rawInput": { "file_path": "a.txt" },
    }});
    let asked = question(&talk.asks("t1", "c1", "q1", &call)).unwrap();
    assert_eq!(asked.title, "Edit `a.txt`");
}

/// Grok Build tells when a command goes on after its turn, and begins a turn when it
/// ends. The user would pay for that, but it is no reason to end the session.
#[test]
fn a_command_that_was_left_running_does_not_end_grok() {
    let own = |method: &str, params: Value| {
        let mut params = params;
        params["sessionId"] = json!("s1");
        json!({ "method": format!("_x.ai/{method}"), "params": params })
    };
    let runs = |turn: &str| own("queue/changed", json!({ "runningPromptId": turn }));
    let over = |turn: &str| {
        let update = json!({ "sessionUpdate": "turn_completed", "prompt_id": turn });
        own("session_notification", json!({ "update": update }))
    };
    let of = |turn: Option<&str>, update: Value| {
        let mut params = json!({ "sessionId": "s1", "update": update });
        if let Some(turn) = turn {
            params["_meta"]["promptId"] = json!(turn);
        }
        json!({ "method": "session/update", "params": params })
    };
    let said = |turn: &str| {
        let content = json!({ "type": "text", "text": "It ended." });
        of(
            Some(turn),
            json!({ "sessionUpdate": "agent_message_chunk", "content": content }),
        )
    };
    let uses = |turn: &str, call: &str, tool: &str| {
        let meta = json!({ "x.ai/tool": { "name": tool } });
        let call = json!({ "sessionUpdate": "tool_call", "toolCallId": call, "_meta": meta });
        of(Some(turn), call)
    };
    let is_now = |call: &str, status: &str| {
        of(
            None,
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": call, "status": status }),
        )
    };
    let ended = |outputs: &[Output]| outputs.iter().any(|o| matches!(o, Output::EndProgram(_)));
    let cancels = |talk: &Talk| {
        talk.sent()
            .filter(|m| m["method"] == "session/cancel")
            .count()
    };
    let problems = |outputs: &[Output]| {
        let told = |o: &Output| matches!(o, Output::Event(Body::ProblemReported(_), _));
        outputs.iter().filter(|o| told(o)).count()
    };
    let left = || {
        let mut talk = Talk::ready(Provider::Grok);
        talk.prompt("t1");
        let run = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        talk.answer(&run, Decision::AllowOnce).unwrap();
        let task = json!({ "tool_call_id": "c1", "task_id": "k1", "command": "npm test" });
        assert_eq!(
            talk.hear(&own("task_backgrounded", json!({ "update": task }))),
            []
        );
        talk.done("t1", "c1");
        let done = |o: &Output| matches!(o, Output::Event(Body::ToolEnded(_), _));
        assert!(talk.all.iter().any(done));
        talk
    };
    let woken = || {
        let mut talk = left();
        talk.end("t1");
        let outputs = talk.hear(&runs("task-completed-k1"));
        assert_eq!((cancels(&talk), problems(&outputs)), (1, 1));
        assert!(talk.adapter.turn().is_unwanted());
        talk
    };

    // What it says is passed over, and so is a look at a file. A question gets a no.
    let mut talk = woken();
    for message in [
        said("task-completed-k1"),
        uses("task-completed-k1", "c2", "read_file"),
        is_now("c2", "completed"),
        uses("task-completed-k1", "c3", "run_terminal_command"),
    ] {
        let outputs = talk.hear(&message);
        assert!(!ended(&outputs) && !shows_text(&outputs), "{message}");
    }
    let outputs = talk.asks("t2", "c3", "q3", &none());
    assert_eq!(question(&outputs), None);
    assert!(matches!(&outputs[..], [Output::Send(no)]
        if no["result"]["outcome"]["outcome"] == "cancelled"));
    // Another turn's end is not this one's.
    talk.hear(&over("t9"));
    assert!(talk.adapter.turn().is_unwanted());
    talk.hear(&over("task-completed-k1"));
    assert!(!talk.adapter.turn().is_unwanted());
    // Then all is as before, also for a tool with a name that was used there. What
    // still comes of that turn is late.
    talk.prompt("t2");
    assert!(question(&talk.asks("t2", "c3", "q5", &none())).is_some());
    assert!(!shows_text(&talk.hear(&said("task-completed-k1"))));
    assert!(shows_text(&talk.hear(&said("t2"))));
    assert!(question(&talk.asks("t2", "c4", "q4", &none())).is_some());
    talk.end("t2");
    assert!(ended(&talk.hear(&said("t9"))));

    // A tool that must ask and does not is no less wrong there.
    for tool in ["run_terminal_command", "new_tool"] {
        let mut talk = woken();
        talk.hear(&uses("task-completed-k1", "c2", tool));
        assert!(ended(&talk.hear(&is_now("c2", "in_progress"))), "{tool}");
    }

    // Nobody left that one running.
    for turn in ["task-completed-k2", "t2"] {
        let mut talk = left();
        talk.end("t1");
        assert_eq!(talk.hear(&runs(turn)), []);
        assert!(ended(&talk.hear(&said(turn))), "{turn}");
    }

    // The user's next prompt waits behind it, and a cancel could end that too.
    let mut talk = left();
    talk.end("t1");
    talk.prompt("t2");
    let outputs = talk.hear(&runs("task-completed-k1"));
    assert_eq!((outputs.len(), problems(&outputs)), (1, 1));
    assert!(!shows_text(&talk.hear(&said("task-completed-k1"))));
    assert!(shows_text(&talk.hear(&said("t2"))));
    assert_eq!(cancels(&talk), 0);

    // What the command prints meanwhile belongs to no turn, however late it comes. A
    // new tool can have its old name.
    let mut talk = left();
    talk.end("t1");
    let before = talk.all.len();
    for turn in ["t2", "t3"] {
        talk.prompt(turn);
        assert!(!ended(&talk.hear(&is_now("c1", "in_progress"))));
        let started = |o: &Output| matches!(o, Output::Event(Body::ToolStarted(_), _));
        assert!(!talk.all.iter().skip(before).any(started));
        talk.end(turn);
        assert!(!ended(&talk.hear(&is_now("c1", "in_progress"))));
    }
    // After a Stop it shows that something still runs.
    talk.prompt("t4");
    talk.stop();
    talk.reply("session/prompt", &json!({ "stopReason": "cancelled" }));
    let outputs = talk.hear(&is_now("c1", "in_progress"));
    assert!(outputs.contains(&Output::StillBusy), "{outputs:?}");
}

/// Codex goes on with a command although the turn that began it is over, and Stop only
/// ends the turn that runs now.
#[test]
fn stop_also_counts_for_what_an_earlier_turn_left() {
    let own = |method: &str, update: Value| {
        let params = json!({ "sessionId": "s1", "update": update });
        json!({ "method": format!("_x.ai/{method}"), "params": params })
    };
    let begun = |provider| {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let run = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
        talk.answer(&run, Decision::AllowOnce).unwrap();
        talk
    };
    let is_busy = |talk: &mut Talk| {
        talk.prompt("t3");
        talk.stop();
        talk.adapter.turn().is_busy()
    };
    for provider in Provider::ALL {
        for over in [false, true] {
            let mut talk = begun(provider);
            talk.end("t1");
            talk.prompt("t2");
            talk.end("t2");
            if over {
                talk.done("t1", "c1");
            }
            assert_eq!(is_busy(&mut talk), !over, "{provider:?}");
        }
    }
    // Grok says that such a command has ended, and tells its end apart.
    for wakes in [None, Some(false), Some(true)] {
        let mut talk = begun(Provider::Grok);
        let task = json!({ "tool_call_id": "c1", "task_id": "k1", "command": "npm test" });
        talk.hear(&own("task_backgrounded", task));
        talk.done("t1", "c1");
        talk.end("t1");
        if let Some(wakes) = wakes {
            let task = json!({ "task_id": "k1" });
            let update = json!({ "task_snapshot": task, "will_wake": wakes });
            talk.hear(&own("task_completed", update));
        }
        if wakes == Some(true) {
            let turn = json!({ "sessionId": "s1", "runningPromptId": "task-completed-k1" });
            let outputs = talk.hear(&json!({ "method": "_x.ai/queue/changed", "params": turn }));
            assert!(outputs.iter().any(|o| matches!(o, Output::Send(_))));
        }
        assert_eq!(is_busy(&mut talk), wakes.is_none(), "{wakes:?}");
    }
}

/// It is not a tool, and not something that the agent did unasked.
#[test]
fn a_shortened_conversation_is_told_and_goes_on() {
    let mut talk = Talk::ready(Provider::Claude);
    let hello = talk.sent().find(|m| m["method"] == "initialize").unwrap();
    assert!(hello["params"]["clientCapabilities"]["session"]["compaction"].is_object());
    talk.prompt("t1");
    let mut told = |id: &str, status: &str| {
        let update =
            json!({ "sessionUpdate": "compaction_update", "compactionId": id, "status": status });
        let update = json!({ "sessionId": "s1", "update": update });
        let outputs = talk.hear(&json!({ "method": "session/update", "params": update }));
        let told = |o: &Output| matches!(o, Output::Event(Body::ProblemReported(p), _) if p.problem.message.contains("shortened"));
        assert_eq!(outputs.iter().filter(|o| told(o)).count(), outputs.len());
        outputs.len()
    };
    assert_eq!(told("a", "in_progress"), 0);
    assert_eq!(told("a", "completed"), 1);
    // The adapter can say so twice.
    assert_eq!(told("a", "completed"), 0);
    assert_eq!(told("b", "failed"), 0);
    assert_eq!(told("c", "completed"), 1);
}

#[test]
fn a_refused_request_says_what_kind_of_no_it_was() {
    for (error, kind) in [
        (
            json!({ "code": -32000, "message": "x" }),
            ProblemKind::SignInNeeded,
        ),
        (
            json!({ "code": -32003, "message": "x", "data": "why" }),
            ProblemKind::UsageLimit,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "http_status": 402 } }),
            ProblemKind::UsageLimit,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "http_status": 401 } }),
            ProblemKind::SignInNeeded,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "http_status": 503 } }),
            ProblemKind::Overloaded,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "errorKind": "rate_limit" } }),
            ProblemKind::UsageLimit,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "errorKind": "billing_error" } }),
            ProblemKind::UsageLimit,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "errorKind": "authentication_failed" } }),
            ProblemKind::SignInNeeded,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "errorKind": "server_error" } }),
            ProblemKind::Overloaded,
        ),
        (
            json!({ "code": -32603, "message": "x", "data": { "errorKind": "invalid_request" } }),
            ProblemKind::Other,
        ),
        (
            json!({ "code": -32603, "message": "x" }),
            ProblemKind::Other,
        ),
    ] {
        let mut talk = Talk::ready(Provider::Grok);
        talk.prompt("t1");
        let id = talk
            .sent()
            .rfind(|m| m["method"] == "session/prompt")
            .unwrap()["id"]
            .clone();
        let outputs = talk.hear(&json!({ "id": id, "error": error }));
        let problem = outputs.iter().find_map(|o| match o {
            Output::Event(Body::TurnEnded(end), _) => end.problem.clone(),
            _ => None,
        });
        assert_eq!(problem.unwrap().kind, kind, "{error}");
    }
}

/// A stored sign-in is used, or the key. The way that opens a window is not, also
/// when it is the only one that Grok lists.
#[test]
fn grok_is_told_which_way_in_to_use() {
    for (access, way) in [
        (Access::Account, "cached_token"),
        (Access::Key, "xai.api_key"),
    ] {
        for ways in [vec!["grok.com", way], vec!["grok.com"], vec![]] {
            let mut adapter = Provider::Grok.adapter(Open { access, ..open() }, Arc::new(NoFiles));
            let id = adapter.connect().into_iter().find_map(|o| match o {
                Output::Send(message) => Some(message["id"].clone()),
                _ => None,
            });
            let listed: Vec<_> = ways.iter().map(|id| json!({ "id": id })).collect();
            let hello = json!({ "protocolVersion": 1, "authMethods": listed });
            let outputs =
                adapter.receive(json!({ "id": id, "result": hello }).to_string().as_bytes());
            let sent = outputs.iter().filter_map(|o| match o {
                Output::Send(message) => message["params"]["methodId"].as_str(),
                _ => None,
            });
            let sent: Vec<_> = sent.collect();
            if access == Access::Key || ways.contains(&way) {
                assert_eq!(sent, [way]);
                continue;
            }
            assert_eq!(sent, [""; 0]);
            let unusable = outputs.iter().find_map(|o| match o {
                Output::Unusable(problem) => Some(problem.kind),
                _ => None,
            });
            assert_eq!(unusable, Some(ProblemKind::SignInNeeded));
            assert!(format!("{outputs:?}").contains("SignedOut"), "{outputs:?}");
        }
    }
}

/// With no rules Claude Code acts without asking, so a session without them must
/// not exist, a resumed one least of all.
#[test]
fn claude_gets_openforms_rules_with_every_session() {
    for resume in [None, Some("s1".to_owned())] {
        let talk = Talk::begin(Provider::Claude, Open { resume, ..open() });
        let opened = talk.sent().next_back().unwrap();
        let options = &opened["params"]["_meta"]["claudeCode"]["options"];
        assert_eq!(options["settingSources"], json!([]), "{opened}");
        assert_eq!(options["allowDangerouslySkipPermissions"], false);
        assert_eq!(options["strictMcpConfig"], true);
        let names = |list: &Value| -> Vec<String> { serde_json::from_value(list.clone()).unwrap() };
        let ask = names(&options["settings"]["permissions"]["ask"]);
        // Whatever the model is given either asks, or only reads or plans.
        for tool in names(&options["tools"]) {
            // Sending a helper changes nothing: its own tools ask as the lead's do.
            let free = ["Read", "Glob", "Grep", "TodoWrite", "Agent"].contains(&&*tool)
                || tool.starts_with("Task") && tool != "Task";
            assert_ne!(ask.contains(&tool), free, "{tool}");
        }
    }
}

#[test]
fn a_step_of_a_helper_is_told_with_its_name() {
    let mut talk = Talk::ready(Provider::Claude);
    talk.prompt("t1");
    let call = |id: &str, input: Value, meta: Value| {
        json!({ "sessionUpdate": "tool_call", "toolCallId": id, "title": "A step",
            "rawInput": input, "_meta": { "claudeCode": meta } })
    };
    talk.update(&call(
        "a1",
        json!({ "subagent_type": "model" }),
        json!({ "toolName": "Agent" }),
    ));
    let outputs = talk.update(&call(
        "c1",
        json!({}),
        json!({ "toolName": "Read", "parentToolUseId": "a1" }),
    ));
    let agent = outputs.iter().find_map(|o| match o {
        Output::Event(Body::ToolStarted(tool), _) => tool.agent.as_deref(),
        _ => None,
    });
    assert_eq!(agent, Some("model"), "{outputs:?}");
}

/// Whose account it is decides who pays. Its name stays out of the history.
#[test]
fn an_account_is_told_without_its_name() {
    let mut talk = Talk::ready(Provider::Claude);
    let account =
        |kind: &str| json!({ "state": "authenticated", "accounts": [claude_account(kind)] });
    for (params, status) in [
        (account("api_key"), None),
        (account("account"), Some(AccountStatus::SignedIn)),
        (account("account"), None),
        (account("api_key"), Some(AccountStatus::NotNeeded)),
        (
            json!({ "state": "unauthenticated" }),
            Some(AccountStatus::SignedOut),
        ),
        (
            json!({ "state": "unknown" }),
            Some(AccountStatus::NotReported),
        ),
    ] {
        let outputs = talk.hear(&json!({ "method": "auth/status_update", "params": params }));
        assert!(!format!("{outputs:?}").contains("somebody"));
        let said = outputs.iter().find_map(|o| match o {
            Output::Event(Body::AccountChanged(changed), _) => Some(changed.status),
            _ => None,
        });
        let told = outputs.iter().filter(|o| matches!(o, Output::Event(..)));
        assert_eq!((said, told.count()), (status, status.iter().count()));
    }
}

fn claude_status(kind: &str) -> Value {
    json!({ "state": "authenticated", "accounts": [claude_account(kind)] })
}

fn claude_account(kind: &str) -> Value {
    json!({
        "active": true, "label": "somebody@example.test",
        "_meta": { "claudeCode": { "kind": kind } },
    })
}

fn is_unusable(outputs: &[Output]) -> bool {
    outputs.iter().any(|o| matches!(o, Output::Unusable(_)))
}

/// openform cannot tell these two what to use. So it looks at what they do use, and
/// goes no further when it is not what the user chose.
#[test]
fn what_the_user_did_not_choose_is_not_used() {
    let plan = codex_account("chatgpt");
    let key = codex_account("apiKey");
    let none = json!({ "account": null, "requiresOpenaiAuth": true });
    let own = json!({ "account": null, "requiresOpenaiAuth": false });
    let own_and_plan = json!({ "account": { "type": "chatgpt" }, "requiresOpenaiAuth": false });
    let bedrock = codex_account("amazonBedrock");
    for (access, account, good) in [
        (Access::Account, &plan, true),
        (Access::Account, &key, false),
        (Access::Account, &own, false),
        (Access::Account, &own_and_plan, false),
        (Access::Account, &bedrock, false),
        (Access::Account, &NOTHING, false),
        (Access::Account, &none, true),
        (Access::Key, &key, true),
        (Access::Key, &own, true),
        (Access::Key, &own_and_plan, true),
        (Access::Key, &plan, false),
        (Access::Key, &bedrock, false),
        (Access::Key, &NOTHING, false),
        (Access::Key, &none, true),
    ] {
        let mut talk = Talk::greet(CODEX, Open { access, ..open() }, Arc::new(NoFiles));
        let opens = |talk: &Talk| talk.sent().any(|m| m["method"] == "thread/start");
        // Before anything is said to it.
        assert!(!opens(&talk));
        let outputs = talk.reply("account/read", account);
        assert_eq!(opens(&talk), good, "{access:?}: {account}");
        assert_eq!(is_unusable(&outputs), !good, "{access:?}: {account}");
    }

    let mut talk = Talk::greet(CODEX, open(), Arc::new(NoFiles));
    let id = talk
        .sent()
        .rfind(|m| m["method"] == "account/read")
        .unwrap()["id"]
        .clone();
    let error = json!({ "code": -32600, "message": "no such thing" });
    let outputs = talk.hear(&json!({ "id": id, "error": error }));
    assert!(is_unusable(&outputs), "{outputs:?}");

    for (access, kind, good) in [
        (Access::Account, "account", true),
        (Access::Account, "api_key", false),
        (Access::Account, "gateway", false),
        (Access::Key, "api_key", true),
        (Access::Key, "account", false),
    ] {
        let status = claude_status(kind);
        let mut talk = Talk::claude(access);
        // Nothing is opened before it said so.
        assert!(!opens_claude(&talk));
        let outputs = talk.reply("auth/status", &status);
        assert_eq!(is_unusable(&outputs), !good, "{access:?}: {kind}");
        assert_eq!(opens_claude(&talk), good, "{access:?}: {kind}");

        // The same when it changes later.
        let mut talk = Talk::claude(access);
        let first = if access == Access::Key {
            "api_key"
        } else {
            "account"
        };
        talk.reply("auth/status", &claude_status(first));
        let outputs = talk.hear(&json!({ "method": "auth/status_update", "params": status }));
        assert_eq!(is_unusable(&outputs), !good, "{access:?}: {kind}");
    }
}

fn opens_claude(talk: &Talk) -> bool {
    talk.sent()
        .any(|m| ["session/new", "session/resume"].contains(&m["method"].as_str().unwrap()))
}

/// Claude Code uses whatever it finds, so silence is no answer.
#[test]
fn claude_code_opens_nothing_before_it_said_who_pays() {
    for access in [Access::Account, Access::Key] {
        for status in [
            json!({ "state": "unknown" }),
            json!({ "state": "unauthenticated" }),
            json!({ "state": "something new" }),
            json!({}),
        ] {
            let mut talk = Talk::claude(access);
            let outputs = talk.reply("auth/status", &status);
            assert!(is_unusable(&outputs), "{access:?}: {status}");
            assert!(!opens_claude(&talk));
        }
        // An adapter that does not know the question.
        let mut talk = Talk::claude(access);
        let id = talk.sent().last().unwrap()["id"].clone();
        let error = json!({ "code": -32601, "message": "no such thing" });
        let outputs = talk.hear(&json!({ "id": id, "error": error }));
        assert!(is_unusable(&outputs) && !opens_claude(&talk));
    }
}

/// The settings of the user's Codex can name another service that takes the ChatGPT
/// sign-in too. What it costs is not of the plan.
#[test]
fn a_plan_is_not_used_with_another_service() {
    for (access, service, good) in [
        (Access::Account, json!("openai"), true),
        (Access::Account, json!("mine"), false),
        (Access::Account, NOTHING, false),
        (Access::Key, json!("mine"), true),
    ] {
        for resume in [None, Some("s1".to_owned())] {
            let to = resume.as_ref().map_or("thread/start", |_| "thread/resume");
            let open = Open {
                access,
                resume,
                every_change: true,
                chats: false,
                tools: None,
                asks: None,
                skills: None,
                pick_models: false,
                models_off: None,
                called: None,
                ..open()
            };
            let mut talk = Talk::greet(CODEX, open, Arc::new(NoFiles));
            let kind = match access {
                Access::Account => "chatgpt",
                _ => "apiKey",
            };
            talk.reply("account/read", &codex_account(kind));
            let mut session = codex_session();
            session["modelProvider"] = service.clone();
            let outputs = talk.reply(to, &session);
            assert_eq!(talk.is_ready(), good, "{access:?}: {service} {to}");
            assert_eq!(is_unusable(&outputs), !good, "{access:?}: {service} {to}");
        }
    }
}

/// Which of the user's own skills are on is given to the tool server after `--skills`.
/// Without it the server has only openform's own.
#[test]
fn every_program_is_told_which_skills_are_on() {
    let spelled = openform_adapters::tools_folder;
    for (provider, method, server) in [
        (CODEX, "thread/start", "/config/mcp_servers/openform_app"),
        (OPENCODE, "session/new", "/mcpServers/0"),
        (Provider::Claude, "session/new", "/mcpServers/0"),
    ] {
        for skills in [None, Some("/data/skills/on/${HOME}.json".to_owned())] {
            let mut args = vec!["--tools".to_owned(), spelled("/w")];
            if let Some(file) = &skills {
                args.extend([openform_adapters::SKILLS_FLAG.to_owned(), spelled(file)]);
            }
            let talk = Talk::begin(
                provider,
                Open {
                    tools: Some("/openform".into()),
                    skills,
                    ..open()
                },
            );
            let start = talk.sent().rfind(|m| m["method"] == method).unwrap();
            let given = start["params"].pointer(server).unwrap();
            assert_eq!(given["command"], "/openform", "{provider:?}");
            assert_eq!(given["args"], json!(args), "{provider:?}");
        }
    }
}

/// openform's rules were tried with OpenCode 1 only, and its maker now gives 2.
#[test]
fn a_version_that_the_rules_were_not_tried_with_is_not_used() {
    for (provider, version, good) in [
        (Provider::OpenCode, "1.19.6", true),
        (Provider::OpenCode, "1.99.0", true),
        (Provider::OpenCode, "2.6.7", false),
        (Provider::OpenCode, "v2.6.7", false),
        (Provider::OpenCode, "10.0.0", false),
        (Provider::OpenCode, "", false),
        (Provider::OpenCode, "local", false),
        (Provider::Claude, "", true),
        (Provider::Claude, "2.0.0", true),
    ] {
        let mut adapter = provider.adapter(open(), Arc::new(NoFiles));
        let mut sent = adapter.connect();
        let hello = json!({
            "protocolVersion": 1, "agentInfo": { "name": "x", "version": version },
        });
        let Output::Send(first) = sent.remove(0) else {
            panic!("it says nothing first");
        };
        let reply = json!({ "id": first["id"], "result": hello });
        let outputs = adapter.receive(reply.to_string().as_bytes());
        // Claude's adapter is asked who pays first.
        let next = if provider == OPENCODE {
            "session/new"
        } else {
            "auth/status"
        };
        let opens = |o: &Output| matches!(o, Output::Send(m) if m["method"] == next);
        assert_eq!(outputs.iter().any(opens), good, "{provider:?} {version}");
        assert_eq!(is_unusable(&outputs), !good, "{provider:?} {version}");
    }
}

/// A sign-in in the user's own Codex window can change who pays in the middle.
#[test]
fn a_change_of_account_is_looked_at_again() {
    let mut talk = Talk::ready(CODEX);
    talk.hear(&json!({ "method": "account/updated", "params": { "authMode": "chatgpt" } }));
    let outputs = talk.reply("account/read", &codex_account("chatgpt"));
    assert!(is_unusable(&outputs), "{outputs:?}");

    let mut talk = Talk::ready(CODEX);
    talk.hear(&json!({ "method": "account/updated", "params": { "authMode": "apikey" } }));
    let outputs = talk.reply("account/read", &codex_account("apiKey"));
    assert!(!is_unusable(&outputs), "{outputs:?}");
    let opened = talk.sent().filter(|m| m["method"] == "thread/start");
    assert_eq!(opened.count(), 1);
}

/// A helper that was stopped says so after the lead's turn is over.
#[test]
fn a_helper_may_close_after_the_turn_but_not_go_on() {
    let mut talk = Talk::ready(Provider::Codex);
    talk.prompt("t1");
    let sent = json!({ "type": "collabAgentToolCall", "id": "a1", "receiverThreadIds": ["s2"] });
    talk.codex("t1", "item/started", json!({ "item": sent }));
    talk.stop();
    talk.codex(
        "t1",
        "turn/completed",
        json!({ "turn": { "id": "t1", "status": "interrupted" } }),
    );
    let step = json!({ "type": "commandExecution", "id": "c1", "command": "ls" });
    let from = |method: &str| {
        json!({ "method": method, "params": { "threadId": "s2", "turnId": "h1",
            "turn": { "id": "h1", "status": "interrupted" }, "item": step } })
    };
    for closing in ["item/completed", "turn/completed"] {
        let outputs = talk.hear(&from(closing));
        assert!(!outputs.iter().any(|o| matches!(o, Output::EndProgram(_))));
    }
    let outputs = talk.hear(&from("item/started"));
    assert!(outputs.iter().any(|o| matches!(o, Output::EndProgram(_))));
}

/// Codex goals, timers and helpers can go on using the AI with nobody there. The
/// user would pay for it and see nothing.
#[test]
fn an_agent_that_works_without_a_prompt_is_ended() {
    let ended = |outputs: &[Output]| {
        outputs.iter().any(|o| match o {
            Output::EndProgram(problem) => problem.message.contains("by itself"),
            _ => false,
        })
    };
    for provider in Provider::ALL {
        let begun = || {
            let mut talk = Talk::ready(provider);
            talk.prompt("t1");
            talk.says("t1", "m1");
            talk.starts("t1", "c1");
            let first = question(&talk.asks("t1", "c1", "q1", &none())).unwrap();
            talk.answer(&first, Decision::AllowOnce).unwrap();
            talk.done("t1", "c1");
            talk
        };
        // Before the first prompt, and after a turn.
        for before in [true, false] {
            let talk = || {
                if before {
                    return Talk::ready(provider);
                }
                let mut talk = begun();
                assert_eq!(outcome(&talk.end("t1")), Some(TurnOutcome::Completed));
                talk
            };
            assert!(ended(&talk().says("t2", "m2")), "{provider:?}");
            assert!(ended(&talk().starts("t2", "c2")), "{provider:?}");
            let mut asked = talk();
            let outputs = asked.asks("t2", "c2", "q2", &none());
            assert!(ended(&outputs), "{provider:?}");
            assert_eq!(question(&outputs), None);
        }
    }
    let start = |thread: &str, turn: &str| {
        let turn = json!({ "id": turn, "status": "inProgress" });
        json!({ "method": "turn/started", "params": { "threadId": thread, "turn": turn } })
    };
    // Between two turns, after Stop, in the middle of one, and in a helper.
    let mut talk = Talk::ready(CODEX);
    assert!(ended(&talk.hear(&start("s1", "t2"))));
    let mut talk = Talk::ready(CODEX);
    talk.prompt("t1");
    assert!(!ended(&talk.hear(&start("s1", "t1"))));
    talk.stop();
    talk.codex(
        "t1",
        "turn/completed",
        json!({ "turn": { "id": "t1", "status": "interrupted" } }),
    );
    assert!(!ended(&talk.hear(&start("s1", "t1"))));
    assert!(ended(&talk.hear(&start("s1", "t2"))));
    for (thread, turn) in [("s1", "t2"), ("s2", "t1")] {
        let mut talk = Talk::ready(CODEX);
        talk.prompt("t1");
        let outputs = talk.hear(&start(thread, turn));
        assert!(ended(&outputs), "{thread} {turn}");
        assert_eq!(outcome(&outputs), Some(TurnOutcome::Failed));
    }
    // Stopped before Codex named the turn. What still comes from it is late.
    let mut talk = Talk::ready(CODEX);
    let outputs = talk.adapter.prompt("Do it.");
    talk.all.extend(outputs);
    talk.stop();
    talk.codex(
        "t1",
        "turn/completed",
        json!({ "turn": { "id": "t1", "status": "interrupted" } }),
    );
    assert!(!ended(&talk.says("t1", "m1")));
    // A helper has a session of its own.
    for provider in Provider::ALL {
        let message = |params: Value| match provider {
            CODEX => json!({ "method": "item/started", "params": {
                "threadId": "s2", "turnId": "t1",
                "item": { "type": "commandExecution", "id": "c1", "command": "ls" },
            }}),
            _ => json!({ "method": "session/update", "params": {
                "sessionId": "s2", "update": params,
            }}),
        };
        for update in [
            json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Hi." } }),
            json!({ "sessionUpdate": "tool_call", "toolCallId": "c1", "kind": "read" }),
        ] {
            for prompted in [true, false] {
                let mut talk = Talk::ready(provider);
                if prompted {
                    talk.prompt("t1");
                }
                assert!(ended(&talk.hear(&message(update.clone()))), "{provider:?}");
            }
        }
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let other = json!({ "threadId": "s2", "sessionId": "s2" });
        assert!(ended(&talk.asks("t1", "c1", "q1", &other)), "{provider:?}");
        assert!(talk.was_turned_down("q1"));
    }
    // A turn of its own began just before the prompt, and took its place.
    let mut talk = Talk::ready(CODEX);
    let outputs = talk.adapter.prompt("Do it.");
    talk.all.extend(outputs);
    talk.hear(&start("s1", "t9"));
    let outputs = talk.reply("turn/start", &json!({ "turn": { "id": "t1" } }));
    assert!(ended(&outputs));
}

/// Antigravity types into a running command without asking, and lets a tool through
/// when the hook that should make it ask fails.
#[test]
fn a_tool_that_had_to_ask_and_did_not_ends_the_agent() {
    for (tool, ends) in [
        ("manage_task", true),
        ("search_web", true),
        ("schedule", true),
        ("update_steps", false),
        ("read_file", false),
    ] {
        // Whatever it calls its kind, at first or later on, when it may leave the name out.
        for (first, then) in [("other", "read"), ("search", "search"), ("read", "read")] {
            if first == "other" && tool == "read_file" {
                continue;
            }
            let mut talk = Talk::ready(Provider::Gemini);
            talk.prompt("t1");
            let mut outputs = talk.update(&json!({
                "sessionUpdate": "tool_call", "toolCallId": "c1", "name": tool,
                "status": "pending", "kind": first, "title": "x",
            }));
            outputs.extend(talk.update(&json!({
                "sessionUpdate": "tool_call_update", "toolCallId": "c1",
                "status": "completed", "kind": then,
            })));
            let kind = first;
            assert_eq!(ended_program(&outputs), ends, "{tool} {kind}: {outputs:?}");
        }
    }
}

/// Antigravity calls a turn a good one whose reply is only an error.
#[test]
fn an_error_that_comes_as_a_reply_is_none() {
    let says = |talk: &mut Talk, text: &str, message: &str| {
        talk.update(&json!({
            "sessionUpdate": "agent_message_chunk", "messageId": message,
            "content": { "type": "text", "text": text },
        }))
    };
    let error = |code: &str| {
        format!("\n⚠ agent executor error: generating and executing: Error {code}, Details: []\n")
    };
    let invalid = "400, Message: API key not valid. Details: [map[reason:API_KEY_INVALID]]";
    for (code, kind) in [
        (invalid, ProblemKind::SignInNeeded),
        ("401, Message: x", ProblemKind::SignInNeeded),
        ("403, Message: x", ProblemKind::SignInNeeded),
        ("402, Message: x", ProblemKind::UsageLimit),
        ("429, Message: x", ProblemKind::UsageLimit),
        ("503, Message: x", ProblemKind::Overloaded),
        ("400, Message: x", ProblemKind::Other),
        ("?", ProblemKind::Other),
    ] {
        let mut talk = Talk::ready(Provider::Gemini);
        talk.prompt("t1");
        assert!(!shows_text(&says(&mut talk, &error(code), "step-1")));
        let outputs = talk.end("t1");
        let problem = outputs.iter().find_map(|o| match o {
            Output::Event(Body::TurnEnded(end), _) => end.problem.clone(),
            _ => None,
        });
        assert_eq!(outcome(&outputs), Some(TurnOutcome::Failed), "{code}");
        let problem = problem.unwrap();
        assert_eq!(problem.kind, kind, "{code}");
        assert!(problem.message.contains("agent executor error"));
        // Nothing of it is left for the next turn.
        talk.prompt("t2");
        assert!(shows_text(&says(&mut talk, "Hi.", "step-2")));
        assert_eq!(outcome(&talk.end("t2")), Some(TurnOutcome::Completed));
    }
    // It tried again by itself, and that went well.
    let mut talk = Talk::ready(Provider::Gemini);
    talk.prompt("t1");
    says(&mut talk, &error("503"), "step-1");
    let outputs = says(&mut talk, "Hi.", "step-2");
    assert!(
        format!("{outputs:?}").contains("ProblemReported"),
        "{outputs:?}"
    );
    assert!(shows_text(&outputs));
    assert_eq!(outcome(&talk.end("t1")), Some(TurnOutcome::Completed));
    // The next turn has nothing to do with it, also after a Stop.
    let mut talk = Talk::ready(Provider::Gemini);
    talk.prompt("t1");
    says(&mut talk, &error("503"), "step-1");
    talk.stop();
    talk.reply("session/prompt", &json!({ "stopReason": "cancelled" }));
    talk.prompt("t2");
    assert_eq!(outcome(&talk.end("t2")), Some(TurnOutcome::Completed));
    // A model may write about it, and only Antigravity does this.
    let mut talk = Talk::ready(Provider::Gemini);
    talk.prompt("t1");
    let quoted = format!("It says: {}", error("401"));
    assert!(shows_text(&says(&mut talk, &quoted, "step-1")));
    assert_eq!(outcome(&talk.end("t1")), Some(TurnOutcome::Completed));
}

// What a change replaces, and where links lead ---------------------------------

/// Files in memory, and names that are links.
#[derive(Default)]
struct Made {
    files: BTreeMap<&'static str, Now>,
    links: BTreeMap<&'static str, &'static str>,
}

impl Files for Made {
    fn now(&self, path: &str) -> Now {
        assert!(
            path.starts_with('/'),
            "{path} depends on where one looks from"
        );
        self.files.get(path).cloned().unwrap_or(Now::Missing)
    }

    fn real(&self, path: &str) -> String {
        for (link, to) in &self.links {
            if let Some(rest) = path.strip_prefix(link)
                && (rest.is_empty() || rest.starts_with('/'))
            {
                return format!("{to}{rest}");
            }
        }
        path.into()
    }
}

/// Codex's question about these changes.
fn codex_edits(files: Made, changes: &Value) -> ApprovalRequested {
    let mut talk = Talk::ready_with(CODEX, Arc::new(files));
    talk.prompt("t1");
    let item = json!({ "type": "fileChange", "id": "c1", "changes": changes });
    talk.codex("t1", "item/started", json!({ "item": item }));
    let params = json!({ "threadId": "s1", "turnId": "t1", "itemId": "c1" });
    let method = "item/fileChange/requestApproval";
    let outputs = talk.hear(&json!({ "id": "q1", "method": method, "params": params }));
    question(&outputs).unwrap()
}

/// The question about writing `text` to `path`, as each program puts it.
fn writes(provider: Provider, files: Made, path: &str, text: &str) -> ApprovalRequested {
    if provider == CODEX {
        let change = json!({ "path": path, "diff": text, "kind": { "type": "add" } });
        return codex_edits(files, &json!([change]));
    }
    let mut talk = Talk::ready_with(provider, Arc::new(files));
    talk.prompt("t1");
    let call = json!({
        "toolCallId": "c1", "kind": "edit", "title": path,
        "content": [{ "type": "diff", "path": path, "newText": text }],
    });
    let outputs = talk.asks("t1", "c1", "q1", &json!({ "toolCall": call }));
    question(&outputs).unwrap_or_else(|| panic!("{provider:?}: {outputs:?}"))
}

#[test]
fn a_file_that_is_written_anew_shows_what_it_loses() {
    for provider in Provider::ALL {
        for path in ["/w/a", "a"] {
            let mut files = Made::default();
            let old = "mine 1\nmine 2\nsame\n";
            files.files.insert("/w/a", Now::Text(old.into()));
            let question = writes(provider, files, path, "new\nsame\n");
            let shown = question.details.files.unwrap()[0].diff.clone().unwrap();
            assert_eq!(shown, "-mine 1\n-mine 2\n+new\n same\n", "{provider:?}");
            if provider == CODEX {
                assert_eq!(question.title, format!("Replace {path}"));
            }
        }
        // It is not there yet, so nothing is lost.
        let question = writes(provider, Made::default(), "/w/a", "new\n");
        let shown = question.details.files.unwrap()[0].diff.clone().unwrap();
        assert_eq!((&*shown, question.details.extra_access), ("+new\n", None));
        // Nobody can see what is in it.
        let mut files = Made::default();
        files.files.insert("/w/a", Now::Other);
        let question = writes(provider, files, "/w/a", "new\n");
        let told = question.details.extra_access.unwrap().join("\n");
        assert!(
            told.contains("Replace /w/a, which openform cannot show"),
            "{told}"
        );
    }
}

#[test]
fn a_file_that_a_link_leads_to_is_named() {
    for provider in Provider::ALL {
        for (link, to, path, says) in [
            (
                "/w/a",
                "/home/me/.profile",
                "/w/a",
                Some("/home/me/.profile"),
            ),
            ("/w/a", "/home/me/.profile", "a", Some("/home/me/.profile")),
            ("/w/sub", "/etc", "sub/hosts", Some("/etc/hosts")),
            // The whole project is behind a link, as anything in /tmp on a Mac.
            ("/w", "/private/w", "/w/a", None),
            ("/w", "/private/w", "a", None),
            ("/elsewhere", "/etc", "/w/a", None),
        ] {
            let mut files = Made::default();
            files.links.insert(link, to);
            let question = writes(provider, files, path, "new\n");
            let told = question.details.extra_access.map(|all| all.join("\n"));
            match says {
                Some(real) => assert!(told.unwrap().contains(&format!("Change {real},"))),
                None => assert_eq!(told, None, "{provider:?} {link} {path}"),
            }
        }
    }
}

#[test]
fn codex_names_first_what_is_taken_away() {
    let mut files = Made::default();
    files.files.insert("/w/old", Now::Text("mine\n".into()));
    let kind = |kind: &str| json!({ "type": kind });
    let to = json!({ "type": "update", "move_path": "/w/old" });
    let changes = json!([
        { "path": "/w/new", "diff": "x\n", "kind": kind("add") },
        { "path": "/w/there", "diff": "", "kind": to },
        { "path": "/w/gone", "diff": "x\n", "kind": kind("delete") },
    ]);
    let question = codex_edits(files, &changes);
    let title = "Move /w/there to /w/old, Delete /w/gone, Create /w/new";
    assert_eq!(question.title, title);
    let told = question.details.extra_access.unwrap();
    assert_eq!(told, ["Replace /w/old, which is there already"]);
    let files = question.details.files.unwrap();
    assert!(
        files
            .iter()
            .any(|f| f.path == "/w/old" && f.diff.as_deref() == Some("-mine\n"))
    );
}

/// Offers are taken only after the agent went to the web, so a look through local
/// files must never read as that. OpenCode calls its web search's kind "other",
/// and puts the query in the title once it runs.
#[test]
fn a_web_tool_is_told_from_a_look_through_files() {
    for (provider, name, kind, told) in [
        (Provider::OpenCode, "websearch", "other", ToolKind::Web),
        (Provider::OpenCode, "webfetch", "fetch", ToolKind::Web),
        (Provider::OpenCode, "grep", "search", ToolKind::Search),
        (
            Provider::Claude,
            "Search \"m3 screws\"",
            "fetch",
            ToolKind::Web,
        ),
        // Antigravity has to ask for it, and may call its kind anything.
        (Provider::Gemini, "search_web", "other", ToolKind::Web),
        (Provider::Gemini, "search_web", "search", ToolKind::Web),
    ] {
        let mut talk = Talk::ready(provider);
        talk.prompt("t1");
        let mut outputs = talk.update(&json!({
            "sessionUpdate": "tool_call", "toolCallId": "c1", "status": "pending",
            "kind": kind, "title": name, "name": name,
        }));
        outputs.extend(talk.update(&json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "c1",
            "status": "in_progress", "kind": kind, "title": "m3 screws",
        })));
        let kinds: Vec<_> = outputs
            .iter()
            .filter_map(|output| match output {
                Output::Event(Body::ToolStarted(tool), _) => Some(tool.tool),
                _ => None,
            })
            .collect();
        assert_eq!(kinds, [told], "{provider:?} {name}: {outputs:?}");
    }
}

/// Tried with the real programs in `programs.rs`. Nobody has tried it with one that the
/// user adds, so that one does not get to see such a name.
#[test]
fn a_program_that_may_send_named_files_does_not_see_their_names() {
    let program = std::env::current_exe().unwrap();
    let other = openform_adapters::other::Agreed::by_hand("fake", "Mine", &program, &[]);
    let other = other.unwrap().provider();
    for provider in Provider::ALL.into_iter().chain([other]) {
        let mut talk = Talk::ready(provider);
        let outputs = talk.adapter.prompt("See @/etc/hosts.");
        talk.all.extend(outputs);
        let sent = talk.sent().next_back().unwrap().to_string();
        let sees = !matches!(provider, Provider::Grok | Provider::Other(_));
        assert_eq!(sent.contains("@/etc/hosts"), sees, "{sent}");
    }
}

/// What each program really answered to a name that it does not know, or what its
/// adapter says in the source. All of them lead to a new session, which is then given
/// what was said.
#[test]
fn every_way_of_saying_that_a_session_is_gone_begins_a_new_one() {
    let resumed = || Open {
        resume: Some("s1".to_owned()),
        ..open()
    };
    let internal =
        |message: &str| json!({ "code": -32603, "message": "Internal error", "data": message });
    for (provider, error) in [
        (
            Provider::Claude,
            json!({ "code": -32002, "message": "Resource not found", "data": { "sessionId": "s1" } }),
        ),
        (Provider::OpenCode, internal("OpenCode service failure")),
        (Provider::Gemini, internal("Failed to read session s1")),
        (Provider::Grok, internal("Path not found.")),
        (
            CODEX,
            json!({ "code": -32600, "message": "no rollout found for thread id s1" }),
        ),
    ] {
        let mut talk = Talk::begin(provider, resumed());
        let (old, new) = match provider {
            CODEX => ("thread/resume", "thread/start"),
            _ => ("session/resume", "session/new"),
        };
        talk.refuse(old, &error);
        let asked = talk.sent().next_back().unwrap();
        assert_eq!(asked["method"], new, "{provider:?}: {:?}", talk.unusable());
    }
}

/// The session may well be there, so it is not given up.
#[test]
fn a_session_is_kept_when_the_refusal_passes() {
    for code in [-32000, -32003] {
        let mut talk = Talk::begin(
            Provider::OpenCode,
            Open {
                resume: Some("s1".to_owned()),
                ..open()
            },
        );
        talk.refuse("session/resume", &json!({ "code": code, "message": "no" }));
        assert!(talk.unusable().is_some(), "{code}");
        assert!(talk.sent().all(|m| m["method"] != "session/new"));
    }
}

/// The words are those of Codex 0.167.0.
#[test]
fn codex_brings_an_archived_session_back_and_leaves_an_open_one_alone() {
    let resumed = || Open {
        resume: Some("s1".to_owned()),
        ..open()
    };
    let refusal = |message: &str| json!({ "code": -32600, "message": message });
    let mut talk = Talk::begin(CODEX, resumed());
    let archived =
        refusal("session s1 is archived. Run `codex unarchive s1` to unarchive it first.");
    talk.refuse("thread/resume", &archived);
    let asked = talk.sent().next_back().unwrap();
    assert_eq!(asked["method"], "thread/unarchive");
    assert_eq!(asked["params"]["threadId"], "s1");
    talk.reply("thread/unarchive", &json!({}));
    assert_eq!(talk.sent().next_back().unwrap()["method"], "thread/resume");
    // Only once.
    talk.refuse("thread/resume", &archived);
    assert!(talk.unusable().is_some());

    let mut talk = Talk::begin(CODEX, resumed());
    talk.refuse(
        "thread/resume",
        &refusal("thread s1 already has an active writer"),
    );
    assert!(talk.unusable().unwrap().contains("Close it there"));
    assert!(talk.sent().all(|m| m["method"] != "thread/start"));
}

#[test]
fn codex_archives_a_used_chat_as_openform_lets_go_of_it() {
    // Nothing was ever asked of this one, so there is nothing to hide.
    let mut talk = Talk::ready(CODEX);
    assert!(talk.adapter.leave().is_empty());

    talk.prompt("t1");
    let said = talk.adapter.leave();
    talk.all.extend(said);
    let asked = talk.sent().next_back().unwrap();
    assert_eq!(asked["method"], "thread/archive");
    assert!(talk.adapter.leaving());
    let answer = json!({ "id": asked["id"], "result": {} });
    talk.adapter.hear(answer.to_string().as_bytes());
    assert!(!talk.adapter.leaving());
}

#[test]
fn a_program_that_can_only_load_a_session_says_it_again_unheard() {
    let open = Open {
        resume: Some("s1".to_owned()),
        ..open()
    };
    let mut talk = Talk {
        provider: Provider::OpenCode,
        adapter: Provider::OpenCode.adapter(open, Arc::new(NoFiles)),
        all: vec![],
    };
    let outputs = talk.adapter.connect();
    talk.all.extend(outputs);
    talk.reply(
        "initialize",
        &json!({
            "protocolVersion": 1,
            "agentInfo": { "name": "x", "version": Provider::OpenCode.tested() },
            "agentCapabilities": { "loadSession": true },
        }),
    );
    assert_eq!(talk.sent().next_back().unwrap()["method"], "session/load");
    let old = talk.update(&json!({
        "sessionUpdate": "agent_message_chunk", "messageId": "m1",
        "content": { "type": "text", "text": "Said long ago." },
    }));
    assert!(old.is_empty(), "{old:?}");
    talk.reply("session/load", &Value::Null);
    assert!(talk.is_ready());
}

/// A chat where the user named no model (0047): each request gets one that fits,
/// and a model of the user's own stays.
#[test]
fn codex_picks_a_model_for_each_request_unless_the_user_named_one() {
    let listed = json!({ "data": [
        { "model": "g-astra", "isDefault": true, "supportedReasoningEfforts": [{ "reasoningEffort": "medium" }] },
        { "model": "g-luna", "supportedReasoningEfforts": [{ "reasoningEffort": "low" }] },
    ] });
    for (own, first) in [(Value::Null, Some("g-luna")), (json!("mine"), None)] {
        let open = Open {
            pick_models: true,
            ..open()
        };
        let mut talk = Talk::begin(CODEX, open);
        talk.reply("config/read", &json!({ "config": { "model": own } }));
        talk.reply("model/list", &listed);
        talk.reply("thread/start", &codex_session());
        assert!(talk.is_ready());
        for (request, model) in [
            ("What is this?", first),
            ("Design a lamp", first.and(Some("g-astra"))),
            // It does not get smaller again, so nothing is read twice.
            ("And that?", first.and(Some("g-astra"))),
        ] {
            talk.all.extend(talk.adapter.prompt(request));
            let turn = talk.sent().rfind(|m| m["method"] == "turn/start").unwrap();
            assert_eq!(turn["params"]["model"].as_str(), model, "{request}");
            talk.reply("turn/start", &json!({ "turn": { "id": request } }));
            let done =
                json!({ "threadId": "s1", "turn": { "id": request, "status": "completed" } });
            talk.hear(&json!({ "method": "turn/completed", "params": done }));
        }
    }
}

/// Switched off is never used: not when openform picks, not as Codex's own default,
/// and not when the user's Codex settings name it (0047).
#[test]
fn codex_never_uses_a_model_that_is_switched_off() {
    let listed = json!({ "data": [
        { "model": "g-astra", "isDefault": true },
        { "model": "g-sol" },
    ] });
    for (picks, own) in [
        (true, Value::Null),
        (false, Value::Null),
        (true, json!("g-astra")),
    ] {
        let open = Open {
            pick_models: picks,
            models_off: Some(vec!["g-astra".into()]),
            ..open()
        };
        let mut talk = Talk::begin(CODEX, open);
        talk.reply("config/read", &json!({ "config": { "model": own } }));
        talk.reply("model/list", &listed);
        let start = talk
            .sent()
            .rfind(|m| m["method"] == "thread/start")
            .unwrap();
        assert_eq!(start["params"]["model"], "g-sol", "{picks} {own}");
        talk.reply("thread/start", &codex_session());
        talk.all.extend(talk.adapter.prompt("Design a lamp"));
        let turn = talk.sent().rfind(|m| m["method"] == "turn/start").unwrap();
        assert_eq!(turn["params"]["model"], "g-sol", "{picks} {own}");
    }
    let open = Open {
        models_off: Some(vec!["g-astra".into(), "g-sol".into()]),
        ..open()
    };
    let mut talk = Talk::begin(CODEX, open);
    talk.reply("config/read", &json!({ "config": {} }));
    talk.reply("model/list", &listed);
    assert!(talk.unusable().unwrap().contains("switched off"));
    assert!(talk.sent().all(|m| m["method"] != "thread/start"));

    // A list that cannot be read must not fall back to one that is off.
    let open = Open {
        models_off: Some(vec!["g-astra".into()]),
        ..self::open()
    };
    let mut talk = Talk::begin(CODEX, open);
    talk.reply("config/read", &json!({ "config": {} }));
    let id = talk.sent().rfind(|m| m["method"] == "model/list").unwrap()["id"].clone();
    talk.hear(&json!({ "id": id, "error": { "code": -32601, "message": "no such method" } }));
    assert!(talk.unusable().unwrap().contains("switched off"));
    assert!(talk.sent().all(|m| m["method"] != "thread/start"));
}

/// Claude's "default" can stand for a model that is off, so it is not left at that.
#[test]
fn an_agent_over_acp_is_moved_off_a_model_that_is_switched_off() {
    let options = |now: &str| {
        json!([{ "id": "model", "category": "model", "currentValue": now, "options": [
            { "value": "default", "name": "Default" },
            { "value": "opus", "name": "Opus" },
            { "value": "sonnet", "name": "Sonnet" },
        ] }])
    };
    let open = Open {
        models_off: Some(vec!["opus".into()]),
        ..open()
    };
    let mut talk = Talk::begin(OPENCODE, open);
    talk.reply(
        "session/new",
        &json!({ "sessionId": "s1", "configOptions": options("default") }),
    );
    let set = talk.sent().next_back().unwrap();
    assert_eq!(set["method"], "session/set_config_option");
    assert_eq!(set["params"]["value"], "sonnet");
}

/// `show` moves the screen for these programs too: what it is asked lies inside the
/// input of their one tool, or is all of the input of a program that openform does
/// not know.
#[test]
fn show_moves_the_screen_for_programs_that_name_the_tools_their_own_way() {
    let done = json!({
        "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
    });
    let shown = |outputs: &[Output]| format!("{outputs:?}").contains("show: Some(");
    for provider in THROUGH_ONE {
        let (mut talk, server) = Talk::with_tools(provider);
        let mut uses = uses_server(provider, &server, "show");
        let inner = match provider {
            Provider::Gemini => "Arguments",
            _ => "tool_input",
        };
        uses["rawInput"][inner] = json!({ "view": "model" });
        talk.uses("tool_call", &uses);
        talk.asks("t1", "c1", "q1", &json!({ "toolCall": uses }));
        assert!(shown(&talk.update(&done)), "{provider:?}");
    }
    let (mut talk, called) = unknown(true);
    let mut uses = step("c1", "openform app: show");
    uses["rawInput"] = json!({ "view": "model" });
    talk.uses("tool_call", &uses);
    called.add("show");
    assert!(shown(
        &talk.uses("tool_call_update", &ends("c1", "completed"))
    ));
}

/// In Auto an ordinary command just goes, and what deletes is the user's
/// (record 0055).
#[test]
fn auto_lets_an_ordinary_command_go() {
    for (command, goes) in [("npm test", true), ("rm -rf .", false)] {
        let open = Open {
            every_change: false,
            folder: env!("CARGO_MANIFEST_DIR").into(),
            ..open()
        };
        let mut talk = Talk::begin(CODEX, open);
        talk.reply("thread/start", &codex_auto_session());
        talk.prompt("t1");
        let asked = talk.asks("t1", "c1", "q1", &json!({ "command": command }));
        assert!(!asked.iter().any(|o| matches!(o, Output::Judge { .. })));
        let sent = asked.iter().any(|o| matches!(o, Output::Send(_)));
        assert_eq!(sent, goes, "{command}");
    }
}

#[test]
fn auto_asks_before_a_password_is_written_over() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("settings.json");
    std::fs::write(&path, "password=hunter2\n").unwrap();
    let open = Open {
        every_change: false,
        folder: folder.path().to_str().unwrap().into(),
        ..open()
    };
    let mut talk = Talk::begin(CODEX, open);
    talk.reply("thread/start", &codex_auto_session());
    talk.prompt("t1");
    let change = json!([{ "path": path, "kind": { "type": "update" },
        "diff": "@@ -1 +1 @@\n-password=hunter2\n+x\n" }]);
    let item = json!({ "type": "fileChange", "id": "c1", "changes": change });
    talk.codex("t1", "item/started", json!({ "item": item }));
    let params = json!({ "threadId": "s1", "turnId": "t1", "itemId": "c1" });
    let method = "item/fileChange/requestApproval";
    let asked = talk.hear(&json!({ "id": "q1", "method": method, "params": params }));
    assert!(question(&asked).unwrap().details.why_asked.is_some());
    assert!(!asked.iter().any(|o| matches!(o, Output::Send(_))));
}

/// In Auto the program's own reviewer decides, so what runs without asking
/// openform is not something gone wrong (record 0060).
#[test]
fn in_auto_a_program_may_run_a_command_without_asking() {
    for every_change in [false, true] {
        let open = Open {
            every_change,
            ..open()
        };
        let mut talk = Talk::begin(CODEX, open);
        let sent = talk
            .sent()
            .rfind(|m| m["method"] == "thread/start")
            .unwrap();
        let session = match every_change {
            true => codex_session(),
            false => codex_auto_session(),
        };
        assert_eq!(sent["params"]["approvalPolicy"], session["approvalPolicy"]);
        talk.reply("thread/start", &session);
        talk.prompt("t1");
        let item = json!({ "type": "commandExecution", "id": "c1", "command": "python x.py",
            "status": "completed" });
        let done = talk.codex("t1", "item/completed", json!({ "item": item }));
        assert_eq!(ended_program(&done), every_change);
    }
}

#[test]
fn in_auto_claude_uses_its_own_auto_mode() {
    let mode = |now: &str| json!({ "configOptions": [{ "id": "mode", "currentValue": now }] });
    // The middle one lists "auto" and the model has none.
    for (listed, asked, got) in [
        (true, "auto", "auto"),
        (true, "auto", "acceptEdits"),
        (false, "default", "default"),
    ] {
        let open = Open {
            every_change: false,
            ..open()
        };
        let mut talk = Talk::begin(Provider::Claude, open);
        let modes = if listed { "auto" } else { "default" };
        talk.reply(
            "session/new",
            &json!({ "sessionId": "s1", "modes": { "availableModes": [{ "id": modes }] } }),
        );
        let set = |talk: &Talk| {
            let sent = talk
                .sent()
                .rfind(|m| m["method"] == "session/set_config_option");
            sent.unwrap()["params"]["value"].clone()
        };
        assert_eq!(set(&talk), asked);
        assert!(!talk.is_ready());
        talk.reply("session/set_config_option", &mode(got));
        if got == "acceptEdits" {
            assert_eq!(set(&talk), "default");
            assert!(!talk.is_ready());
            talk.reply("session/set_config_option", &mode("default"));
        }
        assert!(talk.is_ready());
    }
}
