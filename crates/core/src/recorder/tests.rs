use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use openform_contracts::artifact::{ArtifactKind, Content, NewFile, NewResult};
use openform_contracts::command::{Answer, Command, CommandError, CommandResult, Request};
use openform_contracts::event::{Context, Draft, Event, Source, StreamId};
use openform_contracts::id::{CommandId, ProjectId, SessionId, TurnId};
use openform_contracts::kinds::{Asker, Body, ChangedBy, TurnStarted};
use openform_contracts::project::{Access, Notice, OpenedProject};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::stream::Batch;
use rusqlite::Connection;
use tempfile::TempDir;

use crate::{Core, ProjectStore};

struct Desk {
    dir: TempDir,
}

/// What a `project.changed` event said: who, and which records.
type Change = (ChangedBy, Vec<RecordRef>);

impl Desk {
    fn new() -> Self {
        Self {
            dir: TempDir::new().unwrap(),
        }
    }

    fn core(&self) -> Core {
        Core::new(self.dir.path().join("data"))
    }

    fn arm(&self) -> PathBuf {
        self.dir.path().join("arm")
    }

    fn create(&self, core: &Core) -> OpenedProject {
        opened(
            core,
            Command::CreateProject {
                folder: self.arm().to_str().unwrap().into(),
                name: "Arm".into(),
            },
        )
    }

    fn open(&self, core: &Core) -> OpenedProject {
        opened(
            core,
            Command::OpenProject {
                folder: self.arm().to_str().unwrap().into(),
            },
        )
    }

    /// As in a text editor.
    fn write_brief(&self, text: &str) {
        fs::write(self.arm().join("brief.md"), text).unwrap();
    }

    fn histories(&self) -> PathBuf {
        self.dir.path().join("data/history/projects")
    }

    fn history(&self, id: &ProjectId) -> PathBuf {
        self.histories().join(id.as_str()).join("events-1.db")
    }
}

fn ask(core: &Core, command: Command) -> Result<Answer, CommandError> {
    let command_id = CommandId::new();
    match core
        .handle(Request {
            command_id,
            command,
        })
        .result
    {
        CommandResult::Done { answer } => Ok(answer),
        CommandResult::Failed { error } => Err(error),
    }
}

fn opened(core: &Core, command: Command) -> OpenedProject {
    match ask(core, command) {
        Ok(Answer::Project(opened)) => *opened,
        other => panic!("{other:?}"),
    }
}

fn id(project: &OpenedProject) -> ProjectId {
    project.project.manifest.id.clone()
}

/// Changes the brief here, from what the project has now, and gives the notices.
fn say(core: &Core, id: &ProjectId, text: &str) -> Vec<Notice> {
    let targets = vec![RecordRef::Brief];
    let read = Command::ReadRecords {
        project_id: id.clone(),
        targets,
    };
    let Ok(Answer::Records(read)) = ask(core, read) else {
        panic!()
    };
    let edits = vec![Edit::Write {
        based_on: Some(read.records[0].revision.clone()),
        record: Box::new(ProjectRecord::Brief(text.into())),
    }];
    let change = Command::ChangeProject {
        project_id: id.clone(),
        edits,
    };
    match ask(core, change) {
        Ok(Answer::Changed(changed)) => [read.notices, changed.notices].concat(),
        other => panic!("{other:?}"),
    }
}

fn read(core: &Core, stream: StreamId, after: u64) -> Result<Batch, CommandError> {
    match ask(core, Command::ReadEvents { stream, after })? {
        Answer::Events(batch) => Ok(batch),
        other => panic!("{other:?}"),
    }
}

fn events(core: &Core, id: &ProjectId) -> Vec<Event> {
    let project_id = id.clone();
    read(core, StreamId::Project { project_id }, 0)
        .unwrap()
        .events
}

fn changes(events: &[Event]) -> Vec<Change> {
    let changes = events.iter().filter_map(|e| match e.known() {
        Some(Body::ProjectChanged(changed)) => Some((
            changed.by.clone(),
            changed.changes.iter().map(|c| c.target.clone()).collect(),
        )),
        _ => None,
    });
    changes.collect()
}

fn brief_by(by: ChangedBy) -> Change {
    (by, vec![RecordRef::Brief])
}

fn started(id: &ProjectId) -> Draft {
    let context = Context {
        project_id: Some(id.clone()),
        session_id: Some(SessionId::new()),
        turn_id: Some(TurnId::new()),
        ..Context::default()
    };
    let body = Body::TurnStarted(TurnStarted {
        prompt: "Make a lid".into(),
        asked_by: Asker::User,
    });
    Draft::new(Source::Test, jiff::Timestamp::now(), context, body)
}

