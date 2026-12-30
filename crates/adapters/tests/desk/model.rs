//! A stand-in for a model, on this computer only. It is not an AI.
//!
//! The real programs can be pointed at any address, so this drives them without
//! an account or the internet. A prompt holds the steps to take, as JSON.

use std::io::{BufRead as _, BufReader, Read as _, Result, Write as _};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{Value, json};

pub const NAME: &str = "scripted-model";

/// Starts a prompt that holds steps: `{"run": command}`, `{"write": [file, text]}`,
/// `{"fetch": address}`, `{"use": [tool, input]}`, `{"say": text}`, `"count"` or
/// `"limit"`. In the input of a tool, `"$AFTER x"` is the word that came after the last
/// x in the conversation.
const STEPS: &str = "Take these steps: ";

pub fn steps(steps: &Value) -> String {
    format!("{STEPS}{steps}")
}

pub struct Model {
    pub address: String,
    /// Every request about a prompt, for tests that ask what a program sent.
    pub asked: Arc<Mutex<Vec<Value>>>,
    /// The others, such as for a title.
    pub beside: Arc<Mutex<Vec<Value>>>,
    /// A status line and an answer to give in place of the steps.
    pub refuses: Arc<Mutex<Option<Refusal>>>,
    /// How long the conversation is said to be, to Claude Code. It is short again once
    /// the program has asked for a summary.
    pub tokens: Arc<AtomicU64>,
}

type Refusal = (&'static str, Value);

impl Model {
    /// The name that openform's tool server has in this session, as the model reads it.
    pub fn tool_server(&self) -> String {
        let asked = self.asked.lock().unwrap();
        let told = asked.last().unwrap().to_string();
        let from = told.find("openform_app").unwrap();
        let is_name = |c: &char| c.is_ascii_alphanumeric() || *c == '_';
        let name: String = told[from..].chars().take_while(is_name).collect();
        name.split("__").next().unwrap().to_owned()
    }

    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/v1", listener.local_addr().unwrap());
        let asked: Arc<Mutex<Vec<Value>>> = Arc::default();
        let kept = asked.clone();
        let beside: Arc<Mutex<Vec<Value>>> = Arc::default();
        let others = beside.clone();
        let refuses: Arc<Mutex<Option<Refusal>>> = Arc::default();
        let refuse = refuses.clone();
        let tokens = Arc::new(AtomicU64::new(1));
        let long = tokens.clone();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (kept, refuse, long) = (kept.clone(), refuse.clone(), long.clone());
                let others = others.clone();
                // An error means that the program hung up, as after a Stop.
                thread::spawn(move || {
                    let refuse = || refuse.lock().unwrap().clone();
                    serve(stream, (&kept, &others), refuse, &long)
                });
            }
        });
        Self {
            address,
            asked,
            beside,
            refuses,
            tokens,
        }
    }
}

fn serve(
    mut stream: TcpStream,
    (asked, beside): (&Mutex<Vec<Value>>, &Mutex<Vec<Value>>),
    refuses: impl Fn() -> Option<Refusal>,
    tokens: &AtomicU64,
) -> Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut first = String::new();
    reader.read_line(&mut first)?;
    let mut length = 0;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let line = line.trim().to_lowercase();
        if line.is_empty() {
            break;
        }
        if let Some(n) = line.strip_prefix("content-length:") {
            length = n.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let body: Value = serde_json::from_slice(&body).unwrap_or_default();
    if first.starts_with("POST ") {
        let kept = if offered(&body).is_empty() {
            beside
        } else {
            asked
        };
        kept.lock().unwrap().push(body.clone());
    }
    if first.starts_with("POST ")
        && let Some((status, error)) = refuses()
    {
        return json_reply(&mut stream, status, &error);
    }
    if first.contains("/responses") {
        responses(&mut stream, &body)
    } else if first.contains("/chat/completions") {
        chat(&mut stream, &body)
    } else if first.contains("/messages?") || first.contains("/messages ") {
        anthropic(&mut stream, &body, tokens)
    } else if first.contains("GenerateContent") {
        google(&mut stream, &body)
    } else if first.starts_with("GET ") && first.contains("/models ") {
        // Grok Build only uses a model that is on this list.
        let models = json!({ "object": "list", "data": [{ "id": NAME, "object": "model" }] });
        json_reply(&mut stream, "200 OK", &models)
    } else {
        stream
            .write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
    }
}

