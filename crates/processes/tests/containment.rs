//! Careless and hostile programs, and what is left of them. Each is this very file,
//! started again with a part to play.
#![allow(
    clippy::disallowed_methods,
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

use openform_processes::{
    Caps, Environment, LIMIT, Launcher, Program, Rest, Running, StartError, Swept,
};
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
        "openform, leaves a command"
        | "openform, hides a command"
        | "openform, freezes its supervisor" => {
            let running = start(&place, part.split_once(", ").unwrap().1);
            wait_for_ticks(&place);
            fs::write(place.join("ready"), running.pid().to_string()).unwrap();
            running.close_input();
            sleep(LONG);
        }
        #[cfg(unix)]
        "closes its output" => {
            let null = fs::File::options().write(true).open("/dev/null").unwrap();
            rustix::stdio::dup2_stdout(&null).unwrap();
            tick(&place);
        }
        #[cfg(target_os = "linux")]
        "loses its first thread" => {
            let _ = helper("headless", &place).spawn().unwrap();
            tick(&place);
        }
        #[cfg(target_os = "linux")]
        "keeps moving on" => {
            for _ in 0..3 {
                let _ = helper("chain", &place).spawn().unwrap();
            }
            tick(&place);
        }
        #[cfg(unix)]
        "freezes its supervisor" => {
            again("hides", &place).spawn().unwrap().wait().unwrap();
            wait_for(|| place.join("ready").exists());
            let supervisor = rustix::process::getppid().unwrap();
            rustix::process::kill_process(supervisor, rustix::process::Signal::STOP).unwrap();
            fs::write(place.join("frozen"), "").unwrap();
            tick(&place);
        }
        #[cfg(unix)]
        "asks for more rights" => {
            let _ = Command::new("sudo")
                .args(["-n", "sleep", "61"])
                .stdin(Stdio::null())
                .spawn();
            tick(&place);
        }
        #[cfg(unix)]
        "lists what is open" => {
            let open = fs::read_dir("/dev/fd").unwrap();
            let open: Vec<_> = open
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            fs::write(place.join("open"), open.join(" ")).unwrap();
        }
        "repeats" => {
            let mut text = String::new();
            std::io::stdin().read_to_string(&mut text).unwrap();
            fs::write(place.join("said"), text).unwrap();
        }
        // What it starts itself has the caps too.
        "has another take memory" => {
            again("takes memory", &place).status().unwrap();
        }
        "takes memory" => {
            let mut much = Vec::<u8>::new();
            let got = much.try_reserve_exact(1 << 30).is_ok();
            fs::write(place.join("memory"), if got { "got" } else { "refused" }).unwrap();
        }
        #[cfg(unix)]
        "writes much" => {
            let _ = fs::write(place.join("much"), vec![0; 4 << 20]);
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

/// A program of its own, for what Rust's test runner cannot do.
#[cfg(target_os = "linux")]
fn helper(part: &str, place: &Path) -> Command {
    let here = std::env::current_exe().unwrap();
    let mut up = here.ancestors().map(|up| up.join("examples/hostile"));
    let mut command = Command::new(up.find(|p| p.exists()).unwrap());
    command.arg(part).arg(place).env_clear();
    command
}

/// What a stop says when all went well. macOS cannot vouch for it.
const ALL: Rest = if cfg!(target_os = "macos") {
    Rest::NotFound
} else {
    Rest::Gone
};

// Caps -----------------------------------------------------------------------

/// What the program got of the 1 GB that it asked for.
#[cfg(any(windows, target_os = "linux"))]
fn memory_under(memory: u64) -> String {
    let dir = TempDir::new().unwrap();
    let program = program(dir.path(), "has another take memory");
    let caps = Caps { memory, file: 0 };
    let running = launcher(dir.path()).start_capped(&program, caps).unwrap();
    running.close_input();
    running.wait();
    fs::read_to_string(dir.path().join("memory")).unwrap()
}

#[cfg(any(windows, target_os = "linux"))]
#[test]
fn a_cap_on_memory_holds_for_what_the_program_starts() {
    assert_eq!(memory_under(0), "got");
    assert_eq!(memory_under(512 << 20), "refused");
}

#[cfg(unix)]
#[test]
fn a_cap_on_files_holds_from_the_start() {
    let dir = TempDir::new().unwrap();
    let program = program(dir.path(), "writes much");
    let caps = Caps {
        memory: 0,
        file: 1 << 20,
    };
    let running = launcher(dir.path()).start_capped(&program, caps).unwrap();
    running.close_input();
    running.wait();
    let written = fs::metadata(dir.path().join("much")).unwrap().len();
    assert!(written <= 1 << 20, "{written}");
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
        // Windows is late to bring the size in the list itself up to date.
        .map(|e| (e.path(), fs::metadata(e.path()).map_or(0, |m| m.len())))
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
        #[cfg(target_os = "linux")]
        "loses its first thread",
        #[cfg(target_os = "linux")]
        "keeps moving on",
        #[cfg(unix)]
        "freezes its supervisor",
    ] {
        let dir = TempDir::new().unwrap();
        let running = start(dir.path(), part);
        fs::write(dir.path().join("ready"), "").unwrap();
        wait_for_ticks(dir.path());
        // These start what matters after they show the first sign of life.
        let helpers = match part {
            "loses its first thread" => 1,
            "keeps moving on" => 3,
            _ => 0,
        };
        wait_for(|| {
            let going = ticks(dir.path()).into_iter().filter(|(path, size)| {
                let name = path.file_name().unwrap().to_str().unwrap();
                *size > 3 && (name.contains("headless") || name.contains("chain"))
            });
            going.count() == helpers
        });
        wait_for(|| !part.starts_with("freezes") || dir.path().join("frozen").exists());
        let begun = Instant::now();
        let ended = running.stop();
        let took = begun.elapsed();
        println!("{part}: {took:?}");
        assert_eq!(ended.rest, ALL, "{part}");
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
    assert_eq!((ended.code, ended.rest), (Some(7), ALL));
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
    assert_eq!(launcher(dir.path()).sweep(), Swept::default());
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
        assert_eq!(launcher(dir.path()).sweep(), Swept::default());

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
        let swept = launcher(dir.path()).sweep();
        assert!(swept.ended > 0, "{swept:?}");
        assert!(swept.left.is_empty() && swept.problems.is_empty());
        nothing_runs(dir.path());
        assert_eq!(fs::read_dir(dir.path().join("notes")).unwrap().count(), 0);
    }
}

