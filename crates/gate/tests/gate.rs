//! How the gate asks, and what each answer leads to.
#![allow(clippy::unwrap_used, clippy::panic)]

mod common;

use std::sync::Arc;
use std::sync::atomic::Ordering;

use common::{Desk, in_run, part as program_part};
use openform_contracts::event::Context;
use openform_contracts::kinds::{ApprovalOutcome, Decision, ExactProgram};
use openform_gate::{
    Agent, BadAnswer, Keychain, KeychainError, Memory, NotAllowed, Refused, Sandbox, Secret,
    System, Wanted, hide,
};

/// Not a test by itself.
#[test]
fn part() {
    program_part();
}

#[test]
fn a_yes_does_what_was_asked_and_a_no_does_nothing() {
    let desk = Desk::new();
    let context = Context::default();
    let program = desk.program();
    let wanted = || Wanted::run("Check the engine", &program).because("It was just fetched");

    let refused = desk.ask(&context, wanted(), Decision::Refuse).unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
    assert!(!desk.ran());

    let mut permit = desk.ask(&context, wanted(), Decision::AllowOnce).unwrap();
    assert!(!desk.ran(), "it ran before anyone started it");
    let running = permit.start(&desk.launcher(), &program).unwrap();
    assert_eq!(running.wait().code, Some(0));
    assert!(desk.ran());

    let asked = desk.last_question();
    let command = asked.details.command.unwrap();
    assert!(command.ends_with(" --exact part"), "{command}");
    assert_eq!(asked.details.reason.as_deref(), Some("It was just fetched"));
    // Without a run there is nothing for a longer yes to last for.
    assert_eq!(asked.choices, [Decision::AllowOnce, Decision::Refuse]);
    assert_eq!(
        desk.closed(),
        [
            (ApprovalOutcome::Refused, Some(Decision::Refuse)),
            (ApprovalOutcome::Allowed, Some(Decision::AllowOnce)),
        ]
    );
}

#[test]
fn a_yes_for_the_run_lasts_for_the_run() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = || Wanted::network("Look up a part", &[("parts.example", 443)]);
    let _ = desk.ask(&context, wanted(), Decision::AllowForRun).unwrap();
    // Nobody is asked now. The history shows it all the same.
    let permit = desk
        .when_asked(&context, wanted(), |_| panic!("asked again"))
        .unwrap();
    permit.host("Parts.Example", 443).unwrap();
    let yes = (ApprovalOutcome::Allowed, Some(Decision::AllowForRun));
    assert_eq!(desk.closed(), [yes, yes]);

    let run = context.run_id.as_ref().unwrap();
    desk.gate.end_run(context.project_id.as_ref(), run);
    permit.host("parts.example", 443).unwrap_err();
    let next = in_run("arm", "run-2");
    let refused = desk.ask(&next, wanted(), Decision::Refuse).unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
}

/// One folder inside another needs no new question.
#[test]
fn a_yes_for_a_folder_covers_what_is_in_it() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let (outer, inner) = (desk.folder("out"), desk.folder("out/in"));
    let wanted = |folder: &std::path::Path| Wanted::write("Save the drawings", &[folder]);
    let _ = desk
        .ask(&context, wanted(&outer), Decision::AllowForRun)
        .unwrap();
    let permit = desk
        .when_asked(&context, wanted(&inner), |_| panic!("asked again"))
        .unwrap();
    let folder = &permit.folders()[0];
    let path = "a/b.txt".parse().unwrap();
    folder.write(&path, b"one").unwrap();
    folder.write(&path, b"two").unwrap();
    assert_eq!(folder.read(&path, 3).unwrap(), b"two");
    assert!(folder.read(&path, 2).is_err(), "it read more than allowed");
    assert_eq!(std::fs::read_dir(inner.join("a")).unwrap().count(), 1);
    folder.remove(&path).unwrap();
    assert!(folder.read(&path, 3).is_err());
}

#[test]
fn an_install_names_every_program_and_host() {
    let desk = Desk::new();
    let engine = ExactProgram {
        name: "Engine".into(),
        version: "1.2".into(),
        sha256: "0a".repeat(32),
    };
    let wanted = Wanted::install(
        "Fetch",
        std::slice::from_ref(&engine),
        &[("cdn.example", 443)],
    );
    let permit = desk
        .ask(&in_run("arm", "run-1"), wanted, Decision::AllowOnce)
        .unwrap();
    permit.program(&engine).unwrap();
    permit.host("cdn.example", 443).unwrap();
    let other = ExactProgram {
        sha256: "0b".repeat(32),
        ..engine
    };
    assert!(permit.program(&other).is_err());
    assert!(permit.host("mirror.example", 443).is_err());

    let asked = desk.last_question();
    assert_eq!(asked.details.hosts.unwrap(), ["cdn.example:443"]);
    let access = asked.details.extra_access.unwrap().join("\n");
    assert!(access.contains(&"0a".repeat(32)), "{access}");
    // Limits for a run could not hold the host.
    assert!(!asked.choices.contains(&Decision::AllowForRun));
}