/// The names of the tools that the program offers, in any of the formats. None when
/// it only wants a title of its own beside the real work.
pub fn offered(body: &Value) -> Vec<String> {
    let tools = body["tools"].as_array().into_iter().flatten();
    let names = tools.flat_map(|tool| match tool["functionDeclarations"].as_array() {
        Some(all) => all.iter().map(|f| &f["name"]).collect(),
        None => vec![&tool["name"], &tool["function"]["name"]],
    });
    let names: Vec<_> = names
        .filter_map(|n| n.as_str().map(str::to_owned))
        .collect();
    if names == ["session_title"] {
        vec![]
    } else {
        names
    }
}

/// The whole conversation, in any of the formats.
fn messages(body: &Value) -> &[Value] {
    let all = ["input", "messages", "contents"];
    let all = all.iter().find_map(|name| body[name].as_array());
    all.map_or(&[], Vec::as_slice)
}

fn text_of(message: &Value) -> String {
    let content = &message["content"];
    let content = if content.is_null() {
        &message["parts"]
    } else {
        content
    };
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
        _ => String::new(),
    }
}

/// The step that comes now: the program sends the whole conversation each time,
/// so the tools that answered since the prompt give its number.
fn step(body: &Value) -> Value {
    if offered(body).is_empty() {
        return json!({ "say": "A title" });
    }
    let mut done = 0;
    for message in messages(body).iter().rev() {
        let kind = message["type"].as_str().unwrap_or_default();
        let parts = message["parts"].as_array().into_iter().flatten();
        let answers = parts
            .filter(|p| p.get("functionResponse").is_some())
            .count();
        done += answers;
        let parts = message["content"].as_array().into_iter().flatten();
        done += parts.filter(|p| p["type"] == "tool_result").count();
        if kind.ends_with("_output") || message["role"] == "tool" {
            done += 1;
        } else if message["role"] == "user" {
            let text = text_of(message);
            // What the test button of a setup screen asks for.
            if text.contains("the one word \"ready\"") {
                return json!({ "say": "Ready." });
            }
            // What a test's lead gives a helper to do.
            if text.contains("child-go") && !text.contains(STEPS) {
                return match done {
                    0 => json!({ "run": "touch child.txt" }),
                    _ => json!({ "say": "Child done." }),
                };
            }
            // Claude Code puts a prompt that got no answer into the next one.
            if let Some((_, steps)) = text.rsplit_once(STEPS) {
                let mut steps = serde_json::Deserializer::from_str(steps).into_iter::<Value>();
                let steps = steps.next().unwrap().unwrap();
                return steps
                    .get(done)
                    .cloned()
                    .unwrap_or(json!({ "say": "Done." }));
            }
        }
    }
    json!({ "say": "Ok." })
}

fn json_reply(out: &mut TcpStream, status: &str, body: &Value) -> Result<()> {
    let body = body.to_string();
    let length = body.len();
    write!(
        out,
        "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n{body}"
    )
}

fn usage_limit(out: &mut TcpStream) -> Result<()> {
    let body = json!({ "error": {
        "type": "usage_limit_reached", "code": "usage_limit_reached", "plan_type": "plus",
        "message": "The usage limit has been reached", "resets_in_seconds": 3600,
    }});
    json_reply(out, "429 Too Many Requests", &body)
}

