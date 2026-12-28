//! Through the core, as the app does it, and looked at with Git itself.

use std::fs;

use openform_contracts::artifact::{Content, NewFile, NewResult};
use openform_contracts::command::{Answer, Command, CommandResult, Request};
use openform_contracts::id::{CommandId, ProjectId};
use openform_contracts::project::OpenedProject;
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use tempfile::TempDir;

use super::*;
use crate::Core;
use crate::git::tests::run;

struct Bench {
    dir: TempDir,
    core: Core,
    folder: PathBuf,
    id: ProjectId,
}

impl Bench {
    /// With the desk arm, because it has some of everything.
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let core = Core::new(dir.path().join("data"));
        let parent = dir.path().join("projects");
        fs::create_dir(&parent).unwrap();
        let parent = parent.to_str().unwrap().into();
        let opened = project(&core, Command::CreateExample { parent }).unwrap();
        let (folder, id) = (opened.folder.into(), opened.project.manifest.id);
        Self {
            dir,
            core,
            folder,
            id,
        }
    }

    fn ask(&self, command: Command) -> Result<Answer, CommandError> {
        ask(&self.core, command)
    }

    fn on(&self) -> GitNow {
        git(self.ask(Command::KeepInGit {
            project_id: self.id.clone(),
            on: true,
            name: None,
        }))
        .unwrap()
    }

    fn read(&self) -> GitNow {
        git(self.ask(Command::ReadGit {
            project_id: self.id.clone(),
        }))
        .unwrap()
    }

    fn save(&self, message: &str) -> Result<GitNow, CommandError> {
        git(self.ask(Command::SaveState {
            project_id: self.id.clone(),
            message: message.into(),
        }))
    }

    fn close(&self) {
        let project_id = self.id.clone();
        self.ask(Command::CloseProject { project_id }).unwrap();
    }

    fn open(&self) -> OpenedProject {
        let folder = self.folder.to_str().unwrap().into();
        project(&self.core, Command::OpenProject { folder }).unwrap()
    }

    fn change(&self, record: ProjectRecord) {
        let revisions = self.open().revisions;
        let target = record.reference();
        let at = revisions.into_iter().find(|r| r.target == target);
        self.ask(Command::ChangeProject {
            project_id: self.id.clone(),
            edits: vec![Edit::Write {
                record: Box::new(record),
                based_on: at.and_then(|r| r.revision),
            }],
        })
        .unwrap();
    }

    /// A new version of the lid's shape, as the app makes one.
    fn lid(&self, height: f64) {
        let project = self.open().project;
        let lid = project
            .artifacts
            .iter()
            .find(|a| a.id.as_str() == "lid-shape");
        let lid = lid.unwrap();
        let files = lid.latest.files.iter().map(|file| {
            let kept = self.folder.join("artifacts/files").join(&file.sha256);
            let bytes = fs::read(kept).unwrap();
            let content = match String::from_utf8(bytes) {
                Ok(text) => {
                    let end = r#","min":40,"max":150"#;
                    Content::Text(match text.split_once(end) {
                        Some((before, after)) => {
                            let at = before.rfind(':').unwrap();
                            format!("{}:{height}{end}{after}", &before[..at])
                        }
                        None => text,
                    })
                }
                Err(bytes) => {
                    use base64::prelude::*;
                    Content::Base64(BASE64_STANDARD.encode(bytes.as_bytes()))
                }
            };
            let path = file.path.clone();
            NewFile { path, content }
        });
        let result = NewResult {
            id: lid.id.clone(),
            name: lid.name.clone(),
            kind: lid.kind,
            about: lid.about.clone(),
            tool: lid.latest.tool.clone(),
            sources: vec![],
            files: files.collect(),
        };
        self.ask(Command::SaveResult {
            project_id: self.id.clone(),
            result: Box::new(result),
        })
        .unwrap();
    }

    fn git(&self, arguments: &[&str]) -> String {
        let (is_done, text) = run(&self.folder, arguments);
        assert!(is_done, "git {arguments:?}: {text}");
        text
    }

    fn subjects(&self) -> Vec<String> {
        let all = self.git(&["log", "--format=%s"]);
        all.lines().map(str::to_owned).collect()
    }

    fn is_sound(&self) {
        self.git(&["fsck", "--strict", "--full", "--no-dangling"]);
        assert_eq!(self.git(&["status", "--porcelain"]), "");
    }
}

fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
    let command_id = CommandId::new();
    let request = Request {
        command_id,
        command,
    };
    match core.handle(request).result {
        CommandResult::Done { answer } => Ok(answer),
        CommandResult::Failed { error } => Err(error),
    }
}

fn git(answer: Result<Answer, CommandError>) -> Result<GitNow, CommandError> {
    answer.map(|answer| match answer {
        Answer::Git(now) => *now,
        other => panic!("{other:?}"),
    })
}

fn project(core: &Core, command: Command) -> Result<OpenedProject, CommandError> {
    ask(core, command).map(|answer| match answer {
        Answer::Project(opened) => *opened,
        other => panic!("{other:?}"),
    })
}

/// Waits for what another thread does, up to a time that is never reached.
fn until(is_so: impl Fn() -> bool) {
    let begun = Instant::now();
    while !is_so() {
        assert!(begun.elapsed() < Duration::from_secs(60), "it never came");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn nothing_is_made_until_the_user_asks_for_it() {
    let bench = Bench::new();
    assert_eq!(bench.read().kept, GitKept::No);
    let refused = bench.save("Mine").unwrap_err();
    assert_eq!(refused.code, ErrorCode::NotFound);
    bench.close();
    assert!(!bench.folder.join(".git").exists());
}

#[test]
fn a_project_is_kept_from_one_press_to_the_next() {
    let bench = Bench::new();
    fs::create_dir(bench.folder.join("notes")).unwrap();
    fs::write(bench.folder.join("notes/.env"), "TOKEN=1").unwrap();
    fs::write(bench.folder.join("notes/tried.txt"), "PETG").unwrap();
    fs::write(bench.folder.join("notes/.gitignore"), "*.tmp\n").unwrap();
    fs::write(bench.folder.join("notes/a.tmp"), "").unwrap();
    let now = bench.on();
    let name = "openform".to_owned();
    assert_eq!(now.kept, GitKept::ByOpenform { on: true, name });
    assert_eq!(now.newest.unwrap().subject, "Begin the history of Desk arm");
    let left: Vec<_> = now.left_out.iter().map(|l| (&*l.path, &*l.why)).collect();
    assert_eq!(
        left,
        [
            ("notes/a.tmp", "Git ignores it."),
            ("notes/.env", "It looks like a password or a key."),
        ]
    );
    let files = bench.git(&["ls-files"]);
    assert!(files.contains("openform.json") && files.contains("notes/tried.txt"));
    assert!(!files.contains(".env") && !files.contains(".openform"));
    // Everything that makes it a project is there.
    let copy = bench.dir.path().join("copy");
    bench.git(&["clone", "-q", ".", copy.to_str().unwrap()]);
    let folder = copy.to_str().unwrap().into();
    let other = Core::new(bench.dir.path().join("other data"));
    let copied = project(&other, Command::OpenProject { folder }).unwrap();
    assert_eq!(copied.project, bench.open().project);

    // Closing makes one of what changed, and says it in words.
    bench.lid(107.5);
    bench.close();
    let said = "Lid: height above the base 60 to 107.5 mm";
    assert_eq!(bench.subjects(), [said, "Begin the history of Desk arm"]);
    // The older version is in it as well.
    assert!(
        bench
            .git(&["ls-files"])
            .contains("artifacts/older/lid-shape/1.json")
    );
    // What changes while it is closed goes in when it is opened, and nothing twice.
    fs::write(bench.folder.join("brief.md"), "Holds a cup").unwrap();
    bench.open();
    until(|| bench.subjects().len() == 3);
    bench.close();
    assert_eq!(bench.subjects()[0], "The brief");

    // Stopping keeps what is there.
    bench.open();
    let now = git(bench.ask(Command::KeepInGit {
        project_id: bench.id.clone(),
        on: false,
        name: Some("S".into()),
    }))
    .unwrap();
    let name = "S".to_owned();
    assert_eq!(now.kept, GitKept::ByOpenform { on: false, name });
    fs::write(bench.folder.join("brief.md"), "Holds two cups").unwrap();
    bench.close();
    bench.open();
    bench.close();
    assert_eq!(bench.subjects().len(), 3);
    // And the user can still save a state.
    bench.open();
    bench
        .save("  Two cups\n\nIt tips over with three. ")
        .unwrap();
    assert_eq!(
        bench.git(&["log", "-1", "--format=%an|%B"]),
        "S|Two cups\n\nIt tips over with three."
    );
    fs::remove_file(bench.folder.join("notes/.env")).unwrap();
    bench.git(&["-c", "core.fsmonitor=false", "status"]);
}

#[test]
fn a_quiet_moment_after_a_change_makes_a_commit() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let saves = Saves::default();
    let quiet = Duration::from_millis(300);
    let keeper = Keeper::with(&bench.folder, "Desk arm", saves.clone(), quiet);
    keeper.now(LONG);
    fs::write(bench.folder.join("brief.md"), "One").unwrap();
    // Each change begins the wait again.
    let begun = Instant::now();
    for _ in 0..5 {
        keeper.changed("Desk arm");
        std::thread::sleep(Duration::from_millis(100));
    }
    until(|| bench.subjects().len() == 2);
    assert!(begun.elapsed() >= Duration::from_millis(400) + quiet);
    // Without a change there is none.
    fs::write(bench.folder.join("brief.md"), "Two").unwrap();
    std::thread::sleep(quiet * 3);
    assert_eq!(bench.subjects().len(), 2);
}

#[test]
fn a_commit_never_holds_half_of_a_save() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let saves = Saves::default();
    let keeper = Keeper::with(&bench.folder, "Desk arm", saves.clone(), QUIET);
    keeper.now(LONG);
    fs::write(bench.folder.join("brief.md"), "Half").unwrap();
    let saving = saves.begin();
    keeper.now(LONG);
    assert_eq!(bench.subjects().len(), 1);
    // It passes by itself, so the user is not told of it.
    assert_eq!(keeper.untold(), None);
    drop(saving);
    keeper.now(LONG);
    assert_eq!(bench.subjects().len(), 2);
}

