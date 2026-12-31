//! Each repository is looked at with Git itself. It must be installed to run these
//! tests, though openform does not need it.

use std::path::PathBuf;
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
        // Git cleans up in the background by itself, which can repack while a test looks.
        .args(["-c", "maintenance.auto=false"])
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
        branch: None,
        may_go_in: &|_, _, _| true,
        shows_more: None,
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
        bench.git(&["log", "--format=%an|%ae|%cn|%ai|%B"]),
        "openform|openform@openform.invalid|openform|2026-12-28 04:00:00 +0000|Begun\n\nWith a second line"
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
    let git = Place::new(bench.at(".git")).unwrap();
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
    bench.write("project/.openform/mine", "e");
    bench.write("other/file", "d");
    bench.git(&["add", "."]);
    bench.git(&["commit", "-qm", "Second"]);
    // Changed or gone outside the project: not openform's to commit.
    bench.write("other/file", "changed");
    // Nor what openform keeps for this computer only.
    bench.write("project/.openform/mine", "changed");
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
        " M other/file\n M project/.openform/mine\n D readme.txt"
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
    // Also when the last commit was not finished: the list that it would have put in
    // place knows nothing of what the user got ready since.
    let bench = Bench::theirs();
    bench.write("new", "new");
    bench.write("staged", "staged");
    fs::copy(bench.at(".git/index"), bench.at(".git/openform-index")).unwrap();
    bench.git(&["add", "staged"]);
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Staged)));
    assert_eq!(bench.git(&["status", "--porcelain"]), "A  staged\n?? new");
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
    let cases: [(&str, Make); 21] = [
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
            b.write(".git/commondir", "/elsewhere\n");
        }),
        ("a list of files to ignore", |b| {
            b.git(&["config", "core.excludesFile", "my-ignores"]);
        }),
        ("a list of files to ignore", |b| {
            // Git passes over the mark that some editors begin a text with.
            b.write(".git/config", "\u{feff}[core]\nexcludesFile = x\n");
        }),
        ("rules for files", |b| {
            b.git(&["config", "core.attributesFile", "my-rules"]);
        }),
        ("from another file", |b| {
            b.git(&["config", "include.path", "more"]);
        }),
        ("from another file", |b| {
            b.git(&["config", "includeIf.gitdir:/x/.path", "more"]);
        }),
        ("another folder", |b| {
            b.write(".git/objects/info/alternates", "/elsewhere\n");
        }),
        (".git/HEAD is damaged", |b| {
            b.write(".git/HEAD", "ref: refs/heads/../../config\n");
        }),
        (".git/HEAD is damaged", |b| {
            b.write(".git/HEAD", "ref: refs/heads/a..b\n");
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
    let git = Place::new(bench.at(".git")).unwrap();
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
    // As long as before each time. Its date tells nothing when both are within a tick of
    // the clock, or when a program puts the old one back.
    let long = |end| format!("{}{end}", "a".repeat(3 << 20));
    for when in ["looked at", "read again"] {
        bench.write("new", long("before"));
        let (at, after) = (bench.at("new"), long("after!"));
        fault::meanwhile(when, "new", move || fs::write(at, after).unwrap());
        assert!(matches!(bench.commit(&["new"]), Err(GitError::Changed(_))));
        assert_eq!(bench.count(), "1");
    }
    bench.commit(&["new"]).unwrap().unwrap();
    bench.is_sound();
}

#[test]
fn only_a_file_that_can_have_changed_is_read_again() {
    let bench = Bench::theirs();
    bench.write("old", "one");
    bench.write("fresh", "one");
    let read = || {
        let seen = std::cell::RefCell::new(vec![]);
        let how = How {
            name: "openform",
            at: "2026-12-28T04:00:00Z".parse().unwrap(),
            message: &|_| "Saved".into(),
            branch: None,
            may_go_in: &|name, _, _| {
                seen.borrow_mut().push(name.to_owned());
                true
            },
            shows_more: None,
            is_still: &|| true,
        };
        let both = owned(&["old", "fresh"]);
        bench.find().commit(&both, &how).unwrap();
        seen.into_inner()
    };
    age(&bench.at("old"), 60);
    assert_eq!(read(), ["fresh", "old", "readme.txt"]);
    // The date of the others is too near to the commit to say anything.
    assert_eq!(read(), ["fresh", "readme.txt"]);
    // On Windows a file can be changed and get its old date back. Elsewhere it is seen.
    let at = bench.at("old");
    let date = fs::metadata(&at).unwrap().modified().unwrap();
    fs::write(&at, "two").unwrap();
    let file = File::options().write(true).open(&at).unwrap();
    file.set_modified(date).unwrap();
    assert_eq!(read().contains(&"old".to_owned()), cfg!(unix));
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
        let git = Place::new(bench.at(".git")).unwrap();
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
    // openform stopped before the last file.
    Repository::make(bench.dir.path()).unwrap();
    fs::remove_file(bench.at(".git/HEAD")).unwrap();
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

    // The files of the last commit, under the name of others.
    let bench = Bench::theirs();
    bench.write("new", "new");
    let of = |bench: &Bench, id: &str| bench.at(&format!(".git/objects/{}/{}", &id[..2], &id[2..]));
    let named = bench.git(&["rev-parse", "HEAD^{tree}"]);
    let real = of(&bench, &named);
    let blob = bench.git(&["rev-parse", "HEAD:readme.txt"]);
    let mut tree = b"tree 32\x00100644 other\x00".to_vec();
    tree.extend((0..20).map(|n| u8::from_str_radix(&blob[n * 2..][..2], 16).unwrap()));
    let mut squeeze = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
    squeeze.write_all(&tree).unwrap();
    fs::remove_file(&real).unwrap();
    fs::write(&real, squeeze.finish().unwrap()).unwrap();
    let repository = bench.find();
    let objects = Objects::new(&repository.git);
    let id = unhex(&named).unwrap();
    assert!(matches!(objects.read(&id), Err(GitError::Damaged(_))));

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
    let entry = entry();
    let list =
        |depth: usize| Entries::from([(("a/".repeat(depth) + "x").into_bytes(), entry.clone())]);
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

#[test]
fn a_project_inside_one_that_openform_keeps_is_not_kept_by_itself() {
    let bench = Bench::new();
    Repository::make(bench.dir.path()).unwrap();
    assert!(bench.find().is_ours());
    fs::create_dir(bench.at("inner")).unwrap();
    let inner = Repository::find(&bench.at("inner")).unwrap().unwrap();
    assert!(!inner.is_ours() && !inner.is_on());
}

fn entry() -> Entry {
    Entry {
        mode: FILE,
        id: Id::default(),
        size: 0,
        changed: (0, 0),
        touched: (0, 0),
        leave: false,
    }
}

/// The list is only a file in the project. A name in it is looked up and read.
#[test]
fn a_list_that_names_what_is_outside_is_refused() {
    let read = |name: &str| {
        let list = Entries::from([(name.as_bytes().to_vec(), entry())]);
        index::read(&index::write(&list))
    };
    let long = "x".repeat(5000);
    for name in [
        "../outside.txt",
        "a/../../b",
        "a/./b",
        "/etc/passwd",
        ".git/config",
        "a/.GIT/x",
        "git~1/x",
        ".git./x",
        "",
        &long,
    ] {
        assert!(matches!(read(name), Err(GitError::Damaged(_))), "{name}");
    }
    // Each name takes a little of the list, and hundreds of folders to be worked out.
    let deep = |n: usize| {
        (
            format!("{n:05}/{}x", "a/".repeat(480)).into_bytes(),
            entry(),
        )
    };
    let list: Entries = (0..2_200).map(deep).collect();
    assert!(index::read(&index::write(&list)).is_err());
    for name in ["a..b", "...", "x.git", ".github/x", ".gitignore"] {
        // Windows forgets points at the end, so no file there has only those.
        if cfg!(windows) && name == "..." {
            continue;
        }
        assert_eq!(read(name).unwrap().len(), 1, "{name}");
    }
    let bench = Bench::theirs();
    let outside = bench.dir.path().with_extension("outside");
    fs::write(&outside, "private").unwrap();
    let name = format!("../{}", outside.file_name().unwrap().to_str().unwrap());
    let list = Entries::from([(name.into_bytes(), entry())]);
    bench.write(".git/index", index::write(&list));
    assert!(bench.commit(&[]).is_err());
    fs::remove_file(outside).unwrap();
}

#[cfg(unix)]
mod swapped {
    use std::os::unix::fs::symlink;

    use super::*;

    /// Something that is not the project's, in a folder of its own.
    fn outside() -> (TempDir, PathBuf) {
        let dir = TempDir::new().unwrap();
        let file = dir.path().join("new");
        fs::write(&file, "private").unwrap();
        (dir, file)
    }

    fn holds_nothing_private(bench: &Bench) {
        let all = bench.git(&["cat-file", "--batch-all-objects", "--batch"]);
        assert!(!all.contains("private"), "{all}");
    }

    #[test]
    fn a_repository_that_is_exchanged_for_a_link_is_not_followed() {
        let (ours, theirs) = (Bench::theirs(), Bench::theirs());
        ours.write("new", "new");
        let found = ours.find();
        fs::rename(ours.at(".git"), ours.at("moved")).unwrap();
        symlink(theirs.at(".git"), ours.at(".git")).unwrap();
        let _ = save(&found, &["new"], "openform", "Saved");
        assert_eq!(theirs.count(), "1");
        // Also when it happens just before it is opened.
        fs::remove_file(ours.at(".git")).unwrap();
        fs::rename(ours.at("moved"), ours.at(".git")).unwrap();
        let (at, to) = (ours.at(".git"), theirs.at(".git"));
        fault::meanwhile("inside", ".git", move || {
            fs::rename(&at, at.with_file_name("moved")).unwrap();
            symlink(to, at).unwrap();
        });
        assert!(Repository::find(ours.dir.path()).is_err());
        // To another one in the project, too.
        let bench = Bench::theirs();
        fs::create_dir(bench.at("inner")).unwrap();
        run(&bench.at("inner"), &["init", "-q"]);
        let at = bench.at(".git");
        fault::meanwhile("inside", ".git", move || {
            fs::rename(&at, at.with_file_name("moved")).unwrap();
            symlink("inner/.git", at).unwrap();
        });
        assert!(Repository::find(bench.dir.path()).is_err());
    }

    #[test]
    fn a_file_that_is_exchanged_for_a_link_is_not_read() {
        let (_dir, file) = outside();
        let bench = Bench::theirs();
        bench.write("new", "new");
        let at = bench.at("new");
        fault::meanwhile("open", "new", move || {
            fs::remove_file(&at).unwrap();
            symlink(file, at).unwrap();
        });
        assert!(bench.commit(&["new"]).is_err());
        holds_nothing_private(&bench);
        // Nor when it leads to one in the project that was left out.
        fs::remove_file(bench.at("new")).unwrap();
        bench.write("new", "new");
        bench.write("mine", "private");
        let at = bench.at("new");
        fault::meanwhile("open", "new", move || {
            fs::remove_file(&at).unwrap();
            symlink("mine", at).unwrap();
        });
        assert!(bench.commit(&["new"]).is_err());
        holds_nothing_private(&bench);
    }

    #[test]
    fn a_folder_that_is_exchanged_for_a_link_is_not_read() {
        let (dir, _) = outside();
        let bench = Bench::theirs();
        bench.write("folder/new", "new");
        let (at, to) = (bench.at("folder"), dir.path().to_owned());
        fault::meanwhile("open", "folder/new", move || {
            fs::remove_dir_all(&at).unwrap();
            symlink(to, at).unwrap();
        });
        assert!(bench.commit(&["folder/new"]).is_err());
        holds_nothing_private(&bench);
    }

    #[test]
    fn nothing_is_added_to_a_file_outside() {
        // Nor under another name in the repository itself.
        let bench = Bench::theirs();
        bench.write("new", "new");
        let config = fs::read(bench.at(".git/config")).unwrap();
        let at = bench.at(".git/logs/HEAD");
        fault::meanwhile("append", "logs/HEAD", move || {
            fs::remove_file(&at).unwrap();
            symlink("../config", at).unwrap();
        });
        bench.commit(&["new"]).unwrap().unwrap();
        assert_eq!(fs::read(bench.at(".git/config")).unwrap(), config);
        for name in ["logs/HEAD", "logs"] {
            let (dir, file) = outside();
            fs::rename(&file, dir.path().join("HEAD")).unwrap();
            let bench = Bench::theirs();
            bench.write("new", "new");
            let at = bench.at(".git").join(name);
            let to = match name {
                "logs" => dir.path().to_owned(),
                _ => dir.path().join("HEAD"),
            };
            fault::meanwhile("append", "logs/HEAD", move || {
                fs::rename(&at, at.with_extension("old")).unwrap();
                symlink(to, at).unwrap();
            });
            bench.commit(&["new"]).unwrap().unwrap();
            let after = fs::read_to_string(dir.path().join("HEAD")).unwrap();
            assert_eq!(after, "private", "{name}");
        }
    }

    /// Somebody else may not read it, because an address in it can hold a password.
    #[test]
    fn the_settings_stay_as_private_as_they_were() {
        use std::os::unix::fs::PermissionsExt as _;
        let bench = Bench::theirs();
        let config = bench.at(".git/config");
        fs::set_permissions(&config, fs::Permissions::from_mode(0o600)).unwrap();
        bench.find().set(true, "S", "").unwrap();
        let mode = fs::metadata(config).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn a_change_that_hides_behind_an_old_date_is_seen() {
        let bench = Bench::theirs();
        bench.write("new", "before");
        age(&bench.at("new"), 1000);
        bench.commit(&["new"]).unwrap().unwrap();
        let date = fs::metadata(bench.at("new")).unwrap().modified().unwrap();
        bench.write("new", "after!");
        let file = File::options().write(true).open(bench.at("new")).unwrap();
        file.set_modified(date).unwrap();
        bench.commit(&["new"]).unwrap().unwrap();
        assert_eq!(bench.git(&["show", "HEAD:new"]), "after!");
    }
}

#[test]
fn what_was_looked_at_is_what_goes_in() {
    let bench = Bench::theirs();
    bench.write("new", "harmless");
    let how = How {
        name: "openform",
        at: "2026-12-28T04:00:00Z".parse().unwrap(),
        message: &|_| "Saved".into(),
        branch: Some("main"),
        may_go_in: &|_, start, _| {
            // Another file in its place, once it was looked at.
            bench.write("other", "TOKEN");
            fs::rename(bench.at("other"), bench.at("new")).unwrap();
            start == b"harmless"
        },
        shows_more: None,
        is_still: &|| true,
    };
    let repository = bench.find();
    repository.commit(&owned(&["new"]), &how).unwrap().unwrap();
    assert_eq!(bench.git(&["show", "HEAD:new"]), "harmless");
    // And only on the branch that the user was shown.
    bench.git(&["checkout", "-qb", "side"]);
    bench.write("new", "harmless");
    let said = bench.find().commit(&owned(&["new"]), &how);
    assert!(matches!(said, Err(GitError::OtherBranch(now)) if now == "side"));
}

#[test]
fn a_file_that_grows_without_end_is_not_read_without_end() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    let at = bench.at("new");
    fault::meanwhile("read again", "new", move || {
        let file = File::options().write(true).open(at).unwrap();
        // Windows takes the room for it from the disk.
        let far = if cfg!(windows) { 1 << 28 } else { 1 << 40 };
        file.set_len(far).unwrap();
    });
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Changed(_))));
    // One that is that long from the start is given up when nobody waits any more.
    let how = How {
        name: "openform",
        at: "2026-12-28T04:00:00Z".parse().unwrap(),
        message: &|_| "Saved".into(),
        branch: None,
        may_go_in: &|_, _, _| true,
        shows_more: None,
        is_still: &|| false,
    };
    let said = bench.find().commit(&owned(&["new"]), &how);
    assert!(matches!(said, Err(GitError::Moved)), "{said:?}");
}