/// The pieces of a spoken step, and the time between them.
fn spoken(step: &Value) -> Option<(Vec<String>, Duration)> {
    if step == "count" {
        let lines = (1..=600).map(|n| format!("{n}\n")).collect();
        return Some((lines, Duration::from_millis(50)));
    }
    let words = step["say"].as_str()?.split_inclusive(' ');
    Some((words.map(str::to_owned).collect(), Duration::from_millis(2)))
}

/// Names go by program, so this takes whichever tool the program offers.
fn tool(body: &Value, step: &Value) -> (String, Value) {
    let offered = offered(body);
    let has = |name: &str| offered.iter().any(|n| n == name);
    if let Some(command) = step["run"].as_str() {
        for (name, field) in [
            ("exec_command", "cmd"),
            ("shell_command", "command"),
            ("bash", "command"),
            ("Bash", "command"),
            ("PowerShell", "command"),
            ("run_terminal_command", "command"),
            ("run_command", "CommandLine"),
        ] {
            if has(name) {
                let mut input = json!({ field: command });
                match name {
                    "bash" | "Bash" | "PowerShell" | "run_terminal_command" => {
                        input["description"] = json!("Runs the command");
                    }
                    "run_command" => {
                        input["toolSummary"] = json!("Runs the command");
                        input["WaitMsBeforeAsync"] = json!(10_000);
                    }
                    _ => {}
                }
                return (name.into(), input);
            }
        }
    }
    if let (Some(file), Some(text)) = (step["write"][0].as_str(), step["write"][1].as_str()) {
        if has("exec_command") {
            // Codex takes this for an edit, not for a command.
            let patch = format!("*** Begin Patch\n*** Add File: {file}\n+{text}\n*** End Patch");
            let command = format!("apply_patch <<'EOF'\n{patch}\nEOF\n");
            return ("exec_command".into(), json!({ "cmd": command }));
        }
        if has("write_file") {
            return (
                "write_file".into(),
                json!({ "Path": file, "Content": text }),
            );
        }
        if has("run_terminal_command") {
            return (
                "write".into(),
                json!({ "file_path": file, "content": text }),
            );
        }
        if has("Write") {
            return (
                "Write".into(),
                json!({ "file_path": file, "content": text }),
            );
        }
        if has("write") {
            return ("write".into(), json!({ "filePath": file, "content": text }));
        }
    }
    if let Some(name) = step["use"][0].as_str() {
        let mut input = step["use"][1].clone();
        let all = Value::from(messages(body)).to_string();
        for value in input
            .as_object_mut()
            .into_iter()
            .flat_map(|o| o.values_mut())
        {
            if let Some(before) = value.as_str().and_then(|v| v.strip_prefix("$AFTER ")) {
                let (_, after) = all.rsplit_once(before).unwrap();
                let end = after.find(|c: char| !(c.is_alphanumeric() || "-_/".contains(c)));
                *value = json!(&after[..end.unwrap_or(after.len())]);
            }
        }
        return (name.into(), input);
    }
    if let Some(address) = step["fetch"].as_str()
        && has("webfetch")
    {
        return (
            "webfetch".into(),
            json!({ "url": address, "format": "text" }),
        );
    }
    panic!("nothing among {offered:?} can do {step}");
}

/// A new name for each call, as real models give.
fn call_name(body: &Value) -> String {
    format!("call_{}", messages(body).len())
}

fn begin(out: &mut TcpStream) -> Result<()> {
    out.write_all(
        b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n",
    )
}

