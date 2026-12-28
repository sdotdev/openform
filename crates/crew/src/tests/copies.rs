use std::fs;
use std::path::Path;

use openform_contracts::kinds::{Body, TaskState};
use openform_contracts::run::AttemptState;

use super::bench::{Bench, at, edit, everything, git, put};
use crate::{Choice, CrewError, Cut};
use openform_core::leave_out::{LeftOut, Why};

fn left(path: &str, why: Why) -> LeftOut {
    LeftOut {
        path: path.into(),
        why,
    }
}

/// A repository with a commit, a stash, a change that is staged, one that is not,
/// a new file, ignored files and secrets.
fn busy_repository(root: &Path) {
    git(root, &["init", "-q", "-b", "main"]);
    git(root, &["config", "user.name", "The User"]);
    git(root, &["config", "user.email", "user@example.invalid"]);
    put(root, ".gitignore", "build/\n*.log\n!keep.log\n");
    git(root, &["add", "."]);
    git(root, &["commit", "-q", "-m", "First"]);
    edit(root, "code/arm.ino", "wait(5)", "wait(6)");
    git(root, &["stash"]);
    edit(root, "code/arm.ino", "speed = 10", "speed = 11");
    git(root, &["add", "code/arm.ino"]);
    edit(root, "code/arm.ino", "// Arm", "// The arm");
    put(root, "code/new.h", "#define NEW 1\n");
    put(root, "build/out.bin", "built");
    put(root, "keep.log", "kept\n");
    put(root, "run.log", "a log\n");
    put(root, ".env", "PASSWORD=hunter2\n");
}

#[test]
fn a_copy_has_the_users_unsaved_work_and_none_of_their_secrets() {
    let mut bench = Bench::with(busy_repository);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let read = |path: &str| fs::read_to_string(begun.folder.join(path));
    assert_eq!(read("code/arm.ino").unwrap(), bench.read("code/arm.ino"));
    assert!(read("code/arm.ino").unwrap().contains("speed = 11"));
    assert_eq!(read("code/new.h").unwrap(), "#define NEW 1\n");
    assert_eq!(read("keep.log").unwrap(), "kept\n");
    for path in [".env", "run.log", "build", ".openform"] {
        assert!(!begun.folder.join(path).exists(), "{path}");
    }
    assert_eq!(
        begun.left_out,
        [
            left(".env", Why::LooksSecret),
            left("build/", Why::Ignored),
            left("run.log", Why::Ignored)
        ]
    );
}

#[test]
fn a_copy_shares_nothing_with_the_users_repository() {
    let mut bench = Bench::with(busy_repository);
    let before = everything(&bench.root().join(".git"));
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let copy = &begun.folder;

    // It is whole, and says so to git itself.
    git(copy, &["fsck", "--strict", "--full"]);
    assert_eq!(git(copy, &["status", "--porcelain"]), "");
    assert_eq!(git(copy, &["remote"]), "");
    assert_eq!(git(copy, &["log", "--format=%an"]), "openform agent\n");
    assert!(!copy.join(".git/objects/info/alternates").exists());
    let config = fs::read_to_string(copy.join(".git/config")).unwrap();
    assert!(!config.contains("The User"));

    // An agent does with it as it likes.
    edit(copy, "code/arm.ino", "wait(5)", "wait(7)");
    git(copy, &["stash"]);
    git(copy, &["config", "user.name", "Somebody"]);
    git(copy, &["branch", "side"]);
    git(copy, &["stash", "pop"]);
    git(copy, &["checkout", "-q", "side"]);
    git(copy, &["commit", "-q", "-am", "Wait longer"]);
    git(copy, &["tag", "v1"]);

    bench.finish(&begun);
    assert!(bench.read("code/arm.ino").contains("wait(7)"));
    // Not one byte: no branch, stash, setting, staged change or object.
    assert_eq!(everything(&bench.root().join(".git")), before);
    let status = git(bench.root(), &["status", "--porcelain", "code"]);
    assert_eq!(status, "MM code/arm.ino\n?? code/new.h\n");
}

#[test]
fn a_project_without_git_works_the_same() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    git(&begun.folder, &["fsck", "--strict"]);
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    bench.finish(&begun);
    assert!(bench.read("code/arm.ino").contains("speed = 20"));
    assert!(!bench.root().join(".git").exists());
    assert_eq!(bench.state("a"), TaskState::Accepted);
    // The copy has done its work, and takes no more room.
    assert!(!begun.folder.exists());
}

#[test]
fn a_worktree_uses_the_ignore_rules_of_its_repository() {
    let bench = Bench::with(|root| {
        git(root, &["init", "-q"]);
        let kept = root.with_file_name("kept.git");
        fs::rename(root.join(".git"), &kept).unwrap();
        fs::create_dir_all(kept.join("info")).unwrap();
        fs::write(kept.join("info/exclude"), "/notes/\n").unwrap();
        fs::write(root.join(".git"), format!("gitdir: {}\n", kept.display())).unwrap();
        put(root, "notes/mine.txt", "mine");
    });
    let mut bench = bench;
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    assert_eq!(begun.left_out, [left("notes/", Why::Ignored)]);
}