#[test]
fn a_question_nobody_answers_is_withdrawn() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = || Wanted::device("Flash the board", &["COM3 (serial 8042)"]);
    let run = context.run_id.as_ref().unwrap();
    let refused = desk
        .when_asked(&context, wanted(), |_| {
            desk.gate.end_run(context.project_id.as_ref(), run);
        })
        .unwrap_err();
    assert_eq!(refused, Refused::Withdrawn);
    let refused = desk
        .when_asked(&in_run("arm", "run-2"), wanted(), |_| desk.gate.close())
        .unwrap_err();
    assert_eq!(refused, Refused::Withdrawn);
    assert_eq!(desk.closed(), [(ApprovalOutcome::Withdrawn, None); 2]);
    assert_eq!(
        desk.gate.ask(&Context::default(), wanted()).unwrap_err(),
        Refused::Withdrawn
    );
}

#[test]
fn only_the_first_real_answer_counts() {
    let desk = Desk::new();
    let refused = desk
        .when_asked(
            &Context::default(),
            Wanted::network("Look up a part", &[("parts.example", 443)]),
            |question| {
                let answer = |decision| desk.gate.answer(&question.approval_id, decision);
                assert_eq!(
                    answer(Decision::AllowForSession),
                    Err(BadAnswer::NotAChoice)
                );
                assert_eq!(answer(Decision::AllowForRun), Err(BadAnswer::NotAChoice));
                answer(Decision::Refuse).unwrap();
                assert_eq!(answer(Decision::AllowOnce), Err(BadAnswer::NotWaiting));
            },
        )
        .unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
}

/// Every place where a save can fail, one after the other.
#[test]
fn what_cannot_be_recorded_does_not_happen() {
    for (works, asked) in [(0, false), (1, true)] {
        let desk = Desk::new();
        desk.log.works.store(works, Ordering::SeqCst);
        let mut was_asked = false;
        let context = in_run("arm", "run-1");
        let wanted = || Wanted::network("Look up a part", &[("parts.example", 443)]);
        let refused = desk
            .when_asked(&context, wanted(), |question| {
                was_asked = true;
                desk.gate
                    .answer(&question.approval_id, Decision::AllowForRun)
                    .unwrap();
            })
            .unwrap_err();
        assert!(matches!(refused, Refused::NotRecorded(_)), "{refused}");
        assert_eq!(was_asked, asked);

        // That yes was never saved, so it is not remembered either.
        desk.log.works.store(usize::MAX, Ordering::SeqCst);
        let refused = desk.ask(&context, wanted(), Decision::Refuse);
        assert_eq!(refused.unwrap_err(), Refused::ByTheUser);
    }
    // A yes that is remembered, and a use of it that cannot be recorded.
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = || Wanted::network("Look up a part", &[("parts.example", 443)]);
    let _ = desk.ask(&context, wanted(), Decision::AllowForRun).unwrap();
    desk.log.works.store(0, Ordering::SeqCst);
    let refused = desk.gate.ask(&context, wanted()).unwrap_err();
    assert!(matches!(refused, Refused::NotRecorded(_)), "{refused}");
}

#[test]
fn an_agent_without_a_sandbox_starts_only_after_a_warning() {
    let desk = Desk::new();
    let context = Context::default();
    let mut agent = Agent {
        name: "Example".into(),
        program: desk.program(),
        sandbox: Sandbox::Maker,
        asks_first: true,
        speaks_for: None,
        loads: None,
        works_in: None,
        in_crew: None,
        notes: vec![],
        model: None,
    };
    let start = |agent: &Agent| desk.gate.start_agent(&context, &desk.launcher(), agent);
    start(&agent).unwrap().wait();
    assert!(desk.ran());
    // Nobody was asked, because the user had just connected it.
    assert_eq!(desk.closed(), [(ApprovalOutcome::Allowed, None)]);
    assert!(desk.last_question().title.contains("Example"));

    for (sandbox, asks_first, says) in [
        (Sandbox::None, true, "has no sandbox"),
        (Sandbox::System, false, "cannot confirm that Example asks"),
    ] {
        (agent.sandbox, agent.asks_first) = (sandbox, asks_first);
        std::thread::scope(|scope| {
            let _end = desk.until_a_panic();
            let starting = scope.spawn(|| start(&agent));
            let question = desk.next_question();
            let access = question.details.extra_access.unwrap().join("\n");
            assert!(access.contains(says), "{access}");
            assert!(!starting.is_finished());
            desk.gate
                .answer(&question.approval_id, Decision::Refuse)
                .unwrap();
            let refused = starting.join().unwrap().err().unwrap();
            assert!(matches!(refused, NotAllowed::Refused(Refused::ByTheUser)));
        });
        assert!(!desk.ran());
    }
}