fn close(core: &Core, id: &ProjectId) {
    let project_id = id.clone();
    ask(core, Command::CloseProject { project_id }).unwrap();
}

/// Waits for whoever still listens. Until then the last events are in the journal alone,
/// which goes when the history is closed.
fn wait_until_closed(history: &Path) {
    let until = Instant::now() + Duration::from_secs(10);
    while history.with_extension("db-wal").exists() {
        assert!(Instant::now() < until, "the history stays open");
        thread::sleep(Duration::from_millis(20));
    }
}

/// Whoever still listens lets go of a closed history a moment later, and Windows
/// moves no folder that has an open file.
fn move_aside(from: &Path, to: &Path) {
    let until = Instant::now() + Duration::from_secs(10);
    while let Err(why) = fs::rename(from, to) {
        assert!(Instant::now() < until, "{why}");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_change_is_recorded_shown_live_and_still_there_after_a_restart() {
    let desk = Desk::new();
    let core = desk.core();
    let (send, live) = mpsc::channel();
    core.listen(move |batch| drop(send.send(batch)));
    let arm = desk.create(&core);
    assert_eq!(arm.notices, []);
    let id = id(&arm);
    assert_eq!(events(&core, &id), []);

    assert_eq!(say(&core, &id, "Lift 200 g"), []);
    let batch = live.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(changes(&batch.events), [brief_by(ChangedBy::User)]);
    assert_eq!(batch.events, events(&core, &id));
    assert_eq!(batch.events[0].source, Source::Live);

    // Nothing is recorded twice, whether the project is read, opened or closed.
    desk.open(&core);
    close(&core, &id);
    let error = read(
        &core,
        StreamId::Project {
            project_id: id.clone(),
        },
        0,
    );
    assert_eq!(error.unwrap_err().message, "That project is not open.");
    drop(core);
    let core = desk.core();
    assert_eq!(desk.open(&core).notices, []);
    assert_eq!(changes(&events(&core, &id)), [brief_by(ChangedBy::User)]);
}

#[test]
fn the_last_listener_hears_of_every_open_project() {
    let desk = Desk::new();
    let core = desk.core();
    let (old, heard_by_old) = mpsc::channel();
    core.listen(move |batch: Batch| drop(old.send(batch)));
    let one = id(&desk.create(&core));
    let two = id(&opened(
        &core,
        Command::CreateProject {
            folder: desk.dir.path().join("leg").to_str().unwrap().into(),
            name: "Leg".into(),
        },
    ));
    // As when the page was loaded again.
    let (new, heard) = mpsc::channel();
    core.listen(move |batch: Batch| drop(new.send(batch)));
    say(&core, &one, "one");
    say(&core, &two, "two");
    let from: BTreeSet<String> = (0..2)
        .map(|_| heard.recv_timeout(Duration::from_secs(10)).unwrap())
        .map(|batch| format!("{:?}", batch.stream))
        .collect();
    assert_eq!(from.len(), 2);
    assert!(heard_by_old.try_recv().is_err());
}

#[test]
fn work_done_in_a_text_editor_is_recorded_as_someone_elses() {
    let desk = Desk::new();
    let core = desk.core();
    let arm = desk.create(&core);
    let id = id(&arm);
    // Noticed by a read, by a refused change, and by opening it again.
    desk.write_brief("one");
    ask(
        &core,
        Command::ReadRecords {
            project_id: id.clone(),
            targets: vec![],
        },
    )
    .unwrap();
    desk.write_brief("two");
    let old = &arm.revisions;
    let brief = old.iter().find(|r| r.target == RecordRef::Brief).unwrap();
    let edits = vec![Edit::Write {
        based_on: brief.revision.clone(),
        record: Box::new(ProjectRecord::Brief("mine".into())),
    }];
    let refused = Command::ChangeProject {
        project_id: id.clone(),
        edits,
    };
    assert_eq!(ask(&core, refused).unwrap_err().conflicts.len(), 1);
    desk.write_brief("three");
    desk.open(&core);
    let outside = brief_by(ChangedBy::Outside);
    assert_eq!(
        changes(&events(&core, &id)),
        [outside.clone(), outside.clone(), outside.clone()]
    );

    // Also while it was closed, and after a crash that saved no list.
    close(&core, &id);
    desk.write_brief("four");
    let core = desk.core();
    desk.open(&core);
    assert_eq!(changes(&events(&core, &id)).len(), 4);
    drop(core);
    desk.write_brief("five");
    let core = desk.core();
    desk.open(&core);
    assert_eq!(changes(&events(&core, &id)), vec![outside; 5]);
}

#[test]
fn a_change_that_the_history_missed_is_noticed_after_a_restart() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    say(&core, &id, "first");
    // Every save now fails, as when the disk is full.
    let block =
        "CREATE TRIGGER full BEFORE INSERT ON events BEGIN SELECT raise(ABORT, 'full'); END";
    let history = Connection::open(desk.history(&id)).unwrap();
    history.execute_batch(block).unwrap();

    // The change itself is made, and the user is told once.
    let notices = say(&core, &id, "second");
    assert!(
        matches!(&notices[..], [Notice::HistoryFailed { why }] if why.contains("could not be used")),
        "{notices:?}"
    );
    assert_eq!(say(&core, &id, "third"), []);
    assert_eq!(changes(&events(&core, &id)).len(), 1);
    assert_eq!(
        fs::read_to_string(desk.arm().join("brief.md"))
            .unwrap()
            .trim(),
        "third"
    );
    // No agent may work meanwhile.
    assert!(core.history_for_work(&id).is_err());

    // openform ends before it could save them.
    drop(core);
    history.execute_batch("DROP TRIGGER full").unwrap();
    let core = desk.core();
    assert_eq!(desk.open(&core).notices, []);
    assert_eq!(
        changes(&events(&core, &id)),
        [brief_by(ChangedBy::User), brief_by(ChangedBy::Outside)]
    );

    // When it works again in time, it also says who did it.
    history.execute_batch(block).unwrap();
    assert_eq!(say(&core, &id, "fourth").len(), 1);
    history.execute_batch("DROP TRIGGER full").unwrap();
    let stream = core.history_for_work(&id).unwrap();
    assert_eq!(changes(&events(&core, &id)).len(), 3);
    assert_eq!(stream.head(), 3);
    history.execute_batch(block).unwrap();
    assert_eq!(say(&core, &id, "fifth").len(), 1, "told again");
    history.execute_batch("DROP TRIGGER full").unwrap();
    say(&core, &id, "sixth");
    assert_eq!(
        changes(&events(&core, &id))[2..],
        vec![brief_by(ChangedBy::User); 3]
    );
}

#[test]
fn work_done_after_a_crash_is_noticed_even_in_a_new_project() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    // Nothing was changed yet, and the project is never closed.
    drop(core);
    desk.write_brief("from a text editor");
    let core = desk.core();
    desk.open(&core);
    assert_eq!(changes(&events(&core, &id)), [brief_by(ChangedBy::Outside)]);
    drop(core);

    // What was there already is read, and is not sent as if it were new.
    let core = desk.core();
    let (send, live) = mpsc::channel();
    core.listen(move |batch| drop(send.send(batch)));
    desk.open(&core);
    say(&core, &id, "mine");
    let batch: Batch = live.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(changes(&batch.events), [brief_by(ChangedBy::User)]);
}

