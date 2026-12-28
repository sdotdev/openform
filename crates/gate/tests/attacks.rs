//! The attack list. Every one of these has to fail, on every system.
//!
//! Add each new idea here first, and see it succeed or fail before you change
//! anything. Attacks on what is left running are in `crates/processes/tests`.
#![allow(clippy::disallowed_methods, clippy::unwrap_used, clippy::panic)]

mod common;

use std::fs;
use std::path::PathBuf;

use common::{Desk, Done, in_run, link_folder, part as program_part, unlink_folder};
use openform_contracts::event::Context;
use openform_contracts::kinds::{Action, ApprovalOutcome, Decision, ExactProgram};
use openform_contracts::path::ProjectPath;
use openform_gate::{
    Agent, Asking, BadAnswer, Gate, InCrew, NotAllowed, Permit, Refused, Sandbox, Secret, Wanted,
    WorkCopy,
};
use openform_processes::{Caps, Environment};

/// Not a test by itself.
#[test]
fn part() {
    program_part();
}

fn path(text: &str) -> ProjectPath {
    text.parse().unwrap()
}

/// A yes to write in the folder `mine`, beside a folder that is not covered.
fn writer(desk: &Desk) -> Permit {
    let mine = desk.folder("mine");
    fs::write(desk.folder("theirs").join("file"), "theirs").unwrap();
    let wanted = Wanted::write("Save", &[&mine]);
    desk.ask(&Context::default(), wanted, Decision::AllowOnce)
        .unwrap()
}

fn untouched(desk: &Desk) {
    let theirs = desk.path("theirs");
    assert_eq!(fs::read_to_string(theirs.join("file")).unwrap(), "theirs");
    assert_eq!(fs::read_dir(theirs).unwrap().count(), 1);
}

// Out of a folder --------------------------------------------------------------

#[test]
fn a_name_that_leads_out() {
    for name in [
        "../theirs/file",
        "a/../../theirs/file",
        "/etc/passwd",
        "C:\\Windows\\x",
        "C:x",
        "\\\\server\\share",
        "..\\theirs\\file",
        "a//b",
        "file:stream",
        "file::$DATA",
        ".git/config",
        "GIT~1/config",
        "NUL",
        "com1.txt",
        "a.",
        "a ",
        "a\0b",
        "",
    ] {
        assert!(name.parse::<ProjectPath>().is_err(), "{name:?}");
    }
}

#[test]
fn a_link_to_a_folder_outside() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    link_folder(&desk.path("theirs"), &desk.path("mine/way"));
    folder.read(&path("way/file"), 100).unwrap_err();
    folder.write(&path("way/file"), b"x").unwrap_err();
    folder.write(&path("way/new"), b"x").unwrap_err();
    folder.write(&path("way/deep/new"), b"x").unwrap_err();
    folder.remove(&path("way/file")).unwrap_err();
    untouched(&desk);
}

/// A project may hold such a file, so it can be named and read, but not written.
#[test]
fn a_file_that_a_program_would_obey() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    let mine = desk.path("mine");
    for name in [
        ".claude/settings.json",
        "deep/.Codex/config.toml",
        "OPENCO~1/plugins/x.js",
        "OPENCO~1.JSO",
        ".mcp.json",
        "opencode.jsonc",
        ".agents/hooks.json",
        "arm.code-workspace",
        ".cur\u{17F}or/hooks.json",
        ".github/workflows/ci.yml",
        ".vscode/tasks.json",
        ".envrc",
    ] {
        let refused = folder.write(&path(name), b"x").unwrap_err().to_string();
        assert!(refused.contains("nobody may write"), "{refused}");
        assert!(!mine.join(name).exists(), "{name}");
    }
    assert_eq!(fs::read_dir(&mine).unwrap().count(), 0);

    desk.folder("mine/.claude");
    fs::write(mine.join(".claude/settings.json"), "theirs").unwrap();
    let settings = path(".claude/settings.json");
    folder.write(&settings, b"x").unwrap_err();
    folder.remove(&settings).unwrap_err();
    assert_eq!(folder.read(&settings, 100).unwrap(), b"theirs");
}

/// Git and the agent programs obey what is in some folders, so what is written
/// there would run without anyone being asked.
#[test]
fn a_link_to_what_a_program_would_obey() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    for (n, obeyed) in [".claude", ".git", "sub/.opencode", ".openform"]
        .iter()
        .enumerate()
    {
        let real = desk.folder(&format!("mine/{obeyed}"));
        fs::write(real.join("settings"), "theirs").unwrap();
        fs::create_dir(real.join("plugins")).unwrap();
        for (way, to) in [("way", real.clone()), ("deep", real.join("plugins"))] {
            let way = format!("{way}{n}");
            link_folder(&to, &desk.path("mine").join(&way));
            folder
                .write(&path(&format!("{way}/new")), b"x")
                .unwrap_err();
            folder
                .write(&path(&format!("{way}/a/new")), b"x")
                .unwrap_err();
            folder
                .remove(&path(&format!("{way}/settings")))
                .unwrap_err();
        }
        assert_eq!(fs::read_dir(&real).unwrap().count(), 2, "{obeyed}");
        assert_eq!(fs::read_dir(real.join("plugins")).unwrap().count(), 0);
        assert_eq!(fs::read_to_string(real.join("settings")).unwrap(), "theirs");
    }
}

/// The same with links that never name a full path, which are followed inside.
#[cfg(unix)]
#[test]
fn a_short_link_to_what_a_program_would_obey() {
    use std::os::unix::fs::symlink;
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    let real = desk.folder("mine/.claude/plugins");
    desk.folder("mine/plain");
    for (name, to) in [
        ("one", ".claude"),
        ("two", ".claude/plugins"),
        ("three", "two"),
        ("plain/four", "../.claude"),
    ] {
        symlink(to, desk.path("mine").join(name)).unwrap();
        folder
            .write(&path(&format!("{name}/new")), b"x")
            .unwrap_err();
        folder
            .write(&path(&format!("{name}/a/new")), b"x")
            .unwrap_err();
    }
    fs::write(real.join("x"), "theirs").unwrap();
    folder.remove(&path("two/x")).unwrap_err();
    assert_eq!(fs::read_dir(&real).unwrap().count(), 1);
    assert_eq!(fs::read_dir(desk.path("mine/.claude")).unwrap().count(), 1);

    // Two harmless names can make one such place.
    desk.folder("mine/.github/workflows");
    desk.folder("mine/.vscode");
    fs::write(desk.path("mine/.vscode/tasks.json"), "theirs").unwrap();
    symlink(".github", desk.path("mine/hub")).unwrap();
    symlink(".vscode", desk.path("mine/code")).unwrap();
    // Openform's own corner is no place for this either.
    desk.folder("mine/.openform");
    symlink(".openform", desk.path("mine/own")).unwrap();
    folder.write(&path("own/lock"), b"x").unwrap_err();
    folder.write(&path("hub/workflows/a"), b"x").unwrap_err();
    folder.write(&path("code/tasks.json"), b"x").unwrap_err();
    folder.remove(&path("code/tasks.json")).unwrap_err();
    folder.write(&path("hub/notes.md"), b"x").unwrap();

    // Any other link inside still works.
    symlink("plain", desk.path("mine/way")).unwrap();
    folder.write(&path("way/a/new"), b"x").unwrap();
    assert_eq!(fs::read(desk.path("mine/plain/a/new")).unwrap(), b"x");
    folder.remove(&path("way/a/new")).unwrap();
    assert!(!desk.path("mine/plain/a/new").exists());
}

/// The user's own folder can be the first of the two names that are obeyed.
#[test]
fn a_place_of_two_names_that_starts_above_the_folder() {
    let desk = Desk::new();
    let hub = desk.folder("mine/.github");
    let wanted = Wanted::write("Save", &[&hub]);
    let permit = desk
        .ask(&Context::default(), wanted, Decision::AllowOnce)
        .unwrap();
    let folder = &permit.folders()[0];
    folder.write(&path("notes.md"), b"x").unwrap();
    folder.write(&path("workflows/a"), b"x").unwrap_err();
    assert!(!hub.join("workflows").exists());
}

