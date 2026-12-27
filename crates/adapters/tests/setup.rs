//! What a setup screen is told, with the fake agent in every state.

#![allow(clippy::unwrap_used, clippy::panic)]

mod desk;

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use openform_adapters::Provider;
use openform_adapters::setup::{self, Crew, Found, State};
use openform_contracts::kinds::AccountStatus;
use openform_processes::{Environment, Program};

use desk::{Desk, Wanted};

const PATIENCE: Duration = Duration::from_secs(30);

fn wanted(provider: Provider, args: &[&'static str]) -> Wanted {
    Wanted {
        args: args.to_vec(),
        ..Wanted::new(provider)
    }
}

/// What the test button gives, when its AI plays this script.
fn tried(desk: &Desk, provider: Provider, script: &'static str) -> Found {
    let start = desk.start(wanted(provider, &["--script", script]));
    let found = setup::try_out(start, &[], PATIENCE);
    // Nothing of a check is in the user's history.
    assert!(desk.bodies().is_empty());
    found
}

#[test]
fn a_look_sends_no_prompt() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let found = setup::look(desk.start(Wanted::new(provider)), &[]);
        assert_eq!(found.state, State::Ready, "{provider:?}: {found:?}");
        assert!(found.version.is_some() && found.reply.is_none());
        // The fake is not the version that was tested.
        assert!(!found.tested, "{provider:?}: {found:?}");
        assert!(desk.log().contains("initialize"));
        assert_eq!(desk.sent_prompts(), 0);
        assert!(desk.bodies().is_empty());
    }
}

#[test]
fn a_missing_file_is_not_installed_and_nothing_starts() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let there = desk.work().join("there");
        fs::write(&there, "").unwrap();
        let start = desk.start(Wanted::new(provider));
        let found = setup::look(start, &[there, desk.work().join("not-there")]);
        assert_eq!(found.state, State::NotInstalled);
        assert_eq!(desk.log(), "");
    }
}

#[test]
fn signed_out_is_told_before_a_prompt() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let start = desk.start(wanted(provider, &["--account", "signed-out"]));
        let found = setup::look(start, &[]);
        assert_eq!(found.state, State::SignedOut, "{provider:?}: {found:?}");
        let start = desk.start(wanted(provider, &["--account", "signed-out"]));
        let found = setup::try_out(start, &[], PATIENCE);
        assert_eq!(found.state, State::SignedOut, "{provider:?}: {found:?}");
        assert_eq!(desk.sent_prompts(), 0);
    }
    let desk = Desk::new();
    let start = desk.start(wanted(Provider::Codex, &["--account", "signed-in"]));
    assert_eq!(setup::look(start, &[]).account, AccountStatus::SignedIn);
}

#[test]
fn the_test_shows_that_its_ai_answers() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let found = tried(&desk, provider, "reply");
        assert_eq!(found.state, State::Ready, "{provider:?}: {found:?}");
        assert!(found.reply.is_some());
        assert_eq!(desk.sent_prompts(), 1);
    }
}

#[test]
fn a_used_up_plan_is_limited_and_a_failure_is_broken() {
    let desk = Desk::new();
    let found = tried(&desk, Provider::Codex, "usage_limit");
    assert_eq!(found.state, State::Limited, "{found:?}");
    for provider in Provider::ALL {
        for script in ["failure", "crash"] {
            let found = tried(&Desk::new(), provider, script);
            assert_eq!(found.state, State::Broken, "{provider:?}: {found:?}");
            assert!(found.says.is_some());
        }
        let desk = Desk::new();
        let start = desk.start(Wanted {
            program: Some(desk.work().join("not-there")),
            ..Wanted::new(provider)
        });
        let found = setup::look(start, &[]);
        assert_eq!(found.state, State::Broken);
        assert!(found.says.unwrap().contains("installed"));
    }
}

