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

/// What stands after [`crate::FLAG`].
#[derive(Debug, PartialEq, Eq)]
pub struct Arguments {
    pub root: PathBuf,
    pub called: Option<PathBuf>,
    pub skills: Option<PathBuf>,
}

/// The project's folder, and then each of [`crate::CALLED`] and [`crate::SKILLS_FILE`]
/// at most once, with its file. Nothing for anything else.
pub fn arguments(mut args: impl Iterator<Item = OsString>) -> Option<Arguments> {
    let root = decoded(&args.next()?)?;
    let (mut called, mut skills) = (None, None);
    while let Some(flag) = args.next() {
        let file = match flag.to_str()? {
            crate::CALLED => &mut called,
            crate::SKILLS_FILE => &mut skills,
            _ => return None,
        };
        if file.replace(decoded(&args.next()?)?).is_some() {
            return None;
        }
    }
    Some(Arguments {
        root,
        called,
        skills,
    })
}

/// Serves on this process's input and output until the program that started it
/// closes them. `args` are as [`arguments`] takes them.
pub fn run(args: impl Iterator<Item = OsString>) -> ExitCode {
    let Some(Arguments {
        root,
        called,
        skills,
    }) = arguments(args)
    else {
        return ExitCode::from(2);
    };
    let asks = std::env::var_os(crate::ASKS)
        .zip(std::env::var(crate::ASKS_KEY).ok())
        .map(|(folder, key)| (PathBuf::from(folder), key));
    let project = Project {
        root: &root,
        asks: asks.as_ref(),
        called: called.as_deref(),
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
    /// The file in which each tool's name is noted when it is called.
    pub called: Option<&'a Path>,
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
            let answered = answers::call(project, name, &params["arguments"]);
            // Just before the answer goes, so that openform sees both close together.
            let noted = project.called.map_or(Ok(()), |called| note(called, name));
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
