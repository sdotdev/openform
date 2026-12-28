//! Each repository is looked at with Git itself. It must be installed to run these
//! tests, though openform does not need it.

use std::process::Command;

use tempfile::TempDir;

use super::*;
use crate::files::fault::{self, Then};

struct Bench {
    dir: TempDir,
}

impl Bench {
    /// A folder without a repository.
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        Self { dir }
    }

    /// One that the user made with Git, with a commit in it.
    fn theirs() -> Self {
        let bench = Self::new();
        bench.git(&["init", "-q", "-b", "main"]);
        bench.write("readme.txt", "theirs");
        bench.git(&["add", "."]);
        bench.git(&["commit", "-qm", "First"]);
        bench
    }

    fn at(&self, path: &str) -> PathBuf {
        locate(self.dir.path(), path)
    }

    fn write(&self, path: &str, text: impl AsRef<[u8]>) {
        let at = self.at(path);
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        fs::write(at, text).unwrap();
    }

    fn run(&self, arguments: &[&str]) -> (bool, String) {
        run(self.dir.path(), arguments)
    }

    fn git(&self, arguments: &[&str]) -> String {
        let (is_done, text) = self.run(arguments);
        assert!(is_done, "git {arguments:?}: {text}");
        text
    }

    fn find(&self) -> Repository {
        Repository::find(self.dir.path()).unwrap().unwrap()
    }

    fn commit(&self, paths: &[&str]) -> Result<Option<String>, GitError> {
        save(&self.find(), paths, "openform", "Saved")
    }

    /// Git finds nothing wrong, and nothing that is not committed.
    fn is_sound(&self) {
        self.git(&["fsck", "--strict", "--full", "--no-dangling"]);
        assert_eq!(self.git(&["status", "--porcelain"]), "");
    }

    fn files(&self) -> String {
        self.git(&["ls-tree", "-r", "--name-only", "HEAD"])
            .replace('\n', " ")
    }

    fn count(&self) -> String {
        self.git(&["rev-list", "--count", "HEAD"])
    }
}

pub fn run(folder: &Path, arguments: &[&str]) -> (bool, String) {
    let done = Command::new("git")
        .current_dir(folder)
        // A test must not depend on the settings of whoever runs it.
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", folder.join(".git/no such file"))
        .env("GIT_CEILING_DIRECTORIES", folder.parent().unwrap())
        .args(["-c", "user.name=T", "-c", "user.email=t@example.invalid"])
        .args(arguments)
        .output()
        .unwrap();
    let text = [done.stdout, done.stderr].concat();
    (
        done.status.success(),
        String::from_utf8_lossy(&text).trim_end().to_owned(),
    )
}

fn owned(paths: &[&str]) -> Vec<String> {
    paths.iter().map(|&p| p.to_owned()).collect()
}

/// A commit with these words, to which everything may go.
fn save(
    repository: &Repository,
    paths: &[&str],
    name: &str,
    message: &str,
) -> Result<Option<String>, GitError> {
    let how = How {
        name,
        at: "2026-12-28T04:00:00Z".parse().unwrap(),
        message: &|_| message.to_owned(),
        may_go_in: &|_, _| true,
        is_still: &|| true,
    };
    repository.commit(&owned(paths), &how)
}

/// So that a file that changes next to a commit has another date than before it.
fn age(path: &Path, seconds: u64) {
    let file = File::options().write(true).open(path).unwrap();
    let at = std::time::SystemTime::now() - std::time::Duration::from_secs(seconds);
    file.set_modified(at).unwrap();
}

