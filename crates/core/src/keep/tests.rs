//! Through the core, as the app does it, and looked at with Git itself.

use std::fs;

use openform_contracts::artifact::{Content, NewFile, NewResult};
use openform_contracts::command::{Answer, Command, CommandResult, Request};
use openform_contracts::id::{CommandId, ProjectId};
use openform_contracts::project::OpenedProject;
use openform_contracts::record::{Edit, ProjectRecord, RecordRef, Revision};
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
        let opened = project(
            &core,
            Command::CreateExample {
                parent,
                example: None,
            },
        )
        .unwrap();
        let (folder, id) = (opened.folder.into(), opened.project.manifest.id);
        Self {
            dir,
            core,
            folder,
            id,
        }
    }

    fn registry(&self) -> Registry {
        Registry::new(&self.dir.path().join("data"))
    }

    fn ask(&self, command: Command) -> Result<Answer, CommandError> {
        ask(&self.core, command)
    }

    /// Waits for whatever is under way as well.
    fn keep(&self, on: bool) -> Result<GitNow, CommandError> {
        git(self.ask(Command::KeepInGit {
            project_id: self.id.clone(),
            on,
            name: None,
        }))
    }

    fn on(&self) -> GitNow {
        self.keep(true).unwrap()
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
            branch: None,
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

    /// Without opening the project again, which makes a commit.
    fn now(&self, target: RecordRef) -> Option<(ProjectRecord, Revision)> {
        let read = self.ask(Command::ReadRecords {
            project_id: self.id.clone(),
            targets: vec![target],
        });
        match read {
            Ok(Answer::Records(read)) => read
                .records
                .into_iter()
                .next()
                .map(|r| (r.record, r.revision)),
            Err(e) if e.code == ErrorCode::NotFound => None,
            other => panic!("{other:?}"),
        }
    }

    fn change(&self, record: ProjectRecord) {
        let at = self.now(record.reference());
        self.ask(Command::ChangeProject {
            project_id: self.id.clone(),
            edits: vec![Edit::Write {
                record: Box::new(record),
                based_on: at.map(|(_, revision)| revision),
            }],
        })
        .unwrap();
    }

    /// A new version of the lid's shape, as the app makes one.
    fn lid(&self, height: f64) {
        let lid = self.now(RecordRef::Artifact("lid-shape".parse().unwrap()));
        let Some((ProjectRecord::Artifact(lid), _)) = lid else {
            panic!("{lid:?}");
        };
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
        self.git_in(&self.folder, arguments)
    }

    fn git_in(&self, folder: &Path, arguments: &[&str]) -> String {
        let (is_done, text) = run(folder, arguments);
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
fn quitting_makes_a_commit_too() {
    let bench = Bench::new();
    bench.on();
    bench.lid(107.5);
    bench.core.close();
    assert_eq!(bench.subjects().len(), 2);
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
            ("notes/.env", "It looks like a password or a key."),
            ("notes/a.tmp", "Git ignores it."),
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
    let keeper = Keeper::with(
        &bench.folder,
        bench.registry(),
        "Desk arm",
        saves.clone(),
        quiet,
    );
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
    let keeper = Keeper::with(
        &bench.folder,
        bench.registry(),
        "Desk arm",
        saves.clone(),
        QUIET,
    );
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

fn press(words: &str) -> Press {
    Press {
        words: words.into(),
        branch: None,
    }
}

/// Without its thread, so that a test decides what happens when.
fn still(bench: &Bench) -> Arc<Shared> {
    Arc::new(Shared {
        root: bench.folder.clone(),
        registry: bench.registry(),
        saves: Saves::default(),
        state: Mutex::default(),
        heard: Condvar::new(),
        over: AtomicBool::new(false),
        quiet: QUIET,
    })
}

#[test]
fn a_save_in_the_middle_of_a_commit_goes_in_as_a_whole() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let shared = still(&bench);
    let first = bench.folder.join("a.txt");
    fs::write(&first, "before").unwrap();
    fs::write(bench.folder.join("b.txt"), "b").unwrap();
    let saves = shared.saves.clone();
    crate::files::fault::meanwhile("read again", "b.txt", move || {
        let _saving = saves.begin();
        fs::write(first, "after").unwrap();
    });
    shared.make("Desk arm", None, &[]).unwrap();
    assert_eq!(bench.git(&["show", "HEAD:a.txt"]), "after");
    assert_eq!(bench.subjects().len(), 2);
}

#[test]
fn what_is_given_up_makes_no_commit() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let shared = still(&bench);
    fs::write(bench.folder.join("b.txt"), "b").unwrap();
    let gives_up = shared.clone();
    crate::files::fault::meanwhile("read again", "b.txt", move || {
        gives_up.over.store(true, Ordering::Release);
    });
    assert!(shared.make("Desk arm", None, &[]).is_err());
    assert_eq!(bench.subjects().len(), 1);
}

#[test]
fn what_the_user_pressed_for_is_not_given_up_for_another() {
    let bench = Bench::new();
    let shared = still(&bench);
    let agent = Ask(shared.clone());
    let is_over = || shared.over.load(Ordering::Acquire);
    // Waiting for its turn, then under way.
    hold(&shared.state).words = Some(press("Mine"));
    agent.now(Duration::ZERO);
    assert_eq!(hold(&shared.state).words, Some(press("Mine")));
    let refused = agent.save_state("Another", None).unwrap_err();
    assert_eq!(refused.code, Trouble::from(GitError::Busy).code);
    assert_eq!(hold(&shared.state).words, Some(press("Mine")));

    shared.over.store(false, Ordering::Release);
    for is_pressed in [true, false] {
        let mut state = hold(&shared.state);
        (state.is_pressed, state.is_slow_until) = (is_pressed, None);
        drop(state);
        agent.now(Duration::ZERO);
        assert_eq!(is_over(), !is_pressed);
    }

    // It was too slow, so for a while nobody waits. What is under way is given up all
    // the same, unless it is the user's.
    let asked = hold(&shared.state).asked;
    for is_pressed in [true, false] {
        shared.over.store(false, Ordering::Release);
        hold(&shared.state).is_pressed = is_pressed;
        let begun = Instant::now();
        agent.now(LONG);
        assert!(begun.elapsed() < Duration::from_secs(20));
        assert_eq!(is_over(), !is_pressed);
    }
    assert_eq!(hold(&shared.state).asked, asked);
}

#[cfg(unix)]
#[test]
fn a_link_and_a_history_of_its_own_are_left_out() {
    let bench = Bench::new();
    std::os::unix::fs::symlink("brief.md", bench.folder.join("link")).unwrap();
    fs::create_dir_all(bench.folder.join("inner/.git")).unwrap();
    fs::write(bench.folder.join("inner/file"), "x").unwrap();
    let list::List {
        files, left_out, ..
    } = list::list(&bench.folder, None, &[]).unwrap();
    assert!(!files.iter().any(|f| f == "link" || f.starts_with("inner")));
    let left_out: Vec<_> = left_out.iter().map(|l| (&*l.path, l.why)).collect();
    assert_eq!(left_out, [("inner/", Why::OwnHistory), ("link", Why::Link)]);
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
    // The other files there are the user's as well, so the screen says where it is.
    let above = Some(top.display().to_string());
    let asked = GitKept::WhenAsked { branch, above };
    assert_eq!(bench.read().kept, asked);
    let config = fs::read(top.join(".git/config")).unwrap();
    let refused = git(bench.ask(Command::KeepInGit {
        project_id: bench.id.clone(),
        on: true,
        name: None,
    }))
    .unwrap_err();
    assert!(refused.message.contains("did not make this"), "{refused:?}");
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
    assert!(bench.keep(true).is_err());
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
    let keeper = Keeper::with(
        &bench.folder,
        bench.registry(),
        "Desk arm",
        Saves::default(),
        QUIET,
    );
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
    bench.on();
    let mut lid = project
        .parts
        .iter()
        .find(|p| p.name == "Lid")
        .unwrap()
        .clone();
    let said = |bench: &Bench| {
        bench.close();
        bench.open();
        // Closing gives up on a slow computer, and opening makes up for it.
        bench.on();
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

/// Whether the user pressed is not for the project to say, because anyone can write it.
#[test]
fn only_a_press_on_this_computer_makes_commits() {
    let bench = Bench::new();
    bench.close();
    bench.git(&["init", "-q", "-b", "main"]);
    let config = bench.folder.join(".git/config");
    let text = fs::read_to_string(&config).unwrap();
    fs::write(&config, text + "[openform]\nmade = true\ncommits = true\n").unwrap();
    bench.open();
    until(|| bench.read().trouble.is_some());
    let now = bench.read();
    let name = "openform".to_owned();
    assert_eq!(now.kept, GitKept::ByOpenform { on: false, name });
    assert!(now.trouble.unwrap().message.contains("another place"));
    assert_eq!(now.newest, None);
    // Said once, and after that it is only stopped.
    assert!(matches!(
        still(&bench).make("Desk arm", None, &[]),
        Ok(None)
    ));
    assert_eq!(bench.read().newest, None);
    // The user goes on with it here, and it moves along with the project.
    assert!(bench.on().newest.is_some());
    bench.close();
    let there = bench.folder.with_file_name("moved");
    fs::rename(&bench.folder, &there).unwrap();
    fs::write(there.join("brief.md"), "Holds a cup").unwrap();
    let folder = there.to_str().unwrap().into();
    project(&bench.core, Command::OpenProject { folder }).unwrap();
    let name = "openform".to_owned();
    assert_eq!(bench.read().kept, GitKept::ByOpenform { on: true, name });
    let now = bench.on();
    assert_eq!(
        (now.trouble, now.newest.unwrap().subject.as_str()),
        (None, "The brief")
    );
    let is_kept = |folder: &Path| {
        let found = Repository::find(folder).unwrap().unwrap();
        bench.registry().is_kept_in_git(folder, found.mark())
    };
    assert!(is_kept(&there));
    #[cfg(unix)]
    {
        // Also by another name.
        let link = bench.dir.path().join("link");
        std::os::unix::fs::symlink(&there, &link).unwrap();
        assert!(is_kept(&link));
    }
    // While it is away, another one with the same id does not take its press.
    let other = bench.dir.path().join("other");
    fs::create_dir(&other).unwrap();
    fs::copy(there.join("openform.json"), other.join("openform.json")).unwrap();
    let id = bench.id.clone();
    let away = there.with_file_name("away");
    bench.close();
    fs::rename(&there, &away).unwrap();
    bench.registry().seen(&id, &other).unwrap();
    fs::rename(&away, &there).unwrap();
    assert!(is_kept(&there));
    let folder = there.to_str().unwrap().into();
    project(&bench.core, Command::OpenProject { folder }).unwrap();
    // One that somebody else made is not it, with the same id and in the same place.
    bench.git_in(&there, &["config", "openform.mark", "made-up"]);
    assert!(!is_kept(&there));
    bench.keep(true).unwrap();
    assert!(is_kept(&there));
    bench.keep(false).unwrap();
    assert!(!is_kept(&there));
}

#[test]
fn what_git_ignored_stays_out_until_the_user_says_so() {
    let bench = Bench::new();
    let write = |path: &str, text: &str| fs::write(bench.folder.join(path), text).unwrap();
    write("mine.txt", "for me only");
    fs::create_dir_all(bench.folder.join("notes/deep")).unwrap();
    write("notes/deep/x.txt", "for me too");
    write(".gitignore", "/mine.txt\nnotes/\n");
    bench.on();
    // One that hides more goes in by itself.
    write(".gitignore", "/mine.txt\nnotes/\n/more.txt\n");
    bench.close();
    bench.open();
    bench.on();
    let rules = || bench.git(&["show", "HEAD:.gitignore"]);
    assert_eq!(rules(), "/mine.txt\nnotes/\n/more.txt");
    // Gone, or with other rules: what it said before still holds.
    for text in [None, Some("/new.txt\n!/mine.txt\n")] {
        match text {
            None => fs::remove_file(bench.folder.join(".gitignore")).unwrap(),
            Some(text) => write(".gitignore", text),
        }
        write("seen.txt", text.unwrap_or("first"));
        bench.close();
        bench.open();
        bench.on();
        let files = bench.git(&["ls-tree", "-r", "--name-only", "HEAD"]);
        assert!(files.contains("seen.txt"));
        assert!(
            !files.contains("mine.txt") && !files.contains("notes/"),
            "{files}"
        );
        assert_eq!(rules(), "/mine.txt\nnotes/\n/more.txt");
    }
    let left_out = bench.read().left_out;
    let why = |path: &str| {
        let one = left_out.iter().find(|l| l.path == path);
        one.unwrap_or_else(|| panic!("{path}: {left_out:?}"))
            .why
            .clone()
    };
    assert_eq!(why("mine.txt"), Why::IgnoredUntilNow.in_words());
    assert_eq!(why("notes/"), Why::IgnoredUntilNow.in_words());
    assert_eq!(why(".gitignore"), Why::ShowsMore.in_words());
    bench.save("Everything").unwrap();
    let files = bench.git(&["ls-tree", "-r", "--name-only", "HEAD"]);
    assert!(files.contains("mine.txt") && files.contains("notes/deep/x.txt"));
    assert_eq!(rules(), "/new.txt\n!/mine.txt");
}

#[test]
fn rules_that_cannot_be_read_let_nothing_in() {
    let bench = Bench::new();
    let folder = bench.folder.join("notes");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("x.txt"), "x").unwrap();
    fs::write(folder.join(".gitignore"), "#".repeat((1 << 20) + 1)).unwrap();
    let mut deep = bench.folder.join("deep");
    (0..250).for_each(|_| deep.push("d"));
    fs::create_dir_all(&deep).unwrap();
    fs::write(deep.join("x.txt"), "x").unwrap();
    let list::List {
        files, left_out, ..
    } = list::list(&bench.folder, None, &[]).unwrap();
    assert!(!files.iter().any(|f| f.ends_with("x.txt")));
    assert!(
        left_out
            .iter()
            .any(|l| l.path == "notes/x.txt" && l.why == Why::Ignored)
    );
    assert!(
        left_out
            .iter()
            .any(|l| l.path.starts_with("deep/") && l.why == Why::BadName)
    );
}

#[test]
fn a_name_cannot_change_how_a_history_is_shown() {
    let bench = Bench::new();
    bench.on();
    let mut part = bench.open().project.parts[0].clone();
    part.id = "second".parse().unwrap();
    part.name = "A \u{1b}]0;x\u{7} b\u{202e}c \u{200f}".into();
    bench.change(ProjectRecord::Part(part));
    bench.close();
    bench.open();
    bench.on();
    assert_eq!(bench.subjects()[0], "New part: A ]0;x bc");
}

/// Rules that say less than they seem to: too long to be compared, or too many to be used.
#[test]
fn rules_cannot_be_drowned() {
    let long = format!("/mine.txt\n{}\n!/mine.txt\n", "#".repeat(9 << 20));
    let many: String = (0..4000)
        .map(|n| format!("zz{n}{}q\n", "?".repeat(60)))
        .collect();
    for text in [long, "/mine.txt\n".to_owned() + &many] {
        let bench = Bench::new();
        let rules = bench.folder.join(".gitignore");
        fs::write(bench.folder.join("mine.txt"), "for me only").unwrap();
        fs::write(&rules, "/mine.txt\n").unwrap();
        bench.on();
        for text in [&*text, "x\n"] {
            fs::write(&rules, text).unwrap();
            bench.on();
        }
        let files = bench.git(&["ls-files"]);
        assert!(files.contains("parts/lid.json") && !files.contains("mine.txt"));
        assert_eq!(bench.git(&["show", "HEAD:.gitignore"]), "/mine.txt");
    }
}

/// The rules of one folder say nothing of the one beside it.
#[test]
fn rules_hold_in_their_own_folder_and_below() {
    let dir = TempDir::new().unwrap();
    let write = |path: &str, text: &str| {
        let at = crate::folder::locate(dir.path(), path);
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        fs::write(at, text).unwrap();
    };
    write(".gitignore", "a.txt\n");
    for folder in ["one", "two", "three"] {
        write(&format!("{folder}/deep/x.txt"), folder);
        write(&format!("{folder}/y.txt"), folder);
        write(&format!("{folder}/a.txt"), folder);
    }
    write("two/.gitignore", "x.txt\n!a.txt\n");
    let list = list::list(dir.path(), None, &[]).unwrap();
    let mut files = list.files;
    files.sort();
    assert_eq!(
        files,
        [
            ".gitignore",
            "one/deep/x.txt",
            "one/y.txt",
            "three/deep/x.txt",
            "three/y.txt",
            "two/.gitignore",
            "two/a.txt",
            "two/y.txt"
        ]
    );
    // The same for those that a run begins with: a rule can hide a folder of rules.
    write(".gitignore", "a.txt\nthree/\n");
    write("three/.gitignore", "z\n");
    // Whichever is read first, its rule must not reach the other.
    for (folder, hidden, seen) in [("one", "left", "right"), ("two", "right", "left")] {
        write(&format!("{folder}/.gitignore"), &format!("{hidden}/\n"));
        write(&format!("{folder}/{hidden}/.gitignore"), "z\n");
        write(&format!("{folder}/{seen}/.gitignore"), "z\n");
    }
    let rules = crate::leave_out::Rules::of(dir.path()).now().unwrap();
    let mut folders: Vec<_> = rules.into_iter().map(|file| file.folder).collect();
    folders.sort();
    assert_eq!(folders, ["", "one", "one/right", "two", "two/left"]);
}

/// A folder can be deeper than the stack of a thread.
#[test]
fn folders_without_end_do_not_end_openform() {
    let dir = TempDir::new().unwrap();
    let mut deep = dir.path().to_owned();
    (0..900).for_each(|_| deep.push("d"));
    if fs::create_dir_all(&deep).is_err() {
        // Windows can be set to refuse such a path.
        return;
    }
    let small = std::thread::Builder::new().stack_size(256 << 10);
    let root = dir.path().to_owned();
    let works = small.spawn(move || {
        list::list(&root, None, &[]).unwrap();
        assert_eq!(crate::leave_out::Rules::of(&root).now().unwrap().len(), 0);
    });
    works.unwrap().join().unwrap();
}

/// Opening a pipe would wait for ever, and hold up every project.
#[cfg(unix)]
#[test]
fn a_pipe_in_the_place_of_the_project_is_not_waited_on() {
    let bench = Bench::new();
    let first = bench.folder.join("openform.json");
    fs::remove_file(&first).unwrap();
    let made = std::process::Command::new("mkfifo").arg(&first).status();
    assert!(made.unwrap().success());
    let (said, heard) = std::sync::mpsc::channel();
    let (registry, folder) = (bench.registry(), bench.folder.clone());
    std::thread::spawn(move || {
        registry.keep_in_git(&folder, Some("x")).unwrap();
        said.send(registry.is_kept_in_git(&folder, Some("x")))
            .unwrap();
    });
    assert_eq!(heard.recv_timeout(Duration::from_secs(20)), Ok(true));
}

/// The thread looked before the press, and writes down what it saw after it.
#[test]
fn a_press_is_not_forgotten_because_of_a_commit_that_had_begun() {
    let bench = Bench::new();
    bench.on();
    let mark = || {
        let found = Repository::find(&bench.folder).unwrap().unwrap();
        found.mark().unwrap().to_owned()
    };
    let (registry, first) = (bench.registry(), mark());
    let is_kept = || registry.is_kept_in_git(&bench.folder, Some(&mark()));
    assert!(!registry.leaves_git(&bench.folder, || Some(mark())).unwrap());
    assert!(is_kept());
    // And a second press changes nothing that it could look at.
    bench.on();
    assert_eq!(mark(), first);
    let other = || Some("made-up".to_owned());
    assert!(registry.leaves_git(&bench.folder, other).unwrap());
    assert!(!is_kept());
    assert!(!registry.leaves_git(&bench.folder, other).unwrap());
    bench.on();
    assert!(is_kept() && mark() != first);
}

impl Bench {
    /// Saves one file of text as a new version of a result, as an agent's work is saved.
    fn result(&self, id: &str, path: &str, text: &str) {
        let result = NewResult {
            id: id.parse().unwrap(),
            name: id.into(),
            kind: openform_contracts::artifact::ArtifactKind::Sketch,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![NewFile {
                path: path.parse().unwrap(),
                content: Content::Text(text.into()),
            }],
        };
        self.ask(Command::SaveResult {
            project_id: self.id.clone(),
            result: Box::new(result),
        })
        .unwrap();
    }

    /// Whether any commit holds a text.
    fn history_has(&self, text: &str) -> bool {
        let all = self.git(&["cat-file", "--batch-all-objects", "--batch"]);
        all.contains(text)
    }

    fn left_out(&self) -> Vec<(String, String)> {
        let all = self.read().left_out.into_iter();
        all.map(|one| (one.path, one.why)).collect()
    }
}

/// openform keeps each file of a result a second time, under a number.
#[test]
fn a_copy_of_what_is_private_stays_out_as_well() {
    let bench = Bench::new();
    fs::write(bench.folder.join(".gitignore"), "/mine/\n").unwrap();
    bench.result(
        "wifi",
        "firmware/arduino_secrets.h",
        "#define SECRET_PASS \"correct-horse-battery\"",
    );
    bench.result("env", "firmware/.env", "PASSWORD=swordfish");
    bench.result("mine", "mine/deep/x.txt", "between us");
    // Known by what is in it, and by a name that only an older version has.
    let key = format!("token {}{}", "ghp_", "a1".repeat(18));
    bench.result("key", "notes/key.txt", &key);
    bench.result("old", "old/.env", "PASSWORD=marlin");
    bench.result("old", "old/plain.txt", "nothing to hide");
    bench.on();
    bench.save("Mine").unwrap();
    for text in [
        "correct-horse-battery",
        "swordfish",
        "between us",
        "ghp_",
        "marlin",
    ] {
        assert!(!bench.history_has(text), "{text}");
    }
    assert!(bench.history_has("nothing to hide"));
    // By the names that the user knows, and each once.
    let secret = Why::LooksSecret.in_words();
    let left_out = bench.left_out();
    for (path, why) in [
        ("firmware/.env", secret),
        ("firmware/arduino_secrets.h", secret),
        ("mine/", Why::Ignored.in_words()),
        ("notes/key.txt", secret),
        ("old/.env", secret),
    ] {
        let found = left_out.iter().filter(|(p, _)| p == path);
        let found: Vec<_> = found.map(|(_, why)| &**why).collect();
        assert_eq!(found, [why], "{path}: {left_out:?}");
    }
    // The parts of the project itself are there.
    let files = bench.git(&["ls-files"]);
    let lid = fs::read_to_string(bench.folder.join("artifacts/lid-shape.json")).unwrap();
    let sum = lid.split("\"sha256\": \"").nth(1).unwrap();
    assert!(files.contains(&format!("artifacts/files/{}", &sum[..64])));
}

#[test]
fn a_copy_that_no_record_names_stays_out() {
    let bench = Bench::new();
    let sum = "ab".repeat(32);
    fs::write(bench.folder.join("artifacts/files").join(&sum), "whose?").unwrap();
    bench.on();
    assert!(!bench.history_has("whose?"));
    let path = format!("artifacts/files/{sum}");
    assert!(
        bench
            .left_out()
            .contains(&(path, Why::Unnamed.in_words().into()))
    );
}

/// Anyone can have written the older versions of a project that was downloaded.
#[test]
fn a_name_in_a_record_leads_nowhere_and_a_record_that_cannot_be_read_hides_nothing() {
    let bench = Bench::new();
    bench.result("env", "firmware/.env", "PASSWORD=swordfish");
    bench.result("env", "firmware/plain.txt", "nothing");
    bench.result("notes", "notes/plain.txt", "PASSWORD=swordfish");
    fs::remove_file(bench.folder.join("notes/plain.txt")).unwrap();
    let outside = bench.dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join(".gitignore"), "*\n").unwrap();
    let record = "artifacts/older/env/1.json";
    let copy = {
        let text = fs::read_to_string(bench.folder.join(record)).unwrap();
        let sum = text.split("\"sha256\": \"").nth(1).unwrap();
        format!("artifacts/files/{}", &sum[..64])
    };
    let whole = fs::read_to_string(bench.folder.join(record)).unwrap();
    bench.on();
    let unread = |path: &str, why: Why| (path.to_owned(), why.in_words().to_owned());
    let deep = "x/".repeat(500) + "y.txt";
    for (n, name) in [
        "../../outside/y.txt",
        "\\\\\\\\server\\\\share/x",
        "C:/x",
        "/x",
        &deep,
    ]
    .iter()
    .enumerate()
    {
        let bad = whole.replace("firmware/.env", name);
        assert_ne!(bad, whole);
        fs::write(bench.folder.join(record), bad).unwrap();
        // It is judged again, because no commit holds it yet.
        bench.save(&format!("State {n}")).unwrap();
        let left_out = bench.left_out();
        assert!(left_out.contains(&unread(record, Why::Unread)), "{name}");
        assert!(left_out.contains(&unread(&copy, Why::Unsure)), "{name}");
        assert_eq!(left_out.len(), 2, "{left_out:?}");
        assert!(!bench.history_has("swordfish"), "{name}");
    }
    fs::write(bench.folder.join(record), whole).unwrap();
    bench.save("Whole").unwrap();
    let secret = unread("firmware/.env", Why::LooksSecret);
    assert_eq!(bench.left_out(), [secret]);
}

/// The first commit is no exception, and what a commit holds already stays in it.
#[test]
fn a_damaged_record_holds_back_only_what_is_new() {
    let bench = Bench::new();
    bench.result("notes", "notes.txt", "the first note");
    bench.on();
    bench.result("more", "more.txt", "the second note");
    // Else that one goes in by itself, because nothing speaks against it.
    fs::remove_file(bench.folder.join("more.txt")).unwrap();
    let record = bench.folder.join("artifacts/older/notes");
    fs::create_dir_all(&record).unwrap();
    fs::write(record.join("7.json"), "{").unwrap();
    bench.save("More").unwrap();
    assert!(bench.history_has("the first note") && !bench.history_has("the second note"));
    // Both are told: the new one, and the record that is in the way.
    assert_eq!(bench.left_out().len(), 2, "{:?}", bench.left_out());
}

/// The rules can have been changed by an agent, or by anyone, since the last commit.
#[test]
fn a_press_lets_in_only_what_the_user_was_told_of() {
    let bench = Bench::new();
    let top = bench.folder.parent().unwrap().to_owned();
    let outer = |arguments: &[&str]| bench.git_in(&top, arguments);
    outer(&["init", "-q", "-b", "main"]);
    let write = |path: &str, text: &str| fs::write(bench.folder.join(path), text).unwrap();
    fs::create_dir(bench.folder.join("notes")).unwrap();
    write(".gitignore", "/mine.txt\n/notes/\n");
    write("mine.txt", "for me only");
    write("notes/x.txt", "for me too");
    bench.result("mine", "notes/result.txt", "a copy of it");
    bench.save("First").unwrap();
    let files = || outer(&["ls-tree", "-r", "--name-only", "HEAD"]);
    let holds = || files().contains("mine.txt") || files().contains("notes/");
    assert!(!holds());
    write(".gitignore", "");
    bench.save("Second").unwrap();
    assert!(!holds(), "{}", files());
    assert!(!outer(&["cat-file", "--batch-all-objects", "--batch"]).contains("a copy of it"));
    let told = bench.left_out();
    let until_now = Why::IgnoredUntilNow.in_words();
    for (path, why) in [
        (".gitignore", Why::ShowsMore.in_words()),
        ("mine.txt", until_now),
        ("notes/", until_now),
    ] {
        assert!(told.contains(&(path.into(), why.into())), "{told:?}");
    }
    // Now they know. What was not on the list is asked about in its turn.
    bench.save("Third").unwrap();
    assert!(files().contains("mine.txt") && files().contains("notes/x.txt"));
    assert!(outer(&["cat-file", "--batch-all-objects", "--batch"]).contains("a copy of it"));
    assert_eq!(bench.left_out(), []);
}

#[test]
fn a_project_that_another_window_has_gets_no_commit() {
    let bench = Bench::new();
    bench.on();
    let second = Core::new(bench.dir.path().join("data"));
    let folder: String = bench.folder.to_str().unwrap().into();
    let opened = project(&second, Command::OpenProject { folder }).unwrap();
    assert_ne!(
        opened.access,
        openform_contracts::project::Access::ReadWrite
    );
    fs::write(bench.folder.join("mine.txt"), "mine").unwrap();
    let project_id = bench.id.clone();
    let press = Command::SaveState {
        project_id: project_id.clone(),
        message: "Mine".into(),
        branch: None,
    };
    assert_eq!(ask(&second, press).unwrap_err().code, ErrorCode::ReadOnly);
    ask(&second, Command::CloseProject { project_id }).unwrap();
    assert_eq!(bench.subjects().len(), 1);
}

#[test]
fn words_without_end_are_refused() {
    let bench = Bench::new();
    bench.on();
    fs::write(bench.folder.join("mine.txt"), "mine").unwrap();
    let refused = bench.save(&"x".repeat(MOST_WORDS + 1)).unwrap_err();
    assert_eq!(refused.code, ErrorCode::Invalid);
    let now = bench.save(&"x".repeat(MOST_WORDS)).unwrap();
    // The screen gets no more than it can show.
    assert_eq!(now.newest.unwrap().subject.len(), 300);
}

/// Each try can read a large file again, and nobody is there to stop it.
#[test]
fn what_stays_in_the_way_is_tried_less_and_less_often() {
    let bench = Bench::new();
    bench.on();
    bench.close();
    let lock = bench.folder.join(".git/index.lock");
    fs::write(&lock, "another program").unwrap();
    fs::write(bench.folder.join("mine.txt"), "mine").unwrap();
    let data = bench.registry();
    let keeper = Keeper::with(&bench.folder, data, "Desk arm", Saves::default(), QUIET);
    let next = |least: Duration| {
        keeper.now(LONG);
        let state = hold(&keeper.0.state);
        let left = state.due.unwrap() - Instant::now();
        assert!(left <= least && left > least / 2, "{left:?}");
    };
    // The first is the one that opening asks for, and may be done with the next.
    keeper.now(LONG);
    hold(&keeper.0.state).in_the_way = 0;
    for least in [1, 2, 4, 8, 16, 32, 60, 60, 60] {
        hold(&keeper.0.state).due = None;
        next(least * AGAIN);
    }
    fs::remove_file(lock).unwrap();
    keeper.now(LONG);
    assert_eq!(hold(&keeper.0.state).in_the_way, 0);
    assert_eq!(bench.subjects().len(), 2);
}