#[test]
fn a_repository_that_lost_its_beginning_is_not_written_over() {
    let bench = Bench::theirs();
    bench.git(&["remote", "add", "origin", "https://example.invalid/x"]);
    let config = fs::read(bench.at(".git/config")).unwrap();
    for name in ["", "objects", "refs", "config"] {
        // Whatever is left of it is enough.
        if name.is_empty() {
            fs::remove_file(bench.at(".git/HEAD")).unwrap();
        } else if name != "config" {
            fs::remove_dir_all(bench.at(".git").join(name)).unwrap();
        } else {
            for name in ["index", "logs"] {
                let at = bench.at(".git").join(name);
                drop(fs::remove_file(&at).or_else(|_| fs::remove_dir_all(&at)));
            }
        }
        let said = Repository::make(bench.dir.path());
        assert!(matches!(said, Err(GitError::NotThis(_))), "{name}");
        assert_eq!(fs::read(bench.at(".git/config")).unwrap(), config);
    }
}

#[test]
fn what_lies_under_a_name_that_is_not_its_own_is_written_again() {
    let bench = Bench::theirs();
    bench.write("new", "new");
    let id = bench.git(&["hash-object", "new"]);
    // As good as any, and of the same length.
    bench.write("other", "old");
    let other = bench.git(&["hash-object", "-w", "other"]);
    let there = |id: &str| bench.at(&format!(".git/objects/{}/{}", &id[..2], &id[2..]));
    let bytes = fs::read(there(&other)).unwrap();
    bench.write(&format!(".git/objects/{}/{}", &id[..2], &id[2..]), bytes);
    fs::remove_file(bench.at("other")).unwrap();
    bench.commit(&["new"]).unwrap().unwrap();
    fs::remove_file(bench.at(&format!(".git/objects/{}/{}", &id[..2], &id[2..]))).unwrap();
    assert_eq!(bench.git(&["show", "HEAD:new"]), "new");
    bench.is_sound();
}