// Secrets ----------------------------------------------------------------------

#[test]
fn a_secret_is_kept_and_forgotten() {
    keeps_secrets(&Memory::default());
}

/// On a computer without a keychain, which is common for Linux on a server, it
/// has to say so instead.
#[test]
fn the_systems_keychain_keeps_secrets() {
    match System::open() {
        Ok(system) => keeps_secrets(&system),
        Err(KeychainError::NotAvailable(why)) if cfg!(target_os = "linux") => {
            assert!(!why.is_empty());
        }
        Err(other) => panic!("{other}"),
    }
}

fn keeps_secrets(keychain: &dyn Keychain) {
    let name = format!("test.{}", std::process::id());
    let secret = |text: &str| Secret::new(text.into());
    assert!(keychain.read(&name).unwrap().is_none());
    // The longest one, too.
    for text in ["one", "zw\u{F6}lf \u{1F511}\n", &"x".repeat(2560)] {
        keychain.save(&name, &secret(text)).unwrap();
        let read = keychain.read(&name).unwrap().unwrap();
        assert_eq!(read.reveal(), text);
    }
    keychain.forget(&name).unwrap();
    keychain.forget(&name).unwrap();
    assert!(keychain.read(&name).unwrap().is_none());
    for (name, text) in [
        ("", "x"),
        ("a b", "x"),
        ("a/b", "x"),
        (&*name, ""),
        (&*name, &"x".repeat(2561)),
    ] {
        let refused = keychain.save(name, &secret(text)).unwrap_err();
        assert_eq!(refused, KeychainError::NotUsable);
    }
}

#[test]
fn a_secret_never_shows() {
    let secrets = [
        Secret::new("k/9+\"\u{E9}".into()),
        Secret::new("long-key-1".into()),
        Secret::new("long-key-12345".into()),
        Secret::new("two words".into()),
        Secret::new(String::new()),
    ];
    assert!(!format!("{secrets:?}").contains("key"));
    let json = serde_json::to_string(secrets[0].reveal()).unwrap();
    let text = format!(
        "{} {json} k%2F9%2B%22%C3%A9 k%2f9%2b%22%c3%a9 long-key-12345 long-key-1 two+words",
        secrets[0].reveal()
    );
    assert_eq!(
        hide(&text, &secrets),
        "[hidden] \"[hidden]\" [hidden] [hidden] [hidden] [hidden] [hidden]"
    );
    assert_eq!(hide("nothing", &[]), "nothing");
}

/// The gate goes to many threads at once.
#[test]
fn many_can_ask_at_once() {
    let desk = Arc::new(Desk::new());
    std::thread::scope(|scope| {
        let _end = desk.until_a_panic();
        let asking: Vec<_> = (0..20)
            .map(|n| {
                let gate = desk.gate.clone();
                scope.spawn(move || {
                    let name = format!("h{n}.example");
                    let permit =
                        gate.ask(&Context::default(), Wanted::network("x", &[(&name, 443)]));
                    (n, permit.is_ok_and(|p| p.host(&name, 443).is_ok()))
                })
            })
            .collect();
        for _ in 0..20 {
            let question = desk.next_question();
            let even = question.details.hosts.unwrap()[0][1..]
                .split('.')
                .next()
                .unwrap()
                .parse::<u32>()
                .unwrap()
                % 2
                == 0;
            let answer = if even {
                Decision::AllowOnce
            } else {
                Decision::Refuse
            };
            desk.gate.answer(&question.approval_id, answer).unwrap();
        }
        for one in asking {
            let (n, allowed) = one.join().unwrap();
            assert_eq!(allowed, n % 2 == 0, "{n}");
        }
    });
}

#[test]
fn a_file_that_changes_after_the_yes_is_not_handed_over() {
    let desk = Desk::new();
    let context = Context::default();
    let program = desk.program();
    let file = desk.path("part.3mf");
    std::fs::write(&file, "as asked").unwrap();
    let wanted = Wanted::open_in("Open in a program", &program, &file);
    let mut permit = desk.ask(&context, wanted, Decision::AllowOnce).unwrap();
    std::fs::write(&file, "another").unwrap();
    let why = permit.hand_over(&program).unwrap_err();
    assert!(matches!(why, NotAllowed::NotCovered(_)), "{why:?}");
    assert!(!desk.ran());
}
