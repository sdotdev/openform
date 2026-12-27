//! Careless and hostile programs, and what is left of them. Each is this very file,
//! started again with a part to play.
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::print_stdout,
    clippy::zombie_processes
)]

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

use openform_processes::{Environment, LIMIT, Launcher, Program, Running, StartError};
use tempfile::TempDir;

const PART: &str = "OPENFORM_TEST_PART";
const PLACE: &str = "OPENFORM_TEST_PLACE";
const LONG: Duration = Duration::from_secs(120);
/// Shorter than a minute, when the test runner writes that a test is slow. A part
/// whose output is closed would end by that.
const SOON: Duration = Duration::from_secs(40);

// The parts ------------------------------------------------------------------

/// Not a test by itself.
#[test]
fn part() {
    let Ok(part) = std::env::var(PART) else {
        return;
    };
    let place = PathBuf::from(std::env::var(PLACE).unwrap());
    match part.as_str() {
        "ticker" => tick(&place),
        "leaves a command" => {
            let mark = std::env::var_os("OPENFORM_RUN").unwrap_or_default();
            let mut ticker = again("ticker", &place);
            ticker.env("OPENFORM_RUN", mark).spawn().unwrap();
            tick(&place);
        }
        "ends by itself" => {
            again("hides", &place).spawn().unwrap().wait().unwrap();
            wait_for_ticks(&place);
            std::process::exit(7);
        }
        "hides a command" => {
            again("hides", &place).spawn().unwrap().wait().unwrap();
            tick(&place);
        }
        // Its own session, no known parent, and nothing in its environment.
        "hides" => {
            #[cfg(unix)]
            rustix::process::setsid().unwrap();
            again("ticker", &place).spawn().unwrap();
        }
        "will not listen" => {
            #[cfg(unix)]
            for signal in [signal_hook::consts::SIGTERM, signal_hook::consts::SIGHUP] {
                let heard = std::sync::Arc::default();
                signal_hook::flag::register(signal, heard).unwrap();
            }
            tick(&place);
        }
        "multiplies" => {
            // Each one starts two and goes, up to a point that spares the computer.
            let count = fs::read_dir(&place).unwrap().count();
            if count < 400 {
                fs::write(place.join(format!("n-{}", std::process::id())), "").unwrap();
                for _ in 0..2 {
                    let _ = again("multiplies", &place).spawn();
                }
            }
            tick(&place);
        }
        "openform, leaves a command" | "openform, hides a command" => {
            let mut running = start(&place, part.split_once(", ").unwrap().1);
            wait_for_ticks(&place);
            fs::write(place.join("ready"), running.pid().to_string()).unwrap();
            running.stdin = None;
            sleep(LONG);
        }
        #[cfg(unix)]
        "closes its output" => {
            let null = fs::File::options().write(true).open("/dev/null").unwrap();
            rustix::stdio::dup2_stdout(&null).unwrap();
            tick(&place);
        }
        "asks what it knows" => {
            let names: Vec<String> = std::env::vars().map(|(n, _)| n).collect();
            fs::write(place.join("names"), names.join("\n")).unwrap();
        }
        other => panic!("{other}"),
    }
}

fn again(part: &str, place: &Path) -> Command {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", "part", "--nocapture"])
        .env_clear()
        .env(PART, part)
        .env(PLACE, place)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.env("SYSTEMROOT", std::env::var_os("SYSTEMROOT").unwrap());
    command
}

/// Shows that it runs by making a file longer and longer.
fn tick(place: &Path) {
    let file = place.join(format!("tick-{}", std::process::id()));
    let begun = Instant::now();
    for n in 1.. {
        // The test may have ended and taken its folder away.
        if fs::write(&file, "x".repeat(n)).is_err() || begun.elapsed() > LONG {
            return;
        }
        sleep(Duration::from_millis(20));
    }
}

// Helpers --------------------------------------------------------------------

fn launcher(place: &Path) -> Launcher {
    Launcher {
        supervisor: env!("CARGO_BIN_EXE_openform-supervisor").into(),
        notes: place.join("notes"),
    }
}

fn program(place: &Path, part: &str) -> Program {
    Program {
        path: std::env::current_exe().unwrap(),
        args: ["--exact", "part", "--nocapture"].map(Into::into).into(),
        folder: place.into(),
        environment: Environment::clean().with(PART, part).with(PLACE, place),
    }
}