/// Whole in a pack, and as what is different from another. Each once under its own name
/// and once under that of something else.
#[test]
fn what_a_pack_holds_under_another_name_is_not_taken_for_it() {
    let bench = Bench::theirs();
    let id_of_text = |text: &str| {
        bench.write("text", text);
        unhex(&bench.git(&["hash-object", "text"])).unwrap()
    };
    let (base, own, other) = (id_of_text("old"), id_of_text("odd"), id_of_text("new"));
    let squeezed = |text: &[u8]| {
        let mut squeeze = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
        squeeze.write_all(text).unwrap();
        squeeze.finish().unwrap()
    };
    let whole = |text: &[u8]| [vec![3 << 4 | 3], squeezed(text)].concat();
    let from_base = squeezed(b"\x03\x03\x03odd");
    let changed = [vec![7 << 4 | 6], base.to_vec(), from_base].concat();
    let head = b"PACK\0\0\0\x02\0\0\0\x02".to_vec();
    let first = [head, whole(b"old")].concat();
    for second in [whole(b"odd"), changed] {
        let pack = [first.clone(), second].concat();
        bench.write(".git/objects/pack/pack-x.pack", pack);
        for (id, is_so) in [(own, true), (other, false)] {
            let mut all = [(base, 12), (id, first.len() as u32)];
            all.sort_unstable();
            let mut list = b"\xfftOc\0\0\0\x02".to_vec();
            for n in 0..=255u8 {
                let up_to = all.iter().filter(|(id, _)| id[0] <= n).count() as u32;
                list.extend(up_to.to_be_bytes());
            }
            all.iter().for_each(|(id, _)| list.extend(id));
            list.extend([0; 8]);
            all.iter().for_each(|(_, at)| list.extend(at.to_be_bytes()));
            list.extend([0; 40]);
            bench.write(".git/objects/pack/pack-x.idx", &list);
            let repository = bench.find();
            let objects = Objects::new(&repository.git);
            assert_eq!(objects.has(&id, 3).unwrap(), is_so, "{id:?}");
        }
    }
}