#[test]
fn a_saved_result_is_recorded_as_the_users() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    desk.write_brief("from a text editor");
    let save = |text: &str| {
        let result = NewResult {
            id: "notes".parse().unwrap(),
            name: "Notes".into(),
            kind: ArtifactKind::Other,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![NewFile {
                path: "notes.txt".parse().unwrap(),
                content: Content::Text(text.into()),
            }],
        };
        let project_id = id.clone();
        let result = Box::new(result);
        match ask(&core, Command::SaveResult { project_id, result }) {
            Ok(Answer::Saved(saved)) => (saved.result, saved.changed.notices),
            other => panic!("{other:?}"),
        }
    };
    let (first, _) = save("one");
    save("two");
    let restore = Command::RestoreResult {
        project_id: id.clone(),
        result: first,
    };
    ask(&core, restore).unwrap();

    let all = changes(&events(&core, &id));
    let notes = RecordRef::Artifact("notes".parse().unwrap());
    let by_user = (ChangedBy::User, vec![notes]);
    assert_eq!(all.iter().filter(|c| **c == by_user).count(), 3, "{all:?}");
    assert!(all.contains(&brief_by(ChangedBy::Outside)), "{all:?}");
    assert_eq!(all.len(), 4, "{all:?}");

    // The disk is full for the history alone. The user is told with this answer.
    let block =
        "CREATE TRIGGER full BEFORE INSERT ON events BEGIN SELECT raise(ABORT, 'full'); END";
    let history = Connection::open(desk.history(&id)).unwrap();
    history.execute_batch(block).unwrap();
    let (_, notices) = save("three");
    assert!(
        matches!(&notices[..], [Notice::HistoryFailed { .. }]),
        "{notices:?}"
    );
}

