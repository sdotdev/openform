//! A small, well-behaved stand-in for openform, to drive the fake agent with.
//! Every message it reads is checked against the protocol's own types.

use std::io::{BufRead as _, BufReader, Write as _};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::OnceLock;
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use agent_client_protocol_schema::v1 as acp;
use openform_fake_agent::script::{Protocol, UserAction};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

pub const PATIENCE: Duration = Duration::from_secs(20);
pub const BOTH: [Protocol; 2] = [Protocol::Codex, Protocol::Acp];

#[derive(Debug)]
pub enum Line {
    Message(Value),
    /// Not JSON.
    Garbled(String),
    Closed,
}

pub struct Agent {
    pub protocol: Protocol,
    folder: PathBuf,
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<Line>,
    next: u64,
    /// Every message read so far.
    pub seen: Vec<Value>,
    /// Off for scripts that send wrong things on purpose.
    pub check: bool,
}

fn codex_schema(name: &str) -> &'static jsonschema::Validator {
    static ALL: OnceLock<
        std::sync::Mutex<std::collections::HashMap<String, &'static jsonschema::Validator>>,
    > = OnceLock::new();
    let mut all = ALL.get_or_init(Default::default).lock().unwrap();
    all.entry(name.to_string()).or_insert_with(|| {
        let mut schema: Value = serde_json::from_str(include_str!(
            "../../schema/codex-app-server-0.180.0.subset.json"
        ))
        .unwrap();
        schema["$ref"] = json!(format!("#/definitions/{name}"));
        Box::leak(Box::new(jsonschema::validator_for(&schema).unwrap()))
    })
}

fn codex_check(name: &str, value: &Value) {
    let errors: Vec<_> = codex_schema(name)
        .iter_errors(value)
        .map(|e| format!("{e} at {}", e.instance_path()))
        .collect();
    assert!(errors.is_empty(), "not a {name}: {errors:?}\n{value}");
}

fn typed<T: DeserializeOwned>(value: &Value) {
    if let Err(e) = serde_json::from_value::<T>(value.clone()) {
        panic!("{e}: {value}");
    }
}

fn check_message(protocol: Protocol, asked: Option<&str>, message: &Value) {
    let params = &message["params"];
    match (protocol, message["method"].as_str()) {
        (Protocol::Codex, Some(method)) => {
            let name = match method {
                "turn/started" => "TurnStartedNotification",
                "turn/completed" => "TurnCompletedNotification",
                "item/started" => "ItemStartedNotification",
                "item/completed" => "ItemCompletedNotification",
                "item/agentMessage/delta" => "AgentMessageDeltaNotification",
                "item/commandExecution/outputDelta" => "CommandExecutionOutputDeltaNotification",
                "item/commandExecution/requestApproval" => "CommandExecutionRequestApprovalParams",
                "item/fileChange/requestApproval" => "FileChangeRequestApprovalParams",
                "error" => "ErrorNotification",
                "thread/started" | "serverRequest/resolved" | "item/reasoning/summaryTextDelta" => {
                    return;
                }
                other => panic!("a message of a kind Codex does not send: {other}"),
            };
            codex_check(name, params);
        }
        (Protocol::Codex, None) if message.get("result").is_some() => {
            let name = match asked {
                Some("initialize") => "InitializeResponse",
                Some("account/read") => "GetAccountResponse",
                Some("thread/start") => "ThreadStartResponse",
                Some("thread/resume") => "ThreadResumeResponse",
                Some("turn/start") => "TurnStartResponse",
                _ => return,
            };
            codex_check(name, &message["result"]);
        }
        (Protocol::Acp, Some("session/update")) => typed::<acp::SessionNotification>(params),
        (Protocol::Acp, Some("session/request_permission")) => {
            typed::<acp::RequestPermissionRequest>(params);
        }
        (Protocol::Acp, Some(other)) => panic!("a message of a kind ACP does not have: {other}"),
        (Protocol::Acp, None) if message.get("result").is_some() => {
            let result = &message["result"];
            match asked {
                Some("initialize") => typed::<acp::InitializeResponse>(result),
                Some("session/new") => typed::<acp::NewSessionResponse>(result),
                Some("session/resume") => typed::<acp::ResumeSessionResponse>(result),
                Some("session/set_config_option") => {
                    typed::<acp::SetSessionConfigOptionResponse>(result);
                }
                Some("session/prompt") => typed::<acp::PromptResponse>(result),
                _ => {}
            }
        }
        _ => {}
    }
}

