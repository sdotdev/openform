//! Every recording of trial 0.2: what the real programs said goes in, and what
//! comes out must agree with what the trial saw.
#![allow(clippy::unwrap_used, clippy::panic)]

mod wire;

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use openform_adapters::{Adapter, NoFiles, Open, Output, Provider};
use openform_contracts::kinds::{
    ApprovalOutcome, Body, Decision, ProblemKind, ToolOutcome, TurnOutcome,
};
use openform_contracts::stream::PreviewOf;
use serde_json::{Value, json};

fn recordings() -> Vec<PathBuf> {
    let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let folders = [
        here.join("tests/recordings"),
        here.join("../../tests/fake-agent/tests/recordings"),
    ];
    let mut all: Vec<PathBuf> = folders
        .iter()
        .flat_map(|folder| fs::read_dir(folder).unwrap())
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|e| e == "jsonl"))
        .collect();
    all.sort();
    assert_eq!(all.len(), 23, "a recording is missing");
    all
}

fn read(path: &PathBuf) -> Vec<Value> {
    let text = fs::read_to_string(path).unwrap();
    text.lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn word(value: impl serde::Serialize) -> String {
    let value = serde_json::to_value(value).unwrap();
    value.as_str().unwrap().to_owned()
}

/// Plays one side of a recording to an adapter.
struct Player {
    provider: Provider,
    adapter: Box<dyn Adapter>,
    /// What openform sent and nobody answered in the recording yet.
    ours: Vec<(String, Value)>,
    /// The recording's number for a request, and openform's.
    numbers: HashMap<i64, Value>,
    questions: HashMap<String, String>,
    story: Vec<String>,
    ready: Vec<Value>,
    ended_program: bool,
}

impl Player {
    fn new(provider: Provider, open: Open) -> Self {
        Self {
            provider,
            adapter: provider.adapter(open, Arc::new(NoFiles)),
            ours: vec![],
            numbers: HashMap::new(),
            questions: HashMap::new(),
            story: vec![],
            ready: vec![],
            ended_program: false,
        }
    }

    fn take(&mut self, outputs: Vec<Output>) {
        for output in outputs {
            match output {
                Output::Send(message) => {
                    let asked = self.questions.get(&message["id"].to_string());
                    let answers = asked.map(String::as_str);
                    wire::check_sent(self.provider, &message, answers);
                    if let Some(method) = message["method"].as_str() {
                        self.ours.push((method.into(), message["id"].clone()));
                    }
                }
                Output::Event(body, _) => self.story.extend(told(&body)),
                Output::Text {
                    of: PreviewOf::ToolOutput,
                    ..
                } => {}
                Output::Text { of, text, .. } => {
                    let start = format!("{of:?} ");
                    match self.story.last_mut() {
                        Some(last) if last.starts_with(&start) => last.push_str(&text),
                        _ => self.story.push(start + &text),
                    }
                }
                Output::Ready { session, model, .. } => {
                    self.ready.push(json!([session, model]));
                }
                Output::EndProgram(problem) => {
                    self.ended_program = true;
                    self.story.push(format!("ended: {}", problem.message));
                }
                other => panic!("{other:?}"),
            }
        }
    }

    /// The recording sent this, so openform must have as well.
    fn sent(&mut self, message: &Value) {
        let Some(method) = message["method"].as_str() else {
            return;
        };
        let at = self.ours.iter().position(|(m, _)| m == method);
        // The trial set the model even when it was the one in use.
        if at.is_none() && method == "session/set_config_option" {
            return;
        }
        let (_, id) = self
            .ours
            .remove(at.unwrap_or_else(|| panic!("openform never sent {method}")));
        if let Some(number) = message["id"].as_i64() {
            self.numbers.insert(number, id);
        }
    }

    fn received(&mut self, mut message: Value) {
        if let Some(method) = message["method"].as_str() {
            if message.get("id").is_some() {
                self.questions
                    .insert(message["id"].to_string(), method.into());
            }
        } else {
            let number = message["id"].as_i64().unwrap();
            let Some(id) = self.numbers.remove(&number) else {
                assert_eq!(message["result"]["configOptions"][0]["id"], "model");
                return;
            };
            message["id"] = id;
        }
        let outputs = self.adapter.receive(message.to_string().as_bytes());
        self.take(outputs);
    }

    fn answer(&mut self, decision: &str) {
        let decision = match decision {
            "allow" => Decision::AllowOnce,
            "refuse" => Decision::Refuse,
            other => panic!("{other}"),
        };
        let id = self.story.last().unwrap();
        let id = id.strip_prefix("asked ").unwrap();
        let id = id.split_once(' ').unwrap().0.parse().unwrap();
        let outputs = self.adapter.turn().answer(&id, decision).unwrap();
        self.take(outputs);
    }
}

/// One line for each event that matters, the same for openform and the trial.
fn told(body: &Body) -> Option<String> {
    Some(match body {
        Body::ToolStarted(tool) => format!("tool {} {}", word(tool.tool), tool.label),
        Body::ToolRenamed(tool) => format!("renamed {}", tool.label),
        Body::ToolEnded(tool) => format!("tool ended {}", word(tool.outcome)),
        Body::ApprovalRequested(asked) => {
            let command = asked.details.command.clone().unwrap();
            let folder = asked.details.folder.clone().unwrap();
            format!("asked {} {command} in {folder}", asked.approval_id)
        }
        Body::ApprovalClosed(asked) => format!("closed {}", word(asked.outcome)),
        Body::TurnEnded(end) => {
            let problem = end.problem.as_ref().map(|p| word(p.kind));
            format!("turn ended {} {problem:?}", word(end.outcome))
        }
        Body::ProblemReported(p) => format!("problem {}", p.problem.message),
        Body::ProviderUnknown(what) => panic!("openform does not know {}", what.name),
        Body::ProviderIgnored(what) => format!("ignored {} {:?}", what.name, what.reason),
        Body::ConnectionOpened(opened) => {
            format!("connected {}", opened.version.clone().unwrap())
        }
        Body::AccountChanged(account) => format!("account {}", word(account.status)),
        _ => return None,
    })
}

/// The same lines from the trial's events. The trial's words for how a tool
/// ended were fewer.
fn expected(lines: &[Value]) -> Vec<String> {
    let mut story: Vec<String> = vec![];
    let mut withdrawn = false;
    let mut problems = vec![];
    for event in lines.iter().filter(|l| l["kind"] == "event") {
        let event = &event["event"];
        let get = |name: &str| event[name].as_str().unwrap_or_default().to_owned();
        let line = match get("event").as_str() {
            "connected" => format!("connected {}", get("version")),
            "account" => format!("account {}", get("status")),
            "session_ready" | "turn_started" => continue,
            "tool_started" => format!("tool {} {}", get("kind"), get("title")),
            "tool_renamed" => format!("renamed {}", get("title")),
            "approval_requested" => {
                let details = &event["details"];
                let command = details["command"].as_str().unwrap();
                format!("asked {command} in {}", details["folder"].as_str().unwrap())
            }
            "approval_closed" => {
                withdrawn = event["outcome"] == "withdrawn";
                format!("closed {}", get("outcome"))
            }
            "tool_ended" => {
                let outcome = match get("status").as_str() {
                    "done" => ToolOutcome::Completed,
                    "refused" => ToolOutcome::Refused,
                    "stopped" if withdrawn => ToolOutcome::Withdrawn,
                    "stopped" => ToolOutcome::Stopped,
                    other => panic!("{other}"),
                };
                format!("tool ended {}", word(outcome))
            }
            "problem" => {
                let message = event["problem"]["message"].as_str().unwrap();
                // openform says the same thing once.
                if problems.contains(&message) {
                    continue;
                }
                problems.push(message);
                format!("problem {message}")
            }
            "turn_ended" => {
                let problem = event["problem"]["kind"].as_str();
                format!("turn ended {} {problem:?}", get("outcome"))
            }
            kind @ ("text" | "thinking") => {
                let start = if kind == "text" {
                    "Reply "
                } else {
                    "Thinking "
                };
                let delta = get("delta");
                match story.last_mut() {
                    Some(last) if last.starts_with(start) => {
                        last.push_str(&delta);
                        continue;
                    }
                    _ => format!("{start}{delta}"),
                }
            }
            other => panic!("{other}"),
        };
        story.push(line);
    }
    story
}

/// Drops the names that openform made up.
fn plain(story: Vec<String>) -> Vec<String> {
    let plain = story
        .into_iter()
        .map(|line| match line.strip_prefix("asked ") {
            Some(rest) => format!("asked {}", rest.split_once(' ').unwrap().1),
            None => line,
        });
    plain.collect()
}

fn play(lines: &[Value]) -> Player {
    let provider = lines[0]["provider"].as_str().unwrap();
    let provider = Provider::named(provider).unwrap();
    // What each start of the program was asked to open.
    let mut opens: VecDeque<Open> = lines
        .iter()
        .map(|l| &l["command"])
        .filter(|c| c["do"] == "start" || c["do"] == "resume")
        .map(|c| Open {
            access: openform_adapters::Access::Key,
            folder: c["cwd"].as_str().unwrap().into(),
            model: c["model"].as_str().map(str::to_owned),
            resume: c["session"].as_str().map(str::to_owned),
            every_change: true,
            chats: false,
            tools: None,
            asks: None,
            skills: None,
            pick_models: false,
            models_off: None,
            called: None,
        })
        .collect();
    let mut player = Player::new(provider, opens.pop_front().unwrap());
    for line in lines {
        match line["kind"].as_str().unwrap() {
            "command" => match line["command"]["do"].as_str().unwrap() {
                "connect" => {
                    let outputs = player.adapter.connect();
                    player.take(outputs);
                }
                "prompt" => {
                    let text = line["command"]["text"].as_str().unwrap();
                    let outputs = player.adapter.prompt(text);
                    player.take(outputs);
                }
                "stop" => {
                    let outputs = player.adapter.stop();
                    player.take(outputs);
                }
                "answer" => player.answer(line["command"]["decision"].as_str().unwrap()),
                "start" | "resume" => {}
                other => panic!("{other}"),
            },
            "sent" => player.sent(&line["message"]),
            // What an ended program still said is no concern of the adapter's.
            "received" if !player.ended_program => player.received(line["message"].clone()),
            "restarted" => {
                let outputs = player.adapter.turn().gone(None);
                player.take(outputs);
                player.adapter = provider.adapter(opens.pop_front().unwrap(), Arc::new(NoFiles));
                player.ours.clear();
                player.numbers.clear();
                player.questions.clear();
            }
            _ => {}
        }
    }
    let outputs = player.adapter.turn().gone(None);
    player.take(outputs);
    player
}

#[test]
fn every_recording_tells_the_same_story() {
    for path in recordings() {
        let name = path.file_stem().unwrap().to_str().unwrap().to_owned();
        println!("{name}");
        let lines = read(&path);
        let mut want = expected(&lines);
        let failed = word(TurnOutcome::Failed);
        match name.as_str() {
            // The program was killed, or openform closed, while its command ran.
            // The trial noted nothing then.
            n if n.ends_with("kill_command") || n.ends_with("close_command") => {
                want.push(format!("tool ended {}", word(ToolOutcome::Failed)));
                want.push(format!("turn ended {failed} None"));
            }
            // OpenCode did not obey Stop. Its turn ends when it is ended.
            "opencode-scripted-silent_limit" => {
                let at = want.iter().rposition(|l| l.starts_with("connected"));
                let stopped = word(TurnOutcome::Stopped);
                want.insert(at.unwrap(), format!("turn ended {stopped} None"));
            }
            // It was told nothing about asking here, and ran a command. The trial
            // only noted that. openform ends such a program.
            "opencode-scripted-default_permissions" => continue,
            _ => {}
        }
        let player = play(&lines);
        assert_eq!(plain(player.story), want, "{name}");
        assert!(!player.ended_program);
        let ready: Vec<_> = lines
            .iter()
            .map(|l| &l["event"])
            .filter(|e| e["event"] == "session_ready")
            .map(|e| json!([e["session"], e["model"]]))
            .collect();
        assert_eq!(player.ready, ready, "{name}");
    }
}

/// The real OpenCode, with its own settings: it runs a command and never asks.
#[test]
fn a_program_that_acts_without_asking_is_ended() {
    let path = recordings()
        .into_iter()
        .find(|p| p.ends_with("opencode-scripted-default_permissions.jsonl"));
    let player = play(&read(&path.unwrap()));
    assert!(player.ended_program);
    let story = player.story.join("\n");
    assert!(
        story.contains("without asking first: echo unasked"),
        "{story}"
    );
    assert!(!story.contains(&word(ApprovalOutcome::Allowed)), "{story}");
    let failed = format!("turn ended failed {:?}", Some(word(ProblemKind::Other)));
    assert!(story.ends_with(&failed), "{story}");
}