#[test]
fn a_new_repository_and_its_commits_are_what_git_expects() {
    let bench = Bench::new();
    assert!(Repository::find(bench.dir.path()).unwrap().is_none());
    // Git's order puts "a.b" before the folder "a", and "a" the folder before "a0".
    let paths = ["a.b", "a/c d.txt", "a/ü/deep.json", "a0", "empty", "large"];
    for path in paths {
        bench.write(path, path);
    }
    bench.write("empty", "");
    let mut dice = 1u32;
    let large: Vec<u8> = (0..3_000_000)
        .map(|_| {
            dice = dice.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (dice >> 24) as u8
        })
        .collect();
    bench.write("large", &large);

    let repository = Repository::make(bench.dir.path()).unwrap();
    assert!(repository.is_ours() && bench.find().is_ours());
    let first = save(
        &repository,
        &paths,
        "openform",
        "Begun\n\nWith a second line",
    )
    .unwrap();
    bench.is_sound();
    assert_eq!(Some(bench.git(&["rev-parse", "main"])), first);
    assert_eq!(
        bench.git(&["log", "--format=%an|%ae|%cn|%aI|%B"]),
        "openform|openform@openform.invalid|openform|2026-12-28T04:00:00+00:00|Begun\n\nWith a second line"
    );
    // Git gives back what was put in.
    fs::remove_file(bench.at("large")).unwrap();
    bench.git(&["checkout", "--", "large"]);
    assert!(fs::read(bench.at("large")).unwrap() == large);

    // Nothing new is no commit, and one that is gone leaves.
    assert_eq!(save(&repository, &paths, "openform", "No").unwrap(), None);
    fs::remove_file(bench.at("a0")).unwrap();
    bench.write("a.b", "other");
    let left: Vec<&str> = paths.into_iter().filter(|p| *p != "a0").collect();
    bench.commit(&left).unwrap().unwrap();
    bench.is_sound();
    assert_eq!(
        bench.git(&[
            "-c",
            "core.quotepath=off",
            "show",
            "--name-status",
            "--format=%s"
        ]),
        "Saved\n\nM\ta.b\nD\ta0"
    );
    assert_eq!(
        bench.git(&["reflog", "--format=%gs"]),
        "commit: Saved\ncommit: Begun"
    );
}

/// Git tidies up: branches in one file, objects as differences to each other, and other
/// forms of the list of files.
#[test]
fn what_git_has_tidied_is_read() {
    let bench = Bench::theirs();
    let text: String = (0..3000).map(|n| format!("line {n}\n")).collect();
    for n in 0..30 {
        // Many like each other, folders too, so that Git keeps only what differs.
        bench.write("long.txt", format!("{text}{n}"));
        bench.write(&format!("many/{n}.txt"), format!("{n}"));
        bench.git(&["add", "."]);
        bench.git(&["commit", "-qm", &format!("{text}{n}")]);
    }
    for version in ["2", "3", "4"] {
        bench.git(&["update-index", "--index-version", version]);
        bench.git(&["gc", "-q", "--aggressive", "--prune=now"]);
        assert!(!bench.at(".git/refs/heads/main").exists());
        assert!(bench.at(".git/packed-refs").exists());
        bench.write("new.json", version);
        bench.commit(&["new.json"]).unwrap().unwrap();
        bench.is_sound();
        assert_eq!(bench.git(&["show", "HEAD:new.json"]), version);
        assert_eq!(bench.git(&["show", "--name-only", "--format="]), "new.json");
    }
    // Each object in a pack is what Git says it is, also those kept as differences.
    let git = Place::new(bench.at(".git"));
    let objects = Objects::new(&git);
    let all = bench.git(&[
        "cat-file",
        "--batch-all-objects",
        "--batch-check=%(objectname) %(objecttype) %(objectsize) %(deltabase)",
    ]);
    let mut differences = 0;
    for line in all.lines() {
        let parts: Vec<&str> = line.split(' ').collect();
        let (kind, bytes) = objects.read(&unhex(parts[0]).unwrap()).unwrap();
        assert_eq!(
            (kind.name(), &*bytes.len().to_string()),
            (parts[1], parts[2])
        );
        differences += usize::from(!parts[3].starts_with("000"));
    }
    assert!(differences > 30, "{differences}");
}

