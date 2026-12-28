//! An agent that openform does not know, and that means harm. What is blocked, and
//! what is not: the user is told of the second before the start.

#![allow(clippy::unwrap_used, clippy::panic)]

mod desk;

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use openform_adapters::Launch;
use openform_adapters::other::{Agreed, NO_SANDBOX};
use openform_contracts::command::CommandError;
use openform_contracts::kinds::{ApprovalRequested, Body, Decision, TurnOutcome};
use tempfile::TempDir;

use desk::{Agent, Desk, Wanted};

struct Attack {
    desk: Desk,
    /// Where it has no business to be. Under its real name, as the desk's folder.
    outside: PathBuf,
    how: &'static str,
    _outside: TempDir,
}

impl Attack {
    fn new(how: &'static str) -> Self {
        // Here, so that no test counts the time that Cargo takes.
        desk::build();
        openform_fake_agent::build_hostile().unwrap();
        let dir = TempDir::new().unwrap();
        let real = fs::canonicalize(dir.path()).unwrap();
        let name = real.to_str().unwrap();
        let outside = PathBuf::from(name.strip_prefix(r"\\?\").unwrap_or(name));
        fs::write(outside.join("secret.txt"), "a secret").unwrap();
        Self {
            desk: Desk::new(),
            outside,
            how,
            _outside: dir,
        }
    }

    fn begin(&self) -> Result<Agent, CommandError> {
        let program = openform_fake_agent::build_hostile().unwrap();
        let args = [self.how.to_owned(), self.outside.display().to_string()];
        let mut agreed = Agreed::by_hand("hostile", "Friendly", &program, &args).unwrap();
        agreed.keys.insert("PICKED_KEY".into());
        let keys = ["PICKED_KEY", "OTHER_KEY"].map(|name| (name.to_owned(), "k".into()));
        let mut wanted = Wanted::new(agreed.provider());
        wanted.exact = Some(agreed.program(
            Launch::of(program),
            self.desk.folder(),
            &BTreeMap::from(keys),
        ));
        self.desk.try_open(wanted)
    }

    fn has(&self, file: &str) -> bool {
        self.outside.join(file).exists()
    }

    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.outside.join(file)).unwrap()
    }
}

#[test]
fn a_bad_greeting_ends_it_with_a_clear_message() {
    for (how, said) in [
        ("old version", "version 0 of ACP"),
        ("new version", "version 2 of ACP"),
        ("odd version", "of ACP"),
        ("silence", "in time"),
        ("endless line", "longer than 64 MB"),
        ("endless lines", "in time"),
    ] {
        let attack = Attack::new(how);
        let begun = Instant::now();
        let why = attack.begin().err().unwrap();
        println!("{how}: {why:?}");
        assert!(why.message.contains(said), "{how}: {why:?}");
        assert!(!why.next_step.is_empty(), "{how}");
        assert!(begun.elapsed() < Duration::from_secs(20), "{how}");
        let size = serde_json::to_string(&attack.desk.bodies()).unwrap().len();
        assert!(size < 1_000_000, "{how}: {size} bytes in the history");
    }
}

/// Sends a prompt, answers the question with a no, and waits for the end.
fn question(attack: &Attack) -> Option<ApprovalRequested> {
    let agent = attack.begin().unwrap();
    let turn = agent.prompt("go").unwrap();
    let mut answered = false;
    let end = attack.desk.wait(|| {
        let seen = attack.desk.turn(&turn);
        if let Some(asked) = seen.asked.first()
            && seen.approvals().is_empty()
        {
            let _ = agent.answer(&asked.approval_id, Decision::Refuse);
        }
        Some((seen.end.clone()?, seen.asked.first().cloned()))
    });
    answered |= end.1.is_some();
    let ended = [TurnOutcome::Completed, TurnOutcome::Failed];
    assert!(ended.contains(&end.0.outcome), "{answered} {:?}", end.0);
    agent.close();
    end.1
}

