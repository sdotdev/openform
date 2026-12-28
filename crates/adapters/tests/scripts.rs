//! Every script of the fake agent, in both protocols, through the real thing: a
//! real program, started and ended by `openform-processes`.

#![allow(clippy::unwrap_used, clippy::panic)]

mod desk;

use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use openform_adapters::other::Agreed;
use openform_adapters::{Access, AsksAt, Connection, Launch, Provider, Record};
use openform_contracts::command::CommandError;
use openform_contracts::event::{Context, Draft, Source};
use openform_contracts::kinds::{
    ApprovalOutcome, Body, CloseReason, Decision, ProblemKind, TurnOutcome,
};
use openform_contracts::stream::PreviewOf;
use openform_fake_agent::script::{self, Script, ToolKindName, UserAction};

use desk::{Desk, Wanted, every_provider, protocol};

/// Plays one script as a user who does `action`, and checks what it expects.
fn play(script: &Script, provider: Provider, action: UserAction) {
    let case = format!("{} {provider:?} {action:?}", script.name);
    let expect = &script.expect[&action];
    let desk = Desk::new();
    let agent = desk.open(Wanted::new(provider));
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
    let mut unknown = script.unknown(protocol(provider));
    if provider == Provider::Grok {
        // Its own notices are no news to openform.
        unknown.retain(|name| !name.starts_with("_x.ai/"));
    }
    assert_eq!(seen.unknown, unknown, "{case}");
    let ignored = seen.ignored.iter().map(|(name, why)| (&**name, *why));
    let ignored: Vec<_> = ignored.collect();
    assert_eq!(ignored, script.ignored(protocol(provider)), "{case}");
    if let Some(reply) = script.reply(protocol(provider), action) {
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
            // It asks for nothing.
            ToolKindName::Search => unreachable!("{case}: a look through files asked"),
        }
        // Only OpenCode offers a yes that ends with the session.
        let lasting = provider == Provider::OpenCode && tool.choices.is_none();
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
        for provider in every_provider().filter(|p| script.plays_on(protocol(*p))) {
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
                jobs.push((script.clone(), provider, *action));
            }
        }
    }
    assert!(jobs.len() > 70, "{}", jobs.len());
    desk::in_parallel(jobs, |(script, provider, action)| {
        play(&script, provider, action);
    });
}

#[test]
fn a_command_that_outlives_its_stop_is_ended_with_the_program() {
    for provider in every_provider() {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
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
        assert!(!desk.has("stray.txt"), "{provider:?}");
        // Only the two prompts were ever sent.
        assert_eq!(desk.sent_prompts(), 2, "{provider:?}");
        assert_eq!(desk.closed(), [CloseReason::Ended], "{provider:?}");
        desk.check_order("stray");
    }
}

#[test]
fn a_stop_that_is_obeyed_leaves_the_program_running() {
    for provider in Provider::ALL {
        for script in ["silence", "approve"] {
            let desk = Desk::new();
            let agent = desk.open(Wanted::new(provider));
            let turn = agent.prompt(&format!("fake:{script}")).unwrap();
            desk.wait_for(&turn, |t| {
                (!t.text.is_empty() || !t.asked.is_empty()).then_some(())
            });
            agent.stop().unwrap();
            assert_eq!(desk.closed(), [], "{provider:?} {script}");
            let next = agent.prompt("fake:reply").unwrap();
            let end = desk.wait_for(&next, |t| t.end.clone());
            assert_eq!(end.outcome, TurnOutcome::Completed);
        }
    }
}

/// It works with nobody there, and takes no notice of being told to stop.
#[test]
fn an_agent_that_goes_on_by_itself_is_started_again() {
    let desk = Desk::new();
    let agent = desk.open(Wanted::new(Provider::Grok));
    let session = agent.session().to_owned();
    let turn = agent.prompt("fake:left_running").unwrap();
    let end = desk.wait_for(&turn, |t| t.end.clone());
    assert_eq!(end.outcome, TurnOutcome::Completed);
    desk.wait(|| (desk.greetings() == 2).then_some(()));
    assert_eq!(desk.closed(), [CloseReason::Ended]);
    let told = desk.problems();
    assert_eq!(told.len(), 1, "{told:?}");
    assert!(told[0].contains("npm test"), "{told:?}");
    let next = agent.prompt("fake:reply").unwrap();
    let end = desk.wait_for(&next, |t| t.end.clone());
    assert_eq!(end.outcome, TurnOutcome::Completed);
    assert_eq!(agent.session(), session);
}