#[test]
fn what_others_have_in_a_repository_stays_as_it_is() {
    let bench = Bench::theirs();
    bench.write("project/theirs.txt", "a");
    bench.write("project/gone.txt", "b");
    bench.write("project/ignored.log", "c");
    bench.write("other/file", "d");
    bench.git(&["add", "."]);
    bench.git(&["commit", "-qm", "Second"]);
    // Changed or gone outside the project: not openform's to commit.
    bench.write("other/file", "changed");
    fs::remove_file(bench.at("readme.txt")).unwrap();
    fs::remove_file(bench.at("project/gone.txt")).unwrap();
    bench.write("project/new.json", "{}");

    let repository = Repository::find(&bench.at("project")).unwrap().unwrap();
    assert!(!repository.is_ours());
    save(&repository, &["new.json"], "openform", "Saved")
        .unwrap()
        .unwrap();
    assert_eq!(
        bench.git(&["show", "--name-status", "--format="]),
        "D\tproject/gone.txt\nA\tproject/new.json"
    );
    assert_eq!(
        bench.git(&["status", "--porcelain"]),
        "M other/file\n D readme.txt".replacen('M', " M", 1)
    );
}

#[test]
fn a_link_a_program_and_a_repository_inside_stay() {
    let bench = Bench::theirs();
    bench.git(&["init", "-q", "inner"]);
    bench.write("inner/file", "x");
    bench.git(&["-C", "inner", "add", "."]);
    bench.git(&["-C", "inner", "commit", "-qm", "Inner"]);
    bench.write("run.sh", "#!/bin/sh");
    bench.git(&["add", "."]);
    bench.git(&["update-index", "--chmod=+x", "run.sh"]);
    let to = bench.git(&["hash-object", "-w", "readme.txt"]);
    bench.git(&[
        "update-index",
        "--add",
        "--cacheinfo",
        &format!("120000,{to},link"),
    ]);
    bench.git(&["commit", "-qm", "Second"]);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{PermissionsExt as _, symlink};
        symlink("theirs", bench.at("link")).unwrap();
        fs::set_permissions(bench.at("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
    }
    #[cfg(not(unix))]
    bench.write("link", "theirs");
    bench.write("run.sh", "#!/bin/sh\necho");
    bench.write("new", "new");
    bench
        .commit(&["run.sh", "new", "inner/file"])
        .unwrap()
        .unwrap();
    let list = bench.git(&["ls-tree", "-r", "HEAD"]);
    let modes: Vec<&str> = list.lines().map(|l| &l[..6]).collect();
    // inner, link, new, readme.txt, run.sh
    assert_eq!(modes, ["160000", "120000", "100644", "100644", "100755"]);
}

#[test]
fn what_is_ready_for_the_users_next_commit_is_never_taken() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    bench.write("staged", "staged");
    bench.git(&["add", "staged"]);
    let before = fs::read(bench.at(".git/index")).unwrap();
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Staged)));
    assert_eq!(fs::read(bench.at(".git/index")).unwrap(), before);
    assert_eq!(bench.count(), "1");
    // Also before the first commit.
    let bench = Bench::new();
    bench.write("a", "a");
    bench.git(&["init", "-q"]);
    bench.git(&["add", "a"]);
    assert!(matches!(bench.commit(&["a"]), Err(GitError::Staged)));
}

