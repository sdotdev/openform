//! The fake agent as a program. It speaks on stdin and stdout as Codex's
//! app-server (`openform-fake-agent app-server`) or as an ACP agent
//! (`openform-fake-agent acp`), and plays a script for each prompt.

// A tool for tests, never part of the app, so it does not ask the gate.
#![allow(clippy::disallowed_methods)]

mod acp;
mod codex;
mod host;
mod skills;
mod turn;

use std::io::{self, BufRead as _, Write as _};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::channel;
use std::time::Duration;

use openform_fake_agent::script::{self, Protocol, Script};
use serde_json::{Value, json};

use crate::host::{Account, Host, Signal, lock};
use crate::turn::Prompt;

const USAGE: &str = "usage: openform-fake-agent <acp | app-server> [--script NAME] \
[--script-file PATH] [--account signed-in | signed-out | not-needed] [--state DIR] [--log FILE] \
[--start hang | exit | garbage]";

fn main() {
    let mut args = std::env::args_os().skip(1);
    let mode = args.next().unwrap_or_default();
    let protocol = match mode.to_str() {
        Some("acp") => Protocol::Acp,
        Some("app-server") => Protocol::Codex,
        Some("login") => return login(),
        Some("__linger") => return linger(args),
        Some("--version") => {
            let mine = concat!("openform-fake-agent ", env!("CARGO_PKG_VERSION"));
            let told = beside("version").and_then(|file| std::fs::read_to_string(file).ok());
            // The names only, because a value can be a key.
            if let (Some(file), Ok(folder)) = (beside("asked"), std::env::current_dir()) {
                let names =
                    std::env::vars_os().map(|(name, _)| name.to_string_lossy().into_owned());
                let names: Vec<_> = names.collect();
                let _ = std::fs::write(file, format!("{}\n{}", folder.display(), names.join("\n")));
            }
            let _ = writeln!(io::stdout(), "{}", told.as_deref().unwrap_or(mine));
            return;
        }
        // In the place of Node, which is given the script of Claude's adapter.
        Some(script) if script.ends_with("index.js") => Protocol::Acp,
        _ => return fail(USAGE),
    };
    let host = match settings(protocol, args) {
        Ok((host, start)) => {
            match start.as_deref() {
                Some("hang") => loop {
                    std::thread::sleep(Duration::from_secs(3600));
                },
                Some("exit") => return fail("told to fail at the start"),
                Some("garbage") => host.write("Welcome to the fake agent!\n"),
                _ => {}
            }
            Arc::new(host)
        }
        Err(why) => return fail(&why),
    };
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        host.note(&line);
        receive(&host, protocol, &line);
    }
    host.close(0);
}

fn fail(why: &str) {
    let _ = writeln!(io::stderr(), "{why}");
    std::process::exit(2);
}

/// The stand-in for a tool's command: waits, then leaves its mark.
fn linger(mut args: impl Iterator<Item = std::ffi::OsString>) {
    let file = args.next().map(PathBuf::from);
    let after = args.next().and_then(|a| a.to_str()?.parse().ok());
    if let (Some(file), Some(after)) = (file, after) {
        std::thread::sleep(Duration::from_millis(after));
        if turn::write_new(&file, "the command was still running\n").is_err() {
            fail("could not write");
        }
    }
}

/// Beside the program, under its own name: "plan", "key" or "signed-out". Before a
/// sign-in it can also be "fails" or "waits", and "hangs" for a program that never
/// answers.
fn account_file() -> Option<PathBuf> {
    beside("account")
}

/// Beside the program, under its own name.
fn beside(ending: &str) -> Option<PathBuf> {
    let mut name = std::env::args_os().next()?;
    name.push(".");
    name.push(ending);
    Some(name.into())
}

/// The sign-in of the real one opens a browser. This one takes what the file says.
fn login() {
    let Some(file) = account_file() else {
        return fail("no name");
    };
    match std::fs::read_to_string(&file).unwrap_or_default().trim() {
        "fails" => fail("https://example.com/secret-link"),
        "waits" => std::thread::sleep(std::time::Duration::from_secs(600)),
        _ => {
            if std::fs::write(file, "plan").is_err() {
                fail("could not write");
            }
        }
    }
}