#[test]
fn a_project_opens_without_a_history_and_gets_it_back() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    say(&core, &id, "first");
    close(&core, &id);
    // A file is where the folder should be.
    let away = desk.dir.path().join("away");
    move_aside(&desk.histories(), &away);
    fs::write(desk.histories(), "").unwrap();

    let arm = desk.open(&core);
    assert!(
        matches!(&arm.notices[..], [Notice::HistoryFailed { .. }]),
        "{:?}",
        arm.notices
    );
    assert_eq!(arm.access, Access::ReadWrite);
    say(&core, &id, "second");
    let project_id = id.clone();
    assert!(read(&core, StreamId::Project { project_id }, 0).is_err());
    assert!(core.history_for_work(&id).is_err());

    fs::remove_file(desk.histories()).unwrap();
    fs::rename(&away, desk.histories()).unwrap();
    desk.write_brief("third");
    core.history_for_work(&id).unwrap();
    let user = brief_by(ChangedBy::User);
    assert_eq!(changes(&events(&core, &id)), [user.clone(), user.clone()]);
    desk.open(&core);
    let all = changes(&events(&core, &id));
    assert_eq!(all, [user.clone(), user, brief_by(ChangedBy::Outside)]);
}

#[test]
fn the_user_is_told_of_interrupted_work_and_of_damage() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    say(&core, &id, "first");
    let stream = core.history_for_work(&id).unwrap();
    stream.add(vec![started(&id)]).unwrap();
    drop((stream, core));

    let core = desk.core();
    assert_eq!(desk.open(&core).notices, [Notice::WorkInterrupted]);
    let last = events(&core, &id).pop().unwrap();
    assert!(matches!(last.known(), Some(Body::TurnEnded(t)) if t.interrupted));
    assert_eq!(desk.open(&core).notices, [], "told once");
    close(&core, &id);

    let file = desk.history(&id);
    wait_until_closed(&file);
    fs::write(&file, &fs::read(&file).unwrap()[..9000]).unwrap();
    desk.write_brief("while it was closed");
    let notices = desk.open(&core).notices;
    let [Notice::HistoryRepaired { kept_at, .. }] = &notices[..] else {
        panic!("{notices:?}")
    };
    // As paths, because Windows takes both kinds of slash.
    assert_eq!(Path::new(kept_at), file);
    assert!(file.exists());
    core.history_for_work(&id).unwrap();
    // From here on, everything is noticed again.
    drop(core);
    desk.write_brief("after the repair");
    let core = desk.core();
    desk.open(&core);
    let last = changes(&events(&core, &id)).pop();
    assert_eq!(last, Some(brief_by(ChangedBy::Outside)));
}

#[test]
fn a_window_that_only_reads_records_nothing_but_sees_the_other_ones_events() {
    let desk = Desk::new();
    let (writer, reader) = (desk.core(), desk.core());
    let id = id(&desk.create(&writer));
    let (send, live) = mpsc::channel();
    reader.listen(move |batch| drop(send.send(batch)));
    for _ in 0..2 {
        // Opening it again is no trouble either.
        let arm = desk.open(&reader);
        assert!(matches!(arm.access, Access::ReadOnly { .. }));
        assert_eq!(arm.notices, []);
    }
    say(&writer, &id, "from the other window");
    let batch = live.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(changes(&batch.events), [brief_by(ChangedBy::User)]);
    ask(
        &reader,
        Command::ReadRecords {
            project_id: id.clone(),
            targets: vec![],
        },
    )
    .unwrap();
    assert_eq!(events(&reader, &id).len(), 1);
    let error = reader.history_for_work(&id).err().unwrap();
    assert!(error.message.contains("reading only"), "{error:?}");
    // Now it may write, so it records.
    drop(writer);
    assert_eq!(desk.open(&reader).access, Access::ReadWrite);
    say(&reader, &id, "mine");
    assert_eq!(events(&reader, &id).len(), 2);
}

#[test]
fn an_independent_copy_starts_a_history_of_its_own() {
    let desk = Desk::new();
    let core = desk.core();
    let old = id(&desk.create(&core));
    say(&core, &old, "first");
    let project_id = old.clone();
    let new = id(&opened(&core, Command::MakeIndependent { project_id }));
    assert_eq!(events(&core, &new), []);
    say(&core, &new, "second");
    assert_eq!(events(&core, &new).len(), 1);
}