#[test]
fn a_repository_that_openform_would_spoil_is_refused_and_says_why() {
    type Make = fn(&Bench);
    let cases: [(&str, Make); 14] = [
        ("no branch", |b| {
            drop(b.git(&["checkout", "-q", "--detach"]))
        }),
        ("A merge has begun", |b| {
            b.git(&["checkout", "-qb", "side"]);
            b.git(&["commit", "-q", "--allow-empty", "-m", "Side"]);
            b.git(&["checkout", "-q", "main"]);
            b.git(&["merge", "-q", "--no-ff", "--no-commit", "side"]);
        }),
        ("a merge has begun", |b| {
            // Its marker is gone, but the list still has both sides.
            b.git(&["checkout", "-qb", "side"]);
            b.write("readme.txt", "side");
            b.git(&["commit", "-qam", "Side"]);
            b.git(&["checkout", "-q", "main"]);
            b.write("readme.txt", "main");
            b.git(&["commit", "-qam", "Main"]);
            assert!(!b.run(&["merge", "side"]).0);
            fs::remove_file(b.at(".git/MERGE_HEAD")).unwrap();
        }),
        ("A rebase has begun", |b| {
            fs::create_dir(b.at(".git/rebase-merge")).unwrap();
        }),
        ("newer way", |b| {
            b.git(&["config", "extensions.worktreeConfig", "true"]);
        }),
        ("no files of its own", |b| {
            b.git(&["config", "core.bare", "true"]);
        }),
        ("in another folder", |b| {
            b.git(&["config", "core.worktree", "/elsewhere"]);
        }),
        ("only some of its files", |b| {
            let config = fs::read_to_string(b.at(".git/config")).unwrap();
            b.write(
                ".git/config",
                config + "[core] sparseCheckout = \"yes\" # note\n",
            );
        }),
        ("only some of its files", |b| {
            b.git(&["update-index", "--skip-worktree", "readme.txt"]);
        }),
        ("in another form", |b| {
            b.write(".gitattributes", "# filter=no\n*.step filter=lfs -text\n");
            b.git(&["add", "."]);
            b.git(&["commit", "-qm", "Large files"]);
        }),
        ("another folder", |b| {
            b.write(".git/objects/info/alternates", "/elsewhere\n");
        }),
        (".git/HEAD is damaged", |b| {
            b.write(".git/HEAD", "ref: refs/heads/../../config\n");
        }),
        (".git/index is damaged", |b| {
            let mut bytes = fs::read(b.at(".git/index")).unwrap();
            bytes[70] ^= 1;
            b.write(".git/index", bytes);
        }),
        ("refs/heads/main is damaged", |b| {
            b.write(".git/refs/heads/main", "nothing\n");
        }),
    ];
    for (why, make) in cases {
        let bench = Bench::theirs();
        bench.write("new", "new");
        make(&bench);
        let found = Repository::find(bench.dir.path());
        let said = match found {
            Ok(found) => save(&found.unwrap(), &["new"], "openform", "x"),
            Err(e) => Err(e),
        };
        let said = said.expect_err(why).to_string();
        assert!(
            said.to_lowercase().contains(&why.to_lowercase()),
            "{why}: {said}"
        );
        assert!(!bench.at(".git/index.lock").exists(), "{why}");
        assert!(
            !bench.at(".git/objects/pack/tmp_openform").exists(),
            "{why}"
        );
    }
}

#[test]
fn a_repository_whose_history_is_elsewhere_is_refused() {
    let bench = Bench::theirs();
    bench.git(&["worktree", "add", "-q", "second"]);
    let found = Repository::find(&bench.at("second"));
    assert!(matches!(found, Err(GitError::NotThis(_))));
}

#[test]
fn a_name_that_belongs_to_git_is_not_put_in() {
    let bench = Bench::theirs();
    for path in [
        ".git/config",
        "a/.GIT/x",
        "a/.git./x",
        "git~1/x",
        ".git::$INDEX_ALLOCATION/x",
        ".g\u{200c}it/x",
        "../x",
        "a//x",
        "a\\x",
    ] {
        let said = bench.commit(&[path]);
        assert!(
            matches!(said, Err(GitError::NotThis(_))),
            "{path}: {said:?}"
        );
    }
    assert_eq!(bench.count(), "1");
}