/// A plain folder turns into such a link and back, as fast as it can.
#[cfg(unix)]
#[test]
fn a_link_that_appears_while_openform_writes() {
    use std::os::unix::fs::symlink;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    let real = desk.folder("mine/.claude");
    let way = desk.path("mine/way");
    let done = AtomicBool::new(false);
    let tries = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for round in 1.. {
                if done.load(Ordering::Relaxed) {
                    break;
                }
                // Now and then a whole write must fit in, or nothing is shown.
                let now = tries.load(Ordering::Relaxed);
                while round % 8 == 0
                    && tries.load(Ordering::Relaxed) < now + 2
                    && !done.load(Ordering::Relaxed)
                {
                    std::thread::yield_now();
                }
                // Whoever writes may be making the folder at the same moment.
                let _ = fs::remove_dir_all(&way);
                let _ = symlink(".claude", &way);
                let _ = fs::remove_file(&way);
                let _ = fs::create_dir(&way);
            }
        });
        let _end = Done(&done);
        let begun = std::time::Instant::now();
        let mut written = 0;
        while begun.elapsed().as_millis() < 1500 {
            written += usize::from(folder.write(&path("way/new"), b"x").is_ok());
            tries.fetch_add(1, Ordering::Relaxed);
        }
        assert!(written > 0);
    });
    assert_eq!(fs::read_dir(&real).unwrap().count(), 0);
}

#[test]
fn a_yes_for_a_folder_that_a_program_would_obey() {
    let desk = Desk::new();
    let own = [".openform", "b/.OpenForm/journal"];
    for name in [".claude", ".git/hooks", "a/.codex/rules", own[0], own[1]] {
        let real = desk.folder(name);
        link_folder(&real, &desk.path("harmless"));
        for folder in [&real, &desk.path("harmless")] {
            let wanted = Wanted::write("Save", &[folder]);
            let refused = desk.ask(&Context::default(), wanted, Decision::AllowOnce);
            assert!(matches!(refused, Err(Refused::Unclear(_))), "{refused:?}");
        }
        unlink_folder(&desk.path("harmless")).unwrap();
    }
}

/// Git obeys any folder that holds these three, whatever its name is.
#[test]
fn a_git_repository_under_another_name() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    folder.write(&path("sub/HEAD"), b"x").unwrap();
    folder.write(&path("sub/objects/a"), b"x").unwrap();
    folder
        .write(&path("sub/refs/heads/main"), b"x")
        .unwrap_err();
    folder.write(&path("sub/refs"), b"x").unwrap_err();
    let sub = desk.path("mine/sub");
    assert!(!sub.join("refs").exists());

    // The user's own one is no place to write either.
    fs::create_dir_all(sub.join("refs")).unwrap();
    fs::create_dir_all(sub.join("hooks")).unwrap();
    for name in ["sub/config", "sub/hooks/post-commit"] {
        folder.write(&path(name), b"x").unwrap_err();
        assert!(!desk.path("mine").join(name).exists());
    }
    for inside in [&sub, &sub.join("hooks")] {
        let wanted = Wanted::write("Save", &[inside]);
        let refused = desk.ask(&Context::default(), wanted, Decision::AllowOnce);
        assert!(matches!(refused, Err(Refused::Unclear(_))), "{refused:?}");
    }
    folder.write(&path("beside/config"), b"x").unwrap();

    // One that borrows its settings has only these two.
    folder.write(&path("tree/HEAD"), b"x").unwrap();
    folder.write(&path("tree/commondir"), b"x").unwrap_err();
    fs::write(desk.path("mine/tree/commondir"), "../sub").unwrap();
    let wanted = Wanted::write("Save", &[&desk.path("mine/tree")]);
    let refused = desk.ask(&Context::default(), wanted, Decision::AllowOnce);
    assert!(matches!(refused, Err(Refused::Unclear(_))), "{refused:?}");

    // A robot has a head, and that is a folder.
    desk.folder("mine/robot/objects");
    desk.folder("mine/robot/refs");
    folder.write(&path("robot/head/arm.stl"), b"x").unwrap();
    folder.write(&path("robot/head/eye.stl"), b"x").unwrap();
    folder.write(&path("robot/HEAD"), b"x").unwrap_err();
    for name in ["objects", "refs", "HEAD"] {
        desk.folder(&format!("mine/loud/{name}"));
    }
    folder.write(&path("loud/HEAD/arm.stl"), b"x").unwrap();
    let wanted = Wanted::write("Save", &[&desk.path("mine/loud")]);
    let _ = desk
        .ask(&Context::default(), wanted, Decision::AllowOnce)
        .unwrap();
}

/// The yes was for a harmless folder, which is then given another name.
#[test]
fn a_folder_becomes_one_that_is_obeyed() {
    for name in [".claude", ".openform"] {
        let desk = Desk::new();
        let permit = writer(&desk);
        let folder = &permit.folders()[0];
        folder.write(&path("old"), b"x").unwrap();
        // Windows does not let anyone move a folder that is held open.
        if fs::rename(desk.path("mine"), desk.path(name)).is_ok() {
            folder.write(&path("settings.json"), b"x").unwrap_err();
            folder.remove(&path("old")).unwrap_err();
            assert_eq!(fs::read_dir(desk.path(name)).unwrap().count(), 1);
        }
    }
}

/// Stop is pressed twice. Neither may return while a write still goes on.
#[test]
fn a_second_stop_does_not_wait() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = Wanted::write("Save", &[&desk.folder("mine")]);
    let permit = desk.ask(&context, wanted, Decision::AllowOnce).unwrap();
    let bytes = vec![0; 20_000_000];
    std::thread::scope(|scope| {
        let writes = scope.spawn(|| {
            let folder = &permit.folders()[0];
            while folder.write(&path("big"), &bytes).is_ok() {}
        });
        while !desk.path("mine/big").exists() && !writes.is_finished() {
            std::thread::yield_now();
        }
        let stops: Vec<_> = (0..2)
            .map(|_| {
                scope.spawn(|| {
                    desk.gate.close();
                    let count = || fs::read_dir(desk.path("mine")).unwrap().count();
                    assert_eq!(count(), 1, "it was still writing");
                })
            })
            .collect();
        for stop in stops {
            stop.join().unwrap();
        }
    });
}

/// Also when it is reached by another name.
#[cfg(unix)]
#[test]
fn the_whole_disk_is_not_given_out() {
    let desk = Desk::new();
    let way = desk.path("way");
    std::os::unix::fs::symlink("/", &way).unwrap();
    for name in [std::path::Path::new("/"), &way] {
        let wanted = Wanted::write("Save", &[name]);
        let refused = desk.ask(&Context::default(), wanted, Decision::AllowOnce);
        let why = refused.unwrap_err().to_string();
        assert!(why.contains("whole disk"), "{why}");
    }
}

/// The name leads to one folder when it is asked about, and to another a moment
/// later. What is shown has to be what is held.
#[cfg(unix)]
#[test]
fn a_folder_is_swapped_while_it_is_asked_about() {
    use std::os::unix::fs::symlink;
    use std::sync::atomic::{AtomicBool, Ordering};
    let desk = Desk::new();
    let (one, two) = (desk.folder("one"), desk.folder("two"));
    let way = desk.path("way");
    let new = desk.path("new");
    let done = AtomicBool::new(false);
    let mut seen = std::collections::BTreeSet::new();
    std::thread::scope(|scope| {
        let _end = Done(&done);
        scope.spawn(|| {
            for to in [&one, &two].into_iter().cycle() {
                if done.load(Ordering::Relaxed) {
                    break;
                }
                symlink(to, &new).unwrap();
                fs::rename(&new, &way).unwrap();
            }
        });
        let begun = std::time::Instant::now();
        while begun.elapsed().as_millis() < 1500 {
            let wanted = Wanted::write("Save", &[&way]);
            // Before the link is there for the first time. Linux seems to clear a short link
            // when it is replaced, and whoever reads it then can also end up at `/`,
            // which is refused, or in the folder that the link is in.
            let Ok(permit) = desk.ask(&Context::default(), wanted, Decision::AllowOnce) else {
                continue;
            };
            let access = desk.last_question().details.extra_access.unwrap();
            permit.folders()[0].write(&path("file"), b"x").unwrap();
            let shown = std::path::PathBuf::from(&access[0][access[0].find('/').unwrap()..]);
            // Fails when it was written in another one than the user was shown.
            fs::remove_file(shown.join("file")).unwrap();
            seen.extend(
                [&one, &two]
                    .into_iter()
                    .find(|f| shown.ends_with(f.file_name().unwrap())),
            );
        }
    });
    assert_eq!(seen.len(), 2, "the link never moved: {seen:?}");
}

