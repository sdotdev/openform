//! The whole life of an engine, against a server on this computer.
// The server these tests fetch from is their own, on this computer.
#![allow(clippy::disallowed_methods)]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use openform_contracts::event::Context;
use openform_contracts::kinds::Body;
use openform_engines::{
    Engine, Engines, Error, Format, Keep, Part, Progress, download_bytes, hosts,
};
use openform_gate::{Gate, History, Permit};
use sha2::{Digest, Sha256};

/// How the server treats the next request for a path.
#[derive(Clone, Copy, PartialEq)]
enum Fault {
    /// Sends half, then hangs up.
    HangUp,
    /// Sends half, then nothing.
    Silent,
    /// Answers a request to carry on with the whole file.
    ForgetsRange,
    /// Accepts, and never says anything.
    Mute,
}

#[derive(Default)]
struct State {
    files: HashMap<String, Vec<u8>>,
    faults: HashMap<String, Fault>,
    /// Paths that send whoever asks to another address.
    moved: HashMap<String, String>,
    /// The `Range` header of each request, or an empty string.
    asked: Vec<String>,
}

struct Server {
    address: String,
    state: Arc<Mutex<State>>,
}

impl Server {
    fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let state = Arc::new(Mutex::new(State::default()));
        let shared = Arc::clone(&state);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let shared = Arc::clone(&shared);
                std::thread::spawn(move || {
                    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                    let first = lines.next().unwrap().unwrap();
                    let path = first.split(' ').nth(1).unwrap().to_owned();
                    let mut range = String::new();
                    for line in lines {
                        let line = line.unwrap();
                        if line.is_empty() {
                            break;
                        }
                        if let Some((name, value)) = line.split_once(':')
                            && name.eq_ignore_ascii_case("range")
                        {
                            range = value.trim().to_owned();
                        }
                    }
                    let moved = shared.lock().unwrap().moved.get(&path).cloned();
                    if let Some(to) = moved {
                        let head = format!(
                            "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\n\r\n"
                        );
                        let _ = stream.write_all(head.as_bytes());
                        return;
                    }
                    let (body, fault) = {
                        let mut state = shared.lock().unwrap();
                        state.asked.push(range.clone());
                        (state.files[&path].clone(), state.faults.remove(&path))
                    };
                    let from: usize = range
                        .strip_prefix("bytes=")
                        .and_then(|r| r.strip_suffix('-'))
                        .and_then(|r| r.parse().ok())
                        .filter(|_| fault != Some(Fault::ForgetsRange))
                        .unwrap_or(0);
                    let status = if from > 0 {
                        format!(
                            "206 Partial Content\r\nContent-Range: bytes {from}-{}/{}",
                            body.len() - 1,
                            body.len()
                        )
                    } else {
                        "200 OK".to_owned()
                    };
                    let rest = &body[from..];
                    let head = format!(
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        rest.len()
                    );
                    let send = match fault {
                        Some(Fault::HangUp | Fault::Silent) => &rest[..rest.len() / 2],
                        _ => rest,
                    };
                    if fault == Some(Fault::Mute) {
                        std::thread::sleep(Duration::from_secs(30));
                    }
                    let _ = stream.write_all(head.as_bytes());
                    let _ = stream.write_all(send);
                    if fault == Some(Fault::Silent) {
                        std::thread::sleep(Duration::from_secs(30));
                    }
                });
            }
        });
        Self { address, state }
    }

    fn fault(&self, path: &str, fault: Fault) {
        self.state.lock().unwrap().faults.insert(path.into(), fault);
    }

    fn asked(&self) -> Vec<String> {
        self.state.lock().unwrap().asked.clone()
    }

    fn part(&self, path: &str, body: Vec<u8>, format: Format) -> Part {
        let part = Part {
            name: "tool".into(),
            version: "1.0".into(),
            url: format!("{}{path}", self.address),
            bytes: body.len() as u64,
            sha256: Sha256::digest(&body)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
            format,
            keep: Keep::AllBut {
                into: "tool".into(),
                skip: vec!["docs/".into()],
            },
        };
        self.state.lock().unwrap().files.insert(path.into(), body);
        part
    }
}