/// An agent may write inside `.git`. It must not make openform write anywhere else.
#[cfg(unix)]
#[test]
fn no_link_in_a_repository_is_followed() {
    use std::os::unix::fs::symlink;
    for name in [
        "objects/pack",
        "objects/pack/tmp_openform",
        "logs",
        "logs/HEAD",
        "refs/heads",
        "openform-index",
        "openform-draft",
        "index",
        "index.lock",
        "config",
        "HEAD",
        "info",
    ] {
        let bench = Bench::theirs();
        let elsewhere = TempDir::new().unwrap();
        let theirs = elsewhere.path().join("theirs");
        let at = bench.at(&format!(".git/{name}"));
        // What was there goes along, so that nothing but the link is odd.
        if at.exists() {
            fs::rename(&at, &theirs).unwrap();
        } else {
            fs::write(&theirs, "theirs").unwrap();
        }
        let look = || {
            let mut all = vec![];
            let mut next = vec![theirs.clone()];
            while let Some(path) = next.pop() {
                match path.is_dir() {
                    true => next.extend(fs::read_dir(path).unwrap().map(|e| e.unwrap().path())),
                    false => all.push((path.clone(), fs::read(path).unwrap())),
                }
            }
            all.sort();
            all
        };
        let before = look();
        symlink(&theirs, &at).unwrap();
        bench.write("new", "new");
        let said = Repository::find(bench.dir.path())
            .and_then(|r| save(&r.unwrap(), &["new"], "openform", "x"));
        assert_eq!(look(), before, "{name}");
        // Only the record of where a branch was can be left out.
        match name.starts_with("logs") {
            true => assert!(said.unwrap().is_some()),
            false => assert!(
                matches!(said, Err(GitError::Link(_) | GitError::Busy)),
                "{name}: {said:?}"
            ),
        }
    }
    // Nor one in the project, and a pipe is not waited on.
    let bench = Bench::theirs();
    symlink("/etc", bench.at("etc")).unwrap();
    assert!(matches!(
        bench.commit(&["etc/passwd"]),
        Err(GitError::Link(_))
    ));
    let pipe = bench.at(".git/openform-index");
    assert!(Command::new("mkfifo").arg(pipe).status().unwrap().success());
    assert!(matches!(
        bench.commit(&["readme.txt"]),
        Err(GitError::Damaged(_))
    ));
}

#[test]
fn another_program_at_work_is_not_disturbed() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    for name in [".git/index.lock", ".git/refs/heads/main.lock"] {
        bench.write(name, "");
        assert!(
            matches!(bench.commit(&["new"]), Err(GitError::Busy)),
            "{name}"
        );
        assert!(bench.at(name).exists());
        fs::remove_file(bench.at(name)).unwrap();
    }
    assert_eq!(bench.count(), "1");
    // One of openform's is left alone as long as it is used, and then not.
    let git = Place::new(bench.at(".git"));
    let lock = Lock::take(&git, INDEX).unwrap();
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Busy)));
    assert!(!bench.run(&["add", "new"]).0);
    drop(lock);
    bench.write(".git/index.lock", OURS);
    bench.commit(&["new"]).unwrap().unwrap();
    bench.is_sound();
}

#[test]
fn a_commit_that_another_program_makes_meanwhile_is_not_lost() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    let old = bench.git(&["rev-parse", "HEAD"]);
    let tree = bench.git(&["rev-parse", "HEAD^{tree}"]);
    let theirs = bench.git(&["commit-tree", &tree, "-p", &old, "-m", "Theirs"]);
    let (at, text) = (bench.at(".git/refs/heads/main"), format!("{theirs}\n"));
    fault::meanwhile("lock", "refs/heads/main.lock", move || {
        fs::write(at, text).unwrap()
    });
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Busy)));
    assert_eq!(bench.git(&["rev-parse", "HEAD"]), theirs);
    bench.commit(&["new"]).unwrap().unwrap();
    assert_eq!(bench.count(), "3");
    bench.is_sound();
}

#[test]
fn a_file_that_changes_while_it_is_read_is_not_kept_under_a_wrong_name() {
    let bench = Bench::theirs();
    bench.write("new", "before");
    let at = bench.at("new");
    fault::meanwhile("read again", "new", move || {
        fs::write(at, "after!").unwrap()
    });
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Changed(_))));
    assert_eq!(bench.count(), "1");
    bench.commit(&["new"]).unwrap().unwrap();
    bench.is_sound();
}

#[test]
fn only_a_file_that_can_have_changed_is_read_again() {
    let bench = Bench::theirs();
    bench.write("old", "one");
    bench.write("fresh", "one");
    age(&bench.at("old"), 60);
    let both = ["old", "fresh"];
    bench.commit(&both).unwrap().unwrap();
    // As long as before, and with the same date.
    for path in both {
        let at = bench.at(path);
        let date = fs::metadata(&at).unwrap().modified().unwrap();
        fs::write(&at, "two").unwrap();
        let file = File::options().write(true).open(&at).unwrap();
        file.set_modified(date).unwrap();
    }
    bench.commit(&both).unwrap().unwrap();
    // The date of the second is too near to the commit to say anything.
    assert_eq!(bench.git(&["show", "HEAD:fresh"]), "two");
    assert_eq!(bench.git(&["show", "HEAD:old"]), "one");
}

