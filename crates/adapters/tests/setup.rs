//! What a setup screen is told, with the fake agent in every state.

// One test runs a program without the gate, to see what it is given.
#![allow(clippy::disallowed_methods, clippy::unwrap_used, clippy::panic)]

mod desk;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use openform_adapters::setup::{self, Crew, Found, State};
use openform_adapters::{Access, Connection, Provider};
use openform_contracts::command::ErrorCode;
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
        let found = tried(&desk, provider, "ready");
        assert_eq!(found.state, State::Ready, "{provider:?}: {found:?}");
        assert_eq!(found.reply.as_deref(), Some("Ready."));
        assert_eq!(desk.sent_prompts(), 1);
        // Antigravity gives the error for a wrong key as its reply. Another program
        // may do so in other words.
        let found = tried(&Desk::new(), provider, "reply");
        assert_eq!(found.state, State::Broken, "{provider:?}: {found:?}");
        assert!(found.says.unwrap().contains("not with the word"));
        assert_eq!(found.reply.as_deref(), Some("openform can hear you."));
    }
}

/// Without a sign-in Grok Build opens the browser as soon as it is told to use one.
#[test]
fn a_choice_that_cannot_be_kept_starts_nothing() {
    let cases = [
        // Nothing here, so nobody is signed in.
        (Provider::Grok, Access::Account, None, State::SignedOut),
        (Provider::Grok, Access::Key, None, State::SignedOut),
        (Provider::Claude, Access::Key, None, State::SignedOut),
        (Provider::Gemini, Access::Key, None, State::SignedOut),
        // A key would be used in place of the plan.
        (
            Provider::Grok,
            Access::Account,
            Some("XAI_API_KEY"),
            State::Broken,
        ),
        (
            Provider::Claude,
            Access::Account,
            Some("ANTHROPIC_API_KEY"),
            State::Broken,
        ),
        (
            Provider::Claude,
            Access::Account,
            Some("ANTHROPIC_AUTH_TOKEN"),
            State::Broken,
        ),
        (
            Provider::Gemini,
            Access::Account,
            Some("GEMINI_API_KEY"),
            State::Broken,
        ),
        (
            Provider::Codex,
            Access::Account,
            Some("OPENAI_API_KEY"),
            State::Broken,
        ),
        (Provider::Codex, Access::AsSetUp, None, State::Broken),
        (Provider::Claude, Access::AsSetUp, None, State::Broken),
        (Provider::OpenCode, Access::Key, None, State::Broken),
        (Provider::OpenCode, Access::Account, None, State::Broken),
    ];
    for (provider, access, key, state) in cases {
        let desk = Desk::new();
        let start = || {
            let mut start = desk.start(Wanted {
                access,
                ..Wanted::new(provider)
            });
            start.program.environment = match key {
                Some(name) => Environment::clean().with(name, "none"),
                None => Environment::clean(),
            };
            start
        };
        let found = setup::look(start(), &[]);
        assert_eq!(
            found.state, state,
            "{provider:?} {access:?} {key:?}: {found:?}"
        );
        let agent = Connection::open(start()).unwrap();
        let why = agent.session().unwrap_err();
        assert_eq!(why.code, ErrorCode::NotAllowed, "{why:?}");
        assert!(why.message.contains("was not started"), "{why:?}");
        assert!(found.says.unwrap().contains(&why.next_step));
        assert!(!desk.has_run(), "{provider:?} {access:?} {key:?}");
        // Nor was the user asked about a start that cannot be.
        assert_eq!(desk.starts.questions().len(), 0);
    }
    // With a sign-in it goes on.
    let desk = Desk::new();
    let sign_in = desk.own().join("account/auth.json");
    fs::create_dir_all(sign_in.parent().unwrap()).unwrap();
    fs::write(sign_in, "{}").unwrap();
    let start = desk.start(Wanted {
        access: Access::Account,
        ..Wanted::new(Provider::Grok)
    });
    assert_eq!(setup::look(start, &[]).state, State::Ready);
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
    let own = desk.own().join("account");
    assert!(args(Provider::Claude).is_none());
    assert_eq!(args(Provider::Codex).unwrap().0, ["first", "login"]);
    let gemini = args(Provider::Gemini).unwrap().0;
    let after = gemini.iter().skip_while(|arg| *arg != "--gemini-dir");
    assert_eq!(after.collect::<Vec<_>>()[1], own.as_os_str());
    #[cfg(unix)]
    {
        let mut program = plain();
        program.path = "/bin/sh".into();
        program.args = vec!["-c".into(), "printf %s \"$GROK_HOME\" > at".into()];
        let program = Provider::Grok.sign_in(program, &desk.own()).unwrap();
        let running = desk::launcher(desk.home()).start(&program).unwrap();
        desk.wait(|| running.ended());
        let at = fs::read_to_string(desk.work().join("at")).unwrap();
        assert_eq!(at, own.to_str().unwrap());
    }
    // The program itself is started with the same one.
    for provider in [Provider::Gemini, Provider::Grok] {
        let clean = Environment::clean();
        let place = (&*desk.own(), Access::Account);
        let program = provider.program("/x".into(), vec![], desk.work(), place, clean);
        let is_own =
            |arg: &std::ffi::OsString| arg.to_string_lossy().contains(own.to_str().unwrap());
        assert!(program.args.iter().any(is_own), "{:?}", program.args);
    }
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
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let all = fs::Permissions::from_mode(0o755);
            fs::set_permissions(folder.join(name), all).unwrap();
        }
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

/// The adapter runs whichever Claude Code the user has.
#[test]
fn the_users_own_claude_code_is_asked_for_its_version_first() {
    for (version, good) in [
        (Some("2.1.355 (Claude Code)"), true),
        (Some("2.1.326 (Claude Code)"), false),
        (Some("3.0.0 (Claude Code)"), false),
        (Some(""), false),
        // It says "openform-fake-agent".
        (None, false),
    ] {
        let desk = Desk::new();
        let own = desk
            .home()
            .join(format!("claude{}", std::env::consts::EXE_SUFFIX));
        fs::create_dir_all(desk.home()).unwrap();
        fs::copy(openform_fake_agent::build().unwrap(), &own).unwrap();
        if let Some(version) = version {
            let mut beside = own.clone().into_os_string();
            beside.push(".version");
            fs::write(beside, version).unwrap();
        }
        let start = || {
            desk.start(Wanted {
                speaks_for: Some(own.clone()),
                ..Wanted::new(Provider::Claude)
            })
        };
        let agent = Connection::open(start()).unwrap();
        let opened = agent.session();
        assert_eq!(opened.is_ok(), good, "{version:?}: {opened:?}");
        assert_eq!(desk.has_run(), good, "{version:?}");
        if let Err(why) = opened {
            assert!(why.message.contains("was not started"), "{why:?}");
        }
        // It needs neither the key for that nor the project.
        let mut beside = own.into_os_string();
        beside.push(".asked");
        let asked = fs::read_to_string(beside).unwrap();
        let (folder, names) = asked.split_once('\n').unwrap();
        let same =
            |a: &Path, b: &Path| fs::canonicalize(a).unwrap() == fs::canonicalize(b).unwrap();
        assert!(same(Path::new(folder), &desk.home()), "{folder}");
        assert!(names.contains("PATH") && !names.contains("ANTHROPIC_API_KEY"));
        // One question for both.
        assert_eq!(desk.starts.questions().len(), 1);
    }
}