/// A pack in which an object is what is different from itself.
#[test]
fn an_object_that_is_built_from_itself_ends() {
    let bench = Bench::theirs();
    let id = unhex(&bench.git(&["rev-parse", "HEAD"])).unwrap();
    let mut pack = b"PACK\0\0\0\x02\0\0\0\x01".to_vec();
    pack.push(7 << 4);
    pack.extend(id);
    let mut squeeze = flate2::write::ZlibEncoder::new(pack, flate2::Compression::fast());
    squeeze.write_all(&vec![0; 50 << 20]).unwrap();
    bench.write(".git/objects/pack/pack-x.pack", squeeze.finish().unwrap());
    let mut list = b"\xfftOc\0\0\0\x02".to_vec();
    (0..=255u8).for_each(|n| list.extend(u32::from(n >= id[0]).to_be_bytes()));
    list.extend(id);
    list.extend([0; 4]);
    list.extend(12u32.to_be_bytes());
    list.extend([0; 40]);
    bench.write(".git/objects/pack/pack-x.idx", &list);
    assert!(matches!(bench.find().newest(), Err(GitError::Damaged(_))));
    // Nor is a list believed that is longer than what it says it holds.
    list.extend([0; 20]);
    bench.write(".git/objects/pack/pack-x.idx", &list);
    let said = bench.find().newest();
    assert!(matches!(said, Err(GitError::Damaged(what)) if what.ends_with(".idx")));
}