fn start(place: &Path, part: &str) -> Running {
    launcher(place).start(&program(place, part)).unwrap()
}

fn ticks(place: &Path) -> Vec<(PathBuf, u64)> {
    let mut all: Vec<_> = fs::read_dir(place)
        .unwrap()
        .map(|e| e.unwrap())
        .filter(|e| e.file_name().to_string_lossy().starts_with("tick-"))
        .map(|e| (e.path(), e.metadata().map_or(0, |m| m.len())))
        .collect();
    all.sort();
    all
}

fn wait_for_ticks(place: &Path) {
    wait_for(|| !ticks(place).is_empty());
}

fn wait_for(mut there: impl FnMut() -> bool) {
    let begun = Instant::now();
    while !there() {
        assert!(begun.elapsed() < SOON, "it never came");
        sleep(Duration::from_millis(10));
    }
}

/// Waits until the supervisor has written down everything that ticks.
#[cfg(unix)]
fn wait_for_notes(place: &Path) {
    wait_for(|| {
        let notes = fs::read_dir(place.join("notes")).unwrap();
        let notes: String = notes
            .map(|n| fs::read_to_string(n.unwrap().path()).unwrap())
            .collect();
        let all = ticks(place);
        let pid = |path: &Path| {
            path.to_str()
                .unwrap()
                .rsplit_once('-')
                .unwrap()
                .1
                .to_owned()
        };
        all.len() >= 2
            && all
                .iter()
                .all(|(p, _)| notes.contains(&format!(":{},", pid(p))))
    });
}

fn nothing_runs(place: &Path) {
    let before = ticks(place);
    assert!(!before.is_empty(), "nothing ever ran");
    sleep(Duration::from_millis(500));
    assert_eq!(ticks(place), before, "something is still running");
}

// Tests ----------------------------------------------------------------------

#[test]
fn stopping_ends_everything_in_time() {
    for part in [
        "leaves a command",
        "hides a command",
        "will not listen",
        "multiplies",
    ] {
        let dir = TempDir::new().unwrap();
        let mut running = start(dir.path(), part);
        wait_for_ticks(dir.path());
        let begun = Instant::now();
        let ended = running.stop();
        let took = begun.elapsed();
        println!("{part}: {took:?}");
        assert_eq!(ended.left, Vec::<u32>::new(), "{part}");
        assert!(took < LIMIT, "{part}: {took:?}");
        nothing_runs(dir.path());
        assert_eq!(running.ended(), Some(ended));
        let notes = fs::read_dir(dir.path().join("notes"));
        assert_eq!(notes.map_or(0, Iterator::count), 0, "a note was left");
    }
}

#[test]
fn what_a_program_leaves_when_it_ends_is_ended_too() {
    let dir = TempDir::new().unwrap();
    let ended = start(dir.path(), "ends by itself").wait();
    assert_eq!((ended.code, ended.left), (Some(7), vec![]));
    nothing_runs(dir.path());
}

#[test]
fn letting_go_ends_everything() {
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "hides a command");
    wait_for_ticks(dir.path());
    drop(running);
    sleep(LIMIT);
    nothing_runs(dir.path());
}

/// openform itself is killed, as by the system or a crash.
#[test]
fn nothing_outlives_openform() {
    let dir = TempDir::new().unwrap();
    let mut openform = again("openform, hides a command", dir.path())
        .spawn()
        .unwrap();
    wait_for(|| dir.path().join("ready").exists());
    openform.kill().unwrap();
    openform.wait().unwrap();
    sleep(LIMIT);
    nothing_runs(dir.path());
    assert_eq!(launcher(dir.path()).sweep().unwrap(), 0);
}