#[test]
fn an_ai_that_says_nothing_does_not_hold_the_screen() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let start = desk.start(wanted(provider, &["--script", "silence"]));
        let begun = Instant::now();
        let found = setup::try_out(start, &[], Duration::from_millis(500));
        assert!(begun.elapsed() < Duration::from_secs(15));
        assert_eq!(found.state, State::Broken, "{found:?}");
        assert!(found.says.unwrap().contains("did not say why"));
    }
}

/// The user pressed "test". That is no yes to anything else.
#[test]
fn a_test_allows_nothing() {
    for provider in Provider::ALL {
        let desk = Desk::new();
        let start = desk.start(wanted(provider, &["--script", "approve"]));
        setup::try_out(start, &[], PATIENCE);
        assert_eq!(desk.sent_prompts(), 1);
        let files: Vec<_> = fs::read_dir(desk.work()).unwrap().collect();
        assert!(files.is_empty(), "{provider:?}: {files:?}");
    }
}

#[test]
fn signing_out_removes_only_what_is_openforms() {
    let desk = Desk::new();
    let mine = desk.home().join("mine");
    for provider in Provider::ALL {
        for folder in [desk.own(), desk.home()] {
            fs::create_dir_all(&folder).unwrap();
        }
        fs::write(desk.own().join("sign-in"), "").unwrap();
        fs::write(&mine, "").unwrap();
        let has = provider.has_own_folder();
        assert_eq!(provider.sign_out(&desk.own()).unwrap(), has);
        assert_eq!(desk.own().exists(), !has);
        assert!(mine.exists());
        if has {
            assert!(!provider.sign_out(&desk.own()).unwrap());
        }
    }
}

#[test]
fn sign_in_uses_the_folder_that_the_agent_uses() {
    let desk = Desk::new();
    let plain = || Program {
        path: "/x".into(),
        args: vec!["first".into()],
        folder: desk.work(),
        environment: Environment::default(),
    };
    let args = |provider: Provider| {
        let program = provider.sign_in(plain(), &desk.own())?;
        Some((program.args.clone(), format!("{:?}", program.environment)))
    };
    let own = desk.own();
    assert!(args(Provider::Claude).is_none());
    assert_eq!(args(Provider::Codex).unwrap().0, ["first", "login"]);
    let gemini = args(Provider::Gemini).unwrap().0;
    let after = gemini.iter().skip_while(|arg| *arg != "--gemini-dir");
    assert_eq!(after.collect::<Vec<_>>()[1], own.as_os_str());
    assert!(args(Provider::Grok).unwrap().1.contains("GROK_HOME"));
}

#[test]
fn what_nobody_read_is_off_and_says_so() {
    for provider in Provider::ALL {
        let facts = provider.facts();
        assert_eq!(facts.terms_read.is_some(), facts.on_by_default);
        assert!(facts.links.iter().all(|link| link.starts_with("https://")));
    }
    assert!(!Provider::Grok.facts().on_by_default);
    let Crew::KeyUnlessAgreed(warning) = Provider::Gemini.facts().crew else {
        panic!("a crew must not use a Google plan unasked");
    };
    for word in ["2026", "banned", "your Google account"] {
        assert!(warning.contains(word), "{warning}");
    }
}

#[test]
fn claude_code_is_found_where_its_installers_put_it() {
    let desk = Desk::new();
    let name = if cfg!(windows) {
        "claude.exe"
    } else {
        "claude"
    };
    let make = |folder: PathBuf| {
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join(name), "").unwrap();
        folder.join(name)
    };
    let usual = make(desk.home().join(".local/bin"));
    let find = |path: &PathBuf| setup::installed_claude(path.as_os_str(), &desk.home());
    assert_eq!(find(&desk.work()), Some(usual));
    let folder = desk.work().join("bin");
    let first = make(folder.clone());
    assert_eq!(find(&folder), Some(first));
    // A folder that depends on where openform is could be a project's own.
    #[cfg(unix)]
    {
        let here = std::env::current_dir().unwrap();
        let up: PathBuf = here.components().skip(1).map(|_| "..").collect();
        let same = up.join(folder.strip_prefix("/").unwrap());
        assert!(same.join(name).is_file());
        assert_eq!(find(&same), find(&desk.work()));
    }
}
