//! The manager, with a real gate and history, and a download from a server of
//! its own on this computer.
#![allow(clippy::disallowed_methods)]

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::time::{Duration, Instant};

use openform_contracts::command::{Answer, Command, CommandResult, ErrorCode, Request};
use openform_contracts::engine::{Engine, EngineState};
use openform_contracts::event::StreamId;
use openform_contracts::id::CommandId;
use openform_contracts::kinds::Body;
use openform_engines as store;
use sha2::{Digest, Sha256};

use super::Manager;
use crate::Core;

/// Sends the same file to whoever asks. With `stall`, only the first half of it.
fn serve(body: Vec<u8>, stall: bool) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let body = body.clone();
            std::thread::spawn(move || {
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                while lines.next().is_some_and(|l| !l.unwrap().is_empty()) {}
                let length = body.len();
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body[..if stall { length / 2 } else { length }]);
                if stall {
                    std::thread::sleep(Duration::from_secs(30));
                }
            });
        }
    });
    address
}

fn archive() -> Vec<u8> {
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::none());
    let mut archive = tar::Builder::new(gz);
    for (name, contents) in [("top/LICENSE", &b"MIT"[..]), ("top/program", &[7; 200_000])] {
        let mut header = tar::Header::new_gnu();
        header.set_size(contents.len() as u64);
        header.set_mode(0o755);
        header.set_cksum();
        archive.append_data(&mut header, name, contents).unwrap();
    }
    archive.into_inner().unwrap().finish().unwrap()
}

fn tool(stall: bool) -> store::Engine {
    let body = archive();
    store::Engine {
        id: "tool".into(),
        name: "Test tool".into(),
        version: "1.0".into(),
        licence: "MIT".into(),
        source: "this test".into(),
        parts: vec![store::Part {
            name: "tool".into(),
            version: "1.0".into(),
            bytes: body.len() as u64,
            sha256: Sha256::digest(&body)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
            url: format!("{}/tool.tar.gz", serve(body, stall)),
            format: store::Format::TarGz,
            keep: store::Keep::AllBut {
                into: "tool".into(),
                skip: vec![],
            },
        }],
        redirects: vec![],
        installed_bytes: 200_003,
        licence_files: vec!["tool/LICENSE".into()],
        added: vec![],
        most_bytes: 1_000_000,
    }
}

/// A core whose only engine is the test's own.
fn core(data: &tempfile::TempDir, stall: bool) -> Core {
    let mut core = Core::for_tests(data.path().to_owned());
    let engines = Arc::new(Manager::new(data.path().join("engines"), vec![tool(stall)]));
    core.agents.engines = Arc::clone(&engines);
    core.engines = engines;
    core
}

fn ask(core: &Core, command: Command) -> CommandResult {
    core.handle(Request {
        command_id: CommandId::new(),
        command,
    })
    .result
}

fn done(core: &Core, command: Command) {
    let result = ask(core, command);
    let done = CommandResult::Done {
        answer: Answer::Done,
    };
    assert_eq!(result, done);
}

fn shown(core: &Core) -> Engine {
    match ask(core, Command::ReadEngines) {
        CommandResult::Done {
            answer: Answer::Engines(mut engines),
        } => engines.list.remove(0),
        other => panic!("{other:?}"),
    }
}

fn until(core: &Core, what: impl Fn(&Engine) -> bool) -> Engine {
    let began = Instant::now();
    loop {
        let engine = shown(core);
        if what(&engine) {
            return engine;
        }
        assert!(began.elapsed() < Duration::from_secs(20), "{engine:?}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn install() -> Command {
    Command::InstallEngine {
        engine_id: "tool".into(),
    }
}

#[test]
fn the_press_of_download_is_recorded_and_installs() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, false);
    let before = shown(&core);
    assert_eq!(before.state, EngineState::Absent);
    assert_eq!(before.hosts, ["127.0.0.1"]);
    assert_eq!(before.programs.len(), 1);

    done(&core, install());
    let after = until(&core, |e| e.state == EngineState::Installed);
    assert_eq!(after.received_bytes, after.download_bytes);

    let history = core.histories.app().unwrap().read(0).unwrap();
    let kinds: Vec<_> = history.events.iter().filter_map(|e| e.known()).collect();
    let [Body::ApprovalRequested(asked), Body::ApprovalClosed(_)] = kinds.as_slice() else {
        panic!("{kinds:?}");
    };
    assert_eq!(asked.details.hosts.as_ref().map(Vec::len), Some(1));
    assert!(asked.title.contains("Test tool") && asked.title.contains("licence MIT"));
    assert_eq!(history.events[0].context.stream(), StreamId::App);

    done(
        &core,
        Command::RemoveEngine {
            engine_id: "tool".into(),
        },
    );
    assert_eq!(shown(&core).state, EngineState::Absent);
}