/// A tar.gz. Names are written as they are, however unsafe.
fn tar_gz(entries: &[(&str, tar::EntryType, &[u8])]) -> Vec<u8> {
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut archive = tar::Builder::new(gz);
    for (name, kind, contents) in entries {
        let mut header = tar::Header::new_gnu();
        header.as_old_mut().name[..name.len()].copy_from_slice(name.as_bytes());
        header.set_entry_type(*kind);
        header.set_size(contents.len() as u64);
        header.set_mode(0o755);
        header.set_cksum();
        archive.append(&header, *contents).unwrap();
    }
    archive.into_inner().unwrap().finish().unwrap()
}

fn files(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let entries: Vec<_> = entries
        .iter()
        .map(|(n, c)| (*n, tar::EntryType::Regular, *c))
        .collect();
    tar_gz(&entries)
}

/// Bytes that do not shrink, so that a download has a middle to break in.
fn noise(length: usize) -> Vec<u8> {
    let mut x = 7u64;
    (0..length)
        .map(|_| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (x >> 56) as u8
        })
        .collect()
}

fn engine(part: Part) -> Engine {
    Engine {
        id: "tool".into(),
        name: "Test tool".into(),
        version: "1.0".into(),
        licence: "MIT".into(),
        source: "this test".into(),
        parts: vec![part],
        redirects: Vec::new(),
        installed_bytes: 400_100,
        licence_files: vec!["tool/LICENSE".into()],
        added: vec![("bin/run".into(), "hello".into(), true)],
        most_bytes: 2_000_000,
    }
}

fn good(server: &Server) -> Engine {
    let body = files(&[
        ("top/LICENSE", b"MIT licence text"),
        ("top/program", &noise(400_000)),
        ("top/docs/manual", b"not needed"),
    ]);
    engine(server.part("/tool.tar.gz", body, Format::TarGz))
}

/// A history that keeps nothing.
struct Unwritten;

impl History for Unwritten {
    fn save(&self, _: &Context, _: Vec<Body>) -> Result<(), String> {
        Ok(())
    }
}

/// The yes that pressing the button gives.
fn pressed(engine: &Engine) -> Permit {
    Gate::new(Arc::new(Unwritten))
        .fetch_by_hand(&Context::default(), Engines::wanted(engine))
        .unwrap()
}

fn install(engines: &Engines, engine: &Engine) -> Result<openform_engines::Installed, Error> {
    engines.install(engine, &pressed(engine), &AtomicBool::new(false), |_| {})
}

#[test]
fn one_engine_goes_through_its_whole_life() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let size = engine.parts[0].bytes;
    assert_eq!(download_bytes(&engine), size);
    assert_eq!(engines.find(&engine), None);

    let mut seen: Vec<Progress> = Vec::new();
    let installed = engines
        .install(&engine, &pressed(&engine), &AtomicBool::new(false), |p| {
            seen.push(p)
        })
        .unwrap();
    assert_eq!(seen.last().unwrap().done, size);
    assert!(seen.windows(2).all(|w| w[0].done <= w[1].done));
    assert!(installed.folder.join("tool/program").is_file());
    assert!(installed.folder.join("bin/run").is_file());
    assert!(!installed.folder.join("tool/docs").exists());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(installed.folder.join("bin/run")).unwrap();
        assert_eq!(mode.permissions().mode() & 0o777, 0o755);
    }

    // Once fetched, nothing asks the network again, not even a second install.
    let requests = server.asked().len();
    assert_eq!(engines.find(&engine), Some(installed.clone()));
    assert_eq!(install(&engines, &engine).unwrap(), installed);
    assert_eq!(server.asked().len(), requests);
    assert_eq!(engines.list().unwrap(), vec![installed]);
    assert!(engines.usage("tool").unwrap() > 400_000);
    assert_eq!(engines.unfinished().unwrap(), 0);

    engines.remove(&engine).unwrap();
    assert_eq!(engines.find(&engine), None);
    assert_eq!(engines.usage("tool").unwrap(), 0);
    assert!(engines.list().unwrap().is_empty());
}

#[test]
fn a_yes_to_something_else_fetches_nothing() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let mut older = engine.clone();
    older.parts[0].version = "0.9".into();
    let consent = pressed(&older);
    let refused =
        Engines::new(root.path()).install(&engine, &consent, &AtomicBool::new(false), |_| {});
    assert!(matches!(refused, Err(Error::NotApproved(_))));
    assert!(server.asked().is_empty());
}