/// The supervisor dies as well, so nobody is left to notice. The next start does.
#[cfg(unix)]
#[test]
fn the_next_start_ends_what_was_left() {
    use rustix::process::{Pid, Signal, kill_process};
    for openform in ["openform, leaves a command", "openform, hides a command"] {
        let dir = TempDir::new().unwrap();
        let openform_hides = openform.ends_with("hides a command");
        let mut openform = again(openform, dir.path()).spawn().unwrap();
        wait_for(|| dir.path().join("ready").exists());
        if openform_hides {
            wait_for_notes(dir.path());
        }
        // While someone looks after it, a second window sweeps nothing.
        assert_eq!(launcher(dir.path()).sweep().unwrap(), 0);

        let program: i32 = fs::read_to_string(dir.path().join("ready"))
            .unwrap()
            .parse()
            .unwrap();
        let ps = Command::new("ps")
            .args(["-o", "ppid=", "-p", &program.to_string()])
            .output();
        let supervisor: i32 = String::from_utf8(ps.unwrap().stdout)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        // Stopped first, so that neither sees the other go.
        let supervisor = Pid::from_raw(supervisor).unwrap();
        kill_process(supervisor, Signal::STOP).unwrap();
        openform.kill().unwrap();
        openform.wait().unwrap();
        kill_process(supervisor, Signal::KILL).unwrap();

        // Linux ends the program itself at once. What it started goes on.
        #[cfg(target_os = "linux")]
        wait_for(|| {
            let stat = fs::read_to_string(format!("/proc/{program}/stat"));
            stat.map_or(true, |s| s.contains(") Z "))
        });
        let before = ticks(dir.path());
        wait_for(|| ticks(dir.path()) != before);
        wait_for(|| launcher(dir.path()).sweep().unwrap() > 0);
        nothing_runs(dir.path());
        assert_eq!(fs::read_dir(dir.path().join("notes")).unwrap().count(), 0);
    }
}

/// Only the supervisor dies. openform notices, and does its work.
#[cfg(unix)]
#[test]
fn a_supervisor_that_dies_is_noticed() {
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "hides a command");
    wait_for_notes(dir.path());
    let ps = Command::new("ps")
        .args(["-o", "ppid=", "-p", &running.pid().to_string()])
        .output();
    let supervisor: i32 = String::from_utf8(ps.unwrap().stdout)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let supervisor = rustix::process::Pid::from_raw(supervisor).unwrap();
    rustix::process::kill_process(supervisor, rustix::process::Signal::KILL).unwrap();
    assert_eq!(running.wait().left, Vec::<u32>::new());
    nothing_runs(dir.path());
}

#[test]
fn a_program_that_cannot_start_says_why() {
    let dir = TempDir::new().unwrap();
    let mut gone = program(dir.path(), "ticker");
    gone.path = dir.path().join("gone");
    let error = launcher(dir.path()).start(&gone).err().unwrap();
    assert!(matches!(&error, StartError::NotStarted { .. }), "{error}");
    assert!(error.to_string().contains("gone"), "{error}");
    gone.path = "sh".into();
    assert!(matches!(
        launcher(dir.path()).start(&gone),
        Err(StartError::NotAFullPath(_))
    ));
    let mut nowhere = program(dir.path(), "ticker");
    nowhere.folder = dir.path().join("gone");
    assert!(matches!(
        launcher(dir.path()).start(&nowhere),
        Err(StartError::NoFolder(_))
    ));
    #[cfg(unix)]
    {
        let mut unwatched = launcher(dir.path());
        unwatched.supervisor = dir.path().join("gone");
        assert!(matches!(
            unwatched.start(&program(dir.path(), "ticker")),
            Err(StartError::NotWatched { .. })
        ));
        assert!(ticks(dir.path()).is_empty(), "it ran unwatched");
    }
}

#[test]
fn a_program_does_not_learn_openforms_environment() {
    // Cargo sets this for tests, so it stands in for a secret of the user's.
    assert!(std::env::var_os("CARGO_MANIFEST_DIR").is_some());
    let dir = TempDir::new().unwrap();
    start(dir.path(), "asks what it knows").wait();
    let names = fs::read_to_string(dir.path().join("names")).unwrap();
    assert!(names.contains("PATH") || names.contains("Path"), "{names}");
    assert!(!names.contains("CARGO"), "{names}");
}

/// The supervisor must not hold on to it.
#[cfg(unix)]
#[test]
fn the_end_of_the_output_arrives_while_the_program_goes_on() {
    let dir = TempDir::new().unwrap();
    let mut running = start(dir.path(), "closes its output");
    let begun = Instant::now();
    let mut text = String::new();
    let mut stdout = running.stdout.take().unwrap();
    stdout.read_to_string(&mut text).unwrap();
    assert!(begun.elapsed() < SOON);
    assert_eq!(running.ended(), None);
    running.stop();
}

/// Text goes straight through, and the end of it arrives.
#[test]
fn a_programs_output_arrives_whole() {
    let dir = TempDir::new().unwrap();
    let mut running = start(dir.path(), "asks what it knows");
    let mut text = String::new();
    running
        .stdout
        .take()
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert!(text.contains("test part ... ok"), "{text}");
    assert_eq!(running.wait().code, Some(0));
}