#[test]
fn a_download_can_be_stopped_and_everything_removed() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, true);
    done(&core, install());
    until(&core, |e| {
        e.state == EngineState::Downloading && e.received_bytes > 0
    });
    // A second press while it runs starts nothing.
    done(&core, install());

    done(
        &core,
        Command::CancelEngine {
            engine_id: "tool".into(),
        },
    );
    let stopped = shown(&core);
    assert_eq!(stopped.state, EngineState::Absent);
    assert!(stopped.received_bytes > 0, "kept for the next try");

    done(&core, install());
    let result = ask(&core, Command::RemoveEverything);
    let answer = Answer::Removed(None);
    assert_eq!(result, CommandResult::Done { answer });
    let gone = shown(&core);
    assert_eq!((gone.state, gone.received_bytes), (EngineState::Absent, 0));
}

#[test]
fn nothing_is_downloaded_that_could_not_be_recorded_or_is_not_known() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, false);
    let unknown = ask(
        &core,
        Command::InstallEngine {
            engine_id: "kicad".into(),
        },
    );
    assert!(
        matches!(unknown, CommandResult::Failed { error } if error.code == ErrorCode::NotFound)
    );

    core.gate().close();
    let refused = ask(&core, install());
    assert!(
        matches!(refused, CommandResult::Failed { error } if error.code == ErrorCode::NotAllowed)
    );
    assert_eq!(shown(&core).state, EngineState::Absent);
}

#[test]
fn closing_stops_a_download_and_none_starts_after_it() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, true);
    done(&core, install());
    until(&core, |e| e.received_bytes > 0);

    core.close();
    assert_eq!(shown(&core).state, EngineState::Absent);
    assert!(matches!(
        ask(&core, install()),
        CommandResult::Failed { error } if error.code == ErrorCode::NotAllowed
    ));
}

#[test]
fn what_is_wanted_is_asked_about_once_and_can_be_put_off() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, false);
    core.engines.want("nothing");
    core.engines.want("tool");
    assert_eq!(shown(&core).state, EngineState::Wanted);
    // "Not now".
    done(
        &core,
        Command::CancelEngine {
            engine_id: "tool".into(),
        },
    );
    assert_eq!(shown(&core).state, EngineState::Absent);

    core.engines.want("tool");
    done(&core, install());
    until(&core, |e| e.state == EngineState::Installed);
    core.engines.want("tool");
    assert_eq!(shown(&core).state, EngineState::Installed);
}

#[test]
fn older_versions_are_shown_with_their_size_and_removed_alone() {
    let data = tempfile::tempdir().unwrap();
    let core = core(&data, false);
    done(&core, install());
    until(&core, |e| e.state == EngineState::Installed);
    assert_eq!(shown(&core).leftover_bytes, 0);
    let older = data.path().join("engines/tool/0.9");
    let cut_off = data.path().join("engines/.work/tool-old");
    for folder in [&older, &cut_off] {
        std::fs::create_dir_all(folder).unwrap();
        std::fs::write(folder.join("file"), [0; 1000]).unwrap();
    }
    assert_eq!(shown(&core).leftover_bytes, 2000);

    done(
        &core,
        Command::RemoveLeftovers {
            engine_id: "tool".into(),
        },
    );
    let after = shown(&core);
    assert_eq!(after.state, EngineState::Installed);
    assert_eq!(after.leftover_bytes, 0);
    assert!(!older.exists() && !cut_off.exists());
}

/// The names in the list and in the messages about them are the same, and so are the
/// places of the files.
#[test]
fn agent_programs_find_their_engines() {
    if store::Platform::current().is_none() {
        return;
    }
    use openform_adapters::installed as agents;
    for (id, name) in [
        (agents::NODE, agents::NODE_NAME),
        (agents::CLAUDE_ADAPTER, agents::ADAPTER_NAME),
        (agents::RIPGREP, "File search (ripgrep)"),
        (agents::CODEX, "Codex"),
        (agents::OPENCODE, "OpenCode"),
    ] {
        let listed = super::catalog().into_iter().find(|e| e.id == id).unwrap();
        assert_eq!(listed.name, name);
    }
    // The adapter's script is where its package puts it.
    let adapter = &store::claude_adapter().parts[0];
    let store::Keep::AllBut { into, .. } = &adapter.keep else {
        panic!("only a part of the adapter is kept");
    };
    assert_eq!(agents::ADAPTER_SCRIPT, format!("{into}/dist/index.js"));

    let data = tempfile::tempdir().unwrap();
    let folder = super::folder(data.path());
    let none = super::for_agents(&folder);
    assert!(none.node.is_none() && none.claude_adapter.is_none() && none.ripgrep.is_none());
    assert!(none.codex.is_none() && none.opencode.is_none());
}