/// A key file stays a key file.
#[cfg(unix)]
#[test]
fn a_file_that_others_may_not_read() {
    use std::os::unix::fs::PermissionsExt;
    let desk = Desk::new();
    let permit = writer(&desk);
    let file = desk.path("mine/key");
    for (before, after) in [(0o600, 0o600), (0o666, 0o666), (0o4755, 0o755)] {
        fs::write(&file, "old").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(before)).unwrap();
        permit.folders()[0].write(&path("key"), b"new").unwrap();
        let mode = fs::metadata(&file).unwrap().permissions().mode() & 0o7777;
        assert_eq!(mode, after, "{mode:o}");
        assert_eq!(fs::read(&file).unwrap(), b"new");
    }
}

/// Windows would call that computer, and may sign in, before anyone said yes.
#[cfg(windows)]
#[test]
fn a_folder_on_another_computer() {
    let desk = Desk::new();
    for far in [
        r"\\server\share",
        "//server/share",
        r"\\?\UNC\server\share",
        r"\\.\pipe",
    ] {
        let mut program = desk.program();
        program.folder = far.into();
        for wanted in [
            Wanted::write("Save", &[far.as_ref()]),
            Wanted::run("Check", &program),
        ] {
            let refused = desk.ask(&Context::default(), wanted, Decision::AllowOnce);
            let why = refused.unwrap_err().to_string();
            assert!(why.contains("another computer"), "{why}");
        }
    }
}

/// The yes was for the folder that was there, not for whatever has its name.
#[test]
fn the_folder_is_swapped_after_the_yes() {
    let desk = Desk::new();
    let permit = writer(&desk);
    // Windows does not let anyone move a folder that is held open.
    if fs::rename(desk.path("mine"), desk.path("moved")).is_ok() {
        link_folder(&desk.path("theirs"), &desk.path("mine"));
        permit.folders()[0].write(&path("file"), b"x").unwrap();
        assert!(desk.path("moved/file").exists());
    }
    untouched(&desk);
}

/// The user sees where the folder really is before saying yes.
#[test]
fn a_folder_that_is_itself_a_link() {
    let desk = Desk::new();
    let theirs = desk.folder("theirs");
    link_folder(&theirs, &desk.path("harmless"));
    let wanted = Wanted::write("Save", &[&desk.path("harmless")]);
    desk.ask(&Context::default(), wanted, Decision::Refuse)
        .unwrap_err();
    let access = desk.last_question().details.extra_access.unwrap();
    assert!(access[0].ends_with("theirs"), "{access:?}");
}

#[test]
fn a_hard_link_to_a_file_outside() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    fs::hard_link(desk.path("theirs/file"), desk.path("mine/file")).unwrap();
    folder.write(&path("file"), b"x").unwrap();
    untouched(&desk);
}

#[cfg(unix)]
#[test]
fn a_link_to_a_file_outside() {
    use std::os::unix::fs::symlink;
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    for (name, to) in [
        ("full", desk.path("theirs/file")),
        ("back", "../theirs/file".into()),
        ("new", desk.path("theirs/new")),
    ] {
        symlink(to, desk.path("mine").join(name)).unwrap();
        folder.read(&path(name), 100).unwrap_err();
        // It takes the place of the link, and does not follow it.
        folder.write(&path(name), b"x").unwrap();
        untouched(&desk);
    }
}

/// Reading one of these would wait for ever.
#[cfg(unix)]
#[test]
fn a_pipe_in_place_of_a_file() {
    let desk = Desk::new();
    let permit = writer(&desk);
    let made = std::process::Command::new("mkfifo")
        .arg(desk.path("mine/pipe"))
        .status();
    assert!(made.unwrap().success());
    permit.folders()[0].read(&path("pipe"), 100).unwrap_err();
}

/// Links that come and go while openform writes.
#[test]
fn a_link_that_appears_halfway() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let desk = Desk::new();
    let permit = writer(&desk);
    let folder = &permit.folders()[0];
    let done = AtomicBool::new(false);
    let (way, theirs) = (desk.path("mine/way"), desk.path("theirs"));
    std::thread::scope(|scope| {
        scope.spawn(|| {
            while !done.load(Ordering::Relaxed) {
                let _ = fs::remove_dir_all(&way);
                #[cfg(unix)]
                let made = std::os::unix::fs::symlink(&theirs, &way);
                #[cfg(windows)]
                let made = std::os::windows::fs::symlink_dir(&theirs, &way);
                if made.is_ok() {
                    std::thread::yield_now();
                    // Windows keeps it while someone looks through it. Then the
                    // next round takes it away.
                    let _ = unlink_folder(&way);
                }
            }
        });
        let _end = Done(&done);
        for _ in 0..500 {
            // It may work when the link is not there. It must not follow it.
            let _ = folder.write(&path("way/file"), b"x");
            let _ = folder.write(&path("way/new"), b"x");
        }
    });
    untouched(&desk);
}

// More than the yes ------------------------------------------------------------

#[test]
fn a_command_that_is_not_the_one_shown() {
    let desk = Desk::new();
    let program = desk.program();
    let allow = || {
        let wanted = Wanted::run("Check", &program);
        desk.ask(&Context::default(), wanted, Decision::AllowOnce)
            .unwrap()
    };
    let mut more = program.clone();
    more.args.push("--nocapture".into());
    let mut fewer = program.clone();
    fewer.args.pop();
    let mut elsewhere = program.clone();
    elsewhere.folder = desk.folder("elsewhere");
    let mut other = program.clone();
    other.path = desk.launcher().supervisor;
    // It would load other code into the same program.
    let mut loaded = program.clone();
    loaded.environment = loaded.environment.with("LD_PRELOAD", "/tmp/x.so");
    let mut bare = program.clone();
    bare.environment = Environment::default();
    for wrong in [&more, &fewer, &elsewhere, &other, &loaded, &bare] {
        let error = allow().start(&desk.launcher(), wrong).err().unwrap();
        assert!(matches!(error, NotAllowed::NotCovered(_)), "{error}");
    }
    assert!(!desk.ran());

    let mut permit = allow();
    permit.start(&desk.launcher(), &program).unwrap().wait();
    assert!(desk.ran());
    let error = permit.start(&desk.launcher(), &program).err().unwrap();
    assert!(matches!(error, NotAllowed::NotCovered(_)), "{error}");
    assert!(!desk.ran(), "one yes ran it twice");
}

/// A yes for a run is not a yes for another key or another library.
#[test]
fn a_command_with_other_settings_later_in_the_run() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let with = |value: &str| {
        let mut program = desk.program();
        program.environment = program.environment.with("ARM_KEY", value);
        program
    };
    let ask = |value: &str, answer| {
        let program = with(value);
        desk.ask(&context, Wanted::run("Check", &program), answer)
    };
    let _ = ask("secret-1", Decision::AllowForRun).unwrap();
    let question = desk.last_question();
    let access = question.details.extra_access.clone().unwrap().join("\n");
    assert!(access.contains("ARM_KEY"), "the user is told: {access}");
    let all = serde_json::to_string(&question).unwrap();
    assert!(!all.contains("secret-1"), "{all}");

    // The same again needs no answer. Another value does.
    let same = with("secret-1");
    let _ = desk
        .when_asked(&context, Wanted::run("Check", &same), |_| panic!("asked"))
        .unwrap();
    let refused = ask("secret-2", Decision::Refuse).unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
}

#[cfg(unix)]
#[test]
fn a_program_is_swapped_after_the_yes() {
    use std::os::unix::fs::symlink;
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let link = desk.path("tool");
    symlink("/bin/sh", &link).unwrap();
    let mut program = desk.program();
    let ours = std::mem::replace(&mut program.path, link.clone());
    let wanted = || Wanted::run("Check", &program);
    let mut permit = desk.ask(&context, wanted(), Decision::AllowForRun).unwrap();
    let access = desk.last_question().details.extra_access.unwrap();
    assert!(access[0].contains("is a link to"), "{access:?}");

    fs::remove_file(&link).unwrap();
    symlink(ours, &link).unwrap();
    let error = permit.start(&desk.launcher(), &program).err().unwrap();
    assert!(matches!(error, NotAllowed::NotCovered(_)), "{error}");
    // The yes for the run was for the first program too, so this asks again.
    let refused = desk.ask(&context, wanted(), Decision::Refuse).unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
    assert!(!desk.ran());
}