#[test]
fn a_changed_download_is_deleted_and_never_installed() {
    let server = Server::start();
    let engine = good(&server);
    {
        let mut state = server.state.lock().unwrap();
        let body = state.files.get_mut("/tool.tar.gz").unwrap();
        let middle = body.len() / 2;
        body[middle] ^= 1;
    }
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    assert!(matches!(install(&engines, &engine), Err(Error::Changed(_))));
    assert_eq!(engines.find(&engine), None);
    assert_eq!(engines.unfinished().unwrap(), 0);
}

#[test]
fn a_download_that_is_longer_than_pinned_is_refused() {
    let server = Server::start();
    let engine = good(&server);
    server
        .state
        .lock()
        .unwrap()
        .files
        .get_mut("/tool.tar.gz")
        .unwrap()
        .extend([0; 10]);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    assert!(matches!(install(&engines, &engine), Err(Error::Changed(_))));
    assert_eq!(engines.unfinished().unwrap(), 0);
}

#[test]
fn a_broken_connection_carries_on_where_it_stopped() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    server.fault("/tool.tar.gz", Fault::HangUp);
    assert!(matches!(install(&engines, &engine), Err(Error::Network(_))));
    assert_eq!(engines.find(&engine), None);
    let kept = engines.unfinished().unwrap();
    assert!(kept > 0 && kept < engine.parts[0].bytes);

    install(&engines, &engine).unwrap();
    assert_eq!(server.asked(), [String::new(), format!("bytes={kept}-")]);
}

#[test]
fn a_server_that_cannot_carry_on_sends_everything_again() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    server.fault("/tool.tar.gz", Fault::HangUp);
    install(&engines, &engine).unwrap_err();
    server.fault("/tool.tar.gz", Fault::ForgetsRange);
    install(&engines, &engine).unwrap();
}

#[test]
fn a_silent_server_is_given_up_on_and_cancel_works_while_waiting() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    server.fault("/tool.tar.gz", Fault::Silent);
    let engines = Engines::new(root.path()).with_silence_limit(Duration::from_secs(1));
    assert!(matches!(install(&engines, &engine), Err(Error::Network(_))));

    engines.remove(&engine).unwrap();
    server.fault("/tool.tar.gz", Fault::Silent);
    let engines = Engines::new(root.path());
    let cancel = AtomicBool::new(false);
    let consent = pressed(&engine);
    let started = std::time::Instant::now();
    let stopped = std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(Duration::from_millis(500));
            cancel.store(true, SeqCst);
        });
        engines.install(&engine, &consent, &cancel, |_| {})
    });
    assert!(matches!(stopped, Err(Error::Cancelled)));
    assert!(started.elapsed() < Duration::from_secs(10));
    assert!(engines.unfinished().unwrap() > 0, "kept for the next try");
}

#[test]
fn cancel_works_before_the_server_has_answered() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    server.fault("/tool.tar.gz", Fault::Mute);
    let cancel = AtomicBool::new(false);
    let permit = pressed(&engine);
    let started = std::time::Instant::now();
    let stopped = std::thread::scope(|scope| {
        scope.spawn(|| {
            std::thread::sleep(Duration::from_millis(500));
            cancel.store(true, SeqCst);
        });
        Engines::new(root.path()).install(&engine, &permit, &cancel, |_| {})
    });
    assert!(matches!(stopped, Err(Error::Cancelled)), "{stopped:?}");
    assert!(started.elapsed() < Duration::from_secs(10));
}

/// A request has a time limit, so that one nobody waits for cannot linger. A
/// file that was still coming is asked for again, from where it stopped.
#[test]
fn a_request_that_runs_out_of_time_is_made_again() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    server.fault("/tool.tar.gz", Fault::Silent);
    let engines = Engines::new(root.path()).with_request_limit(Duration::from_secs(1));
    install(&engines, &engine).unwrap();
    assert_eq!(server.asked().len(), 2);
    assert!(server.asked()[1].starts_with("bytes="));
}