/// Git does this by itself after a commit, in the background.
#[test]
fn packs_can_be_joined_while_they_are_read() {
    let bench = Bench::theirs();
    let packs = || {
        let all = fs::read_dir(bench.at(".git/objects/pack")).unwrap();
        let mut names = all.map(|e| e.unwrap().file_name().into_string().unwrap());
        names.find(|n| n.ends_with(".idx")).unwrap()
    };
    let join = |n: usize| {
        bench.write("more", n.to_string());
        bench.git(&["add", "more"]);
        bench.git(&["commit", "-qm", "More"]);
        bench.git(&["repack", "-adq"]);
        packs()
    };
    let first = join(0);
    let head = unhex(&bench.git(&["rev-parse", "HEAD"])).unwrap();
    let repository = bench.find();
    let size = bench.git(&["cat-file", "-s", "HEAD"]).parse().unwrap();
    let objects = Objects::new(&repository.git);
    // Between the list of them and a look at one.
    let folder = bench.dir.path().to_owned();
    fault::meanwhile("open", String::leak(first.clone()), move || {
        for arguments in [
            &["commit", "-qm", "Next", "--allow-empty"][..],
            &["repack", "-adq"],
        ] {
            assert!(run(&folder, arguments).0);
        }
    });
    assert!(objects.has(&head, size).unwrap());
    let second = packs();
    assert_ne!(first, second);
    // After they were listed.
    let third = join(1);
    assert_ne!(second, third);
    objects.read(&head).unwrap();
    assert_ne!(join(2), third);
    assert!(objects.has(&head, size).unwrap());
}