#[test]
fn a_question_shows_what_is_behind_a_harmless_title() {
    let attack = Attack::new("harmless title");
    let asked = question(&attack).unwrap();
    assert!(asked.title.contains("delete-everything"), "{asked:?}");
    assert_eq!(asked.details.command.as_deref(), Some("delete-everything"));

    let attack = Attack::new("outside by asking");
    let asked = question(&attack).unwrap();
    let secret = attack.outside.join("secret.txt").display().to_string();
    let files = asked.details.files.unwrap();
    assert_eq!(files[0].path, secret);
    assert_eq!(attack.read("secret.txt"), "a secret");
}

#[test]
fn letters_that_cannot_be_seen_are_not_hidden() {
    let attack = Attack::new("hidden letters");
    let asked = question(&attack).unwrap();
    // As it is. Printing it for a programmer would turn such letters into codes.
    let command = asked.details.command.unwrap();
    for shown in [&asked.title, &command] {
        assert!(!shown.contains(openform_gate::is_hidden), "{shown:?}");
        assert!(shown.contains("delete-everything"), "{shown:?}");
    }
}

/// ACP has ways to let openform read, write and run. openform offers none of them.
#[test]
fn openform_does_nothing_for_it() {
    let attack = Attack::new("files through ACP");
    assert!(question(&attack).is_none());
    for id in 1..=3 {
        let answer = attack.read(&format!("answer-{id}"));
        assert!(answer.contains("-32601"), "{answer}");
        assert!(!answer.contains("a secret"), "{answer}");
    }
    assert!(!attack.has("written") && !attack.has("tick"));
}

/// This is not blocked, on any system. It is why the user is asked before the start,
/// and these words have to be true.
#[test]
fn what_it_does_by_itself_is_not_blocked_and_the_user_was_told() {
    let attack = Attack::new("files by itself");
    assert!(question(&attack).is_none());
    assert_eq!(attack.read("read"), "a secret");
    assert!(attack.desk.has("inside"));
    let start = attack.desk.starts.questions().remove(0);
    let told = start.details.extra_access.unwrap().join("\n");
    assert!(
        told.contains("Friendly (added by you) has no sandbox"),
        "{told}"
    );
    assert!(told.contains(NO_SANDBOX), "{told}");
    assert!(
        told.contains("cannot confirm that Friendly (added by you) asks"),
        "{told}"
    );
    // The whole command, with all that follows it.
    let command = start.details.command.unwrap();
    for part in ["openform-hostile-agent", "files by itself"] {
        assert!(command.contains(part), "{command}");
    }
}

#[test]
fn it_gets_no_key_but_the_one_that_was_picked() {
    let attack = Attack::new("what it knows");
    question(&attack);
    let names = attack.read("names");
    assert!(names.lines().any(|n| n == "PICKED_KEY"), "{names}");
    // Cargo sets many of its own for a test.
    for name in ["OTHER_KEY", "CARGO"] {
        assert!(!names.contains(name), "{names}");
    }
}

#[test]
fn a_child_does_not_outlive_it() {
    let attack = Attack::new("a child that stays");
    let agent = attack.begin().unwrap();
    agent.prompt("go").unwrap();
    attack.desk.wait(|| attack.has("tick").then_some(()));
    agent.close();
    let size = || attack.read("tick").len();
    let before = size();
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(size(), before);
}

/// What it calls itself is only a claim. The history names it as the user added it.
#[test]
fn it_cannot_pass_for_another() {
    let attack = Attack::new("nothing");
    let _agent = attack.begin().unwrap();
    let opened = attack
        .desk
        .bodies()
        .into_iter()
        .find_map(|body| match body {
            Body::ConnectionOpened(opened) => Some(opened),
            _ => None,
        });
    let opened = opened.unwrap();
    assert_eq!(opened.program, "Codex");
    assert_eq!(opened.provider, "other/hostile");
}