#[test]
fn lines_keep_the_ends_that_the_repository_gives_them() {
    let bench = Bench::theirs();
    bench.write("a.ino", "one\ntwo\n");
    bench.write("windows.txt", "one\r\ntwo\r\n");
    bench.git(&["add", "."]);
    bench.git(&["commit", "-qm", "Second"]);
    bench.write("a.ino", "one\r\ntwo\r\nlone \r three\r\n");
    bench.write("windows.txt", "one\r\n2\r\n");
    bench.commit(&["a.ino", "windows.txt"]).unwrap().unwrap();
    let kept = |path: &str| {
        let git = Place::new(bench.at(".git"));
        let id = bench.git(&["rev-parse", &format!("HEAD:{path}")]);
        let (_, bytes) = Objects::new(&git).read(&unhex(&id).unwrap()).unwrap();
        String::from_utf8(bytes).unwrap()
    };
    assert_eq!(kept("a.ino"), "one\ntwo\nlone \r three\n");
    assert_eq!(kept("windows.txt"), "one\r\n2\r\n");
}

/// Not a test by itself. The next one starts it in a new process, which ends at the
/// step it is told to, with nothing tidied up.
#[test]
fn child() {
    let Ok(told) = std::env::var("OPENFORM_GIT_CRASH") else {
        return;
    };
    let (step, folder) = told.split_once('|').unwrap();
    fault::watch(Some((step.parse().unwrap(), Then::Die)));
    let found = Repository::find(Path::new(folder)).unwrap().unwrap();
    save(&found, &["readme.txt", "new"], "openform", "Saved").unwrap();
}

/// The disk is full from the nth step on, or the program ends there. Either way the
/// repository is as before or has the whole commit, and the next one works.
#[test]
fn a_commit_that_stops_anywhere_leaves_a_sound_repository() {
    for then in [Then::Fail, Then::Die] {
        for step in 1.. {
            let bench = Bench::theirs();
            bench.write("new", "new");
            let is_over = match then {
                Then::Fail => {
                    fault::watch(Some((step, then)));
                    let said = bench.commit(&["readme.txt", "new"]);
                    let steps = fault::seen().count;
                    // What it says is so.
                    let count = if said.is_ok() { "2" } else { "1" };
                    assert_eq!(bench.count(), count, "step {step}: {said:?}");
                    steps < step
                }
                Then::Die => {
                    let told = format!("{step}|{}", bench.dir.path().display());
                    let ended = Command::new(std::env::current_exe().unwrap())
                        .args(["--exact", "git::tests::child"])
                        .env("OPENFORM_GIT_CRASH", told)
                        .output()
                        .unwrap()
                        .status;
                    assert!(ended.success() || ended.code() == Some(fault::DIED));
                    ended.success()
                }
            };
            bench.git(&["fsck", "--strict", "--full", "--no-dangling"]);
            bench.write("later", "later");
            let later = bench.commit(&["readme.txt", "new", "later"]);
            assert!(later.unwrap().is_some(), "step {step}");
            bench.is_sound();
            assert_eq!(bench.files(), "later new readme.txt");
            let left: Vec<_> = fs::read_dir(bench.at(".git"))
                .unwrap()
                .chain(fs::read_dir(bench.at(".git/refs/heads")).unwrap())
                .chain(fs::read_dir(bench.at(".git/objects/pack")).unwrap())
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .filter(|name| name.contains("openform") || name.ends_with(".lock"))
                .collect();
            assert_eq!(left, [""; 0], "{then:?} at step {step}");
            if is_over {
                assert!(step > 15, "{step}");
                break;
            }
        }
    }
}