#[test]
fn a_redirect_is_followed_only_to_a_host_the_question_named() {
    let server = Server::start();
    let elsewhere = Server::start();
    let mut engine = good(&server);
    let body = server.state.lock().unwrap().files["/tool.tar.gz"].clone();
    elsewhere.part("/moved.tar.gz", body, Format::TarGz);
    server.state.lock().unwrap().moved.insert(
        "/tool.tar.gz".into(),
        format!("{}/moved.tar.gz", elsewhere.address),
    );

    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let refused = install(&engines, &engine);
    assert!(matches!(refused, Err(Error::NotApproved(_))), "{refused:?}");
    assert!(elsewhere.asked().is_empty());

    engine.redirects = vec![elsewhere.address.clone()];
    assert_eq!(hosts(&engine).len(), 2);
    install(&engines, &engine).unwrap();
    assert_eq!(elsewhere.asked().len(), 1);
}

#[test]
fn removing_everything_also_takes_what_no_list_names() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    install(&engines, &engine).unwrap();
    let mut next = engine.clone();
    next.id = "other".into();
    server.fault("/tool.tar.gz", Fault::HangUp);
    install(&engines, &next).unwrap_err();
    assert_eq!(engines.received(&next), engines.unfinished().unwrap());
    assert!(engines.received(&next) > 0);

    engines.remove_all().unwrap();
    assert!(engines.list().unwrap().is_empty());
    assert_eq!(engines.unfinished().unwrap(), 0);
    assert_eq!(engines.usage("tool").unwrap(), 0);
}

#[test]
fn an_unsafe_or_oversized_archive_installs_nothing() {
    use tar::EntryType::{Link, Regular, Symlink};
    let licence = ("top/LICENSE", Regular, &b"text"[..]);
    let big = vec![0; 3_000_000];
    let cases: Vec<(&str, Vec<u8>)> = vec![
        (
            "parent",
            tar_gz(&[licence, ("top/../../escaped", Regular, b"x")]),
        ),
        (
            "absolute",
            tar_gz(&[licence, ("/tmp/escaped", Regular, b"x")]),
        ),
        (
            "backslash",
            tar_gz(&[licence, ("top/..\\..\\escaped", Regular, b"x")]),
        ),
        (
            "drive",
            tar_gz(&[licence, ("top/C:escaped", Regular, b"x")]),
        ),
        ("symlink", tar_gz(&[licence, ("top/out", Symlink, b"")])),
        ("hard link", tar_gz(&[licence, ("top/out", Link, b"")])),
        ("twice", tar_gz(&[licence, licence])),
        ("too big", tar_gz(&[licence, ("top/big", Regular, &big)])),
        (
            "too big, though skipped",
            tar_gz(&[
                ("top/docs/big", Regular, &big),
                ("top/docs/more", Regular, &big),
                licence,
            ]),
        ),
        ("not an archive", b"<html>sorry</html>".to_vec()),
    ];
    for (what, body) in cases {
        let server = Server::start();
        let engine = engine(server.part("/a.tar.gz", body, Format::TarGz));
        let outer = tempfile::tempdir().unwrap();
        let root = outer.path().join("engines");
        let engines = Engines::new(&root);
        let result = install(&engines, &engine);
        assert!(
            matches!(result, Err(Error::Unsafe(_))),
            "{what}: {result:?}"
        );
        assert_eq!(engines.find(&engine), None, "{what}");
        assert!(!root.join("tool").exists(), "{what}");
        assert!(!root.join(".work/tool-new").exists(), "{what}");
        assert!(!outer.path().join("escaped").exists(), "{what}");
    }
}

#[test]
fn a_zip_is_unpacked_with_the_same_care() {
    let zip = |names: &[&str]| {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for name in names {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"text").unwrap();
        }
        writer.finish().unwrap().into_inner()
    };
    let server = Server::start();
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let bad = engine(server.part(
        "/bad.zip",
        zip(&["top/LICENSE", "top/../../escaped"]),
        Format::Zip,
    ));
    assert!(matches!(install(&engines, &bad), Err(Error::Unsafe(_))));
    let fine = engine(server.part("/fine.zip", zip(&["top/LICENSE"]), Format::Zip));
    assert!(
        install(&engines, &fine)
            .unwrap()
            .folder
            .join("tool/LICENSE")
            .is_file()
    );
}