/// Unknown options are passed over, because openform may add the real
/// program's own.
fn settings(
    protocol: Protocol,
    mut args: impl Iterator<Item = std::ffi::OsString>,
) -> Result<(Host, Option<String>), String> {
    let said = account_file().and_then(|file| std::fs::read_to_string(file).ok());
    let mut account = match said.as_deref().map(str::trim) {
        Some("plan") => Account::Plan,
        Some("key") => Account::SignedIn,
        Some("hangs") => loop {
            std::thread::sleep(Duration::from_secs(600));
        },
        Some(_) => Account::SignedOut,
        None => Account::NotNeeded,
    };
    let mut state = std::env::temp_dir().join("openform-fake-agent");
    let mut chosen: Option<Script> = None;
    let mut log = None;
    let mut start = None;
    while let Some(arg) = args.next() {
        let Some(name) = arg.to_str() else { continue };
        let mut value = || args.next().ok_or(format!("{name} needs a value"));
        match name {
            "--script" => {
                let wanted = value()?.to_string_lossy().into_owned();
                let found = script::named(&wanted).ok_or(format!("no script called {wanted}"))?;
                chosen = Some(found.map_err(|e| e.to_string())?);
            }
            "--script-file" => {
                let path = PathBuf::from(value()?);
                let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
                let stem = path.file_stem().unwrap_or_default().to_string_lossy();
                chosen = Some(script::parse(&stem, &text).map_err(|e| e.to_string())?);
            }
            "--account" => {
                account = match value()?.to_str() {
                    Some("signed-in") => Account::SignedIn,
                    Some("signed-out") => Account::SignedOut,
                    Some("not-needed") => Account::NotNeeded,
                    _ => return Err(USAGE.into()),
                };
            }
            "--state" => state = PathBuf::from(value()?),
            "--log" => {
                let path = PathBuf::from(value()?);
                let file = std::fs::File::options()
                    .create(true)
                    .append(true)
                    .open(&path)
                    .map_err(|e| format!("{}: {e}", path.display()))?;
                log = Some(file);
            }
            "--start" => start = Some(value()?.to_string_lossy().into_owned()),
            _ => {}
        }
    }
    let default_script = match chosen {
        Some(script) => script,
        None => script::named(script::DEFAULT)
            .ok_or("the default script is missing")?
            .map_err(|e| e.to_string())?,
    };
    if !default_script.plays_on(protocol) {
        return Err(format!("{} is for the other protocol", default_script.name));
    }
    Ok((Host::new(account, state, default_script, log), start))
}

fn receive(host: &Arc<Host>, protocol: Protocol, line: &str) {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        host.complain(&format!("not JSON: {line}"));
        return error_reply(host, &Value::Null, -32700, "parse error");
    };
    if protocol == Protocol::Acp && message["jsonrpc"] != "2.0" {
        host.complain("a message without \"jsonrpc\": \"2.0\"");
        return error_reply(host, &message["id"], -32600, "invalid request");
    }
    let id = message.get("id");
    let params = &message["params"];
    match (message["method"].as_str(), id) {
        (Some(method), Some(id)) => match protocol {
            Protocol::Acp => acp::request(host, id, method, params),
            Protocol::Codex => codex::request(host, id, method, params),
        },
        (Some(method), None) if protocol == Protocol::Acp => {
            acp::notification(host, method, params);
        }
        // Codex's only notification is `initialized`, which needs nothing.
        (Some(_), None) => {}
        (None, _) => {
            let session = id
                .and_then(Value::as_u64)
                .and_then(|id| lock(&host.asked).remove(&id));
            let turns = lock(&host.turns);
            match session.and_then(|s| turns.get(&s).cloned()) {
                // The turn may have just ended, and then nobody waits for it.
                Some(turn) => drop(turn.send(Signal::Answer(message))),
                None => host.complain(&format!("a reply to no open question: {line}")),
            }
        }
    }
}

fn error_reply(host: &Host, id: &Value, code: i32, message: &str) {
    host.send(
        &json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    );
}

/// The script a prompt asks for, or the one the program was started with.
fn prompt_script(host: &Host, protocol: Protocol, prompt: &str) -> Result<Script, String> {
    let script = match script::asked_for(prompt) {
        Some(name) => script::named(name)
            .ok_or(format!("no script called {name}"))?
            .map_err(|e| e.to_string())?,
        None => host.default_script.clone(),
    };
    if script.plays_on(protocol) {
        Ok(script)
    } else {
        Err(format!("{} is for the other protocol", script.name))
    }
}

/// Starts playing, unless the session is busy. `accept` sends the reply that
/// must come before anything the turn says.
fn start_turn(host: &Arc<Host>, mut prompt: Prompt, text: &str, accept: impl FnOnce()) -> bool {
    let (sender, inbox) = channel();
    {
        let mut turns = lock(&host.turns);
        if turns.contains_key(&prompt.session) {
            return false;
        }
        turns.insert(prompt.session.clone(), sender);
    }
    if prompt.state.first_prompt.is_none() {
        let mut kept = prompt.state.clone();
        kept.first_prompt = Some(text.into());
        host.save(&prompt.session, kept);
        // This turn has no earlier prompt to recall.
        prompt.state.first_prompt = Some(text.into());
    }
    accept();
    let host = host.clone();
    std::thread::spawn(move || turn::play(host, prompt, inbox));
    true
}