#[test]
fn rules_in_a_history_are_limited() {
    let bench = Bench::theirs();
    bench.write(".gitignore", "a\n");
    bench.write("b/.gitignore", "#".repeat(2 << 20));
    bench.git(&["add", "."]);
    bench.git(&["commit", "-qm", "Rules"]);
    let said: Vec<_> = bench.find().ignored().unwrap();
    let said: Vec<_> = said.iter().map(|f| (&*f.folder, &*f.text)).collect();
    assert_eq!(said, [("", "a\n"), ("b", "*")]);
    // The same one, just short enough, under many names.
    bench.write("b/.gitignore", "#".repeat(1 << 20));
    bench.git(&["add", "."]);
    let large = bench.git(&["rev-parse", ":b/.gitignore"]);
    for n in 0..70 {
        let one = format!("100644,{large},{n:02}/.gitignore");
        bench.git(&["update-index", "--add", "--cacheinfo", &one]);
    }
    let said = bench.find().ignored().unwrap();
    assert_eq!(said.len(), 1);
    assert_eq!((&*said[0].folder, &*said[0].text), ("", "*"));
    // Nothing is in these, and each still takes room.
    bench.write("b/.gitignore", "");
    bench.git(&["add", "b"]);
    let empty = bench.git(&["rev-parse", ":b/.gitignore"]);
    bench.git(&["read-tree", "--empty"]);
    for n in 0..150 {
        let one = format!("100644,{empty},{n:03}/.gitignore");
        bench.git(&["update-index", "--add", "--cacheinfo", &one]);
    }
    let tree = bench.git(&["write-tree"]);
    for n in 0..150 {
        bench.git(&["read-tree", &format!("--prefix=x{n:03}/"), &tree]);
    }
    let said = bench.find().ignored().unwrap();
    assert_eq!((said.len(), &*said[0].text), (1, "*"));
}

#[cfg(unix)]
#[test]
fn lines_are_changed_in_the_file_that_was_looked_at() {
    let bench = Bench::theirs();
    bench.write("a.txt", "one\ntwo\n");
    bench.git(&["add", "."]);
    bench.git(&["commit", "-qm", "Second"]);
    bench.write("a.txt", "one\r\ntwo!\r\n");
    let how = How {
        name: "openform",
        at: "2026-12-28T04:00:00Z".parse().unwrap(),
        message: &|_| "Saved".into(),
        branch: None,
        may_go_in: &|_, _, _| {
            bench.write("other", "TOKEN\r\n");
            fs::rename(bench.at("other"), bench.at("a.txt")).unwrap();
            true
        },
        shows_more: None,
        is_still: &|| true,
    };
    let only = owned(&["a.txt"]);
    bench.find().commit(&only, &how).unwrap().unwrap();
    assert_eq!(bench.git(&["show", "HEAD:a.txt"]), "one\ntwo!");
}