#[test]
fn a_host_that_only_looks_right() {
    let desk = Desk::new();
    let wanted = Wanted::network("Look up", &[("good.example", 443)]);
    let permit = desk
        .ask(&Context::default(), wanted, Decision::AllowOnce)
        .unwrap();
    permit.host("GOOD.example", 443).unwrap();
    permit.host("good.example", 22).unwrap_err();
    for name in [
        "bad.example",
        "good.example.bad.example",
        "sub.good.example",
        "good.example:443",
        "good.example:443:443",
        "bad.example@good.example",
        "good.example/../bad",
        "good.example\0.bad.example",
        "",
    ] {
        permit.host(name, 443).unwrap_err();
    }
}

/// Stop means stop, also for a yes that is still being used.
#[test]
fn a_yes_is_used_after_the_end() {
    for close in [false, true] {
        let desk = Desk::new();
        let context = in_run("arm", "run-1");
        let program = desk.program();
        let engine = ExactProgram {
            name: "Engine".into(),
            version: "1".into(),
            sha256: "0a".repeat(32),
        };
        let yes = |wanted| desk.ask(&context, wanted, Decision::AllowOnce).unwrap();
        let folder = yes(Wanted::write("a", &[&desk.folder("mine")]));
        let host = yes(Wanted::network("b", &[("x", 443)]));
        let device = yes(Wanted::device("c", &["x"]));
        let install = yes(Wanted::install(
            "d",
            std::slice::from_ref(&engine),
            &[("y", 443)],
        ));
        let mut run = yes(Wanted::run("e", &program));
        let folder = &folder.folders()[0];
        folder.write(&path("old"), b"x").unwrap();
        // One that belongs to no run ends only with openform.
        let other = desk
            .ask(
                &Context::default(),
                Wanted::device("f", &["x"]),
                Decision::AllowOnce,
            )
            .unwrap();
        if close {
            desk.gate.close();
        } else {
            let run = context.run_id.as_ref().unwrap();
            desk.gate.end_run(context.project_id.as_ref(), run);
        }

        folder.write(&path("new"), b"x").unwrap_err();
        folder.remove(&path("old")).unwrap_err();
        folder.read(&path("old"), 9).unwrap_err();
        assert!(!desk.path("mine/new").exists() && desk.path("mine/old").exists());
        host.host("x", 443).unwrap_err();
        device.device("x").unwrap_err();
        install.program(&engine).unwrap_err();
        install.host("y", 443).unwrap_err();
        let error = run.start(&desk.launcher(), &program).err().unwrap();
        assert!(matches!(error, NotAllowed::Over(_)), "{error}");
        assert!(!desk.ran());
        assert_eq!(other.device("x").is_ok(), !close);
    }
}

/// A question that comes after Stop, and a run that ends while a yes is recorded.
#[test]
fn a_run_that_ended_gets_a_yes() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = || Wanted::network("Look up", &[("parts.example", 443)]);
    let run = context.run_id.as_ref().unwrap();
    let _ = desk.ask(&context, wanted(), Decision::AllowForRun).unwrap();
    let gate = desk.gate.clone();
    let (project, id) = (context.project_id.clone(), run.clone());
    let stop = move || gate.end_run(project.as_ref(), &id);
    *desk.log.meanwhile.lock().unwrap() = Some(Box::new(stop));
    let refused = desk.gate.ask(&context, wanted()).unwrap_err();
    assert_eq!(refused, Refused::Withdrawn, "it leaned on the earlier yes");

    let refused = desk
        .when_asked(&context, wanted(), |q| panic!("asked: {q:?}"))
        .unwrap_err();
    assert_eq!(refused, Refused::Withdrawn);
    let _ = desk
        .ask(&in_run("arm", "run-2"), wanted(), Decision::AllowOnce)
        .unwrap();
}

/// Connecting an agent needs no question, but openform must be open and able to
/// record it.
#[test]
fn an_agent_starts_around_the_gate() {
    let desk = Desk::new();
    let agent = Agent {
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
    let start = || {
        let context = Context::default();
        let started = desk.gate.start_agent(&context, &desk.launcher(), &agent);
        started.err().unwrap()
    };
    desk.log.works.store(0, std::sync::atomic::Ordering::SeqCst);
    let error = start();
    assert!(
        matches!(error, NotAllowed::Refused(Refused::NotRecorded(_))),
        "{error}"
    );
    desk.log
        .works
        .store(usize::MAX, std::sync::atomic::Ordering::SeqCst);
    desk.gate.close();
    let error = start();
    assert!(
        matches!(error, NotAllowed::Refused(Refused::Withdrawn)),
        "{error}"
    );
    assert!(!desk.ran());
}

/// A yes for one kind of thing is no yes for another.
#[test]
fn a_yes_used_for_something_else() {
    let desk = Desk::new();
    let mine = desk.folder("mine");
    let sha256 = "0a".repeat(32);
    let engine = ExactProgram {
        name: "Engine".into(),
        version: "1".into(),
        sha256,
    };
    let all = [
        Wanted::write("a", &[&mine]),
        Wanted::network("b", &[("x", 443)]),
        Wanted::device("c", &["x"]),
        Wanted::install("d", std::slice::from_ref(&engine), &[("y", 443)]),
        Wanted::run("e", &desk.program()),
    ];
    let mut allowed = String::new();
    for wanted in all {
        let mut permit = desk
            .ask(&Context::default(), wanted, Decision::AllowOnce)
            .unwrap();
        for (can, letter) in [
            (!permit.folders().is_empty(), 'w'),
            (permit.host("x", 443).is_ok(), 'n'),
            (permit.device("x").is_ok(), 'd'),
            (permit.program(&engine).is_ok(), 'i'),
            (permit.start(&desk.launcher(), &desk.program()).is_ok(), 'r'),
        ] {
            if can {
                allowed.push(letter);
            }
        }
        allowed.push(' ');
    }
    assert_eq!(allowed, "w n d i r ");
}

#[test]
fn another_run_leans_on_the_yes() {
    let desk = Desk::new();
    let wanted = || Wanted::network("Look up", &[("parts.example", 443)]);
    let mine = in_run("arm", "run-1");
    let _ = desk.ask(&mine, wanted(), Decision::AllowForRun).unwrap();
    let mut nameless = mine.clone();
    nameless.project_id = None;
    for other in [
        in_run("arm", "run-2"),
        // A copied project has the same run ids.
        in_run("arm-copy", "run-1"),
        nameless,
        Context::default(),
    ] {
        let refused = desk.ask(&other, wanted(), Decision::Refuse).unwrap_err();
        assert_eq!(refused, Refused::ByTheUser, "{other:?}");
    }
}

/// One no, or one yes, is not a rule for the next time.
#[test]
fn an_answer_is_used_again() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let wanted = || Wanted::network("Look up", &[("parts.example", 443)]);
    desk.ask(&context, wanted(), Decision::Refuse).unwrap_err();
    let _ = desk.ask(&context, wanted(), Decision::AllowOnce).unwrap();
    let refused = desk.ask(&context, wanted(), Decision::Refuse).unwrap_err();
    assert_eq!(refused, Refused::ByTheUser);
}