#[test]
fn each_save_of_the_project_counts() {
    let dir = TempDir::new().unwrap();
    let now = "2026-12-28T04:00:00Z".parse().unwrap();
    let (mut store, _) = crate::ProjectStore::create(dir.path(), "Arm", now).unwrap();
    let saves = store.saves();
    let before = saves.count();
    let edit = Edit::Write {
        record: Box::new(ProjectRecord::Brief("It turns".into())),
        based_on: store.revision_of(&RecordRef::Brief, &[]).unwrap(),
    };
    let by = openform_contracts::kinds::ChangedBy::User;
    let during = saves.clone();
    let seen = Arc::new(AtomicU64::new(0));
    let see = seen.clone();
    crate::files::fault::meanwhile("replace", "brief.md", move || {
        see.store(during.count(), Ordering::Relaxed);
    });
    store.change(&[edit], &by).unwrap();
    assert_eq!(seen.load(Ordering::Relaxed), before + 1);
    assert_eq!(saves.count(), before + 2);
}

#[test]
fn a_repository_of_the_user_gets_only_what_they_ask_for() {
    let bench = Bench::new();
    let top = bench.folder.parent().unwrap();
    let outer = |arguments: &[&str]| {
        let (is_done, text) = run(top, arguments);
        assert!(is_done, "{text}");
        text
    };
    outer(&["init", "-q", "-b", "main"]);
    fs::write(top.join("other.txt"), "theirs").unwrap();
    let branch = "main".to_owned();
    let asked = GitKept::WhenAsked { branch };
    assert_eq!(bench.read().kept, asked);
    let config = fs::read(top.join(".git/config")).unwrap();
    let refused = git(bench.ask(Command::KeepInGit {
        project_id: bench.id.clone(),
        on: true,
        name: None,
    }))
    .unwrap_err();
    assert!(refused.message.contains("You made this"), "{refused:?}");
    bench.lid(80.0);
    bench.close();
    bench.open();
    let now = bench.save("Mine").unwrap();
    assert_eq!(now.kept, asked);
    assert_eq!(now.newest.unwrap().subject, "Mine");
    // One commit, for the press, and nothing outside the project.
    assert_eq!(outer(&["log", "--format=%an %s"]), "openform Mine");
    assert_eq!(outer(&["status", "--porcelain"]), "?? other.txt");
    assert_eq!(fs::read(top.join(".git/config")).unwrap(), config);
}