/// OpenAI's Responses format, which Codex uses.
fn responses(out: &mut TcpStream, body: &Value) -> Result<()> {
    fn send(out: &mut TcpStream, value: &Value) -> Result<()> {
        let kind = value["type"].as_str().unwrap();
        write!(out, "event: {kind}\ndata: {value}\n\n")?;
        out.flush()
    }
    let step = step(body);
    if step == "limit" {
        return usage_limit(out);
    }
    begin(out)?;
    let id = json!({ "id": "resp_scripted" });
    send(out, &json!({ "type": "response.created", "response": id }))?;
    let item = if let Some((parts, gap)) = spoken(&step) {
        let empty =
            json!({ "type": "message", "role": "assistant", "id": "msg_scripted", "content": [] });
        send(
            out,
            &json!({ "type": "response.output_item.added", "output_index": 0, "item": empty }),
        )?;
        for part in &parts {
            let delta = json!({
                "type": "response.output_text.delta", "item_id": "msg_scripted",
                "output_index": 0, "content_index": 0, "delta": part,
            });
            send(out, &delta)?;
            thread::sleep(gap);
        }
        let whole = json!({ "type": "output_text", "text": parts.concat(), "annotations": [] });
        json!({ "type": "message", "role": "assistant", "id": "msg_scripted", "content": [whole] })
    } else {
        let (name, input) = tool(body, &step);
        let call = call_name(body);
        let mut item = json!({
            "type": "function_call", "id": "fc_scripted", "call_id": call,
            "name": name, "arguments": input.to_string(),
        });
        // Codex files the tools of a server under a name of their own.
        if let Some(namespace) = step["use"][2].as_str() {
            item["namespace"] = json!(namespace);
        }
        item
    };
    send(
        out,
        &json!({ "type": "response.output_item.done", "output_index": 0, "item": item }),
    )?;
    let usage = json!({
        "input_tokens": 1, "input_tokens_details": null, "output_tokens": 1,
        "output_tokens_details": null, "total_tokens": 2,
    });
    let done = json!({ "id": "resp_scripted", "usage": usage });
    send(
        out,
        &json!({ "type": "response.completed", "response": done }),
    )
}

/// The older chat format, which OpenCode uses for addresses of one's own.
fn chat(out: &mut TcpStream, body: &Value) -> Result<()> {
    fn send(out: &mut TcpStream, delta: &Value, finish: Option<&str>) -> Result<()> {
        let choice = json!({ "index": 0, "delta": delta, "finish_reason": finish });
        let chunk = json!({
            "id": "scripted", "object": "chat.completion.chunk", "created": 0,
            "model": NAME, "choices": [choice],
        });
        write!(out, "data: {chunk}\n\n")?;
        out.flush()
    }
    let step = step(body);
    if step == "limit" {
        return usage_limit(out);
    }
    begin(out)?;
    if let Some((parts, gap)) = spoken(&step) {
        for part in parts {
            send(out, &json!({ "role": "assistant", "content": part }), None)?;
            thread::sleep(gap);
        }
        send(out, &json!({}), Some("stop"))?;
    } else {
        let (name, input) = tool(body, &step);
        let call = json!({
            "index": 0, "id": call_name(body), "type": "function",
            "function": { "name": name, "arguments": input.to_string() },
        });
        send(
            out,
            &json!({ "role": "assistant", "tool_calls": [call] }),
            None,
        )?;
        send(out, &json!({}), Some("tool_calls"))?;
    }
    out.write_all(b"data: [DONE]\n\n")
}