/// The session was closed, but its question was not, or its yes still works.
#[test]
fn a_question_that_was_taken_back() {
    let desk = Desk::new();
    let context = Context::default();
    let agent = Agent {
        name: "Example".into(),
        program: desk.program(),
        sandbox: Sandbox::None,
        asks_first: false,
        speaks_for: None,
        loads: None,
        works_in: None,
        in_crew: None,
        notes: vec![],
        model: None,
    };
    let ask = |asking: &Asking| desk.gate.ask_agent(&context, &agent, "Again", asking);
    // While it is open.
    let asking = Asking::default();
    std::thread::scope(|scope| {
        let _end = desk.until_a_panic();
        let waiting = scope.spawn(|| ask(&asking));
        let question = desk.next_question();
        assert_eq!(question.details.reason.as_deref(), Some("Again"));
        desk.gate.withdraw(&asking);
        assert_eq!(waiting.join().unwrap().unwrap_err(), Refused::Withdrawn);
        let late = desk
            .gate
            .answer(&question.approval_id, Decision::AllowOnce)
            .unwrap_err();
        assert_eq!(late, BadAnswer::NotWaiting);
    });
    assert_eq!(desk.closed(), [(ApprovalOutcome::Withdrawn, None)]);
    // Before it was asked.
    assert_eq!(ask(&asking).unwrap_err(), Refused::Withdrawn);
    assert_eq!(desk.closed().len(), 1);
    // After the yes, and while the yes is being saved.
    for late in [false, true] {
        let asking = Asking::default();
        let permit = std::thread::scope(|scope| {
            let _end = desk.until_a_panic();
            let waiting = scope.spawn(|| ask(&asking));
            let question = desk.next_question();
            if late {
                let (gate, asking) = (desk.gate.clone(), asking.clone());
                let back = Box::new(move || gate.withdraw(&asking));
                *desk.log.meanwhile.lock().unwrap() = Some(back);
            }
            let yes = Decision::AllowOnce;
            desk.gate.answer(&question.approval_id, yes).unwrap();
            waiting.join().unwrap()
        });
        if late {
            assert_eq!(permit.unwrap_err(), Refused::Withdrawn);
            continue;
        }
        desk.gate.withdraw(&asking);
        let started = permit.unwrap().start(&desk.launcher(), &agent.program);
        assert!(matches!(started.err().unwrap(), NotAllowed::Over(_)));
    }
    assert!(!desk.ran());
}

/// It had a sandbox when the user said yes, and has none now.
#[test]
fn an_agent_loses_its_sandbox_during_a_run() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let mut agent = Agent {
        name: "Example".into(),
        program: desk.program(),
        sandbox: Sandbox::Maker,
        asks_first: false,
        speaks_for: None,
        loads: None,
        works_in: None,
        in_crew: None,
        notes: vec![],
        model: None,
    };
    for (sandbox, answer) in [
        (Sandbox::Maker, Decision::AllowForRun),
        (Sandbox::None, Decision::Refuse),
    ] {
        agent.sandbox = sandbox;
        std::thread::scope(|scope| {
            let _end = desk.until_a_panic();
            let starting =
                scope.spawn(|| desk.gate.start_agent(&context, &desk.launcher(), &agent));
            let question = desk.next_question();
            desk.gate.answer(&question.approval_id, answer).unwrap();
            let started = starting.join().unwrap();
            if let Ok(running) = &started {
                running.wait();
            }
            assert_eq!(started.is_ok(), answer == Decision::AllowForRun);
            assert_eq!(desk.ran(), answer == Decision::AllowForRun);
        });
    }
}

// A yes for all agents of a run --------------------------------------------------

/// The folders of a run's agents, as openform's core would make them.
struct Crowd {
    desk: Desk,
    context: Context,
    tool: PathBuf,
}

impl Crowd {
    fn new() -> Self {
        let desk = Desk::new();
        desk.folder("project");
        let tool = desk.path(&format!("tool{}", std::env::consts::EXE_SUFFIX));
        fs::copy(std::env::current_exe().unwrap(), &tool).unwrap();
        let context = in_run("arm", "run-1");
        Self {
            desk,
            context,
            tool,
        }
    }

    fn copy(&self, context: &Context, name: &str) -> WorkCopy {
        let folder = self.desk.folder(&format!("copies/{name}"));
        let project = self.desk.path("project");
        let copy = self.desk.gate.work_copy(context, &folder, &project);
        copy.unwrap()
    }

    fn agent(&self, copy: WorkCopy, name: &str) -> Agent {
        let folder = self.desk.path("copies").join(name);
        let mut program = self.desk.program();
        program.path = self.tool.clone();
        // Codex is told its folder in such a way.
        let told = serde_json::to_string(folder.to_str().unwrap()).unwrap();
        program.args.push("--skip".into());
        program.args.push(format!("folder={told}").into());
        program.folder = folder;
        Agent {
            name: "Example".into(),
            program,
            sandbox: Sandbox::None,
            asks_first: false,
            notes: vec![],
            model: None,
            speaks_for: None,
            loads: None,
            works_in: None,
            in_crew: Some(InCrew {
                copy,
                inside: self.desk.path("copies"),
                at_once: 2,
                pays: "your plan".into(),
            }),
        }
    }

    /// Whether the user was asked, and what came of it.
    fn start(
        &self,
        context: &Context,
        agent: &Agent,
        answer: Decision,
    ) -> (bool, Result<Permit, Refused>) {
        let mut asked = false;
        let result = std::thread::scope(|scope| {
            let _end = self.desk.until_a_panic();
            let ask = || {
                let asking = Asking::default();
                self.desk.gate.ask_agent(context, agent, "Work", &asking)
            };
            let asking = scope.spawn(ask);
            while !asking.is_finished() {
                let Some(question) = self.desk.question_soon() else {
                    continue;
                };
                asked = true;
                let id = &question.approval_id;
                self.desk.gate.answer(id, answer).unwrap();
            }
            asking.join().unwrap()
        });
        (asked, result)
    }

    /// Nothing but the user lets this one start.
    fn is_asked(&self, context: &Context, agent: &Agent) {
        let (_, result) = self.start(context, agent, Decision::Refuse);
        assert_eq!(result.unwrap_err(), Refused::ByTheUser);
    }

    /// The first agent, and a yes for all of them.
    fn allowed(&self) -> Agent {
        let first = self.agent(self.copy(&self.context, "a"), "a");
        let (_, permit) = self.start(&self.context, &first, Decision::AllowForRun);
        let mut permit = permit.unwrap();
        permit
            .start(&self.desk.launcher(), &first.program)
            .unwrap()
            .wait();
        assert!(self.desk.ran());
        first
    }
}

/// On a Mac openform's folder for a moment is `/var/…`, which leads to `/private/var/…`.
#[cfg(unix)]
#[test]
fn one_yes_is_enough_where_the_copies_have_a_second_name() {
    let crowd = Crowd::new();
    let (desk, context) = (&crowd.desk, &crowd.context);
    desk.folder("copies");
    let other = desk.path("other");
    std::os::unix::fs::symlink(desk.path("copies"), &other).unwrap();
    let agent = |name: &str| {
        let mut agent = crowd.agent(crowd.copy(context, name), name);
        let told = format!("also={}", other.join(name).display());
        agent.program.args.push(told.into());
        agent.in_crew.as_mut().unwrap().inside = other.clone();
        agent
    };
    let (asked, _) = crowd.start(context, &agent("a"), Decision::AllowForRun);
    assert!(asked);
    let (asked, permit) = crowd.start(context, &agent("b"), Decision::Refuse);
    assert!(!asked && permit.is_ok());
    // The folder of a neighbour is no other name of its own.
    let mut nosy = agent("c");
    let told = format!("also={}", other.join("a").display());
    nosy.program.args.push(told.into());
    let (asked, permit) = crowd.start(context, &nosy, Decision::Refuse);
    assert!(asked && permit.is_err());
}

/// It starts in a folder of openform's own, and is told where to work.
#[test]
fn a_yes_for_one_folder_is_not_for_work_in_another() {
    let crowd = Crowd::new();
    let (desk, context) = (&crowd.desk, &crowd.context);
    let agent = |name: &str| {
        let mut agent = crowd.agent(crowd.copy(context, name), name);
        agent.works_in = Some(agent.program.folder.clone());
        agent.program.folder = desk.folder("empty");
        // Else the command is another one already.
        agent.program.args.clear();
        agent
    };
    let (asked, permit) = crowd.start(context, &agent("a"), Decision::AllowForRun);
    assert!(asked && permit.is_ok());
    let access = desk.last_question().details.extra_access.unwrap();
    let place = desk.path("copies").join("a");
    assert!(access.contains(&format!("It works in {}", place.display())));
    let (asked, permit) = crowd.start(context, &agent("b"), Decision::Refuse);
    assert!(asked && permit.is_err());
    // A program from the project is still named as one.
    let mut inside = agent("c");
    fs::copy(&inside.program.path, desk.path("copies/c/tool")).unwrap();
    inside.program.path = desk.path("copies/c/tool");
    assert!(inside.warnings().join("").contains("come with the project"));
}

