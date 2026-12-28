//! The little of MCP that a server with a few tools needs: JSON-RPC, one message
//! on each line.

use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, Read as _, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

use crate::answers;

/// A call to these tools is a few hundred letters.
const LONGEST: u64 = 1024 * 1024;

/// The protocol's versions that have tools in the form used here.
const VERSIONS: [&str; 3] = ["2025-11-25", "2025-06-18", "2025-03-26"];

/// Serves on this process's input and output until the program that started it
/// closes them. `args` are those after [`crate::FLAG`].
pub fn run(mut args: impl Iterator<Item = OsString>) -> ExitCode {
    let root = args.next().and_then(|folder| decoded(&folder));
    let called = match args.next() {
        None => Some(None),
        Some(flag) if flag == crate::CALLED => args.next().and_then(|f| decoded(&f)).map(Some),
        Some(_) => None,
    };
    let (Some(root), Some(called), None) = (root, called, args.next()) else {
        return ExitCode::from(2);
    };
    let asks = std::env::var_os(crate::ASKS)
        .zip(std::env::var(crate::ASKS_KEY).ok())
        .map(|(folder, key)| (PathBuf::from(folder), key));
    let (input, output) = (io::stdin().lock(), io::stdout().lock());
    match serve(&root, asks.as_ref(), called.as_deref(), input, output) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

pub fn serve(
    root: &Path,
    asks: Option<&(PathBuf, String)>,
    called: Option<&Path>,
    mut input: impl BufRead,
    mut output: impl Write,
) -> io::Result<()> {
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
            Ok(message) => answer(root, asks, called, &message),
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
fn answer(
    root: &Path,
    asks: Option<&(PathBuf, String)>,
    called: Option<&Path>,
    message: &Value,
) -> Option<Value> {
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
        "tools/list" => json!({ "tools": answers::list() }),
        "tools/call" => {
            let Some(name) = params["name"].as_str() else {
                return Some(failed(id, -32602, "The call names no tool."));
            };
            let answered = answers::call(root, asks, name, &params["arguments"]);
            // Just before the answer goes, so that openform sees both close together.
            let noted = called.map_or(Ok(()), |called| note(called, name));
            let (text, pictures, is_error) = match noted.and(answered) {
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

/// Adds the time and the tool's name to the file that openform made. Without that it would
/// take the call for something that had to ask, so then there is no answer either.
fn note(called: &Path, name: &str) -> Result<(), String> {
    if !answers::TOOLS.iter().any(|(tool, _)| *tool == name) {
        return Ok(());
    }
    let write = || {
        if !fs::symlink_metadata(called)?.is_file() {
            return Err(io::Error::other("it is not a file"));
        }
        // At once, because the program can start this server more than once.
        let mut file = OpenOptions::new().append(true).open(called)?;
        let since = SystemTime::now().duration_since(UNIX_EPOCH);
        let now = since.map_or(0, |since| since.as_millis());
        file.write_all(format!("{now} {name}\n").as_bytes())
    };
    write().map_err(|why| {
        format!("openform cannot note this call: {why}. Tell the user, and work with the project's files.")
    })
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