/// openform is killed while its supervisor is frozen, so nobody ends anything. The
/// note is still held, and yet the next start gets it done.
#[cfg(unix)]
#[test]
fn a_frozen_supervisor_is_woken_by_the_next_start() {
    let dir = TempDir::new().unwrap();
    let mut openform = again("openform, freezes its supervisor", dir.path())
        .spawn()
        .unwrap();
    wait_for(|| dir.path().join("frozen").exists());
    openform.kill().unwrap();
    openform.wait().unwrap();
    let before = ticks(dir.path());
    wait_for(|| ticks(dir.path()) != before);
    let swept = launcher(dir.path()).sweep();
    assert!(swept.ended > 0 && swept.problems.is_empty(), "{swept:?}");
    nothing_runs(dir.path());
}

/// It runs with more rights than openform has, so the system does not let openform
/// end it. Without a way to get those rights, there is nothing to test.
#[cfg(unix)]
#[test]
fn what_will_not_end_is_named() {
    let may = Command::new("sudo").args(["-n", "true"]).output();
    if rustix::process::geteuid().is_root() || !may.is_ok_and(|o| o.status.success()) {
        println!("this needs a user who is not root and may use sudo");
        return;
    }
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "asks for more rights");
    let sleeps = || {
        let ps = Command::new("ps").args(["-axo", "pid=,args="]).output();
        let all = String::from_utf8(ps.unwrap().stdout).unwrap();
        let pid = |line: &str| line.trim().strip_suffix(" sleep 61")?.parse::<u32>().ok();
        all.lines().find_map(pid)
    };
    wait_for(|| sleeps().is_some());
    let sleeps = sleeps().unwrap();
    let begun = Instant::now();
    let ended = running.stop();
    let took = begun.elapsed();
    // The supervisor stays for as long as there is something to end, and it must
    // not keep the computer busy with that, also not when openform is gone.
    let notes = || fs::read_dir(dir.path().join("notes")).unwrap().count();
    let kept = notes();
    drop(running);
    let before = work_of_the_supervisor(dir.path());
    sleep(Duration::from_secs(5));
    let worked = work_of_the_supervisor(dir.path()) - before;
    let killed = Command::new("sudo")
        .args(["-n", "kill", "-9", &sleeps.to_string()])
        .status();
    assert!(killed.unwrap().success());
    assert_eq!((ended.rest, kept), (Rest::Left(vec![sleeps]), 1));
    wait_for(|| notes() == 0);
    assert!(took < LIMIT, "{took:?}");
    assert!(worked <= 1.0, "it used {worked} s of 5");
}