/// Google's format, which Antigravity uses.
fn google(out: &mut TcpStream, body: &Value) -> Result<()> {
    fn send(out: &mut TcpStream, part: &Value, last: bool) -> Result<()> {
        let mut answer = json!({ "index": 0, "content": { "role": "model", "parts": [part] } });
        if last {
            answer["finishReason"] = json!("STOP");
        }
        let usage =
            json!({ "promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2 });
        let chunk = json!({ "candidates": [answer], "usageMetadata": usage, "modelVersion": NAME });
        write!(out, "data: {chunk}\n\n")?;
        out.flush()
    }
    let step = step(body);
    if step == "limit" {
        let error = json!({ "error": {
            "code": 429, "status": "RESOURCE_EXHAUSTED",
            "message": "You exceeded your current quota.",
        }});
        return json_reply(out, "429 Too Many Requests", &error);
    }
    begin(out)?;
    if let Some((parts, gap)) = spoken(&step) {
        for part in parts {
            send(out, &json!({ "text": part }), false)?;
            thread::sleep(gap);
        }
        send(out, &json!({ "text": "" }), true)
    } else {
        let (name, args) = tool(body, &step);
        send(
            out,
            &json!({ "functionCall": { "name": name, "args": args } }),
            true,
        )
    }
}

/// Anthropic's format, which Claude Code uses.
fn anthropic(out: &mut TcpStream, body: &Value, tokens: &AtomicU64) -> Result<()> {
    fn send(out: &mut TcpStream, value: &Value) -> Result<()> {
        let kind = value["type"].as_str().unwrap();
        write!(out, "event: {kind}\ndata: {value}\n\n")?;
        out.flush()
    }
    let last = messages(body).last().map(text_of).unwrap_or_default();
    let step = if last.contains("create a detailed summary") {
        tokens.store(1, Ordering::SeqCst);
        // One that is too short does not count.
        let said = "The user asked for some words and got them. ".repeat(20);
        json!({ "say": format!("<summary>\n{said}\n</summary>") })
    } else {
        step(body)
    };
    if step == "limit" {
        // The header is how the real one says that trying again is no use.
        let error = json!({ "type": "error", "error": {
            "type": "rate_limit_error", "message": "The usage limit has been reached",
        }})
        .to_string();
        return write!(
            out,
            "HTTP/1.1 429 Too Many Requests\r\ncontent-type: application/json\r\nx-should-retry: false\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{error}",
            error.len()
        );
    }
    let call = call_name(body);
    let (begun, parts, gap, why) = if let Some((parts, gap)) = spoken(&step) {
        let text = |t: String| json!({ "type": "text_delta", "text": t });
        let parts = parts.into_iter().map(text).collect();
        (
            json!({ "type": "text", "text": "" }),
            parts,
            gap,
            "end_turn",
        )
    } else {
        let (name, input) = tool(body, &step);
        let begun = json!({ "type": "tool_use", "id": call, "name": name, "input": {} });
        let part = json!({ "type": "input_json_delta", "partial_json": input.to_string() });
        (begun, vec![part], Duration::ZERO, "tool_use")
    };
    // The adapter only shortens a conversation that the AI's address keeps for an hour.
    let tokens = tokens.load(Ordering::SeqCst);
    let kept = json!({ "ephemeral_1h_input_tokens": tokens, "ephemeral_5m_input_tokens": 0 });
    let usage = json!({
        "input_tokens": 1, "output_tokens": 1,
        "cache_creation_input_tokens": tokens, "cache_creation": kept,
    });
    let mut message = json!({
        "id": format!("msg_{call}"), "type": "message", "role": "assistant", "model": body["model"],
        "content": [], "stop_reason": null, "stop_sequence": null, "usage": usage,
    });
    if body["stream"] != true {
        let text = parts.iter().filter_map(|p| p["text"].as_str());
        message["content"] = json!([{ "type": "text", "text": text.collect::<String>() }]);
        message["stop_reason"] = json!("end_turn");
        return json_reply(out, "200 OK", &message);
    }
    begin(out)?;
    send(out, &json!({ "type": "message_start", "message": message }))?;
    send(
        out,
        &json!({ "type": "content_block_start", "index": 0, "content_block": begun }),
    )?;
    for part in parts {
        send(
            out,
            &json!({ "type": "content_block_delta", "index": 0, "delta": part }),
        )?;
        thread::sleep(gap);
    }
    send(out, &json!({ "type": "content_block_stop", "index": 0 }))?;
    let end = json!({ "stop_reason": why, "stop_sequence": null });
    send(
        out,
        &json!({ "type": "message_delta", "delta": end, "usage": { "output_tokens": 1 } }),
    )?;
    send(out, &json!({ "type": "message_stop" }))
}