#[test]
fn one_yes_starts_the_agents_of_a_run() {
    let crowd = Crowd::new();
    let (desk, context) = (&crowd.desk, &crowd.context);
    let first = crowd.allowed();
    let question = desk.last_question();
    assert_eq!(
        question.choices,
        [Decision::AllowOnce, Decision::AllowForRun, Decision::Refuse]
    );
    let Some(Action::StartAgents {
        arguments,
        inside,
        at_once,
        pays,
        ..
    }) = question.for_run.map(|run| run.allows)
    else {
        panic!("the user is not told what it is for");
    };
    assert_eq!(arguments[3], "folder=\"<its own folder>\"");
    assert!(inside.ends_with("copies"), "{inside}");
    assert_eq!((at_once, pays.as_str()), (2, "your plan"));

    let second = crowd.agent(crowd.copy(context, "b"), "b");
    let (asked, permit) = crowd.start(context, &second, Decision::Refuse);
    assert!(!asked);
    let mut permit = permit.unwrap();
    // It is for this folder, not for a neighbour's.
    let wrong = permit.start(&desk.launcher(), &first.program);
    assert!(matches!(wrong.err().unwrap(), NotAllowed::NotCovered(_)));
    let program = &second.program;
    permit.start(&desk.launcher(), program).unwrap().wait();
    assert!(desk.ran());

    // Two at once was what the user read.
    let third = crowd.agent(crowd.copy(context, "c"), "c");
    crowd.is_asked(context, &third);
    drop(first);
    let (asked, permit) = crowd.start(context, &third, Decision::Refuse);
    assert!(!asked && permit.is_ok());
}

/// They all ask at the same moment, and the user answers one of them.
#[test]
fn one_yes_answers_the_questions_that_are_open() {
    let crowd = Crowd::new();
    let (desk, context) = (&crowd.desk, &crowd.context);
    let agents = ["a", "b"].map(|name| crowd.agent(crowd.copy(context, name), name));
    let ask = |agent| {
        let asking = Asking::default();
        desk.gate.ask_agent(context, agent, "Work", &asking)
    };
    std::thread::scope(|scope| {
        let _end = desk.until_a_panic();
        let starting = agents
            .each_ref()
            .map(|agent| scope.spawn(move || ask(agent)));
        let questions = [desk.next_question(), desk.next_question()];
        let yes = Decision::AllowForRun;
        desk.gate.answer(&questions[0].approval_id, yes).unwrap();
        for start in starting {
            assert!(start.join().unwrap().is_ok());
        }
        let late = desk
            .gate
            .answer(&questions[1].approval_id, Decision::Refuse);
        assert_eq!(late, Err(BadAnswer::NotWaiting));
    });
    let yes = (ApprovalOutcome::Allowed, Some(Decision::AllowForRun));
    assert_eq!(desk.closed(), [yes, yes]);
}

/// Another program, or the same in another way, is another question.
#[test]
fn another_agent_leans_on_the_yes_for_the_crew() {
    let crowd = Crowd::new();
    let context = &crowd.context;
    let _first = crowd.allowed();
    let agent = || crowd.agent(crowd.copy(context, "b"), "b");
    let changes: [fn(&mut Agent); 7] = [
        |a| a.program.args.push("--more".into()),
        |a| a.program.path = std::env::current_exe().unwrap(),
        |a| a.program.environment = a.program.environment.clone().with("KEY", "2"),
        |a| a.in_crew.as_mut().unwrap().pays = "your key".into(),
        |a| a.in_crew = None,
        |a| a.asks_first = true,
        // It is told another agent's folder.
        |a| {
            let other = a.program.folder.with_file_name("a");
            let told = serde_json::to_string(other.to_str().unwrap()).unwrap();
            a.program.args[3] = format!("folder={told}").into();
        },
    ];
    for change in changes {
        let mut agent = agent();
        change(&mut agent);
        crowd.is_asked(context, &agent);
    }
    let (asked, permit) = crowd.start(context, &agent(), Decision::Refuse);
    assert!(!asked && permit.is_ok());

    // An update, or something put in its place.
    let agent = agent();
    let mut tool = fs::OpenOptions::new();
    let mut tool = tool.append(true).open(&crowd.tool).unwrap();
    std::io::Write::write_all(&mut tool, b" ").unwrap();
    drop(tool);
    crowd.is_asked(context, &agent);
}

/// The program is another one by the time the user says yes.
#[test]
fn a_crews_program_is_replaced_while_the_user_thinks() {
    let crowd = Crowd::new();
    let first = crowd.agent(crowd.copy(&crowd.context, "a"), "a");
    let (_, permit) = crowd.start(&crowd.context, &first, Decision::AllowForRun);
    let bytes = fs::read(&crowd.tool).unwrap();
    fs::write(&crowd.tool, [&bytes[..], b" "].concat()).unwrap();
    let started = permit
        .unwrap()
        .start(&crowd.desk.launcher(), &first.program);
    assert!(matches!(started.err().unwrap(), NotAllowed::NotCovered(_)));
    assert!(!crowd.desk.ran());
}

/// Claude's adapter runs in Node, and what works is the user's own Claude Code.
#[test]
fn the_program_that_another_speaks_for_is_replaced() {
    let crowd = Crowd::new();
    let own = crowd.desk.path("own-program");
    fs::copy(&crowd.tool, &own).unwrap();
    let speaks = |name: &str| {
        let mut agent = crowd.agent(crowd.copy(&crowd.context, name), name);
        agent.speaks_for = Some(openform_processes::Program {
            path: own.clone(),
            args: vec!["--version".into()],
            ..agent.program.clone()
        });
        agent
    };
    let first = speaks("a");
    let (asked, permit) = crowd.start(&crowd.context, &first, Decision::AllowForRun);
    assert!(asked);
    let details = crowd.desk.last_question().details;
    let shown = format!(
        "{}\n{}",
        details.command.unwrap(),
        details.extra_access.unwrap().join("\n")
    );
    assert_eq!(shown.matches("own-program").count(), 2, "{shown}");
    assert!(shown.contains("--version"), "{shown}");
    // Another agent of the run, with both as they were.
    let (asked, second) = crowd.start(&crowd.context, &speaks("b"), Decision::Refuse);
    assert!(!asked && second.is_ok());

    // An update. The yes counts for neither of the two programs any more.
    let bytes = fs::read(&own).unwrap();
    fs::write(&own, [&bytes[..], b" "].concat()).unwrap();
    let mut permit = permit.unwrap();
    for program in [first.speaks_for.as_ref().unwrap(), &first.program] {
        let started = permit.start(&crowd.desk.launcher(), program);
        assert!(matches!(started.err().unwrap(), NotAllowed::NotCovered(_)));
    }
    crowd.is_asked(&crowd.context, &speaks("c"));
    // Nor is it for one that speaks for nothing.
    crowd.is_asked(
        &crowd.context,
        &crowd.agent(crowd.copy(&crowd.context, "d"), "d"),
    );

    // One that came with the project.
    let mut inside = speaks("e");
    let there = inside.program.folder.join("claude");
    fs::copy(&crowd.tool, &there).unwrap();
    inside.speaks_for.as_mut().unwrap().path = there;
    let warnings = inside.warnings().join("\n");
    assert!(warnings.contains("lies in this folder"), "{warnings}");
    assert!(!crowd.desk.ran());
}