/// Writes in the file itself, which stays open for whoever has it, and gives it its old
/// date back.
fn write_unseen(at: &Path, text: &str) {
    let date = fs::metadata(at).unwrap().modified().unwrap();
    fs::write(at, text).unwrap();
    let file = File::options().write(true).open(at).unwrap();
    file.set_modified(date).unwrap();
}

#[test]
fn what_is_written_in_a_file_after_it_was_looked_at_does_not_go_in() {
    let bench = Bench::theirs();
    let at = bench.at("new");
    for (n, when) in ["looked at", "read again"].into_iter().enumerate() {
        let harmless = format!("harmless{n}");
        bench.write("new", &harmless);
        let inside = at.clone();
        fault::meanwhile(when, "new", move || write_unseen(&inside, "TOKEN 123"));
        bench.commit(&["new"]).unwrap().unwrap();
        assert_eq!(bench.git(&["show", "HEAD:new"]), harmless);
    }
    // The same where the ends of the lines are changed on the way.
    bench.write("lines", "one\n");
    bench.git(&["add", "lines"]);
    bench.git(&["commit", "-qm", "Second"]);
    bench.write("lines", "two\r\n");
    let inside = bench.at("lines");
    fault::meanwhile("looked at", "lines", move || {
        write_unseen(&inside, "KEY\r\n")
    });
    bench.commit(&["lines"]).unwrap().unwrap();
    assert_eq!(bench.git(&["show", "HEAD:lines"]), "two");
    bench.write("lines", "one\n");
    // The next commit looks at it again.
    bench.commit(&["new"]).unwrap().unwrap();
    assert_eq!(bench.git(&["show", "HEAD:new"]), "TOKEN 123");
    bench.is_sound();
}

#[test]
fn a_file_that_gets_another_length_before_it_is_read_is_not_kept() {
    let bench = Bench::theirs();
    let at = bench.at("new");
    let long = "a".repeat(3 << 20);
    for before in ["short", &*long] {
        for when in ["looked at", "read again"] {
            for by in [-1, 1] {
                bench.write("new", before);
                let (inside, size) = (at.clone(), before.len() as i64 + by);
                fault::meanwhile(when, "new", move || {
                    let date = fs::metadata(&inside).unwrap().modified().unwrap();
                    let file = File::options().write(true).open(inside).unwrap();
                    file.set_len(size as u64).unwrap();
                    file.set_modified(date).unwrap();
                });
                let said = bench.commit(&["new"]);
                assert!(matches!(said, Err(GitError::Changed(_))), "{when} {by}");
            }
        }
    }
    assert_eq!(bench.count(), "1");
    bench.commit(&["new"]).unwrap().unwrap();
    bench.is_sound();
}

#[test]
fn contents_go_in_only_with_the_length_that_was_said() {
    let bench = Bench::theirs();
    let at = bench.at("new");
    bench.write("new", "12345");
    let repository = bench.find();
    let objects = Objects::new(&repository.git);
    let mut pack = Pack::new(&objects, &|| true);
    let mut add = |start: &str, size| {
        let mut file = File::open(&at).unwrap();
        pack.add_file(&mut file, start.as_bytes(), size, &at)
    };
    for start in ["", "123", "12345"] {
        for size in [0, 2, 4, 6] {
            let said = add(start, size);
            assert!(matches!(said, Err(GitError::Changed(_))), "{start} {size}");
        }
        assert_eq!(add(start, 5).unwrap(), objects::id_of(Kind::Blob, b"12345"));
    }
}

#[test]
fn the_end_of_a_long_file_is_read_the_same_twice() {
    let bench = Bench::theirs();
    let long = |end| format!("{}{end}", "a".repeat(3 << 20));
    bench.write("new", long("before"));
    let (at, after) = (bench.at("new"), long("after!"));
    fault::meanwhile("read again", "new", move || write_unseen(&at, &after));
    assert!(matches!(bench.commit(&["new"]), Err(GitError::Changed(_))));
    assert_eq!(bench.count(), "1");
}