/// Nothing is asked of it now, but a command from before goes on.
#[test]
fn stop_between_turns_ends_what_was_left_running() {
    let desk = Desk::new();
    let agent = desk.open(Wanted::new(Provider::Grok));
    let turn = agent.prompt("fake:reply").unwrap();
    desk.wait_for(&turn, |t| t.end.clone());
    agent.stop().unwrap();
    assert_eq!((desk.greetings(), desk.closed()), (1, vec![]));
    let turn = agent.prompt("fake:still_running").unwrap();
    desk.wait_for(&turn, |t| t.end.clone());
    agent.stop().unwrap();
    assert_eq!(desk.closed(), [CloseReason::Ended]);
    let next = agent.prompt("fake:reply").unwrap();
    let end = desk.wait_for(&next, |t| t.end.clone());
    assert_eq!(end.outcome, TurnOutcome::Completed);
    // Once is enough.
    agent.stop().unwrap();
    assert_eq!((desk.greetings(), desk.closed().len()), (2, 1));
}

#[test]
fn an_agent_that_does_not_ask_is_ended_and_the_user_is_told() {
    for provider in every_provider() {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
        let turn = agent.prompt("fake:unasked").unwrap();
        let begun = Instant::now();
        let end = desk.wait_for(&turn, |t| t.end.clone());
        // Long before its command is done.
        assert!(begun.elapsed() < Duration::from_secs(8), "{provider:?}");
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
    for provider in every_provider() {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
        let turn = agent.prompt("Remember this. fake:reply").unwrap();
        desk.wait_for(&turn, |t| t.end.clone());
        let session = agent.session().to_owned();
        agent.close();
        let agent = desk.open(Wanted {
            resume: Some(session.clone()),
            ..Wanted::new(provider)
        });
        assert_eq!(agent.session(), session);
        let turn = agent.prompt("fake:recall").unwrap();
        desk.wait_for(&turn, |t| t.end.clone());
        assert_eq!(desk.turn(&turn).text, "Remember this. fake:reply");

        // Where nothing is kept of it there is nothing to lose, so it begins anew.
        let anew = desk.open(Wanted {
            resume: Some("not-there".into()),
            ..Wanted::new(provider)
        });
        assert_ne!(anew.session(), "not-there");
        assert_eq!(anew.name().as_deref(), Some(anew.session()));
        let last = desk.bodies().into_iter().rev().find_map(|body| match body {
            Body::SessionReady(ready) => Some(ready.resumed),
            _ => None,
        });
        assert_eq!(last, Some(false));
    }
}

#[test]
fn a_program_that_does_not_start_properly_says_so_in_time() {
    for provider in every_provider() {
        for (how, said) in [("hang", "in time"), ("exit", "ended by itself")] {
            let desk = Desk::new();
            desk::build();
            let begun = Instant::now();
            let why = desk
                .try_open(Wanted {
                    args: vec!["--start", how],
                    ..Wanted::new(provider)
                })
                .err()
                .unwrap();
            assert!(why.message.contains(said), "{provider:?} {how}: {why:?}");
            let reason = why.message.contains("told to fail at the start");
            assert_eq!(reason, how == "exit", "{why:?}");
            assert!(!why.next_step.is_empty());
            assert!(begun.elapsed() < Duration::from_secs(12), "{how}");
        }
        // One wrong line is no reason to give up, and it is not hidden either.
        let desk = Desk::new();
        desk.open(Wanted {
            args: vec!["--start", "garbage"],
            ..Wanted::new(provider)
        });
        let kept = desk.bodies().into_iter().find_map(|body| match body {
            Body::ProviderUnknown(unknown) => Some(unknown.name),
            _ => None,
        });
        assert_eq!(kept.as_deref(), Some(script::NOT_JSON), "{provider:?}");
        let desk = Desk::new();
        let why = desk.try_open(Wanted {
            program: Some(desk.work().join("not-there")),
            ..Wanted::new(provider)
        });
        assert!(why.err().unwrap().next_step.contains("installed"));
    }
}

/// This answer goes to the screen by another way than the history.
#[test]
fn why_it_did_not_start_never_holds_the_key() {
    let desk = Desk::new();
    desk::build();
    let mut start = desk.start(Wanted {
        args: vec!["--start", "exit"],
        ..Wanted::new(Provider::Claude)
    });
    // The words that openform says then stand in for a key.
    let environment = start.program.environment;
    start.program.environment = environment.with("ANTHROPIC_API_KEY", "ended by itself");
    let agent = Connection::open(start).unwrap();
    let why = agent.session().unwrap_err();
    assert!(why.message.contains("[hidden]"), "{why:?}");
    assert!(!why.message.contains("ended by itself"), "{why:?}");
}

#[test]
fn nor_the_key_of_the_tools() {
    let desk = Desk::new();
    desk::build();
    let start = desk.start(Wanted {
        args: vec!["--start", "exit"],
        asks: Some(AsksAt {
            folder: "nowhere".into(),
            // The same stand-in, for the key of openform's own tools.
            key: "ended by itself".into(),
        }),
        ..Wanted::new(Provider::Claude)
    });
    let agent = Connection::open(start).unwrap();
    let why = agent.session().unwrap_err();
    assert!(why.message.contains("[hidden]"), "{why:?}");
    assert!(!why.message.contains("ended by itself"), "{why:?}");
}

#[test]
fn without_a_sign_in_nothing_is_sent() {
    let signed_out = |provider| Wanted {
        args: vec!["--account", "signed-out"],
        ..Wanted::new(provider)
    };
    let desk = Desk::new();
    let agent = desk.open(signed_out(Provider::Codex));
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
    let why = desk.try_open(signed_out(Provider::OpenCode)).err().unwrap();
    assert!(why.next_step.contains("Sign in"), "{why:?}");
}

#[test]
fn an_agent_that_goes_quiet_is_reported_once_and_not_ended() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let mut wanted = Wanted::new(provider);
        wanted.limits.silence = Duration::from_millis(300);
        let agent = desk.open(wanted);
        let turn = agent.prompt("fake:silence").unwrap();
        let quiet = |desk: &Desk| {
            let all = desk.problems();
            all.iter().filter(|p| p.contains("said nothing")).count()
        };
        // A slow computer can be quiet for so long before the first word as well.
        desk.wait_for(&turn, |t| (!t.text.is_empty()).then_some(()));
        desk.wait(|| (quiet(&desk) > 0).then_some(()));
        std::thread::sleep(Duration::from_secs(1));
        let told = quiet(&desk);
        std::thread::sleep(Duration::from_secs(1));
        assert_eq!(quiet(&desk), told);
        assert_eq!(desk.turn(&turn).end, None);
        agent.stop().unwrap();
        // A question to the user is not silence.
        let turn = agent.prompt("fake:approve").unwrap();
        desk.wait_for(&turn, |t| t.asked.first().cloned());
        let told = quiet(&desk);
        std::thread::sleep(Duration::from_secs(1));
        assert_eq!(quiet(&desk), told);
    }
}