#[test]
fn records_are_copied_even_when_git_ignores_them() {
    let mut bench = Bench::with(|root| {
        put(root, ".gitignore", "tasks/\nparts/*.json\n");
        put(root, "tasks/own notes.txt", "mine");
    });
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    assert!(begun.folder.join("tasks/a.json").exists());
    assert!(begun.folder.join("parts/arm.json").exists());
    assert!(!begun.folder.join("tasks/own notes.txt").exists());
    bench.finish(&begun);
}

#[test]
fn hiding_a_file_does_not_remove_it() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    // It is ignored now, and changed as well.
    put(&begun.folder, ".gitignore", "code/\n");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    let handed_in = bench.hand_in(&begun);
    let files: Vec<&str> = handed_in.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(files, [".gitignore", "code/arm.ino"]);
    let diff = handed_in.files[1].diff.as_ref().unwrap();
    assert!(diff.contains("+int speed = 20;"), "{diff}");
}

#[test]
fn new_secrets_and_openforms_own_folders_are_not_taken_from_a_copy() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, ".env", "PASSWORD=1");
    put(&begun.folder, "artifacts/files/hello.txt", "not a result");
    put(&begun.folder, "Parts/extra.json", "{}");
    put(&begun.folder, ".openform/plan.json", "{}");
    let result = "a real result\n";
    let name = format!("artifacts/files/{}", crate::disk::hash(result.as_bytes()));
    put(&begun.folder, &name, result);
    let old = fs::read_dir(begun.folder.join("artifacts/files"))
        .unwrap()
        .map(|f| f.unwrap().file_name().into_string().unwrap())
        .find(|f| f.len() == 64 && !name.ends_with(f.as_str()))
        .unwrap();
    put(&begun.folder, &format!("artifacts/files/{old}"), "changed");
    let handed_in = bench.hand_in(&begun);
    let taken: Vec<&str> = handed_in.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(taken, [name.as_str()]);
    let why = |path: &str| {
        handed_in
            .left_out
            .iter()
            .find(|l| l.path == path)
            .map(|l| l.why)
    };
    assert_eq!(why(".env"), Some(Why::LooksSecret));
    assert_eq!(why("artifacts/files/hello.txt"), Some(Why::OnlyOpenform));
    assert_eq!(
        why(&format!("artifacts/files/{old}")),
        Some(Why::OnlyOpenform)
    );
    if !cfg!(any(windows, target_os = "macos")) {
        assert_eq!(why("Parts/extra.json"), Some(Why::OnlyOpenform));
    }
}

#[cfg(unix)]
#[test]
fn links_are_never_followed() {
    use std::os::unix::fs::symlink;
    let mut bench = Bench::with(|root| {
        put(root.parent().unwrap(), "outside/secret.txt", "outside");
        symlink(root.parent().unwrap().join("outside"), root.join("way out")).unwrap();
    });
    let outside = bench.base.join("outside");
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    assert_eq!(begun.left_out, [left("way out", Why::Link)]);
    // A link where a file was is not a removal, and neither is one above it.
    fs::remove_dir_all(begun.folder.join("code")).unwrap();
    symlink(&outside, begun.folder.join("code")).unwrap();
    fs::remove_file(begun.folder.join("firmware/arm.ino")).unwrap();
    symlink(
        outside.join("secret.txt"),
        begun.folder.join("firmware/arm.ino"),
    )
    .unwrap();
    let handed_in = bench.hand_in(&begun);
    assert_eq!(handed_in.files, []);
    assert!(
        handed_in
            .left_out
            .contains(&left("firmware/arm.ino", Why::Link))
    );
    bench.leave_all(&begun.attempt.id);
    assert_eq!(bench.merge(&begun.attempt.id), crate::Outcome::Merged);
    assert_eq!(bench.read("code/arm.ino"), super::bench::SKETCH);

    // And work is not written through one that the user has.
    let begun = bench.begin(&run, "b");
    put(&begun.folder, "way out/new.txt", "in");
    bench.hand_in(&begun);
    let refused = bench
        .crew
        .merge(&mut bench.project, &begun.attempt.id, at(3));
    assert!(matches!(refused, Err(CrewError::Link(_))), "{refused:?}");
    assert!(!outside.join("new.txt").exists());
}

#[cfg(unix)]
#[test]
fn a_program_stays_one() {
    use std::os::unix::fs::PermissionsExt as _;
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o100;
    let set =
        |path: &Path, mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    let mut bench = Bench::with(|root| {
        put(root, "run.sh", "echo 1\n");
        put(root, "plain.sh", "echo 1\n");
        set(&root.join("run.sh"), 0o755);
    });
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    assert_eq!(git(&begun.folder, &["status", "--porcelain"]), "");
    edit(&begun.folder, "run.sh", "1", "2");
    set(&begun.folder.join("plain.sh"), 0o755);
    // The user changes the words, and the agent only the mark.
    put(bench.root(), "plain.sh", "echo 3\n");
    bench.finish(&begun);
    assert_eq!(
        (bench.read("run.sh"), bench.read("plain.sh")),
        ("echo 2\n".into(), "echo 3\n".into())
    );
    assert_ne!(mode(&bench.root().join("run.sh")), 0);
    assert_ne!(mode(&bench.root().join("plain.sh")), 0);
}

