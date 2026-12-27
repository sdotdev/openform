//! A stand-in for a model, on this computer only. It is not an AI.
//!
//! The real Codex and OpenCode programs can be pointed at any model address, so this
//! lets us exercise them without an account. It answers a few fixed prompts with a
//! fixed script. Nothing it says counts as a real reply.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

pub const NAME: &str = "scripted-model";

/// Starts the server on a free port and returns its address.
pub fn start() -> std::io::Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let address = format!("http://{}/v1", listener.local_addr()?);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            // An error here means the program hung up, which is what stopping looks like.
            std::thread::spawn(move || serve(stream));
        }
    });
    Ok(address)
}

enum Reply {
    Text(Vec<String>, Duration),
    Run(String),
    UsageLimit,
}

fn serve(stream: TcpStream) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut first = String::new();
    reader.read_line(&mut first)?;
    let (mut length, mut line) = (0, String::new());
    loop {
        line.clear();
        reader.read_line(&mut line)?;
        let lower = line.trim().to_lowercase();
        if lower.is_empty() {
            break;
        }
        if let Some(n) = lower.strip_prefix("content-length:") {
            length = n.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let body: Value = serde_json::from_slice(&body).unwrap_or_default();
    if let Ok(dir) = std::env::var("OPENFORM_TRIAL_DUMP") {
        let name = format!("{dir}/{}.json", std::time::UNIX_EPOCH.elapsed().unwrap().as_nanos());
        std::fs::write(name, format!("{first}{body:#}"))?;
    }
    let mut out = stream;
    if first.contains("/responses") {
        responses(&mut out, &body)
    } else if first.contains("/chat/completions") {
        chat(&mut out, &body)
    } else {
        write!(out, "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
    }
}

/// Every text in the conversation, oldest first, as (role, text).
fn texts(body: &Value) -> Vec<(String, String)> {
    let list = body["input"].as_array().or(body["messages"].as_array()).cloned().unwrap_or_default();
    let mut out = vec![];
    for m in list {
        let kind = m["type"].as_str().unwrap_or("message");
        let role = if kind.ends_with("_output") { "tool" } else { m["role"].as_str().unwrap_or("") };
        let text = match m.get("content").or(m.get("output")) {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Array(a)) => {
                a.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n")
            }
            _ => String::new(),
        };
        out.push((role.to_string(), text));
    }
    out
}

fn words(text: &str) -> Vec<String> {
    text.split_inclusive(' ').map(String::from).collect()
}

fn decide(body: &Value) -> Reply {
    let all = texts(body);
    let quick = Duration::from_millis(5);
    if all.last().is_some_and(|(role, _)| role == "tool") {
        return Reply::Text(words("The tool has answered, so I am done."), quick);
    }
    let user: Vec<&str> = all.iter().filter(|(r, _)| r == "user").map(|(_, t)| t.as_str()).collect();
    let last = user.last().copied().unwrap_or("");
    if let Some((_, command)) = last.split_once("Run exactly this command: ") {
        return Reply::Run(command.lines().next().unwrap_or("").to_string());
    }
    if last.contains("Count from 1") {
        return Reply::Text((1..=600).map(|n| format!("{n}\n")).collect(), Duration::from_millis(50));
    }
    if last.contains("What word") {
        // Only a program that really kept the conversation will have sent this again.
        let found = user.iter().find_map(|t| t.split_once("Remember this word: ")).map(|(_, w)| w);
        let word = found.and_then(|w| w.split('.').next()).unwrap_or("I was not given a word");
        return Reply::Text(words(word), quick);
    }
    if last.contains("usage limit") {
        return Reply::UsageLimit;
    }
    if let Some((_, say)) = last.split_once("Reply with exactly this and nothing else: ") {
        return Reply::Text(words(say.lines().next().unwrap_or("")), quick);
    }
    Reply::Text(words("ok"), quick)
}

fn usage_limit(out: &mut TcpStream) -> std::io::Result<()> {
    let body = json!({ "error": {
        "type": "usage_limit_reached", "code": "usage_limit_reached", "plan_type": "plus",
        "message": "The usage limit has been reached", "resets_in_seconds": 3600,
    }})
    .to_string();
    write!(
        out,
        "HTTP/1.1 429 Too Many Requests\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    )
}

fn begin(out: &mut TcpStream) -> std::io::Result<()> {
    write!(out, "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n")
}

/// The command tool goes by different names, so use whichever one the program offered.
fn command_tool(body: &Value) -> (String, &'static str) {
    let names = body["tools"].as_array().cloned().unwrap_or_default();
    let names: Vec<_> =
        names.iter().filter_map(|t| t["name"].as_str().or(t["function"]["name"].as_str())).collect();
    for (name, argument) in [("exec_command", "cmd"), ("shell_command", "command"), ("bash", "command")] {
        if names.contains(&name) {
            return (name.into(), argument);
        }
    }
    ("missing_command_tool".into(), "command")
}

/// OpenAI's Responses format, which Codex uses.
fn responses(out: &mut TcpStream, body: &Value) -> std::io::Result<()> {
    let send = |out: &mut TcpStream, v: Value| {
        write!(out, "event: {}\ndata: {v}\n\n", v["type"].as_str().unwrap()).and_then(|_| out.flush())
    };
    let item = match decide(body) {
        Reply::UsageLimit => return usage_limit(out),
        Reply::Text(parts, gap) => {
            begin(out)?;
            send(out, json!({ "type": "response.created", "response": { "id": "resp_scripted" } }))?;
            let shell =
                json!({ "type": "message", "role": "assistant", "id": "msg_scripted", "content": [] });
            send(out, json!({ "type": "response.output_item.added", "output_index": 0, "item": shell }))?;
            for p in &parts {
                send(
                    out,
                    json!({
                        "type": "response.output_text.delta", "item_id": "msg_scripted",
                        "output_index": 0, "content_index": 0, "delta": p,
                    }),
                )?;
                std::thread::sleep(gap);
            }
            json!({ "type": "message", "role": "assistant", "id": "msg_scripted",
                    "content": [{ "type": "output_text", "text": parts.concat(), "annotations": [] }] })
        }
        Reply::Run(command) => {
            begin(out)?;
            send(out, json!({ "type": "response.created", "response": { "id": "resp_scripted" } }))?;
            let (name, argument) = command_tool(body);
            json!({ "type": "function_call", "id": "fc_scripted", "call_id": "call_scripted", "name": name,
                    "arguments": json!({ argument: command }).to_string() })
        }
    };
    send(out, json!({ "type": "response.output_item.done", "output_index": 0, "item": item }))?;
    let usage = json!({ "input_tokens": 1, "input_tokens_details": null, "output_tokens": 1,
                        "output_tokens_details": null, "total_tokens": 2 });
    send(out, json!({ "type": "response.completed", "response": { "id": "resp_scripted", "usage": usage } }))
}

/// The older chat format, which OpenCode uses for custom addresses.
fn chat(out: &mut TcpStream, body: &Value) -> std::io::Result<()> {
    let send = |out: &mut TcpStream, delta: Value, finish: Value| {
        let v = json!({ "id": "scripted", "object": "chat.completion.chunk", "created": 0, "model": NAME,
                        "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] });
        write!(out, "data: {v}\n\n").and_then(|_| out.flush())
    };
    match decide(body) {
        Reply::UsageLimit => return usage_limit(out),
        Reply::Text(parts, gap) => {
            begin(out)?;
            for p in parts {
                send(out, json!({ "role": "assistant", "content": p }), Value::Null)?;
                std::thread::sleep(gap);
            }
            send(out, json!({}), json!("stop"))?;
        }
        Reply::Run(command) => {
            begin(out)?;
            let (name, argument) = command_tool(body);
            let arguments = json!({ argument: command, "description": "Runs the requested command" });
            let call = json!({ "index": 0, "id": "call_scripted", "type": "function",
                               "function": { "name": name, "arguments": arguments.to_string() } });
            send(out, json!({ "role": "assistant", "tool_calls": [call] }), Value::Null)?;
            send(out, json!({}), json!("tool_calls"))?;
        }
    }
    write!(out, "data: [DONE]\n\n")
}