#[test]
fn everything_is_on_the_disk_before_the_branch_points_to_it() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    fault::watch(None);
    bench.commit(&["new"]).unwrap().unwrap();
    let seen = fault::seen();
    assert_eq!(seen.too_early, [""; 0].map(PathBuf::from));
    let flushed = |end: &str| seen.flushed.iter().position(|p| p.ends_with(end)).unwrap();
    assert!(flushed("objects/pack") < flushed("openform-draft"));
}

#[test]
fn one_that_was_not_finished_is_finished_by_the_next() {
    let bench = Bench::new();
    // Another program made the folder, or openform stopped before the last file.
    bench.write(".git/config", "[core]\n\tbare = true\n");
    assert!(Repository::find(bench.dir.path()).unwrap().is_none());
    Repository::make(bench.dir.path()).unwrap();
    bench.write("a", "a");
    bench.commit(&["a"]).unwrap().unwrap();
    bench.is_sound();
}

#[test]
fn a_name_and_a_message_cannot_change_what_a_commit_says() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    let repository = bench.find();
    let name = "S <x@y>\nparent 0";
    save(&repository, &["new"], name, "  Lid\0, 80 mm deep\n\n")
        .unwrap()
        .unwrap();
    assert_eq!(
        bench.git(&["log", "-1", "--format=%an|%ae|%B"]),
        "S x@yparent 0|openform@openform.invalid|Lid, 80 mm deep"
    );
    bench.is_sound();
}

#[test]
fn what_is_made_up_in_a_repository_is_not_believed() {
    // A commit under a name that is not its own, a pack that says it is endless, and
    // differences that build on themselves.
    let bench = Bench::theirs();
    bench.write("new", "new");
    let id = bench.git(&["rev-parse", "HEAD"]);
    let at = bench.at(&format!(".git/objects/{}/{}", &id[..2], &id[2..]));
    let mut squeeze = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
    squeeze.write_all(b"commit 5\0false").unwrap();
    fs::remove_file(&at).unwrap();
    fs::write(&at, squeeze.finish().unwrap()).unwrap();
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Damaged(_))));

    let bench = Bench::theirs();
    bench.git(&["gc", "-q"]);
    let index = fs::read_dir(bench.at(".git/objects/pack"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "idx"))
        .unwrap();
    let whole = fs::read(&index).unwrap();
    for (at, byte) in [(8 + 255 * 4, 0xff), (whole.len() - 41, 0x7f), (0, 0)] {
        let mut bytes = whole.clone();
        bytes[at] = byte;
        fs::remove_file(&index).unwrap();
        fs::write(&index, bytes).unwrap();
        bench.write("new", "new");
        let said = bench.commit(&["new"]);
        assert!(!matches!(said, Ok(None)), "{at}: {said:?}");
    }
}

#[test]
fn a_list_that_goes_too_deep_is_refused() {
    let entry = Entry {
        mode: FILE,
        id: Id::default(),
        size: 0,
        changed: (0, 0),
        leave: true,
    };
    let list = |depth: usize| Entries::from([("a/".repeat(depth).into_bytes(), entry.clone())]);
    assert_eq!(index::read(&index::write(&list(500))).unwrap(), list(500));
    assert!(index::read(&index::write(&list(100_000))).is_err());
}

/// How long it takes, to be read with `--nocapture` in a release build.
#[test]
fn many_files_take_a_moment() {
    let bench = Bench::new();
    let count = if cfg!(debug_assertions) { 300 } else { 5000 };
    let paths: Vec<String> = (0..count).map(|n| format!("records/{n}.json")).collect();
    for path in &paths {
        bench.write(path, format!("{path}{}", "{\"size\": 80},\n".repeat(200)));
        age(&bench.at(path), 60);
    }
    bench.write("model.step", vec![7; count * 40_000]);
    let repository = Repository::make(bench.dir.path()).unwrap();
    let all = [&paths[..], &owned(&["model.step"])].concat();
    for what in ["first", "one changed"] {
        bench.write("records/7.json", what);
        let start = std::time::Instant::now();
        let all: Vec<&str> = all.iter().map(String::as_str).collect();
        save(&repository, &all, "openform", what).unwrap().unwrap();
        println!("git, {count} files, {what}: {:?}", start.elapsed());
    }
    bench.is_sound();
}