impl Agent {
    pub fn launch(protocol: Protocol, folder: &Path, args: &[&str]) -> Self {
        let mode = match protocol {
            Protocol::Codex => "app-server",
            Protocol::Acp => "acp",
        };
        let mut child = Command::new(env!("CARGO_BIN_EXE_openform-fake-agent"))
            .arg(mode)
            .args(["--state"])
            .arg(folder.join("state"))
            .args(args)
            .current_dir(folder)
            // As openform does, with nothing of ours passed on.
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let (sender, lines) = channel();
        std::thread::spawn(move || {
            for line in stdout.split(b'\n').map_while(Result::ok) {
                let line = serde_json::from_slice(&line).map_or_else(
                    |_| Line::Garbled(String::from_utf8_lossy(&line).into_owned()),
                    Line::Message,
                );
                if sender.send(line).is_err() {
                    return;
                }
            }
            let _ = sender.send(Line::Closed);
        });
        Self {
            protocol,
            folder: folder.to_path_buf(),
            child,
            stdin,
            lines,
            next: 100,
            seen: vec![],
            check: true,
        }
    }

    pub fn send(&mut self, mut message: Value) {
        if self.protocol == Protocol::Acp {
            message["jsonrpc"] = json!("2.0");
        }
        let stdin = self.stdin.as_mut().unwrap();
        // The agent may have ended, which the next read shows.
        let _ = writeln!(stdin, "{message}");
    }

    pub fn read(&mut self, limit: Duration) -> Option<Line> {
        match self.lines.recv_timeout(limit) {
            Ok(line) => Some(line),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => Some(Line::Closed),
        }
    }

    pub fn message(&mut self) -> Value {
        match self.read(PATIENCE) {
            Some(Line::Message(message)) => {
                self.seen.push(message.clone());
                message
            }
            other => panic!("expected a message, got {other:?}"),
        }
    }

    pub fn request(&mut self, method: &str, params: Value) -> u64 {
        self.next += 1;
        let id = self.next;
        self.send(json!({ "id": id, "method": method, "params": params }));
        id
    }

    /// Sends a request and reads until its reply.
    pub fn call(&mut self, method: &str, params: Value) -> Value {
        let id = self.request(method, params);
        loop {
            let message = self.message();
            let is_reply = message.get("method").is_none() && message["id"] == id;
            if self.check {
                check_message(self.protocol, is_reply.then_some(method), &message);
            }
            if is_reply {
                return message;
            }
        }
    }

    /// Initialises and starts a session in `folder`.
    pub fn start(&mut self, folder: &Path) -> String {
        match self.protocol {
            Protocol::Codex => {
                self.call(
                    "initialize",
                    json!({ "clientInfo": { "name": "t", "version": "0" } }),
                );
                self.send(json!({ "method": "initialized" }));
                self.call("account/read", json!({}));
                let reply = self.call(
                    "thread/start",
                    json!({ "cwd": folder, "approvalPolicy": "untrusted" }),
                );
                reply["result"]["thread"]["id"].as_str().unwrap().into()
            }
            Protocol::Acp => {
                self.call("initialize", json!({ "protocolVersion": 1 }));
                let reply = self.call("session/new", json!({ "cwd": folder, "mcpServers": [] }));
                reply["result"]["sessionId"].as_str().unwrap().into()
            }
        }
    }

    /// Initialises and picks up a session that an earlier process made.
    pub fn resume(&mut self, folder: &Path, session: &str) -> Value {
        match self.protocol {
            Protocol::Codex => {
                self.call(
                    "initialize",
                    json!({ "clientInfo": { "name": "t", "version": "0" } }),
                );
                self.call(
                    "thread/resume",
                    json!({ "threadId": session, "cwd": folder, "approvalPolicy": "untrusted" }),
                )
            }
            Protocol::Acp => {
                self.call("initialize", json!({ "protocolVersion": 1 }));
                self.call(
                    "session/resume",
                    json!({ "sessionId": session, "cwd": folder, "mcpServers": [] }),
                )
            }
        }
    }