#[test]
fn an_agent_does_not_work_without_a_record() {
    for provider in Provider::ALL {
        // The answer cannot be recorded, so it is never sent.
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
        let turn = agent.prompt("fake:approve").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        desk.break_record(true);
        let why = agent.answer(&asked.approval_id, Decision::AllowOnce);
        assert!(why.is_err());
        desk.wait(|| agent.is_closed().then_some(()));
        assert!(!desk.has("approved.txt"));

        // A prompt that cannot be recorded is not sent either.
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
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
    for provider in Provider::ALL {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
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
    for provider in Provider::ALL {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(provider));
        let turn = agent.prompt("fake:stop_leaves_command").unwrap();
        let asked = desk.wait_for(&turn, |t| t.asked.first().cloned());
        agent
            .answer(&asked.approval_id, Decision::AllowOnce)
            .unwrap();
        desk.wait_for(&turn, |_| desk.has("begun.txt").then_some(()));
        let begun = Instant::now();
        agent.close();
        assert!(begun.elapsed() < Duration::from_secs(6), "{provider:?}");
        let end = desk.turn(&turn).end.unwrap();
        assert_eq!(end.outcome, TurnOutcome::Stopped);
        assert_eq!(desk.closed(), [CloseReason::Closed]);
        desk.check_order("close");
        std::thread::sleep(Duration::from_secs(6));
        assert!(!desk.has("stray.txt"), "{provider:?}");
    }
}

#[test]
fn the_providers_have_one_name_each() {
    for provider in Provider::ALL {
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
    place(&harmless).open(Wanted::new(Provider::OpenCode));
    for file in harmful {
        let desk = place(&[file]);
        let why = desk
            .try_open(Wanted::new(Provider::OpenCode))
            .err()
            .unwrap();
        assert!(
            why.message.contains("before it can ask"),
            "{file:?}: {why:?}"
        );
        assert!(!desk.has_run(), "{file:?}: it was started");
        assert!(desk.starts.questions().is_empty(), "asked for nothing");
        // Codex does not look at these.
        desk.open(Wanted::new(Provider::Codex));
    }
}

#[test]
fn a_plugin_is_found_by_every_way_to_the_folder() {
    let desk = Desk::new();
    let plugin = desk.home().join("outer/.opencode/plugin/a.js");
    let inner = desk.home().join("outer/sub");
    std::fs::create_dir_all(plugin.parent().unwrap()).unwrap();
    std::fs::create_dir_all(&inner).unwrap();
    let opencode = Provider::OpenCode;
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

/// Antigravity runs these at once, from four folders, and no setting stops it.
#[test]
fn antigravity_is_not_started_where_a_project_would_run_something() {
    let file = |name: &str| {
        let desk = Desk::new();
        let path = desk.work().join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "{}").unwrap();
        desk
    };
    for folder in [".agents", ".agent", "_agents", "_agent"] {
        for name in [
            "hooks.json",
            "mcp_config.json",
            "plugins.json",
            "plugins/x/plugin.json",
        ] {
            let desk = file(&format!("{folder}/{name}"));
            let why = desk.try_open(Wanted::new(Provider::Gemini)).err().unwrap();
            assert!(why.message.contains("before it can ask"), "{why:?}");
            assert!(!desk.has_run(), "{folder}/{name}: it was started");
        }
        file(&format!("{folder}/skills/x/SKILL.md")).open(Wanted::new(Provider::Gemini));
    }
}

/// An agent could change openform's own rules for its program, if the user lets it
/// write there, and a word typed as a prompt can make Grok Build trust a project for
/// good. Nothing of that is there at the next start, and the sign-in and the sessions
/// are.
#[test]
fn the_rules_hold_again_and_nothing_else_runs_at_every_start() {
    for (provider, rules, foreign, kept) in [
        (
            Provider::Gemini,
            &[
                "antigravity-cli/settings.json",
                "config/hooks.json",
                "config/mcp_config.json",
            ][..],
            &[
                "config/plugins/x/hooks.json",
                "config/plugins.json",
                "config/skills/x/SKILL.md",
                "config/config.json",
                "antigravity-cli/plugins/x/plugin.json",
                "antigravity-cli/mcp_config.json",
                "antigravity-cli/new.json",
                "GEMINI.md",
                "hooks.json",
                "extensions/x/x.json",
            ][..],
            &[
                "antigravity-cli/antigravity-oauth-token",
                "antigravity-cli/oauth_creds.json",
                "antigravity-cli/conversations/x.db",
                "antigravity-cli/brain/x/task.md",
            ][..],
        ),
        (
            Provider::Grok,
            &["config.toml", "openform-asks/hooks/hooks.json"],
            &[
                "hooks/x.json",
                "trusted_folders.toml",
                "plugins/x/plugin.json",
                "installed-plugins/x/hooks/hooks.json",
                "openform-asks/skills/x/SKILL.md",
                "openform-asks/hooks/more.json",
                "managed_config.toml",
                "requirements.toml",
                "settings.json",
                "agents/x.md",
                "new.toml",
            ],
            &["auth.json", "sessions/x/chat.jsonl"],
        ),
    ] {
        let desk = Desk::new();
        let other = desk.own().join("account/auth.json");
        let own = desk.own().join("key");
        desk.open(Wanted::new(provider)).close();
        let read = |file: &str| std::fs::read_to_string(own.join(file)).unwrap();
        let before: Vec<_> = rules.iter().map(|file| read(file)).collect();
        for file in [rules, foreign, kept].concat() {
            let file = own.join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "loose").unwrap();
        }
        std::fs::create_dir_all(other.parent().unwrap()).unwrap();
        std::fs::write(&other, "loose").unwrap();
        desk.open(Wanted::new(provider)).close();
        for (file, rule) in rules.iter().zip(before) {
            assert_eq!(read(file), rule, "{file}");
        }
        for file in foreign {
            assert!(!own.join(file).exists(), "{provider:?} {file}");
        }
        for file in kept {
            assert_eq!(read(file), "loose", "{provider:?}");
        }
        // The account has a folder of its own, which a start with a key leaves alone.
        assert!(other.exists());
        #[cfg(unix)]
        {
            // What a link leads to is the user's.
            let mine = desk.work().join("mine");
            std::fs::create_dir(&mine).unwrap();
            std::fs::write(mine.join("x"), "").unwrap();
            for name in ["hooks", "config"] {
                let _ = std::fs::remove_dir_all(own.join(name));
                std::os::unix::fs::symlink(&mine, own.join(name)).unwrap();
            }
            desk.open(Wanted::new(provider)).close();
            assert_eq!(std::fs::read_dir(&mine).unwrap().count(), 1);
        }
    }
}

/// Each start writes the settings. Two at the same moment, one with the key and one
/// with the account, must not get each other's.
#[test]
fn a_key_and_an_account_never_share_settings() {
    let desk = Desk::new();
    let settings = |access: &str| {
        let file = desk
            .own()
            .join(access)
            .join("antigravity-cli/settings.json");
        std::fs::read_to_string(file).unwrap()
    };
    let start = |access| Wanted {
        access,
        ..Wanted::new(Provider::Gemini)
    };
    let one = desk.begin(start(Access::Key));
    let two = desk.begin(start(Access::Account));
    one.0.session().unwrap();
    two.0.session().unwrap();
    assert!(settings("key").contains(r#""modelProvider":"gemini""#));
    assert!(settings("account").contains(r#""modelProvider":"""#));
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
        let agent = desk.begin(Wanted::new(Provider::OpenCode));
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
    desk.open(Wanted::new(Provider::OpenCode));
    let [question] = &desk.starts.questions()[..] else {
        panic!("{:?}", desk.starts.questions());
    };
    let told = question.details.extra_access.clone().unwrap().join("\n");
    assert!(told.contains("OpenCode has no sandbox"), "{told}");
    assert!(told.contains("cannot confirm that OpenCode asks"), "{told}");
    // Codex confirms that it asks. Its sandbox depends on the computer.
    let desk = Desk::new();
    desk.open(Wanted::new(Provider::Codex));
    let question = desk.starts.questions().remove(0);
    let told = question.details.extra_access.unwrap_or_default().join("\n");
    assert!(!told.contains("cannot confirm"), "{told}");
    let has_sandbox = Provider::Codex.sandbox() == openform_gate::Sandbox::Maker;
    assert_eq!(told.contains("Codex has no sandbox"), !has_sandbox);
}

#[test]
fn the_user_may_take_longer_than_the_program_may() {
    let desk = Desk::new();
    desk::build();
    desk.starts.answer(None);
    let mut wanted = Wanted::new(Provider::OpenCode);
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
    let agent = desk.begin(Wanted::new(Provider::OpenCode));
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
    let agent = desk.begin(Wanted::new(Provider::OpenCode));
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

/// A program of the user's own, which is the fake agent. It starts in `beside`.
fn own_agent(desk: &Desk) -> (std::path::PathBuf, Wanted) {
    let dir = desk.dir.path();
    let path = dir.join(format!("mine{}", std::env::consts::EXE_SUFFIX));
    let fake = openform_fake_agent::build().unwrap();
    // Not a copy, which could still be open for writing when another test starts it.
    std::fs::hard_link(&fake, &path)
        .or_else(|_| std::fs::copy(&fake, &path).map(drop))
        .unwrap();
    let beside = dir.join("beside");
    std::fs::create_dir_all(&beside).unwrap();
    let args = ["acp", "--state", "state", "--log", "log"].map(|arg| match arg {
        "state" | "log" => dir.join(arg).to_str().unwrap().to_owned(),
        arg => arg.to_owned(),
    });
    let agreed = Agreed::by_hand("mine", "Mine", &path, &args).unwrap();
    let mut launch = Launch::of(path.clone());
    launch.starts_in = Some(beside);
    let mut wanted = Wanted::new(agreed.provider());
    wanted.sha256 = agreed.only().map(str::to_owned);
    wanted.exact = Some(agreed.program(launch, desk.folder(), &Default::default()));
    (path, wanted)
}

/// Such as npx, which runs what it finds in the folder that it starts in.
#[test]
fn an_agent_can_start_beside_the_project_and_work_in_it() {
    let desk = Desk::new();
    let agent = desk.open(own_agent(&desk).1);
    let asked = desk.starts.questions().pop().unwrap().details;
    assert!(asked.folder.unwrap().ends_with("beside"));
    let access = asked.extra_access.unwrap().join("\n");
    let place = format!("It works in {}", desk.work().display());
    assert!(access.contains(&place), "{access}");
    let log = desk.log();
    let told = serde_json::to_string(&desk.work()).unwrap();
    assert!(log.contains(&format!("\"cwd\":{told}")), "{log}");
    let turn = agent.prompt("fake:edit").unwrap();
    let asked = desk.wait_for(&turn, |seen| seen.asked.first().cloned());
    agent
        .answer(&asked.approval_id, Decision::AllowOnce)
        .unwrap();
    let end = desk.wait_for(&turn, |seen| seen.end.clone());
    assert_eq!(end.outcome, TurnOutcome::Completed);
    assert!(desk.has("notes.txt"));
}

/// The user agreed to one file. openform starts it again after such a Stop, and by
/// then another one can be in its place.
#[test]
fn a_program_that_changed_does_not_start_again_after_a_stop() {
    let desk = Desk::new();
    let (path, wanted) = own_agent(&desk);
    let agent = desk.open(wanted);
    let turn = agent.prompt("fake:stop_ignored").unwrap();
    desk.wait(|| (desk.sent_prompts() == 1).then_some(()));
    // One that runs cannot be written over, but it can be moved.
    std::fs::rename(&path, path.with_extension("old")).unwrap();
    std::fs::write(&path, "another").unwrap();
    agent.stop().unwrap();
    assert!(desk.turn(&turn).end.is_some());
    desk.wait(|| agent.is_closed().then_some(()));
    let told = desk.problems().pop().unwrap();
    assert!(told.contains("has changed since you added it"), "{told}");
    // Nobody was asked about the other one.
    assert_eq!(desk.starts.questions().len(), 1);
    assert_eq!(desk.greetings(), 1);
}

/// A yes is for one start. After a Stop that ended the program, the user is asked
/// again, and told why. Stop does not wait for that.
#[test]
fn a_start_after_a_stop_passes_the_gate_again() {
    for answer in [Decision::AllowOnce, Decision::Refuse] {
        let desk = Desk::new();
        let agent = desk.open(Wanted::new(Provider::OpenCode));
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

/// The screen sends what waits as soon as it reads that the agent is ready.
#[test]
fn whoever_reads_that_it_is_ready_can_send_at_once() {
    #[derive(Default)]
    struct Reader {
        agent: OnceLock<Arc<Connection>>,
        could_send: Mutex<Vec<bool>>,
    }
    impl Record for Reader {
        fn add(&self, events: Vec<Draft>) -> Result<(), CommandError> {
            if events
                .iter()
                .any(|e| matches!(e.body, Body::SessionReady(_)))
            {
                let is_ready = self.agent.get().unwrap().is_ready();
                self.could_send.lock().unwrap().push(is_ready);
            }
            Ok(())
        }
        fn text(
            &self,
            _: Source,
            _: &Context,
            _: PreviewOf,
            _: &str,
            _: &str,
        ) -> Result<(), CommandError> {
            Ok(())
        }
    }
    desk::build();
    let desk = Desk::new();
    desk.starts.answer(None);
    let reader = Arc::new(Reader::default());
    let mut start = desk.start(Wanted::new(Provider::OpenCode));
    start.record = reader.clone();
    let agent = Arc::new(Connection::open(start).unwrap());
    assert!(reader.agent.set(agent.clone()).is_ok());
    let asked = desk.wait(|| desk.starts.questions().pop());
    let gate = desk.starts.gate();
    gate.answer(&asked.approval_id, Decision::AllowOnce)
        .unwrap();
    agent.session().unwrap();
    assert_eq!(*reader.could_send.lock().unwrap(), [true]);
}