#[test]
fn an_engine_without_its_licence_text_is_refused() {
    let server = Server::start();
    for body in [
        files(&[("top/program", b"x")]),
        files(&[("top/LICENSE", b""), ("top/program", b"x")]),
    ] {
        let engine = engine(server.part("/a.tar.gz", body, Format::TarGz));
        let root = tempfile::tempdir().unwrap();
        let engines = Engines::new(root.path());
        assert!(matches!(
            install(&engines, &engine),
            Err(Error::NoLicence(_))
        ));
        assert_eq!(engines.find(&engine), None);
    }
}

#[test]
fn a_second_install_at_the_same_time_is_told_to_wait() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let consent = pressed(&engine);
    let mut checked = false;
    engines
        .install(&engine, &consent, &AtomicBool::new(false), |_| {
            if !checked {
                checked = true;
                assert!(matches!(install(&engines, &engine), Err(Error::Busy(_))));
                assert!(matches!(engines.remove(&engine), Err(Error::Busy(_))));
                // Also a first install, which has no folder yet.
                assert!(matches!(engines.remove_all(), Err(Error::Busy(_))));
            }
        })
        .unwrap();
    assert!(checked);
}

/// `/dev/full` answers every write as a full disk does.
#[cfg(target_os = "linux")]
#[test]
fn a_full_disk_is_said_plainly_and_installs_nothing() {
    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let work = root.path().join(".work");
    std::fs::create_dir_all(&work).unwrap();
    let partial = work.join(format!("{}.part", engine.parts[0].sha256));
    std::os::unix::fs::symlink("/dev/full", &partial).unwrap();
    assert!(matches!(install(&engines, &engine), Err(Error::DiskFull)));
    assert_eq!(engines.find(&engine), None);

    std::fs::remove_file(&partial).unwrap();
    install(&engines, &engine).unwrap();
}

/// The downloaded program runs on this computer and is the version listed.
#[allow(clippy::disallowed_methods)]
fn starts(program: &std::path::Path, says: &str) {
    let ran = std::process::Command::new(program)
        .arg("--version")
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&ran.stdout);
    assert!(ran.status.success() && said.contains(says), "{ran:?}");
}

/// The real download. Run with `--ignored`; it needs the internet.
#[test]
#[ignore = "downloads about 40 MB from nodejs.org and npmjs.org"]
fn the_real_node_engine_installs_and_is_removed() {
    let platform = openform_engines::Platform::current().unwrap();
    let engine = openform_engines::node(platform);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();
    let node = installed.folder.join(if cfg!(windows) {
        "bin/node.exe"
    } else {
        "bin/node"
    });
    assert!(node.is_file());
    assert!(installed.folder.join("pnpm/bin/pnpm.mjs").is_file());
    let _ = std::io::stdout().write_all(
        format!("installed size: {} bytes\n", engines.usage("node").unwrap()).as_bytes(),
    );
    starts(&node, &format!("v{}", engine.parts[0].version));
    engines.remove(&engine).unwrap();
    assert_eq!(engines.usage("node").unwrap(), 0);
}