    pub fn prompt(&mut self, session: &str, text: &str) -> u64 {
        let block = json!([{ "type": "text", "text": text }]);
        match self.protocol {
            Protocol::Codex => {
                self.request("turn/start", json!({ "threadId": session, "input": block }))
            }
            Protocol::Acp => self.request(
                "session/prompt",
                json!({ "sessionId": session, "prompt": block }),
            ),
        }
    }

    pub fn stop(&mut self, session: &str, turn: &str) {
        match self.protocol {
            Protocol::Codex => {
                self.request(
                    "turn/interrupt",
                    json!({ "threadId": session, "turnId": turn }),
                );
            }
            Protocol::Acp => {
                self.send(
                    json!({ "method": "session/cancel", "params": { "sessionId": session } }),
                );
            }
        }
    }

    /// Ends the program the hard way, as openform does with one that will not stop.
    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    /// Closes its input and waits for it to end.
    pub fn close(&mut self) -> ExitStatus {
        self.stdin = None;
        self.wait()
    }

    pub fn wait(&mut self) -> ExitStatus {
        let until = Instant::now() + PATIENCE;
        while Instant::now() < until {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the agent did not end");
    }
}

impl Drop for Agent {
    fn drop(&mut self) {
        // Closing first lets it end its own children.
        self.stdin = None;
        for _ in 0..200 {
            if !matches!(self.child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        self.kill();
    }
}

/// What a turn looked like on the wire.
#[derive(Debug, Default)]
pub struct Turn {
    /// `completed`, `stopped`, `model_refused` or `failed`. Absent while running.
    pub end: Option<&'static str>,
    pub text: String,
    /// Each tool's last status, in the protocol's own word.
    pub tools: std::collections::BTreeMap<String, String>,
    /// Ids of the tools asked about, in order.
    pub asked: Vec<String>,
    /// Questions from elsewhere, or that could not be read.
    pub odd_questions: u32,
    pub unknown_end: bool,
    pub usage_limit: bool,
    pub garbled: Vec<String>,
    /// Messages of no use to us: unknown, another session's, or a reply to nothing.
    pub ignored: usize,
    pub exited: bool,
}

/// Runs one prompt as openform would, doing what `action` says, until the turn
/// ends or nothing more comes for `quiet`.
pub fn run_turn(
    agent: &mut Agent,
    session: &str,
    text: &str,
    action: UserAction,
    quiet: Duration,
) -> Turn {
    let prompt = agent.prompt(session, text);
    let mut turn = Turn::default();
    let mut turn_id = String::new();
    let mut stopped = false;
    loop {
        let message = match agent.read(quiet) {
            None => return turn,
            Some(Line::Closed) => {
                turn.exited = true;
                turn.end = Some("failed");
                return turn;
            }
            Some(Line::Garbled(line)) => {
                turn.garbled.push(line);
                continue;
            }
            Some(Line::Message(message)) => message,
        };
        agent.seen.push(message.clone());
        let is_reply = message.get("method").is_none() && message["id"] == prompt;
        if agent.check {
            let asked = is_reply.then_some(match agent.protocol {
                Protocol::Codex => "turn/start",
                Protocol::Acp => "session/prompt",
            });
            check_message(agent.protocol, asked, &message);
        }
        let params = &message["params"];
        let method = message["method"].as_str();
        // A question of ours is one with an id and a method.
        if let (Some(method), Some(id)) = (method, message.get("id").cloned()) {
            let ours = params["threadId"] == session || params["sessionId"] == session;
            let codex = agent.protocol == Protocol::Codex;
            let tool = if codex {
                params["itemId"].as_str()
            } else {
                params["toolCall"]["toolCallId"].as_str()
            };
            let known =
                method.ends_with("requestApproval") || method == "session/request_permission";
            let Some(tool) = tool.filter(|_| ours && known).map(String::from) else {
                turn.odd_questions += 1;
                let refusal = if !known {
                    json!({ "id": id, "error": { "code": -32601, "message": "not supported" } })
                } else if codex {
                    json!({ "id": id, "result": { "decision": "decline" } })
                } else {
                    json!({ "id": id, "result": { "outcome": { "outcome": "cancelled" } } })
                };
                agent.send(refusal);
                continue;
            };
            turn.asked.push(tool);
            match action {
                UserAction::Wait => {}
                UserAction::Allow | UserAction::Refuse => {
                    let allow = action == UserAction::Allow;
                    let result = if codex {
                        json!({ "decision": if allow { "accept" } else { "decline" } })
                    } else {
                        let option = if allow { "once" } else { "reject" };
                        json!({ "outcome": { "outcome": "selected", "optionId": option } })
                    };
                    agent.send(json!({ "id": id, "result": result }));
                }
                UserAction::AllowThenStop => {
                    let result = if codex {
                        json!({ "decision": "accept" })
                    } else {
                        json!({ "outcome": { "outcome": "selected", "optionId": "once" } })
                    };
                    agent.send(json!({ "id": id, "result": result }));
                    let begun = agent.folder.join("begun.txt");
                    let until = Instant::now() + PATIENCE;
                    while !begun.exists() {
                        assert!(Instant::now() < until, "the command never began");
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    agent.stop(session, &turn_id);
                }
                // Already stopped, so it is only turned down.
                UserAction::Stop if stopped => {
                    let result = if codex {
                        json!({ "decision": "cancel" })
                    } else {
                        json!({ "outcome": { "outcome": "cancelled" } })
                    };
                    agent.send(json!({ "id": id, "result": result }));
                }
                UserAction::Stop => {
                    // Closes the question first, as the adapters do.
                    stopped = true;
                    if codex {
                        agent.send(json!({ "id": id, "result": { "decision": "cancel" } }));
                        agent.stop(session, &turn_id);
                    } else {
                        agent.stop(session, &turn_id);
                        agent.send(json!({ "id": id, "result": { "outcome": { "outcome": "cancelled" } } }));
                    }
                }
            }
            continue;
        }
        match method {
            Some("turn/started") => turn_id = params["turn"]["id"].as_str().unwrap().into(),
            Some("item/agentMessage/delta") if params["threadId"] == session => {
                turn.text.push_str(params["delta"].as_str().unwrap());
            }
            Some("item/started" | "item/completed") => {
                let item = &params["item"];
                if item["type"] != "agentMessage" {
                    let id = item["id"].as_str().unwrap().to_string();
                    turn.tools
                        .insert(id, item["status"].as_str().unwrap().into());
                }
            }
            Some("turn/completed") => {
                let status = params["turn"]["status"].as_str().unwrap();
                turn.unknown_end = !matches!(status, "completed" | "interrupted" | "failed");
                turn.usage_limit =
                    params["turn"]["error"]["codexErrorInfo"] == "usageLimitExceeded";
                turn.end = Some(match status {
                    "completed" => "completed",
                    "interrupted" => "stopped",
                    _ => "failed",
                });
                return turn;
            }
            Some("session/update") if params["sessionId"] == session => {
                let update = &params["update"];
                if update["sessionUpdate"] == "unheard_of" {
                    turn.ignored += 1;
                } else if update["sessionUpdate"] == "agent_message_chunk" {
                    turn.text
                        .push_str(update["content"]["text"].as_str().unwrap());
                } else if let (Some(id), Some(status)) =
                    (update["toolCallId"].as_str(), update["status"].as_str())
                {
                    turn.tools.insert(id.into(), status.into());
                }
            }
            None if is_reply => {
                if agent.protocol == Protocol::Acp {
                    let reason = message["result"]["stopReason"].as_str();
                    turn.unknown_end = reason == Some("melted");
                    turn.end = Some(match reason {
                        Some("end_turn") => "completed",
                        Some("cancelled") => "stopped",
                        Some("refusal") => "model_refused",
                        _ => "failed",
                    });
                    return turn;
                }
                if message.get("error").is_some() {
                    turn.end = Some("failed");
                    return turn;
                }
            }
            Some("fake/unheardOf") => turn.ignored += 1,
            Some("session/update") => turn.ignored += 1,
            Some("item/agentMessage/delta") => turn.ignored += 1,
            None if message["id"] == 999_999 => turn.ignored += 1,
            _ => {}
        }
        // Stop, when there is no question to stop at, once work has begun.
        let working = matches!(method, Some("item/agentMessage/delta" | "session/update"));
        if action == UserAction::Stop && !stopped && working {
            stopped = true;
            agent.stop(session, &turn_id);
        }
    }
}