/// How many seconds of a processor it has used.
#[cfg(unix)]
fn work_of_the_supervisor(place: &Path) -> f64 {
    let ps = Command::new("ps")
        .args(["-o", "time=", "-p", &supervisor_in_note(place).to_string()])
        .output();
    let time = String::from_utf8(ps.unwrap().stdout).unwrap();
    // Such as 00:00:01 on Linux and 0:01.25 on macOS.
    let parts = time.trim().split(':').map(|p| p.parse::<f64>().unwrap());
    parts.fold(0.0, |all, part| all * 60.0 + part)
}

#[cfg(unix)]
fn supervisor_in_note(place: &Path) -> i32 {
    let note = fs::read_dir(place.join("notes")).unwrap().next().unwrap();
    let note = fs::read_to_string(note.unwrap().path()).unwrap();
    let line = note.lines().find(|l| l.contains("\"supervisor\"")).unwrap();
    let pid = line.split_once("\"pid\":").unwrap().1;
    pid.split_once(',').unwrap().0.parse().unwrap()
}

/// The supervisor is killed, and something else holds its note. Nobody can finish,
/// and everything still runs, so a stop must not say that nothing was found.
#[cfg(unix)]
#[test]
fn a_stop_that_nobody_could_finish_says_so() {
    // Who gets a lock first is up to the system. When openform does, there is nothing
    // left to say, so the test tries again.
    assert!((0..50).any(|_| the_note_is_kept_from_openform()));
}

/// Holds the note of a lost supervisor, so that openform cannot do its work. False if
/// openform was faster, and then everything has really ended.
#[cfg(unix)]
fn the_note_is_kept_from_openform() -> bool {
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "hides a command");
    wait_for_notes(dir.path());
    let note = fs::read_dir(dir.path().join("notes")).unwrap().next();
    let note = fs::File::open(note.unwrap().unwrap().path()).unwrap();
    let supervisor = rustix::process::Pid::from_raw(supervisor_in_note(dir.path())).unwrap();
    std::thread::scope(|scope| {
        // It waits in line, and mostly comes before anyone who only tries.
        let held = scope.spawn(|| note.lock().unwrap());
        sleep(Duration::from_millis(300));
        rustix::process::kill_process(supervisor, rustix::process::Signal::KILL).unwrap();
        held.join().unwrap();
    });
    let begun = Instant::now();
    let ended = running.stop();
    assert!(begun.elapsed() < LIMIT + Duration::from_secs(1));
    let Rest::Left(left) = &ended.rest else {
        nothing_runs(dir.path());
        return false;
    };
    assert!(!left.is_empty(), "{ended:?}");
    let before = ticks(dir.path());
    wait_for(|| ticks(dir.path()) != before);
    assert!(matches!(running.wait().rest, Rest::Left(_)));
    note.unlock().unwrap();
    let swept = launcher(dir.path()).sweep();
    assert!(swept.left.is_empty() && swept.problems.is_empty());
    nothing_runs(dir.path());
    true
}

#[test]
fn one_thread_can_stop_what_another_waits_for() {
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "ticker");
    std::thread::scope(|scope| {
        let waiting = scope.spawn(|| running.wait());
        wait_for_ticks(dir.path());
        assert_eq!(running.stop(), waiting.join().unwrap());
    });
}

#[test]
fn a_program_gets_what_is_sent_and_the_end_of_it() {
    let dir = TempDir::new().unwrap();
    let running = start(dir.path(), "repeats");
    running.send(b"one, ").unwrap();
    running.send(b"two").unwrap();
    running.close_input();
    assert!(running.send(b"three").is_err());
    assert_eq!(running.wait().code, Some(0));
    let said = fs::read_to_string(dir.path().join("said")).unwrap();
    assert_eq!(said, "one, two");
}

/// Something in openform left a file open for every program that it starts.
#[cfg(unix)]
#[test]
fn a_program_gets_no_open_files() {
    use std::os::fd::AsRawFd;
    let dir = TempDir::new().unwrap();
    let file = fs::File::create(dir.path().join("secret")).unwrap();
    // A number that the program does not reach by itself.
    // SAFETY: it makes a new handle, and the test ends before anyone misses it.
    #[allow(unsafe_code)]
    let number = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_DUPFD, 50) };
    assert!(number >= 50);
    start(dir.path(), "lists what is open").wait();
    let open = fs::read_to_string(dir.path().join("open")).unwrap();
    let open: Vec<i32> = open.split(' ').map(|n| n.parse().unwrap()).collect();
    assert!(!open.contains(&number), "{open:?}");
    // The list itself is one, and macOS has others of its own.
    assert!(cfg!(target_os = "macos") || open.len() <= 4, "{open:?}");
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
    // Nobody can vouch for it now, so it must not say so.
    assert_eq!(running.wait().rest, Rest::NotFound);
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
