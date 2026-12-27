//! SYNTHETIC: a shell script plays a careless agent. These test what surrounds an agent
//! program, which the replay tests cannot see. The workflow's `programs` job tests the same
//! things with the real programs, on Windows too.
#![cfg(unix)]

use openform_ai_trial::Provider;
use openform_ai_trial::recording::Cleaner;
use openform_ai_trial::session::{Program, Session};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn agent(name: &str, script: &str) -> (Session, PathBuf) {
    let dir = std::env::temp_dir().join(format!("openform-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let program = Program {
        provider: Provider::Codex,
        path: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        cwd: dir.clone(),
        env: vec![("PATH".into(), std::env::var("PATH").unwrap())],
    };
    (Session::open(program, Cleaner::default()).unwrap(), dir)
}

fn wait_for(path: &Path) {
    for _ in 0..500 {
        if path.exists() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("{} never appeared", path.display());
}

const LEAVES_A_COMMAND: &str = "(sleep 2; echo stray > stray.txt) & echo begun > begun.txt; cat > /dev/null";

fn leaves_nothing(name: &str, finish: impl Fn(&mut Session)) {
    let (mut session, dir) = agent(name, LEAVES_A_COMMAND);
    wait_for(&dir.join("begun.txt"));
    finish(&mut session);
    std::thread::sleep(Duration::from_secs(3));
    let stray = dir.join("stray.txt").exists();
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(!stray, "the command carried on");
}

#[test]
fn closing_also_ends_what_a_careless_agent_leaves_behind() {
    leaves_nothing("closing", Session::close);
}

#[test]
fn killing_also_ends_what_the_agent_started() {
    leaves_nothing("killing", Session::kill);
}

#[test]
fn an_agent_sees_only_the_environment_it_is_given() {
    // Cargo sets this for tests, so it stands in for a secret in our own environment.
    assert!(std::env::var_os("CARGO_MANIFEST_DIR").is_some());
    let (mut session, dir) = agent("environment", "env > part.txt; mv part.txt env.txt; cat > /dev/null");
    wait_for(&dir.join("env.txt"));
    session.kill();
    let seen = std::fs::read_to_string(dir.join("env.txt")).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(seen.contains("PATH=") && !seen.contains("CARGO"), "{seen}");
}
