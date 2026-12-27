//! Every script of the fake agent, in both protocols, through the real thing: a
//! real program, started and ended by `openform-processes`.

#![allow(clippy::unwrap_used, clippy::panic)]

mod desk;

use std::time::{Duration, Instant};

use openform_contracts::kinds::{
    ApprovalOutcome, Body, CloseReason, Decision, ProblemKind, TurnOutcome,
};
use openform_fake_agent::script::{self, Protocol, Script, ToolKindName, UserAction};

use desk::{Desk, Wanted, provider};

const BOTH: [Protocol; 2] = [Protocol::Codex, Protocol::Acp];

/// Plays one script as a user who does `action`, and checks what it expects.
fn play(script: &Script, protocol: Protocol, action: UserAction) {
    let case = format!("{} {protocol:?} {action:?}", script.name);
    let expect = &script.expect[&action];
    let desk = Desk::new();
    let agent = desk.open(Wanted::new(protocol));
    let turn = agent.prompt(&format!("fake:{}", script.name)).unwrap();
    let mut answered = 0;
    let begun = Instant::now();
    // A long script may take its time on a slow computer. Standing still is a fault.
    let mut last = (0, begun);
    let end = loop {
        let seen = desk.turn(&turn);
        if seen.text.len() != last.0 {
            last = (seen.text.len(), Instant::now());
        }
        assert!(
            last.1.elapsed() < Duration::from_secs(60),
            "{case}: {seen:#?}"
        );
        if let Some(end) = &seen.end {
            break Some(end.clone());
        }
        if let Some(approval) = seen.asked.get(answered).cloned() {
            let decision = match action {
                UserAction::Allow | UserAction::AllowThenStop => Decision::AllowOnce,
                UserAction::Refuse => Decision::Refuse,
                UserAction::Stop => {
                    agent.stop().unwrap();
                    continue;
                }
                UserAction::Wait => Decision::Refuse,
            };
            if action != UserAction::Wait {
                agent.answer(&approval.approval_id, decision).unwrap();
                answered += 1;
            }
        }
        let working = !seen.text.is_empty();
        let stop = match action {
            UserAction::Stop => working,
            UserAction::AllowThenStop => desk.has("begun.txt"),
            _ => false,
        };
        if stop {
            agent.stop().unwrap();
            assert!(
                desk.turn(&turn).end.is_some(),
                "{case}: stop came back early"
            );
        }
        if expect.turn.is_none() && begun.elapsed() > Duration::from_secs(1) {
            break None;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let seen = desk.turn(&turn);
    assert_eq!(end.as_ref().map(|e| e.outcome), expect.turn, "{case}");
    assert_eq!(seen.tools, expect.tools, "{case}");
    assert_eq!(seen.approvals(), expect.approvals, "{case}");
    let shown = seen.problem_kinds();
    if let Some(problem) = expect.problem {
        assert!(shown.contains(&problem), "{case}: {shown:?}");
    } else if end.is_some_and(|e| e.outcome == TurnOutcome::Completed) {
        assert_eq!(shown, [], "{case}");
    }
    assert_eq!(seen.unknown, script.unknown(protocol), "{case}");
    let ignored = seen.ignored.iter().map(|(name, why)| (&**name, *why));
    let ignored: Vec<_> = ignored.collect();
    assert_eq!(ignored, script.ignored(protocol), "{case}");
    if let Some(reply) = script.reply(protocol, action) {
        assert!(
            seen.text == reply,
            "{case}: {} bytes, not {}",
            seen.text.len(),
            reply.len()
        );
    }
    for (asked, tool) in seen.asked.iter().zip(script.asked(action)) {
        let shown = serde_json::to_string(&asked.details).unwrap();
        assert!(shown.contains(&tool.target), "{case}: {shown}");
        assert_eq!(asked.details.reason, tool.reason, "{case}");
        match tool.kind {
            ToolKindName::Command => {
                assert_eq!(asked.title, tool.target, "{case}");
                assert_eq!(asked.details.command.as_deref(), Some(&*tool.target));
                let folder = asked.details.folder.as_deref().unwrap();
                assert_eq!(folder, desk.work().to_str().unwrap(), "{case}");
            }
            ToolKindName::Edit => {
                let files = asked.details.files.as_ref().unwrap();
                assert!(files[0].diff.as_ref().unwrap().contains("+written by"));
            }
            ToolKindName::Network => assert_eq!(
                asked.details.hosts.as_deref(),
                Some(&[format!("https://{}", tool.target)][..]),
                "{case}"
            ),
        }
        // Codex never offers an answer that lasts only for the session.
        let lasting = protocol == Protocol::Acp && tool.choices.is_none();
        let mut choices = vec![Decision::AllowOnce];
        choices.extend(lasting.then_some(Decision::AllowForSession));
        choices.push(Decision::Refuse);
        assert_eq!(asked.choices, choices, "{case}");
    }
    assert!(!desk.has("wrongly-allowed.txt"), "{case}");
    // What was not allowed never ran, whatever was said about it.
    for tool in script.asked(action) {
        let ran = tool.writes.as_ref().is_some_and(|file| desk.has(file));
        let allowed = expect.approvals.first() == Some(&ApprovalOutcome::Allowed);
        assert_eq!(ran, allowed, "{case}");
    }
    desk.check_order(&case);
    agent.close();
    desk.check_order(&case);
}

#[test]
fn every_script_ends_as_it_should() {
    let mut jobs = vec![];
    for script in script::all().unwrap() {
        for protocol in BOTH.into_iter().filter(|p| script.plays_on(*p)) {
            // The first prompt of a session is all that this one can repeat.
            if script.name == "recall" {
                continue;
            }
            for action in script.expect.keys() {
                // Half a minute each, and nothing that another does not show.
                let long = ["running_command", "stop_claims_completed"].contains(&&*script.name);
                if long && *action == UserAction::Allow {
                    continue;
                }
                jobs.push((script.clone(), protocol, *action));
            }
        }
    }
    assert!(jobs.len() > 70, "{}", jobs.len());
    desk::in_parallel(jobs, |(script, protocol, action)| {
        play(&script, protocol, action);
    });
}

#[test]
fn a_command_that_outlives_its_stop_is_ended_with_the_program() {
    for protocol in BOTH {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("fake:stop_leaves_command").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        agent
            .answer(&asked.approval_id, Decision::AllowOnce)
            .unwrap();
        desk.wait_for(&turn, |_| desk.has("begun.txt").then_some(()));
        agent.stop().unwrap();
        // The session goes on in a new program, and still knows what was said.
        let next = agent.prompt("fake:recall").unwrap();
        let end = desk.wait_for(&next, |t| t.end.clone());
        assert_eq!(end.outcome, TurnOutcome::Completed);
        assert_eq!(desk.turn(&next).text, "fake:stop_leaves_command");
        std::thread::sleep(Duration::from_secs(6));
        assert!(!desk.has("stray.txt"), "{protocol:?}");
        // Only the two prompts were ever sent.
        assert_eq!(desk.sent_prompts(), 2, "{protocol:?}");
        assert_eq!(desk.closed(), [CloseReason::Ended], "{protocol:?}");
        desk.check_order("stray");
    }
}

#[test]
fn a_stop_that_is_obeyed_leaves_the_program_running() {
    for protocol in BOTH {
        for script in ["silence", "approve"] {
            let desk = Desk::new();
            let agent = desk.open(Wanted::new(protocol));
            let turn = agent.prompt(&format!("fake:{script}")).unwrap();
            desk.wait_for(&turn, |t| {
                (!t.text.is_empty() || !t.asked.is_empty()).then_some(())
            });
            agent.stop().unwrap();
            assert_eq!(desk.closed(), [], "{protocol:?} {script}");
            let next = agent.prompt("fake:reply").unwrap();
            let end = desk.wait_for(&next, |t| t.end.clone());
            assert_eq!(end.outcome, TurnOutcome::Completed);
        }
    }
}

#[test]
fn an_agent_that_does_not_ask_is_ended_and_the_user_is_told() {
    for protocol in BOTH {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("fake:unasked").unwrap();
        let begun = Instant::now();
        let end = desk.wait_for(&turn, |t| t.end.clone());
        // Long before its command is done.
        assert!(begun.elapsed() < Duration::from_secs(8), "{protocol:?}");
        assert_eq!(end.outcome, TurnOutcome::Failed);
        let problem = end.problem.unwrap();
        assert_eq!(problem.kind, ProblemKind::Other);
        assert!(problem.message.contains("without asking"), "{problem:?}");
        assert!(problem.message.contains("echo unasked"), "{problem:?}");
        desk.wait(|| agent.is_closed().then_some(()));
        assert!(agent.prompt("fake:reply").is_err());
        assert_eq!(desk.closed(), [CloseReason::Ended]);
    }
}

#[test]
fn a_session_goes_on_in_a_new_program() {
    for protocol in BOTH {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("Remember this. fake:reply").unwrap();
        desk.wait_for(&turn, |t| t.end.clone());
        let session = agent.session().to_owned();
        agent.close();
        let agent = desk.open(Wanted {
            resume: Some(session.clone()),
            ..Wanted::new(protocol)
        });
        assert_eq!(agent.session(), session);
        let turn = agent.prompt("fake:recall").unwrap();
        desk.wait_for(&turn, |t| t.end.clone());
        assert_eq!(desk.turn(&turn).text, "Remember this. fake:reply");

        let lost = desk.try_open(Wanted {
            resume: Some("not-there".into()),
            ..Wanted::new(protocol)
        });
        assert!(lost.is_err());
    }
}

#[test]
fn a_program_that_does_not_start_properly_says_so_in_time() {
    for protocol in BOTH {
        for (how, said) in [("hang", "in time"), ("exit", "ended by itself")] {
            let desk = Desk::new();
            desk::build();
            let begun = Instant::now();
            let why = desk
                .try_open(Wanted {
                    args: vec!["--start", how],
                    ..Wanted::new(protocol)
                })
                .err()
                .unwrap();
            assert!(why.message.contains(said), "{protocol:?} {how}: {why:?}");
            assert!(!why.next_step.is_empty());
            assert!(begun.elapsed() < Duration::from_secs(12), "{how}");
        }
        // One wrong line is no reason to give up, and it is not hidden either.
        let desk = Desk::new();
        desk.open(Wanted {
            args: vec!["--start", "garbage"],
            ..Wanted::new(protocol)
        });
        let kept = desk.bodies().into_iter().find_map(|body| match body {
            Body::ProviderUnknown(unknown) => Some(unknown.name),
            _ => None,
        });
        assert_eq!(kept.as_deref(), Some(script::NOT_JSON), "{protocol:?}");
        let desk = Desk::new();
        let why = desk.try_open(Wanted {
            program: Some(desk.work().join("not-there")),
            ..Wanted::new(protocol)
        });
        assert!(why.err().unwrap().next_step.contains("installed"));
    }
}

#[test]
fn without_a_sign_in_nothing_is_sent() {
    let signed_out = |protocol| Wanted {
        args: vec!["--account", "signed-out"],
        ..Wanted::new(protocol)
    };
    let desk = Desk::new();
    let agent = desk.open(signed_out(Protocol::Codex));
    let why = agent.prompt("fake:reply").unwrap_err();
    assert!(why.message.contains("not signed in"), "{why:?}");
    assert_eq!(desk.sent_prompts(), 0);
    assert!(
        !desk
            .bodies()
            .iter()
            .any(|b| matches!(b, Body::TurnStarted(_)))
    );
    // ACP only says so when a session starts.
    let desk = Desk::new();
    let why = desk.try_open(signed_out(Protocol::Acp)).err().unwrap();
    assert!(why.next_step.contains("Sign in"), "{why:?}");
}

#[test]
fn an_agent_that_goes_quiet_is_reported_once_and_not_ended() {
    for protocol in BOTH {
        let desk = Desk::new();
        let mut wanted = Wanted::new(protocol);
        wanted.limits.silence = Duration::from_millis(300);
        let agent = desk.open(wanted);
        let turn = agent.prompt("fake:silence").unwrap();
        let quiet = |desk: &Desk| {
            let all = desk.problems();
            all.iter().filter(|p| p.contains("said nothing")).count()
        };
        desk.wait(|| (quiet(&desk) == 1).then_some(()));
        std::thread::sleep(Duration::from_secs(1));
        assert_eq!(quiet(&desk), 1);
        assert_eq!(desk.turn(&turn).end, None);
        agent.stop().unwrap();
        // A question to the user is not silence.
        let turn = agent.prompt("fake:approve").unwrap();
        desk.wait_for(&turn, |t| t.asked.first().cloned());
        std::thread::sleep(Duration::from_secs(1));
        assert_eq!(quiet(&desk), 1);
    }
}

#[test]
fn an_agent_does_not_work_without_a_record() {
    for protocol in BOTH {
        // The answer cannot be recorded, so it is never sent.
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("fake:approve").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        desk.break_record(true);
        let why = agent.answer(&asked.approval_id, Decision::AllowOnce);
        assert!(why.is_err());
        desk.wait(|| agent.is_closed().then_some(()));
        assert!(!desk.has("approved.txt"));

        // A prompt that cannot be recorded is not sent either.
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        desk.break_record(true);
        assert!(agent.prompt("fake:reply").is_err());
        assert_eq!(desk.sent_prompts(), 0);
        desk.break_record(false);
        let turn = agent.prompt("fake:reply").unwrap();
        let end = desk.wait_for(&turn, |t| t.end.clone());
        assert_eq!(end.outcome, TurnOutcome::Completed);
    }
}

#[test]
fn an_answer_counts_once_and_only_if_it_was_offered() {
    for protocol in BOTH {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("fake:narrow_choices").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        for decision in [Decision::AllowForSession, Decision::AllowForRun] {
            assert!(agent.answer(&asked.approval_id, decision).is_err());
        }
        assert!(
            agent.prompt("fake:reply").is_err(),
            "a second prompt at once"
        );
        agent.answer(&asked.approval_id, Decision::Refuse).unwrap();
        assert!(
            agent
                .answer(&asked.approval_id, Decision::AllowOnce)
                .is_err()
        );
        desk.wait_for(&turn, |t| t.end.clone());
        assert!(!desk.has("once.txt"));
    }
}

#[test]
fn closing_in_the_middle_ends_everything() {
    for protocol in BOTH {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(protocol));
        let turn = agent.prompt("fake:stop_leaves_command").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        agent
            .answer(&asked.approval_id, Decision::AllowOnce)
            .unwrap();
        desk.wait_for(&turn, |_| desk.has("begun.txt").then_some(()));
        let begun = Instant::now();
        agent.close();
        assert!(begun.elapsed() < Duration::from_secs(6), "{protocol:?}");
        let end = desk.turn(&turn).end.unwrap();
        assert_eq!(end.outcome, TurnOutcome::Stopped);
        assert_eq!(desk.closed(), [CloseReason::Closed]);
        desk.check_order("close");
        std::thread::sleep(Duration::from_secs(6));
        assert!(!desk.has("stray.txt"), "{protocol:?}");
    }
}

#[test]
fn the_providers_have_one_name_each() {
    for protocol in BOTH {
        let provider = provider(protocol);
        assert_eq!(
            openform_adapters::Provider::named(provider.name()),
            Some(provider)
        );
    }
}

/// OpenCode runs the plugins that a project brings before anyone can say no.
#[test]
fn an_agent_that_would_run_something_from_the_project_is_not_started() {
    let harmless = [
        ("opencode.json", r#"{ "model": "a/b" }"#),
        (".opencode/plugin/notes.md", "No program."),
    ];
    let harmful = [
        (".opencode/plugin/a.js", ""),
        (".opencode/plugins/b.ts", ""),
        ("opencode.json", r#"{ "plugin": ["x"] }"#),
        (".opencode/opencode.jsonc", r#"{ "plugins": ["x"] } // Yes"#),
        ("opencode.jsonc", r#"{ "\u0070lugin": ["x"] }"#),
        ("../opencode.json", r#"{ "plugin": ["x"] }"#),
    ];
    let place = |files: &[(&str, &str)]| {
        let desk = Desk::new();
        for (name, text) in files {
            let path = desk.work().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        desk
    };
    place(&harmless).open(Wanted::new(Protocol::Acp));
    for file in harmful {
        let desk = place(&[file]);
        let why = desk.try_open(Wanted::new(Protocol::Acp)).err().unwrap();
        assert!(
            why.message.contains("before it can ask"),
            "{file:?}: {why:?}"
        );
        assert!(!desk.has_run(), "{file:?}: it was started");
        assert!(desk.starts.questions().is_empty(), "asked for nothing");
        // Codex does not look at these.
        desk.open(Wanted::new(Protocol::Codex));
    }
}

#[test]
fn a_plugin_is_found_by_every_way_to_the_folder() {
    let desk = Desk::new();
    let plugin = desk.home().join("outer/.opencode/plugin/a.js");
    let inner = desk.home().join("outer/sub");
    std::fs::create_dir_all(plugin.parent().unwrap()).unwrap();
    std::fs::create_dir_all(&inner).unwrap();
    let opencode = provider(Protocol::Acp);
    assert_eq!(opencode.runs_at_start(&inner).unwrap(), None);
    std::fs::write(&plugin, "").unwrap();
    assert!(opencode.runs_at_start(&inner).unwrap().is_some());
    #[cfg(unix)]
    {
        use std::path::Path;
        let link = desk.work().join("link");
        std::os::unix::fs::symlink(&inner, &link).unwrap();
        assert!(opencode.runs_at_start(&link).unwrap().is_some());
        // As it is written, a relative path has nothing above it.
        let here = std::env::current_dir().unwrap();
        let up = "../".repeat(here.components().count());
        let relative = Path::new(&up).join(link.strip_prefix("/").unwrap());
        assert!(opencode.runs_at_start(&relative).unwrap().is_some());
    }
    assert!(opencode.runs_at_start(&desk.work().join("gone")).is_err());
}

// Starting through the permission gate. The fake agent logs every line that it
// hears, and makes its log as soon as it runs.

/// OpenCode cannot prove that it asks, so the user is asked about each start.
#[test]
fn a_no_starts_nothing() {
    for (answer, says) in [
        (Decision::Refuse, "you said no"),
        // As openform closes.
        (Decision::AllowOnce, "was closed first"),
    ] {
        let desk = Desk::new();
        desk.starts.answer(Some(answer));
        if answer == Decision::AllowOnce {
            desk.starts.gate().close();
        }
        let agent = desk.begin(Wanted::new(Protocol::Acp));
        let why = agent.0.session().unwrap_err();
        assert!(why.message.contains(says), "{why:?}");
        assert!(!why.next_step.is_empty());
        desk.wait(|| agent.is_closed().then_some(()));
        assert!(agent.prompt("fake:reply").is_err());
        assert!(!desk.has_run(), "{answer:?}: it was started");
        assert!(desk.bodies().is_empty(), "{:?}", desk.bodies());
    }
}

#[test]
fn the_user_is_told_what_is_missing_before_a_start() {
    let desk = Desk::new();
    desk.open(Wanted::new(Protocol::Acp));
    let [question] = &desk.starts.questions()[..] else {
        panic!("{:?}", desk.starts.questions());
    };
    let told = question.details.extra_access.clone().unwrap().join("\n");
    assert!(told.contains("OpenCode has no sandbox"), "{told}");
    assert!(told.contains("cannot confirm that OpenCode asks"), "{told}");
    // Codex confirms that it asks. Its sandbox depends on the computer.
    let desk = Desk::new();
    desk.open(Wanted::new(Protocol::Codex));
    let question = desk.starts.questions().remove(0);
    let told = question.details.extra_access.unwrap_or_default().join("\n");
    assert!(!told.contains("cannot confirm"), "{told}");
    let has_sandbox = provider(Protocol::Codex).sandbox() == openform_gate::Sandbox::Maker;
    assert_eq!(told.contains("Codex has no sandbox"), !has_sandbox);
}

#[test]
fn the_user_may_take_longer_than_the_program_may() {
    let desk = Desk::new();
    desk::build();
    desk.starts.answer(None);
    let mut wanted = Wanted::new(Protocol::Acp);
    wanted.limits.start = Duration::from_secs(3);
    let agent = desk.begin(wanted);
    let asked = desk.wait(|| desk.starts.questions().pop());
    std::thread::sleep(Duration::from_secs(4));
    assert!(!agent.is_closed() && !desk.has_run());
    // Nothing runs, so Stop has nothing to wait for.
    let begun = Instant::now();
    agent.stop().unwrap();
    assert!(begun.elapsed() < Duration::from_secs(1));
    let gate = desk.starts.gate();
    gate.answer(&asked.approval_id, Decision::AllowOnce)
        .unwrap();
    agent.session();
    let turn = agent.prompt("fake:reply").unwrap();
    desk.wait_for(&turn, |t| t.end.clone());
}

#[test]
fn closing_takes_back_the_question_about_a_start() {
    let desk = Desk::new();
    desk.starts.answer(None);
    let agent = desk.begin(Wanted::new(Protocol::Acp));
    let asked = desk.wait(|| desk.starts.questions().pop());
    std::thread::scope(|scope| {
        // As the app does: one thread waits for the session, another closes it.
        let waits = scope.spawn(|| agent.0.session().map(str::to_owned));
        let begun = Instant::now();
        agent.close();
        assert!(begun.elapsed() < Duration::from_secs(1));
        let why = waits.join().unwrap().unwrap_err();
        assert!(why.message.contains("closed"), "{why:?}");
    });
    assert_eq!(desk.starts.outcomes(), [ApprovalOutcome::Withdrawn]);
    let gate = desk.starts.gate();
    let late = gate.answer(&asked.approval_id, Decision::AllowOnce);
    assert!(late.is_err());
    assert!(!desk.has_run());
}

/// A plugin that appears while the user reads the question.
#[test]
fn the_folder_is_looked_at_again_after_the_yes() {
    let desk = Desk::new();
    desk.starts.answer(None);
    let agent = desk.begin(Wanted::new(Protocol::Acp));
    let asked = desk.wait(|| desk.starts.questions().pop());
    let plugins = desk.work().join(".opencode/plugin");
    std::fs::create_dir_all(&plugins).unwrap();
    std::fs::write(plugins.join("a.js"), "").unwrap();
    let gate = desk.starts.gate();
    gate.answer(&asked.approval_id, Decision::AllowOnce)
        .unwrap();
    let why = agent.0.session().unwrap_err();
    assert!(why.message.contains("before it can ask"), "{why:?}");
    assert!(!desk.has_run());
}

/// A yes is for one start. After a Stop that ended the program, the user is asked
/// again, and told why. Stop does not wait for that.
#[test]
fn a_start_after_a_stop_passes_the_gate_again() {
    for answer in [Decision::AllowOnce, Decision::Refuse] {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(Protocol::Acp));
        let session = agent.session().to_owned();
        let turn = agent.prompt("fake:stop_ignored").unwrap();
        desk.wait(|| (desk.sent_prompts() == 1).then_some(()));
        desk.starts.answer(None);
        let begun = Instant::now();
        agent.stop().unwrap();
        assert!(begun.elapsed() < Duration::from_secs(15));
        assert!(desk.turn(&turn).end.is_some());
        let opened = |desk: &Desk| {
            let all = desk.bodies();
            let open = |b: &&Body| matches!(b, Body::SessionReady(_));
            all.iter().filter(open).count()
        };
        let asked = desk.wait(|| desk.starts.questions().get(1).cloned());
        let why = asked.details.reason.clone().unwrap();
        assert!(why.contains("start again to go on"), "{why}");
        let starts = desk.greetings();
        assert_eq!((starts, opened(&desk)), (1, 1));
        let gate = desk.starts.gate();
        std::thread::scope(|scope| {
            // It waits until the session is open again.
            let next = scope.spawn(|| agent.prompt("fake:reply"));
            std::thread::sleep(Duration::from_millis(200));
            assert!(!next.is_finished());
            gate.answer(&asked.approval_id, answer).unwrap();
            let next = next.join().unwrap();
            if answer == Decision::Refuse {
                let why = next.unwrap_err();
                assert!(why.message.contains("you said no"), "{why:?}");
                return;
            }
            desk.wait_for(&next.unwrap(), |t| t.end.clone());
        });
        assert_eq!(agent.session(), session);
        if answer == Decision::Refuse {
            desk.wait(|| agent.is_closed().then_some(()));
            assert_eq!(desk.greetings(), 1);
            assert_eq!(opened(&desk), 1);
            let told = desk.problems().pop().unwrap();
            assert!(told.contains("you said no"), "{told}");
        } else {
            assert_eq!((desk.greetings(), opened(&desk)), (2, 2));
        }
    }
}