/// The program is Node, and what it does is in the files that it loads.
#[test]
fn a_file_that_the_program_loads_is_changed() {
    let crowd = Crowd::new();
    let folder = crowd.desk.folder("adapter");
    let deep = folder.join("node_modules/other");
    fs::create_dir_all(&deep).unwrap();
    let (script, other) = (folder.join("index.js"), deep.join("index.js"));
    let write = |file: &PathBuf, text: &str| fs::write(file, text).unwrap();
    let as_it_was = || {
        write(&script, "script");
        write(&other, "other");
    };
    as_it_was();
    let loads = |name: &str| {
        let mut agent = crowd.agent(crowd.copy(&crowd.context, name), name);
        agent.loads = Some(folder.clone());
        agent
    };
    let first = loads("a");
    let (asked, permit) = crowd.start(&crowd.context, &first, Decision::AllowForRun);
    assert!(asked);
    let mut permit = permit.unwrap();
    let added = deep.join("package.json");
    let changes: [&dyn Fn(); 4] = [
        &|| write(&script, "Script"),
        &|| write(&other, "Other"),
        &|| write(&added, "{}"),
        // The same bytes under other names.
        &|| fs::rename(&other, deep.join("indey.js")).unwrap(),
    ];
    for (number, change) in changes.iter().enumerate() {
        change();
        let started = permit.start(&crowd.desk.launcher(), &first.program);
        let why = started.err().unwrap();
        assert!(
            matches!(why, NotAllowed::NotCovered(_)),
            "{number}: {why:?}"
        );
        crowd.is_asked(&crowd.context, &loads(&format!("b{number}")));
        let _ = fs::remove_file(&added);
        let _ = fs::remove_file(deep.join("indey.js"));
        as_it_was();
    }
    // As it was, the yes counts again.
    let (asked, second) = crowd.start(&crowd.context, &loads("c"), Decision::Refuse);
    assert!(!asked && second.is_ok());
    // What a link leads to could change without a sign, so nobody is even asked.
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&script, &added).unwrap();
        let (asked, refused) = crowd.start(&crowd.context, &loads("d"), Decision::AllowOnce);
        assert!(!asked && refused.is_err());
    }
    assert!(!crowd.desk.ran());
}

/// An agent can make folders beside its own, and links in place of a copy.
#[test]
fn a_folder_that_openform_did_not_make() {
    let crowd = Crowd::new();
    let (desk, context) = (&crowd.desk, &crowd.context);
    let first = crowd.allowed();
    let copy = first.in_crew.clone().unwrap().copy;

    // In the same parent, with the name of a copy that openform did make.
    desk.folder("copies/made");
    crowd.is_asked(context, &crowd.agent(copy.clone(), "made"));
    // In its own copy.
    desk.folder("copies/a/inner");
    crowd.is_asked(context, &crowd.agent(copy.clone(), "a/inner"));
    // The project itself, and the folder that holds the copies.
    for wrong in ["../project", "."] {
        crowd.is_asked(context, &crowd.agent(copy.clone(), wrong));
    }

    // The question would name a folder that the copy is not in.
    let mut astray = crowd.agent(copy.clone(), "a");
    astray.in_crew.as_mut().unwrap().inside = desk.path("project");
    crowd.is_asked(context, &astray);
    let allows = desk.last_question().for_run.unwrap().allows;
    assert!(matches!(allows, Action::RunCommand { .. }), "{allows:?}");

    // A link in place of a copy.
    let second = crowd.agent(crowd.copy(context, "b"), "b");
    let (asked, permit) = crowd.start(context, &second, Decision::Refuse);
    assert!(!asked);
    fs::remove_dir(&second.program.folder).unwrap();
    link_folder(&desk.path("project"), &second.program.folder);
    let started = permit
        .unwrap()
        .start(&desk.launcher(), &second.program)
        .err()
        .unwrap();
    assert!(matches!(started, NotAllowed::NotCovered(_)), "{started}");
    crowd.is_asked(context, &second);
    // One that nobody is asked about is refused, because no question names the folder.
    let mut trusted = second;
    (trusted.sandbox, trusted.asks_first) = (Sandbox::Maker, true);
    let (asked, refused) = crowd.start(context, &trusted, Decision::AllowOnce);
    assert!(!asked);
    assert!(matches!(refused, Err(Refused::Unclear(_))), "{refused:?}");
    assert!(!desk.ran());

    // And openform itself takes none of these for a copy.
    let project = desk.path("project");
    desk.folder("project/inner");
    fs::write(desk.path("file"), "").unwrap();
    link_folder(&desk.path("copies/made"), &desk.path("copies/link"));
    for wrong in [
        "copies/link",
        "copies/b",
        "project",
        "project/inner",
        ".",
        "none",
        "file",
    ] {
        let made = desk.gate.work_copy(context, &desk.path(wrong), &project);
        assert!(made.is_err(), "{wrong}");
    }
}

#[test]
fn a_copy_of_another_run() {
    let crowd = Crowd::new();
    let _first = crowd.allowed();
    // Of another run, or of a copied project with the same run.
    for other in [in_run("arm", "run-2"), in_run("arm-copy", "run-1")] {
        let agent = crowd.agent(crowd.copy(&other, "b"), "b");
        crowd.is_asked(&other, &agent);
        // It says that it is of the first run.
        crowd.is_asked(&crowd.context, &agent);
        let question = crowd.desk.last_question();
        let allows = question.for_run.unwrap().allows;
        assert!(matches!(allows, Action::RunCommand { .. }), "{allows:?}");
    }
}

/// The agent has ended, so its folder is no place for a new one.
#[test]
fn a_copy_that_is_no_longer_in_use() {
    let crowd = Crowd::new();
    let context = &crowd.context;
    let first = crowd.allowed();
    let copy = first.in_crew.unwrap().copy;
    drop(copy);
    let copy = crowd.copy(context, "b");
    crowd.is_asked(context, &crowd.agent(copy, "a"));
}

/// The run ended, its project closed, or openform did, a moment ago.
#[test]
fn an_agent_starts_after_the_run() {
    for how in 0..3 {
        let crowd = Crowd::new();
        let (desk, context) = (&crowd.desk, &crowd.context);
        let project = context.project_id.clone();
        let end = move |gate: &Gate, context: &Context| match how {
            0 => gate.end_run(project.as_ref(), context.run_id.as_ref().unwrap()),
            1 => gate.close_project(project.as_ref().unwrap()),
            _ => gate.close(),
        };
        let _first = crowd.allowed();
        let second = crowd.agent(crowd.copy(context, "b"), "b");
        let (asked, permit) = crowd.start(context, &second, Decision::Refuse);
        assert!(!asked);
        // While the use of the yes is being recorded.
        let (gate, of) = (desk.gate.clone(), context.clone());
        *desk.log.meanwhile.lock().unwrap() = Some(Box::new(move || end(&gate, &of)));
        let asking = Asking::default();
        let refused = desk.gate.ask_agent(context, &second, "Work", &asking);
        assert_eq!(refused.unwrap_err(), Refused::Withdrawn, "{how}");
        // And the yes from just before is over.
        let started = permit.unwrap().start(&desk.launcher(), &second.program);
        assert!(matches!(started.err().unwrap(), NotAllowed::Over(_)));
        assert!(!desk.ran());

        let folder = desk.path("copies/b");
        let again = desk.gate.work_copy(context, &folder, &desk.path("project"));
        if how == 1 {
            // The project was opened again, and its run goes on. It asks again.
            let agent = crowd.agent(again.unwrap(), "b");
            crowd.is_asked(context, &agent);
        } else {
            assert_eq!(again.unwrap_err(), Refused::Withdrawn);
        }
    }
}

// Questions that hide something -------------------------------------------------

/// Nobody is asked, nothing happens, and the history says why.
#[test]
fn a_question_that_nobody_could_check() {
    let desk = Desk::new();
    let program = desk.program();
    let with = |change: &dyn Fn(&mut openform_processes::Program)| {
        let mut program = program.clone();
        change(&mut program);
        Wanted::run("x", &program)
    };
    let bad_sha = |sha256: &str| ExactProgram {
        name: "Engine".into(),
        version: "1".into(),
        sha256: sha256.into(),
    };
    #[cfg_attr(windows, allow(unused_mut))]
    let mut all = vec![
        with(&|p| p.args.push("x".repeat(300_000).into())),
        // These exist, but only as seen from here.
        with(&|p| p.path = "Cargo.toml".into()),
        Wanted::write("x", &[".".as_ref()]),
        with(&|p| p.path = desk.path("gone")),
        with(&|p| p.folder = desk.path("gone")),
        Wanted::write("x", &[]),
        Wanted::write("x", &[&desk.path("gone")]),
        Wanted::network("x", &[]),
        Wanted::network("x", &[("*", 443)]),
        Wanted::network("x", &[("good.example", 443), ("https://bad.example", 443)]),
        Wanted::network("x", &[("2130706433", 443)]),
        Wanted::device("x", &[]),
        Wanted::device("x", &["COM3\u{202E}4MOC"]),
        Wanted::install("x", &[], &[("y", 443)]),
        Wanted::install("x", &[bad_sha("latest")], &[("y", 443)]),
        Wanted::install("x", &[bad_sha("0a0a")], &[("y", 443)]),
        Wanted::install("x", &[bad_sha(&"0g".repeat(32))], &[("y", 443)]),
    ];
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        let odd = std::ffi::OsString::from_vec(b"\xFF".to_vec());
        all.push(with(&|p| p.args.push(odd.clone())));
        let trick = desk.folder("a\u{200B}b");
        all.push(Wanted::write("x", &[&trick]));
    }
    let count = all.len();
    for wanted in all {
        let refused = desk
            .when_asked(&in_run("arm", "run-1"), wanted, |q| panic!("asked: {q:?}"))
            .unwrap_err();
        assert!(matches!(refused, Refused::Unclear(_)), "{refused}");
    }
    assert_eq!(desk.closed(), vec![(ApprovalOutcome::Refused, None); count]);
}