#[test]
#[ignore = "downloads about 2 MB from github.com"]
fn the_real_ripgrep_installs_alone_in_its_folder() {
    let platform = openform_engines::Platform::current().unwrap();
    let engine = openform_engines::ripgrep(platform);
    let root = tempfile::tempdir().unwrap();
    let installed = install(&Engines::new(root.path()), &engine).unwrap();
    let bin: Vec<_> = std::fs::read_dir(installed.folder.join("bin"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(bin, [if cfg!(windows) { "rg.exe" } else { "rg" }]);
    starts(
        &installed.folder.join("bin").join(&bin[0]),
        &format!("ripgrep {}", engine.version),
    );
}

#[test]
#[ignore = "downloads about 60 MB from downloads.arduino.cc"]
fn the_real_uno_compiler_installs_and_starts() {
    let platform = openform_engines::Platform::current().unwrap();
    let engine = openform_engines::uno(platform);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();
    let compilers = installed.folder.join(openform_engines::UNO_COMPILER);
    let exe = std::env::consts::EXE_SUFFIX;
    // Without the chip it looks for another chip's files, which are not kept.
    #[allow(clippy::disallowed_methods)]
    let ran = std::process::Command::new(compilers.join(format!("avr-g++{exe}")))
        .args(["-mmcu=atmega328p", "--version"])
        .output()
        .unwrap();
    assert!(
        ran.status.success() && String::from_utf8_lossy(&ran.stdout).contains("7.3.0"),
        "{ran:?}"
    );
    assert!(
        installed
            .folder
            .join("libraries/Servo/src/Servo.h")
            .is_file()
    );
    let _ = std::io::stdout().write_all(
        format!(
            "installed size: {} bytes\n",
            engines.usage("arduino-uno").unwrap()
        )
        .as_bytes(),
    );
    engines.remove(&engine).unwrap();
}

#[test]
#[ignore = "downloads about 370 MB from dl.espressif.com"]
fn the_real_esp32_compiler_installs_and_starts() {
    let platform = openform_engines::Platform::current().unwrap();
    let engine = openform_engines::esp32(platform);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();
    let compilers = installed.folder.join(openform_engines::ESP32_COMPILER);
    let exe = std::env::consts::EXE_SUFFIX;
    starts(
        &compilers.join(format!("xtensa-esp32s3-elf-g++{exe}")),
        "14.4.0",
    );
    let esptool = format!("{}{exe}", openform_engines::ESP32_ESPTOOL);
    #[allow(clippy::disallowed_methods)]
    let ran = std::process::Command::new(installed.folder.join(esptool))
        .arg("version")
        .output()
        .unwrap();
    assert!(ran.status.success(), "{ran:?}");
    let _ = std::io::stdout().write_all(
        format!(
            "installed size: {} bytes\n",
            engines.usage("esp32-s3").unwrap()
        )
        .as_bytes(),
    );
    engines.remove(&engine).unwrap();
}

#[test]
#[ignore = "downloads about 250 MB from github.com"]
fn the_real_pico_compiler_installs_and_starts() {
    let platform = openform_engines::Platform::current().unwrap();
    let engine = openform_engines::pico(platform);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();
    let compilers = installed.folder.join(openform_engines::PICO_COMPILER);
    let exe = std::env::consts::EXE_SUFFIX;
    starts(&compilers.join(format!("arm-none-eabi-g++{exe}")), "16.1.0");
    let _ = std::io::stdout().write_all(
        format!("installed size: {} bytes\n", engines.usage("pico").unwrap()).as_bytes(),
    );
    engines.remove(&engine).unwrap();
}

/// `crates/adapters/tests/programs.rs` tries the adapter with Claude Code, in the
/// versions of this list.
#[test]
fn the_claude_adapter_is_the_one_that_is_tested() {
    let list = include_str!("../../adapters/programs/package-lock.json");
    let list: serde_json::Value = serde_json::from_str(list).unwrap();
    for part in openform_engines::claude_adapter().parts {
        let openform_engines::Keep::AllBut { into, .. } = &part.keep else {
            panic!("only a part of {} is kept", part.name);
        };
        let tested = &list["packages"][into];
        assert_eq!(tested["version"], *part.version, "{}", part.name);
        assert_eq!(tested["resolved"], *part.url, "{}", part.name);
    }
}

#[test]
#[ignore = "downloads about 5 MB from npmjs.org"]
fn the_real_claude_adapter_installs_without_a_claude_code() {
    let engine = openform_engines::claude_adapter();
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();
    let modules = installed.folder.join("node_modules");
    let script = "@agentclientprotocol/claude-agent-acp/dist/index.js";
    assert!(modules.join(script).is_file());
    // Only the five packages. A sixth would be a Claude Code of some hundred MB.
    let inside = |folder: &str| std::fs::read_dir(modules.join(folder)).unwrap().count();
    assert_eq!((inside(""), inside("@anthropic-ai")), (4, 1));
    assert_eq!(inside("@agentclientprotocol"), 2);
    // What the user is told before the download.
    let real = engines.usage(&engine.id).unwrap();
    assert!(real.abs_diff(engine.installed_bytes) < 200_000, "{real}");
}

/// Fetches an agent program, starts it, and compares what it takes on disk with what the
/// user is told before the download. `beside` has to be there as well.
fn the_real_program(engine: &Engine, program: &str, beside: &[&str]) {
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, engine).unwrap();
    starts(&installed.folder.join(program), &engine.version);
    for file in beside {
        assert!(installed.folder.join(file).is_file(), "{file}");
    }
    let real = engines.usage(&engine.id).unwrap();
    assert!(real.abs_diff(engine.installed_bytes) < 200_000, "{real}");
}

#[test]
#[ignore = "downloads about 170 MB from npmjs.org"]
fn the_real_codex_installs_and_starts() {
    let platform = openform_engines::Platform::current().unwrap();
    let program = openform_engines::codex_program(platform);
    let (folder, _) = program.split_once("/bin/").unwrap();
    // What Codex keeps commands in the project with, and searches with.
    let beside: &[&str] = if cfg!(windows) {
        &[
            "codex-resources/codex-windows-sandbox-setup.exe",
            "codex-resources/codex-command-runner.exe",
            "codex-path/rg.exe",
        ]
    } else if cfg!(target_os = "linux") {
        &["codex-resources/bwrap", "codex-path/rg"]
    } else {
        &["codex-path/rg"]
    };
    let beside: Vec<_> = beside.iter().map(|b| format!("{folder}/{b}")).collect();
    let beside: Vec<_> = beside.iter().map(String::as_str).collect();
    the_real_program(&openform_engines::codex(platform), &program, &beside);
}

#[test]
#[ignore = "downloads about 80 MB from npmjs.org"]
fn the_real_opencode_installs_and_starts() {
    let platform = openform_engines::Platform::current().unwrap();
    let program = openform_engines::opencode_program(platform);
    the_real_program(&openform_engines::opencode(platform), &program, &[]);
}

/// The programs that openform fetches are those that it is tested with, and they are the
/// same files that npm has.
#[test]
fn the_agent_programs_are_those_that_are_tested() {
    use openform_engines::Platform::{LinuxX64, MacosArm64, MacosX64, WindowsX64};
    let list = include_str!("../../adapters/programs/package-lock.json");
    let list: serde_json::Value = serde_json::from_str(list).unwrap();
    for platform in [WindowsX64, MacosArm64, MacosX64, LinuxX64] {
        for engine in [
            openform_engines::codex(platform),
            openform_engines::opencode(platform),
        ] {
            let url = engine.parts[0].url.as_str();
            let packages = list["packages"].as_object().unwrap();
            assert!(packages.values().any(|p| p["resolved"] == *url), "{url}");
        }
    }
}

/// As a virus scanner does: a file is held open, and nobody else may move it.
#[cfg(windows)]
#[test]
fn removal_waits_for_a_file_that_is_held_for_a_moment() {
    use std::os::windows::fs::OpenOptionsExt;

    let server = Server::start();
    let engine = good(&server);
    let root = tempfile::tempdir().unwrap();
    let engines = Engines::new(root.path());
    let installed = install(&engines, &engine).unwrap();

    let held = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(installed.folder.join("tool/program"))
        .unwrap();
    let scanner = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(700));
        drop(held);
    });
    engines.remove(&engine).unwrap();
    scanner.join().unwrap();
    assert!(engines.find(&engine).is_none());
}

#[test]
fn a_text_is_read_only_from_the_host_that_was_allowed() {
    let server = Server::start();
    let other = Server::start();
    for server in [&server, &other] {
        server.part("/list", b"the list".to_vec(), Format::TarGz);
    }
    let from = |path: &str, most| {
        let url = format!("{}{path}", server.address);
        let (host, port) = openform_engines::host_of(&url).unwrap();
        let gate = Gate::new(Arc::new(Unwritten));
        let permit = gate.read_by_hand("Read a list", (&host, port)).unwrap();
        openform_engines::read(&url, most, &permit)
    };
    assert_eq!(from("/list", 8).unwrap(), b"the list");
    assert!(from("/list", 7).unwrap_err().contains("much larger"));
    server.fault("/list", Fault::HangUp);
    assert!(from("/list", 8).is_err(), "half a list counts as whole");
    let moved = [("/moved".into(), format!("{}/list", other.address))];
    server.state.lock().unwrap().moved.extend(moved);
    assert!(from("/moved", 8).unwrap_err().contains("not approved"));
    assert_eq!(other.asked().len(), 0);
}
