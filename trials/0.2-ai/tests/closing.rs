//! SYNTHETIC: a shell script plays a careless agent that leaves a command running when it exits.
#![cfg(unix)]

use openform_ai_trial::Provider;
use openform_ai_trial::recording::Cleaner;
use openform_ai_trial::session::{Program, Session};
use std::time::Duration;

#[test]
fn closing_also_ends_what_a_careless_agent_leaves_behind() {
    let dir = std::env::temp_dir().join(format!("openform-closing-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = "(sleep 2; echo stray > stray.txt) & echo begun > begun.txt; cat > /dev/null";
    let program = Program {
        provider: Provider::Codex,
        path: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        cwd: dir.clone(),
        env: vec![("PATH".into(), std::env::var("PATH").unwrap())],
    };
    let mut session = Session::open(program, Cleaner::default()).unwrap();
    while !dir.join("begun.txt").exists() {
        std::thread::sleep(Duration::from_millis(20));
    }
    session.close();
    std::thread::sleep(Duration::from_secs(3));
    let stray = dir.join("stray.txt").exists();
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(!stray, "the command carried on after closing");
}