#[test]
fn a_very_large_change_becomes_several_events() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    let tasks = desk.arm().join("tasks");
    fs::create_dir_all(&tasks).unwrap();
    for n in 0..1100 {
        let task = format!(
            r#"{{"id":"task-{n}","title":"Task {n}","detail":"","state":"queued","waits_for":[],"requirements":[],"done_when":[]}}"#
        );
        fs::write(tasks.join(format!("task-{n}.json")), task).unwrap();
    }
    desk.open(&core);
    let sizes: Vec<_> = changes(&events(&core, &id))
        .iter()
        .map(|(_, c)| c.len())
        .collect();
    assert_eq!(sizes, [500, 500, 100]);
}

#[test]
fn the_apps_own_history_can_be_read() {
    let desk = Desk::new();
    let core = desk.core();
    let batch = read(&core, StreamId::App, 0).unwrap();
    assert_eq!((batch.events, batch.head), (vec![], 0));
}

/// The readable copy cannot be made, but the version is saved, and by the user.
#[test]
fn a_result_whose_copy_is_late_is_the_users_change() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    let save = |text: &str| {
        let result = Box::new(NewResult {
            id: "n".parse().unwrap(),
            name: "N".into(),
            kind: ArtifactKind::Other,
            about: None,
            tool: None,
            sources: vec![],
            files: vec![NewFile {
                path: "out/n".parse().unwrap(),
                content: Content::Text(text.into()),
            }],
        });
        let project_id = id.clone();
        match ask(&core, Command::SaveResult { project_id, result }) {
            Ok(Answer::Saved(saved)) => saved.changed.notices,
            other => panic!("{other:?}"),
        }
    };
    assert_eq!(save("one"), []);
    let kept = desk.arm().join(".openform/kept");
    let _ = fs::remove_dir_all(&kept);
    fs::write(&kept, "in the way").unwrap();
    let notices = save("two");
    assert!(
        matches!(&notices[..], [Notice::CopyLate { .. }]),
        "{notices:?}"
    );
    let result = RecordRef::Artifact("n".parse().unwrap());
    let by_user = (ChangedBy::User, vec![result]);
    assert_eq!(changes(&events(&core, &id)), [by_user.clone(), by_user]);
}

/// As a crew does it: it changes the project, and writes the history itself.
#[test]
fn what_a_crew_has_yet_to_tell_is_nobody_elses_and_never_lost() {
    let desk = Desk::new();
    let core = desk.core();
    let id = id(&desk.create(&core));
    let brief = vec![RecordRef::Brief];
    let told = || changes(&events(&core, &id));
    // Another program was there just before, and the crew writes over it.
    fs::write(desk.arm().join("brief.md"), "By another program").unwrap();
    let mut made = vec![];
    let write = |store: &mut ProjectStore, text: &str| {
        let now = store.read(&brief).unwrap().records.remove(0);
        let edit = Edit::Write {
            record: Box::new(ProjectRecord::Brief(text.into())),
            based_on: Some(now.revision),
        };
        let done = store.change(&[edit], &ChangedBy::Openform).unwrap();
        done.changes
    };
    // The history cannot take it at once, so the crew says that it will come.
    assert!(core.with_project(&id, &mut |store| {
        made = write(store, "By the crew");
        store.crew_tells(made.clone());
    }));
    let outside = (ChangedBy::Outside, brief.clone());
    assert_eq!(told(), std::slice::from_ref(&outside));
    // Nor does it look like somebody else's while the user goes on.
    let folder = desk.arm().to_str().unwrap().to_owned();
    ask(&core, Command::OpenProject { folder }).unwrap();
    let targets = vec![];
    let project_id = id.clone();
    ask(
        &core,
        Command::ReadRecords {
            project_id,
            targets,
        },
    )
    .unwrap();
    assert_eq!(told(), std::slice::from_ref(&outside));
    // When nobody is going to tell it any more, it is found after all.
    assert!(core.with_project(&id, &mut |store| store.crew_tells(vec![])));
    assert_eq!(told(), [outside.clone(), outside.clone()]);
    // What another program makes of it is never the crew's.
    assert!(core.with_project(&id, &mut |store| {
        let made = write(store, "By the crew again");
        store.crew_tells(made);
    }));
    assert_eq!(told().len(), 2);
    fs::write(desk.arm().join("brief.md"), "By another program again").unwrap();
    let folder = desk.arm().to_str().unwrap().to_owned();
    ask(&core, Command::OpenProject { folder }).unwrap();
    assert_eq!(told(), [outside.clone(), outside.clone(), outside]);
}
