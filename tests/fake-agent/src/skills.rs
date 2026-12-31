//! Asks openform's tool server for its skills, as a real program does: it starts
//! the server that openform named and speaks MCP with it.

use std::io::Write as _;
use std::process::{Command, Stdio};

use serde_json::{Value, json};

/// The names of the skills, and the text of the last one, which is the user's own
/// if there is one. In place of them, why there are none.
pub fn last(server: &[String]) -> String {
    read(server).unwrap_or_else(|why| format!("No skill: {why}"))
}

fn read(server: &[String]) -> Result<String, String> {
    let listed = &ask(server, "tools/list", &json!({}))?["tools"];
    let names: Vec<_> = listed
        .as_array()
        .into_iter()
        .flatten()
        .filter(|tool| tool["name"] == "skill")
        .filter_map(|tool| tool["inputSchema"]["properties"]["name"]["enum"].as_array())
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let last = names.last().ok_or("there is none")?;
    let call = json!({ "name": "skill", "arguments": { "name": last } });
    let answer = ask(server, "tools/call", &call)?;
    let text = answer["content"][0]["text"]
        .as_str()
        .ok_or("it has no text")?;
    Ok(format!("Skills: {}.\n\n{text}", names.join(", ")))
}

/// One question to a server that is started for it and ends with it.
fn ask(server: &[String], method: &str, params: &Value) -> Result<Value, String> {
    let (program, args) = server.split_first().ok_or("openform gave no tools")?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let hello = json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "fake", "version": "1" } });
    // Dropped at the end of the block, which tells the server that this is all.
    if let Some(mut input) = child.stdin.take() {
        for message in [
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": hello }),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": method, "params": params }),
        ] {
            writeln!(input, "{message}").map_err(|error| error.to_string())?;
        }
    }
    let done = child
        .wait_with_output()
        .map_err(|error| error.to_string())?;
    String::from_utf8_lossy(&done.stdout)
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|message| message["id"] == 2)
        .map(|message| message["result"].clone())
        .ok_or_else(|| "it did not answer".into())
}