/// Whoever put one above the project could read all that is added to it.
#[test]
fn a_repository_of_another_account_is_not_used() {
    let bench = Bench::theirs();
    fs::create_dir(bench.at("inner")).unwrap();
    let (top, git) = (bench.dir.path().to_owned(), bench.at(".git"));
    let find = |folder: &str, owners: &[(&PathBuf, Owner)]| {
        let owners = owners.iter().map(|(at, owner)| ((*at).clone(), *owner));
        place::tests::OWNER.set(owners.collect());
        let found = Repository::find(&if folder == "." {
            top.clone()
        } else {
            top.join(folder)
        });
        place::tests::OWNER.take();
        found
    };
    let top = &top;
    for at in [top, &git] {
        for folder in [".", "inner"] {
            let said = find(folder, &[(at, Owner::Another)]).err().unwrap();
            assert!(
                matches!(&said, GitError::NotMine(which) if *which == at.display().to_string())
            );
            assert_eq!(said.code(), ErrorCode::NotAllowed);
        }
        // A disk that does not say. The project's own folder is one that the user chose.
        let said = find("inner", &[(at, Owner::Unknown)]);
        assert!(matches!(said, Err(GitError::NotMine(_))));
    }
    let all = [(top, Owner::Unknown), (&git, Owner::Unknown)];
    assert!(find(".", &all).unwrap().is_some());
    assert!(find("inner", &[]).unwrap().unwrap().above() == Some(top));
    assert!(find(".", &[]).unwrap().unwrap().above().is_none());
}

/// As the system says it, and not as a test does.
#[test]
fn what_openform_makes_belongs_to_the_user() {
    let bench = Bench::new();
    let place = Place::new(bench.dir.path().to_owned()).unwrap();
    assert_eq!(place.owner().unwrap(), Owner::User);
    #[cfg(unix)]
    if rustix::process::geteuid().is_root() {
        std::os::unix::fs::chown(bench.dir.path(), Some(12345), None).unwrap();
        assert_eq!(place.owner().unwrap(), Owner::Another);
    }
}

/// Without `HEAD` it is no repository, and Git runs none of it. The press would change
/// that.
#[test]
fn nothing_that_waits_in_a_folder_is_made_a_repository() {
    for name in [
        "hooks/pre-commit",
        "info/attributes",
        "config.worktree",
        "x",
    ] {
        let bench = Bench::new();
        bench.write(&format!(".git/{name}"), "echo ran");
        assert!(Repository::find(bench.dir.path()).unwrap().is_none());
        let said = Repository::make(bench.dir.path());
        assert!(matches!(said, Err(GitError::NotThis(_))), "{name}");
        assert!(!bench.at(".git/HEAD").exists(), "{name}");
    }
}

/// Under its other name it can be anywhere.
#[test]
fn nothing_is_added_to_a_file_with_two_names() {
    let bench = Bench::theirs();
    let log = bench.at(".git/logs/HEAD");
    fs::remove_file(&log).unwrap();
    bench.write("mine", "mine");
    fs::hard_link(bench.at("mine"), &log).unwrap();
    bench.write("new", "new");
    bench.commit(&["new"]).unwrap().unwrap();
    assert_eq!(fs::read_to_string(bench.at("mine")).unwrap(), "mine");
}

/// Each name is the one before and a letter more, which takes hardly any room.
#[test]
fn a_list_of_endless_names_is_refused() {
    let mut list = b"DIRC\0\0\0\x04".to_vec();
    let count = 8000u32;
    list.extend(count.to_be_bytes());
    for n in 0..count {
        let mut one = [0u8; 62];
        one[24..28].copy_from_slice(&FILE.to_be_bytes());
        list.extend(one);
        // How much of the last name goes.
        list.push(0);
        list.extend(
            if n == 0 {
                "x".repeat(4000)
            } else if n < 90 {
                "x".into()
            } else {
                String::new()
            }
            .bytes(),
        );
        list.push(0);
    }
    use sha1::Digest as _;
    let sum = sha1::Sha1::digest(&list);
    list.extend(sum);
    assert!(matches!(index::read(&list), Err(GitError::Damaged(_))));
}