#[test]
fn work_does_not_replace_a_file_that_was_left_out() {
    let mut bench = Bench::with(|root| {
        put(
            root,
            "deploy.txt",
            &format!("{}{}", "ghp_", "a1".repeat(18)),
        )
    });
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    assert_eq!(begun.left_out, [left("deploy.txt", Why::LooksSecret)]);
    put(&begun.folder, "deploy.txt", "how to deploy\n");
    bench.hand_in(&begun);
    let refused = bench
        .crew
        .merge(&mut bench.project, &begun.attempt.id, at(3));
    assert!(matches!(refused, Err(CrewError::NotNow(_))), "{refused:?}");
    assert!(bench.read("deploy.txt").starts_with("ghp_"));
}

#[test]
fn the_same_contents_are_kept_once_and_only_as_long_as_needed() {
    let mut bench = Bench::with(|root| {
        put(root, "one.txt", &"long ".repeat(1000));
        put(root, "two.txt", &"long ".repeat(1000));
    });
    let kept = bench
        .base
        .join("data/crew")
        .join(bench.project.project().manifest.id.as_str())
        .join("kept");
    let run = bench.start();
    let first = bench.begin(&run, "a");
    let one = everything(&kept).len();
    let second = bench.begin(&run, "b");
    // The list of files differs, because a task's state does. So does that task.
    assert!(everything(&kept).len() <= one + 2);
    bench.finish(&first);
    bench.finish(&second);
    assert_eq!(everything(&kept), Default::default());
}

#[test]
fn work_is_kept_until_the_user_throws_it_away() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let attempt = &begun.attempt.id;
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    let early = bench.crew.discard(attempt);
    assert!(matches!(early, Err(CrewError::NotNow(_))));
    bench
        .crew
        .cut(
            &mut bench.project,
            attempt,
            Cut::Stopped,
            "You stopped it.",
            at(5),
        )
        .unwrap();
    bench.crew.free_space(attempt).unwrap();
    assert!(!begun.folder.exists());
    let changes = bench.crew.changes(attempt).unwrap();
    assert!(
        changes[0]
            .diff
            .as_ref()
            .unwrap()
            .contains("+int speed = 20;")
    );

    // It is enough to go on from.
    let mut bench = bench.restart();
    let run = bench.start();
    bench
        .crew
        .choose(
            &mut bench.project,
            &super::bench::id("a"),
            Choice::Continue,
            at(6),
        )
        .unwrap();
    let again = bench.begin(&run, "a");
    assert_eq!(again.attempt.continues.as_ref(), Some(attempt));
    let text = fs::read_to_string(again.folder.join("code/arm.ino")).unwrap();
    assert!(text.contains("speed = 20"));
    // Git shows the agent what was done before it came.
    assert_eq!(
        git(&again.folder, &["status", "--porcelain"]),
        " M code/arm.ino\n"
    );

    bench.crew.discard(attempt).unwrap();
    assert!(bench.crew.changes(attempt).is_err());
    assert_eq!(
        bench.crew.attempt(attempt).unwrap().attempt.state,
        AttemptState::Stopped
    );
    bench.finish(&again);
    assert!(bench.read("code/arm.ino").contains("speed = 20"));
}

#[test]
fn copies_without_notes_are_left_alone() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, "work.txt", "hours of work");
    let data = bench.base.join("data/crew");
    let bench = bench.closed_with(|| {
        for file in ["crew.sqlite", "crew.sqlite-wal", "crew.sqlite-shm"] {
            let _ = fs::remove_file(data.join(file));
        }
    });
    assert_eq!(bench.recovered.strays, std::slice::from_ref(&begun.folder));
    assert_eq!(
        fs::read_to_string(begun.folder.join("work.txt")).unwrap(),
        "hours of work"
    );
}

#[test]
fn a_large_project_is_copied_quickly() {
    let mut bench = Bench::with(|root| {
        for n in 0..2000 {
            put(
                root,
                &format!("many/{}/{n}.txt", n % 40),
                &format!("file {n}\n").repeat(100),
            );
        }
    });
    let run = bench.start();
    let started = std::time::Instant::now();
    let begun = bench.begin(&run, "a");
    let took = started.elapsed();
    println!("2000 files copied in {took:?}");
    // Far more than one event can hold.
    for n in 0..4000 {
        let name = format!("many/{}/a longer name for each of them, {n}.txt", n % 40);
        put(&begun.folder, &name, "one more");
    }
    let started = std::time::Instant::now();
    bench.finish(&begun);
    println!("4000 merged in {:?}", started.elapsed());
    let told = bench.history.count(
        |_, b| matches!(b, Body::ProblemReported(p) if p.problem.message.contains("too long")),
    );
    assert_eq!(told, 1);
    // Generous, because this also runs on slow machines and without optimising.
    assert!(took.as_secs() < 60);
}