#[test]
fn a_commit_that_fails_by_itself_is_told_once() {
    let bench = Bench::new();
    bench.on();
    fs::write(bench.folder.join("staged"), "x").unwrap();
    bench.git(&["add", "staged"]);
    bench.git(&["rm", "-q", "--cached", "brief.md"]);
    bench.close();
    bench.open();
    let read = || match bench.ask(Command::ReadRecords {
        project_id: bench.id.clone(),
        targets: vec![],
    }) {
        Ok(Answer::Records(read)) => read.notices,
        other => panic!("{other:?}"),
    };
    until(|| bench.read().trouble.is_some());
    let told = read();
    assert!(
        matches!(&told[..], [Notice::NotInGit { why, .. }] if why.contains("ready for the next")),
        "{told:?}"
    );
    assert_eq!(read(), []);
    // Whoever presses is told each time.
    assert!(bench.save("Mine").is_err() && bench.save("Mine").is_err());
    assert_eq!(read(), []);
    bench.git(&["reset", "-q"]);
    let now = bench.save("Mine").unwrap();
    assert_eq!(now.trouble, None);
    bench.is_sound();
}

#[test]
fn a_repository_that_changed_under_openform_is_told_of_and_shown() {
    let bench = Bench::new();
    bench.on();
    bench.git(&["config", "core.sparseCheckout", "true"]);
    bench.lid(80.0);
    bench.close();
    bench.open();
    until(|| bench.read().trouble.is_some());
    let GitKept::Cannot { trouble } = bench.read().kept else {
        panic!();
    };
    assert!(trouble.message.contains("only some of its files"));
}

#[test]
fn closing_does_not_wait_for_long_and_the_next_opening_makes_up_for_it() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let keeper = Keeper::with(&bench.folder, "Desk arm", Saves::default(), QUIET);
    keeper.now(LONG);
    fs::write(bench.folder.join("brief.md"), "Late").unwrap();
    let begun = Instant::now();
    keeper.now(Duration::ZERO);
    assert!(begun.elapsed() < Duration::from_secs(5));
    // As when the project is closed. What had begun does not count, or counts as a whole.
    drop(keeper);
    bench.open();
    until(|| bench.subjects().len() == 2);
    bench.close();
    assert_eq!(bench.subjects()[0], "The brief");
    bench.is_sound();
}

#[test]
fn a_message_says_what_changed() {
    let bench = Bench::new();
    bench.on();
    let project = bench.open().project;
    let mut lid = project
        .parts
        .iter()
        .find(|p| p.name == "Lid")
        .unwrap()
        .clone();
    let said = |bench: &Bench| {
        bench.close();
        bench.open();
        bench.git(&["log", "-1", "--format=%B"])
    };
    lid.count += 1;
    bench.change(ProjectRecord::Part(lid.clone()));
    assert_eq!(said(&bench), "Changed part: Lid");
    // The rest of a part whose size changed is not said again.
    lid.count += 1;
    bench.change(ProjectRecord::Part(lid.clone()));
    bench.lid(80.0);
    assert_eq!(said(&bench), "Lid: height above the base 60 to 80 mm");

    lid.name = "Lid\nCo-Authored-By: x".into();
    lid.id = "second".parse().unwrap();
    bench.change(ProjectRecord::Part(lid.clone()));
    assert_eq!(said(&bench), "New part: Lid Co-Authored-By: x");

    // A long one begins with one short line.
    bench.lid(90.0);
    bench.change(ProjectRecord::Brief("A cup".into()));
    let mut wires = project.wires.clone();
    for (n, wire) in wires.iter_mut().enumerate() {
        wire.id = format!("new-{n}").parse().unwrap();
        bench.change(ProjectRecord::Wire(wire.clone()));
    }
    fs::write(bench.folder.join("one.txt"), "1").unwrap();
    fs::write(bench.folder.join("two.txt"), "2").unwrap();
    assert_eq!(
        said(&bench),
        "Lid: height above the base 80 to 90 mm, and 3 more changes\n\n\
         - Lid: height above the base 80 to 90 mm\n\
         - The brief\n\
         - New wires: 8\n\
         - 2 other files"
    );
    bench.is_sound();
}