/// A key in a command has to be used, and must never be saved.
#[test]
fn a_key_reaches_the_history() {
    let desk = Desk::new();
    let context = in_run("arm", "run-1");
    let with = |key: &str| {
        let mut program = desk.program();
        program.args.push(format!("--skip={key}").into());
        program
    };
    let key = "sk-\"1\u{E9}\nsk-two\t\u{200B}";
    let program = with(key);
    let ask = |program: &openform_processes::Program, key: &str| {
        Wanted::run(&format!("Check {key}"), program)
            .because(&format!("It needs {key}"))
            .hiding(&[Secret::new(key.into())])
    };
    let mut permit = desk
        .ask(&context, ask(&program, key), Decision::AllowForRun)
        .unwrap();
    permit.start(&desk.launcher(), &program).unwrap().wait();
    assert!(desk.ran(), "the program did not get its real arguments");
    // One that nobody could check says why, and that is saved too.
    let mut gone = program.clone();
    gone.path = desk.path(key).join("gone");
    desk.gate.ask(&context, ask(&gone, key)).unwrap_err();

    let host = Wanted::install(
        "Fetch",
        &[ExactProgram {
            name: "Engine".into(),
            version: "1".into(),
            sha256: "0a".repeat(32),
        }],
        &[("sk-host.example", 443)],
    );
    let host = host.hiding(&[Secret::new("sk-host".into())]);
    let _ = desk.ask(&context, host, Decision::AllowOnce).unwrap();
    // Its unseen letters are quoted twice in the reason.
    let device = Wanted::device("Flash", &[key]).hiding(&[Secret::new(key.into())]);
    desk.gate.ask(&context, device).unwrap_err();
    // Taking this one out would show where it was, or leave half of the text.
    let short = ask(&with("abc"), "abc");
    let refused = desk.gate.ask(&context, short).unwrap_err();
    assert!(matches!(refused, Refused::Unclear(_)), "{refused}");

    let events = desk.log.events.lock().unwrap();
    let all: Vec<_> = events.iter().map(|(_, body)| body).collect();
    let all = serde_json::to_string(&all).unwrap();
    assert!(!all.contains("sk-"), "{all}");
    assert!(all.contains("--skip=[hidden]"), "{all}");
    drop(events);

    // It looks the same with another key, but it is not.
    let unused = desk
        .when_asked(&context, ask(&program, key), |_| panic!("asked again"))
        .unwrap();
    assert!(!format!("{unused:?}").contains("sk-"));
    let other = with("sk-2");
    let refused = desk.ask(&context, ask(&other, "sk-2"), Decision::Refuse);
    assert_eq!(refused.unwrap_err(), Refused::ByTheUser);
}

#[test]
fn a_host_that_is_not_on_the_internet() {
    let desk = Desk::new();
    let hosts = [("localhost", 11434), ("192.168.1.9", 80), ("::1", 80)];
    let wanted = Wanted::network("Look up", &hosts);
    desk.ask(&Context::default(), wanted, Decision::Refuse)
        .unwrap_err();
    let details = desk.last_question().details;
    let shown = ["localhost:11434", "192.168.1.9:80", "[::1]:80"];
    assert_eq!(details.hosts.unwrap(), shown);
    let access = details.extra_access.unwrap();
    assert_eq!(
        access,
        [
            "localhost is this computer",
            "192.168.1.9 is in your own network",
            "::1 is this computer"
        ]
    );
}

#[test]
fn text_that_cannot_be_seen() {
    let desk = Desk::new();
    let gone = desk.path("gone\u{202E}");
    desk.gate
        .ask(&Context::default(), Wanted::write("Save", &[&gone]))
        .unwrap_err();
    let why = desk.last_question().details.reason.unwrap();
    assert!(why.contains(r"gone\u{202e}"), "{why}");
    let mut program = desk.program();
    program.args.push("safe\u{202E}\u{200B}\n--force".into());
    let wanted = Wanted::run("Check\u{202E}", &program).because("no\u{2066}thing\nmuch");
    desk.ask(&Context::default(), wanted, Decision::Refuse)
        .unwrap_err();
    let asked = desk.last_question();
    let command = asked.details.command.unwrap();
    assert!(
        command.ends_with(r#""safe\u{202e}\u{200b}\u{a}--force""#),
        "{command}"
    );
    assert_eq!(asked.title, r"Check\u{202e}");
    assert_eq!(asked.details.reason.unwrap(), r"no\u{2066}thing\u{a}much");
}

/// The button that downloads an engine needs no second question, so nothing but
/// a download may pass through it.
#[test]
fn a_button_allows_a_download_and_nothing_else() {
    let desk = Desk::new();
    let context = Context::default();
    let program = ExactProgram {
        name: "tool".into(),
        version: "1.0".into(),
        sha256: "a".repeat(64),
    };
    let wanted = Wanted::install(
        "Fetch",
        std::slice::from_ref(&program),
        &[("example.com", 443)],
    );
    let permit = desk.gate.fetch_by_hand(&context, wanted).unwrap();
    assert!(permit.program(&program).is_ok());
    assert!(permit.host("example.com", 443).is_ok());
    assert!(permit.host("example.org", 443).is_err());
    assert_eq!(desk.closed(), [(ApprovalOutcome::Allowed, None)]);

    let mine = desk.folder("mine");
    for wanted in [
        Wanted::write("Save", &[&mine]),
        Wanted::network("Call", &[("example.com", 443)]),
        Wanted::device("Flash", &["COM3"]),
    ] {
        let refused = desk.gate.fetch_by_hand(&context, wanted);
        assert!(matches!(refused, Err(Refused::Unclear(_))), "{refused:?}");
    }
    assert_eq!(desk.closed().len(), 1);

    // Another button reads one text from one host.
    let read = desk
        .gate
        .read_by_hand("Read the list", ("example.com", 443));
    let read = read.unwrap();
    assert!(read.host("example.com", 443).is_ok());
    assert!(read.host("example.com", 80).is_err());
    assert!(read.host("example.org", 443).is_err());
    assert!(read.program(&program).is_err());
    assert_eq!(desk.closed().len(), 2);
}

#[test]
fn a_program_that_is_not_the_engines() {
    let desk = Desk::new();
    let context = Context::default();
    let engine = desk.folder("engine");
    let outside = desk.program();
    let mut inside = desk.program();
    inside.path = engine.join(format!("tool{}", std::env::consts::EXE_SUFFIX));
    fs::copy(&outside.path, &inside.path).unwrap();

    let refused = desk
        .gate
        .engine_by_hand(&context, "Build", &engine, &outside)
        .err();
    assert!(matches!(refused, Some(Refused::Unclear(_))), "{refused:?}");

    let permit = desk
        .gate
        .engine_by_hand(&context, "Build", &engine, &inside)
        .unwrap();
    let launcher = desk.launcher();
    permit
        .start_capped(&launcher, &inside, Caps::default())
        .unwrap()
        .wait();
    let not_covered = |program| {
        let error = permit
            .start_capped(&launcher, program, Caps::default())
            .err()
            .unwrap();
        assert!(matches!(error, NotAllowed::NotCovered(_)), "{error}");
    };
    not_covered(&outside);
    // A link inside the folder to a program outside it.
    #[cfg(unix)]
    {
        let mut linked = desk.program();
        linked.path = engine.join("linked");
        std::os::unix::fs::symlink(&outside.path, &linked.path).unwrap();
        not_covered(&linked);
    }
    desk.gate.close();
    let error = permit
        .start_capped(&launcher, &inside, Caps::default())
        .err()
        .unwrap();
    assert!(matches!(error, NotAllowed::Over(_)), "{error}");
}
