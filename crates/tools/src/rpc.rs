//! The little of MCP that a server with a few tools needs: JSON-RPC, one message
//! on each line.

use std::ffi::OsStr;
use std::io::{self, BufRead, Read as _, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use serde_json::{Value, json};

use crate::answers;

/// A call to these tools is a few hundred letters.
const LONGEST: u64 = 1024 * 1024;

/// The protocol's versions that have tools in the form used here.
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

/// Serves on this process's input and output until the program that started it
/// closes them.
///
/// `skills` is the file that says which of the user's own skills are on.
pub fn run(folder: &OsStr, skills: Option<&OsStr>) -> ExitCode {
    let Some(root) = decoded(folder) else {
        return ExitCode::from(2);
    };
    let asks = std::env::var_os(crate::ASKS)
        .zip(std::env::var(crate::ASKS_KEY).ok())
        .map(|(folder, key)| (PathBuf::from(folder), key));
    let skills = skills.and_then(decoded);
    let project = Project {
        root: &root,
        asks: asks.as_ref(),
        skills: skills.as_deref(),
    };
    match serve(project, io::stdin().lock(), io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

/// What the server may read.
#[derive(Clone, Copy)]
pub struct Project<'a> {
    pub root: &'a Path,
    /// Where openform's window is asked, and the key for it.
    pub asks: Option<&'a (PathBuf, String)>,
    /// See `openform_core::skills::in_use`.
    pub skills: Option<&'a Path>,
}

pub fn serve(project: Project, mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = (&mut input).take(LONGEST).read_until(b'\n', &mut line)?;
        if read == 0 {
            return Ok(());
        }
        // The rest of a line that is too long cannot be told apart from a new one.
        if read as u64 == LONGEST && !line.ends_with(b"\n") {
            return Err(io::Error::other("a message was too long"));
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let reply = match serde_json::from_slice::<Value>(&line) {
            Ok(message) => answer(project, &message),
            Err(_) => Some(failed(&Value::Null, -32700, "This is not JSON.")),
        };
        if let Some(reply) = reply {
            writeln!(output, "{reply}")?;
            output.flush()?;
        }
    }
}

fn failed(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Nothing for a notification, or for an answer to a question that was never asked.
fn answer(project: Project, message: &Value) -> Option<Value> {
    let id = message.get("id")?;
    let method = message["method"].as_str()?;
    let params = &message["params"];
    let result = match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = VERSIONS.into_iter().find(|v| *v == asked);
            json!({
                "protocolVersion": version.unwrap_or(VERSIONS[0]),
                "capabilities": { "tools": {} },
                "serverInfo": { "name": crate::SERVER, "version": env!("CARGO_PKG_VERSION") },
                "instructions": answers::instructions(),
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": answers::list(project) }),
        "tools/call" => {
            let Some(name) = params["name"].as_str() else {
                return Some(failed(id, -32602, "The call names no tool."));
            };
            let (text, pictures, is_error) =
                match answers::call(project, name, &params["arguments"]) {
                    Ok(said) => (said.text, said.pictures, said.failed),
                    Err(why) => (why, vec![], true),
                };
            let mut content = vec![json!({ "type": "text", "text": text })];
            content.extend(
                pictures
                    .iter()
                    .map(|png| json!({ "type": "image", "data": png, "mimeType": "image/png" })),
            );
            json!({ "content": content, "isError": is_error })
        }
        _ => {
            return Some(failed(
                id,
                -32601,
                "openform's tool server does not know this.",
            ));
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// The folder from the argument: two letters of a number for each byte.
pub fn decoded(folder: &OsStr) -> Option<PathBuf> {
    let text = folder.to_str()?.as_bytes();
    if text.is_empty() || text.len() % 2 != 0 || !text.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    let digit = |d: u8| char::from(d).to_digit(16);
    let bytes = text
        .chunks(2)
        .map(|two| u8::try_from(digit(two[0])? * 16 + digit(two[1])?).ok())
        .collect::<Option<Vec<u8>>>()?;
    String::from_utf8(bytes).ok().map(PathBuf::from)
}
