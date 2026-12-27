use std::fs;
use std::process;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use openform_contracts::material::Property;
use openform_contracts::project::Part;
use openform_contracts::value::{Obtained, Quantity};
use tempfile::TempDir;

use super::*;
use crate::files::fault::{self, DIED, Then};
use crate::folder::BRIEF;

// Helpers --------------------------------------------------------------------

fn copy(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let to = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy(&entry.path(), &to);
        } else {
            fs::copy(entry.path(), to).unwrap();
        }
    }
}

/// A copy of the frozen project, beside a file of the user's own.
fn fixture() -> TempDir {
    let dir = TempDir::new().unwrap();
    copy(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects/v1"),
        dir.path(),
    );
    fs::write(dir.path().join("parts/notes.txt"), "mine").unwrap();
    dir
}

fn open(root: &Path) -> ProjectStore {
    let (store, notices) = ProjectStore::open(root).unwrap();
    assert_eq!(notices, []);
    store
}

/// What someone sees who may only read.
fn look(root: &Path, steps: &[Step]) -> Project {
    understand(&read_steadily(root).unwrap().0, steps).unwrap()
}

fn id<T: std::str::FromStr<Err: std::fmt::Debug>>(text: &str) -> T {
    text.parse().unwrap()
}

fn current(store: &ProjectStore, target: &RecordRef) -> CurrentRecord {
    store.records[target].clone()
}

fn write(store: &ProjectStore, record: ProjectRecord) -> Edit {
    let based_on = store
        .records
        .get(&record.reference())
        .map(|now| now.revision.clone());
    Edit::Write {
        record: Box::new(record),
        based_on,
    }
}

fn remove(store: &ProjectStore, target: RecordRef) -> Edit {
    let based_on = current(store, &target).revision;
    Edit::Remove { target, based_on }
}

/// A change to four files at once: one new, one gone and two different.
fn big_change(store: &ProjectStore) -> Vec<Edit> {
    let p = store.project();
    let mut lid = p.parts[0].clone();
    lid.count = 2;
    let mut new = p.requirements[0].clone();
    new.id = id("r2");
    vec![
        write(store, ProjectRecord::Brief("# Changed\n".into())),
        write(store, ProjectRecord::Part(lid)),
        write(store, ProjectRecord::Requirement(new)),
        remove(store, RecordRef::Task(id("t2"))),
    ]
}

/// Stands in for an older format, in which a part's count was called `number`.
const OLD: &[Step] = &[Step {
    from: 0,
    run: |files| {
        let parts: Vec<String> = files
            .keys()
            .filter(|p| p.starts_with("parts/"))
            .cloned()
            .collect();
        for path in parts {
            upgrade::edit(files, &path, |part| {
                let number = part.as_object_mut().unwrap().remove("number").unwrap();
                part["count"] = number;
            })?;
        }
        Ok(())
    },
}];

fn old_fixture() -> TempDir {
    let dir = fixture();
    let change = |path: &str, from: &str, to: &str| {
        let path = dir.path().join(path);
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains(from));
        fs::write(path, text.replace(from, to)).unwrap();
    };
    change(MANIFEST, "\"schema_version\": 1", "\"schema_version\": 0");
    change("parts/lid.json", "\"count\"", "\"number\"");
    change("parts/servo.json", "\"count\"", "\"number\"");
    dir
}

// Saving and opening ---------------------------------------------------------

#[test]
fn the_frozen_project_opens_and_saves_to_the_same_bytes() {
    let dir = fixture();
    let store = open(dir.path());
    assert_eq!(store.project().parts.len(), 2);
    assert_eq!(
        folder::encode(store.project()).unwrap(),
        folder::read_all(dir.path()).unwrap().0
    );
    assert_eq!(store.view(vec![]).access, Access::ReadWrite);
}

#[test]
fn a_new_project_reopens_as_it_was_saved() {
    let dir = TempDir::new().unwrap();
    // Spaces, accents, another script, and longer than Windows' old 260 letters.
    let root = dir
        .path()
        .join("Größe & façade 模型")
        .join("long ".repeat(30) + "x")
        .join("y".repeat(150));
    let (mut store, notices) =
        ProjectStore::create(&root, "  Desk arm ", jiff::Timestamp::now()).unwrap();
    assert_eq!(
        (notices, store.project().manifest.name.as_str()),
        (vec![], "Desk arm")
    );

    let from = open(fixture().path());
    let edits: Vec<Edit> = from
        .records
        .values()
        .map(|now| write(&store, now.record.clone()))
        .collect();
    store.change(&edits, &ChangedBy::User).unwrap();
    let saved = store.project().clone();
    assert_eq!(saved.materials, from.project().materials);
    drop(store);
    assert_eq!(*open(&root).project(), saved);
}

#[test]
fn numbers_come_back_exactly() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mut bits = 0x3FF0_0000_0000_0001_u64;
    let mut numbers = vec![f64::MIN_POSITIVE, f64::MAX, 0.1 + 0.2, 5e-324];
    for _ in 0..500 {
        bits = bits.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        numbers.push(f64::from_bits(bits & 0x7FEF_FFFF_FFFF_FFFF));
    }
    let mut pla = store.project().materials[1].clone();
    let one = pla.properties[&Property::TensileStrength][0].clone();
    let readings = numbers.iter().map(|n| {
        let mut reading = one.clone();
        if let Quantity::Known { number, .. } = &mut reading.value {
            *number = *n;
        }
        reading
    });
    pla.properties
        .insert(Property::TensileStrength, readings.collect());
    let edit = write(&store, ProjectRecord::Material(pla.clone()));
    store.change(&[edit], &ChangedBy::User).unwrap();
    drop(store);
    assert_eq!(open(dir.path()).project().materials[1], pla);
}

#[test]
fn a_folder_in_use_is_never_taken_over() {
    let now = jiff::Timestamp::now();
    for path in [MANIFEST, BRIEF, "parts/lid.json"] {
        let dir = TempDir::new().unwrap();
        fs::create_dir(dir.path().join("parts")).unwrap();
        fs::write(dir.path().join(path), "mine").unwrap();
        assert!(matches!(
            ProjectStore::create(dir.path(), "x", now),
            Err(ProjectError::AlreadyExists(_))
        ));
        assert_eq!(fs::read(dir.path().join(path)).unwrap(), b"mine");
        assert!(!dir.path().join(PRIVATE).exists());
    }
    let dir = TempDir::new().unwrap();
    assert!(matches!(
        ProjectStore::open(dir.path()),
        Err(ProjectError::NotAProject(_))
    ));
    assert_eq!(
        fs::read_dir(dir.path()).unwrap().count(),
        0,
        "looking left something behind"
    );
    assert!(matches!(
        ProjectStore::open(&dir.path().join("gone")),
        Err(ProjectError::NoFolder(_))
    ));
}

#[test]
fn only_the_changed_files_are_written() {
    let dir = fixture();
    // The same contents, laid out by another program.
    let part = dir.path().join("parts/lid.json");
    let compact = serde_json::from_slice::<serde_json::Value>(&fs::read(&part).unwrap())
        .unwrap()
        .to_string();
    fs::write(&part, &compact).unwrap();
    let mut store = open(dir.path());
    let edit = write(&store, ProjectRecord::Name("Other".into()));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_eq!(fs::read_to_string(&part).unwrap(), compact);
    assert_eq!(
        fs::read_to_string(dir.path().join("parts/notes.txt")).unwrap(),
        "mine"
    );
}

// Several writers ------------------------------------------------------------

#[test]
fn an_old_copy_cannot_overwrite_newer_work() {
    let dir = fixture();
    let mut store = open(dir.path());
    // The screen holds both records as they were.
    let mut lid = store.project().parts[0].clone();
    lid.name = "Renamed by the user".into();
    let stale = write(&store, ProjectRecord::Part(lid));
    let brief = write(&store, ProjectRecord::Brief("From the user".into()));

    let mut by_agent = store.project().parts[0].clone();
    by_agent.count = 7;
    let edit = write(&store, ProjectRecord::Part(by_agent.clone()));
    let agent = ChangedBy::Agent {
        agent_id: id("mara"),
    };
    let changed = store.change(&[edit], &agent).unwrap();

    // All or none: the brief is sound, but goes with the stale part.
    let Err(ProjectError::Conflict(conflicts)) =
        store.change(&[stale, brief.clone()], &ChangedBy::User)
    else {
        panic!("the agent's work was overwritten");
    };
    assert_eq!(conflicts.len(), 1);
    let now = conflicts[0].now.as_ref().unwrap();
    assert_eq!(now.record, ProjectRecord::Part(by_agent.clone()));
    assert_eq!(Some(&now.revision), changed.changes[0].revision.as_ref());
    assert_eq!(
        *open_after(store, dir.path()).project().brief,
        *"# Desk arm\n\nHolds a lamp, and *moves* it. Costs less than 30 €.\n"
    );

    // A change to another record goes through.
    let mut store = open(dir.path());
    store.change(&[brief], &ChangedBy::User).unwrap();
    assert_eq!(store.project().parts[0], by_agent);
}

fn open_after(store: ProjectStore, root: &Path) -> ProjectStore {
    drop(store);
    open(root)
}

#[test]
fn new_gone_and_repeated_records_are_checked_too() {
    let dir = fixture();
    let mut store = open(dir.path());
    let user = ChangedBy::User;
    let mut again = write(
        &store,
        ProjectRecord::Requirement(store.project().requirements[0].clone()),
    );
    if let Edit::Write { based_on, .. } = &mut again {
        *based_on = None;
    }
    assert!(
        matches!(
            store.change(&[again], &user),
            Err(ProjectError::Conflict(_))
        ),
        "it was new to nobody"
    );

    let gone = remove(&store, RecordRef::Task(id("t2")));
    let late = write(
        &store,
        ProjectRecord::Task(store.project().tasks[1].clone()),
    );
    store.change(std::slice::from_ref(&gone), &user).unwrap();
    for edit in [gone, late] {
        let Err(ProjectError::Conflict(conflicts)) = store.change(&[edit], &user) else {
            panic!("a removed record came back");
        };
        assert_eq!(conflicts[0].now, None);
    }
    let twice = write(&store, ProjectRecord::Name("a".into()));
    assert!(matches!(
        store.change(&[twice.clone(), twice], &user),
        Err(ProjectError::Invalid(_))
    ));
    // Something still uses it.
    let used = remove(&store, RecordRef::Material(id("al-6061")));
    assert!(matches!(
        store.change(&[used], &user),
        Err(ProjectError::Invalid(_))
    ));
    let named = write(&store, ProjectRecord::Name("  ".into()));
    assert!(matches!(
        store.change(&[named], &user),
        Err(ProjectError::Invalid(_))
    ));
}

#[test]
fn an_edit_in_a_text_editor_is_taken_in() {
    let dir = fixture();
    let mut store = open(dir.path());
    let stale = write(&store, ProjectRecord::Brief("Mine".into()));
    let name = write(&store, ProjectRecord::Name("New name".into()));
    fs::write(dir.path().join(BRIEF), "Typed by hand").unwrap();
    // Only laid out differently, so nothing changed.
    let part = dir.path().join("parts/lid.json");
    fs::write(
        &part,
        fs::read_to_string(&part).unwrap().replace("  ", "\t"),
    )
    .unwrap();

    let changed = store.change(&[name], &ChangedBy::User).unwrap();
    assert_eq!(changed.outside.len(), 1);
    assert_eq!(changed.outside[0].target, RecordRef::Brief);
    assert_eq!(store.project().brief, "Typed by hand");
    assert!(matches!(
        store.change(&[stale], &ChangedBy::User),
        Err(ProjectError::Conflict(_))
    ));

    // A mistake in the file stops the save, and says where it is.
    fs::write(&part, "{ \"id\": ").unwrap();
    let name = write(&store, ProjectRecord::Name("Newer".into()));
    let error = store.change(&[name], &ChangedBy::User).unwrap_err();
    assert!(
        error
            .to_string()
            .starts_with("parts/lid.json could not be read")
            && error.to_string().contains("line 1"),
        "{error}"
    );
    assert_eq!(fs::read_to_string(&part).unwrap(), "{ \"id\": ");
}

#[test]
fn a_second_window_reads_and_follows_but_cannot_write() {
    let dir = fixture();
    let mut first = open(dir.path());
    let mut second = open(dir.path());
    let why = ReadOnlyReason::OpenElsewhere;
    assert_eq!(
        second.view(vec![]).access,
        Access::ReadOnly { why: why.clone() }
    );
    let edit = write(&second, ProjectRecord::Brief("x".into()));
    assert!(
        matches!(second.change(&[edit], &ChangedBy::User), Err(ProjectError::ReadOnly(w)) if w == why)
    );
    assert!(matches!(
        second.make_independent(),
        Err(ProjectError::ReadOnly(_))
    ));

    let edits = big_change(&first);
    first.change(&edits, &ChangedBy::User).unwrap();
    assert_eq!(
        second.read(&[RecordRef::Brief]).unwrap().records,
        [current(&first, &RecordRef::Brief)]
    );
    assert_eq!(second.project(), first.project());

    drop(first);
    assert_eq!(open(dir.path()).view(vec![]).access, Access::ReadWrite);
}

/// `git clean -fdx` does this, and any "clean up" script may.
#[test]
fn deleting_the_lock_does_not_let_two_windows_write() {
    for another in [false, true] {
        let dir = fixture();
        let mut first = open(dir.path());
        fs::remove_dir_all(dir.path().join(PRIVATE)).unwrap();
        let second = another.then(|| open(dir.path()));
        let edits = big_change(&first);
        let saved = first.change(&edits, &ChangedBy::User);
        if let Some(second) = &second {
            assert_eq!(second.view(vec![]).access, Access::ReadWrite);
            let why = ReadOnlyReason::OpenElsewhere;
            assert!(matches!(saved, Err(ProjectError::ReadOnly(w)) if w == why));
            assert_eq!(first.view(vec![]).access, Access::ReadOnly { why });
            assert_eq!(look(dir.path(), &[]), *second.project());
        } else {
            saved.unwrap();
            // It holds a lock again, so the next window only reads.
            let access = open(dir.path()).view(vec![]).access;
            assert!(matches!(access, Access::ReadOnly { .. }));
        }
    }
}

/// Windows does not let a folder be moved while a file in it is open.
#[cfg(unix)]
#[test]
fn moving_the_folder_does_not_let_two_windows_write() {
    let dir = TempDir::new().unwrap();
    let (here, away) = (dir.path().join("arm"), dir.path().join("away"));
    copy(fixture().path(), &here);
    let mut first = open(&here);
    let edits = big_change(&first);
    fs::rename(&here, &away).unwrap();
    assert!(matches!(
        first.change(&edits, &ChangedBy::User),
        Err(ProjectError::NoFolder(_))
    ));
    assert!(!here.exists(), "it made the folder again");

    copy(&away, &here);
    let second = open(&here);
    assert_eq!(second.view(vec![]).access, Access::ReadWrite);
    assert!(matches!(
        first.change(&edits, &ChangedBy::User),
        Err(ProjectError::ReadOnly(ReadOnlyReason::OpenElsewhere))
    ));

    // With nobody else there, the first window takes the new lock and goes on.
    let mut first = open(&away);
    fs::rename(&away, dir.path().join("further")).unwrap();
    copy(&dir.path().join("further"), &away);
    let edits = big_change(&first);
    first.change(&edits, &ChangedBy::User).unwrap();
    let access = open(&away).view(vec![]).access;
    assert!(matches!(access, Access::ReadOnly { .. }));
}

/// The reader took the plan's files for missing, and the old ones for new.
#[test]
fn a_reader_notices_a_file_that_moved_in_between() {
    let dir = start(Job::Recover);
    let plan = journal::read_plan(dir.path()).unwrap().unwrap();
    let mut files = folder::read_all(dir.path()).unwrap().0;
    let old = files.clone();
    journal::overlay(dir.path(), &plan, &mut files).unwrap();
    assert_ne!(files, old);
    // The writer moves one now, after the old files were read.
    let staged = dir.path().join(".openform/journal/0");
    fs::rename(&staged, dir.path().join(BRIEF)).unwrap();
    let mut late = old.clone();
    assert!(journal::overlay(dir.path(), &plan, &mut late).is_err());
    // Someone may edit a file after it was put in place. Readers go on.
    let mut edited = old;
    edited.insert(BRIEF.into(), b"By hand".to_vec());
    journal::overlay(dir.path(), &plan, &mut edited).unwrap();
    assert_eq!(edited[BRIEF], b"By hand");
}

#[test]
fn a_staged_file_that_is_gone_is_reported() {
    let dir = start(Job::Recover);
    fs::remove_file(dir.path().join(".openform/journal/0")).unwrap();
    let plan = journal::read_plan(dir.path()).unwrap().unwrap();
    let before = folder::read_all(dir.path()).unwrap().0;
    let finished = journal::finish(dir.path(), &plan, &mut vec![]);
    for error in [
        finished.unwrap_err(),
        ProjectStore::open(dir.path()).err().unwrap(),
    ] {
        let error = error.to_string();
        assert!(
            error.contains("journal/0") && error.contains(BRIEF),
            "{error}"
        );
    }
    assert_eq!(
        folder::read_all(dir.path()).unwrap().0[BRIEF],
        before[BRIEF]
    );
}

/// Each save writes one number to three files. A reader must never see two.
#[test]
fn a_reader_never_sees_half_a_save() {
    let dir = fixture();
    let mut store = open(dir.path());
    let done = AtomicUsize::new(0);
    thread::scope(|s| {
        s.spawn(|| {
            for n in 1..=60 {
                let p = store.project();
                let mut edits = vec![write(&store, ProjectRecord::Brief(n.to_string()))];
                for part in &p.parts {
                    let part = Part {
                        count: n,
                        ..part.clone()
                    };
                    edits.push(write(&store, ProjectRecord::Part(part)));
                }
                store.change(&edits, &ChangedBy::User).unwrap();
            }
            done.store(1, Ordering::Release);
        });
        let mut last = 0;
        while done.load(Ordering::Acquire) == 0 {
            // A reader that is always overtaken says so, and shows nothing wrong.
            let Ok((files, _)) = read_steadily(dir.path()) else {
                continue;
            };
            let p = folder::decode(&files).unwrap();
            let Ok(n) = p.brief.parse::<u32>() else {
                continue;
            };
            assert_eq!([p.parts[0].count, p.parts[1].count], [n, n]);
            assert!(n >= last);
            last = n;
        }
    });
}

// Agents ---------------------------------------------------------------------

#[test]
fn an_agent_cannot_sign_as_the_user() {
    let dir = fixture();
    let mut store = open(dir.path());
    let agent = ChangedBy::Agent {
        agent_id: id("mara"),
    };
    let supplier = |q: &Quantity| match q {
        Quantity::Known { evidence, .. } => (evidence.supplied_by, evidence.confirmed_by_user),
        Quantity::Unknown { .. } => panic!(),
    };
    let volume = |store: &ProjectStore| match &store.project().parts[0].mass {
        MassProperties::Calculated { geometry, .. } => geometry.volume.clone(),
        MassProperties::Supplied { .. } => panic!(),
    };

    // Renaming a part leaves the user's own measurement alone.
    let mut lid = store.project().parts[0].clone();
    lid.name = "Cover".into();
    let edit = write(&store, ProjectRecord::Part(lid.clone()));
    store.change(&[edit], &agent).unwrap();
    assert_eq!(supplier(&volume(&store)).0, Supplier::User);

    // A new number does not, whoever it says measured it.
    if let MassProperties::Calculated { geometry, .. } = &mut lid.mass
        && let Quantity::Known {
            number, evidence, ..
        } = &mut geometry.volume
    {
        *number = 900.0;
        evidence.source = Some("The drawing".into());
    }
    let edit = write(&store, ProjectRecord::Part(lid.clone()));
    store.change(std::slice::from_ref(&edit), &agent).unwrap();
    assert_eq!(supplier(&volume(&store)).0, Supplier::Agent);
    // The same claim from the user stands.
    let edit = write(&store, ProjectRecord::Part(lid));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_eq!(supplier(&volume(&store)).0, Supplier::User);

    // Turning a confirmed strength to another direction makes it a new claim.
    let mut pla = store.project().materials[1].clone();
    let reading = &mut pla.properties.get_mut(&Property::TensileStrength).unwrap()[0];
    assert!(supplier(&reading.value).1.is_some());
    reading.direction = Some(openform_contracts::material::Direction::AcrossLayers);
    // And so does a material of its own making.
    let mut own = pla.clone();
    own.id = id("own");
    if let Some(e) = own.properties.get_mut(&Property::TensileStrength).unwrap()[0]
        .value
        .evidence_mut()
    {
        e.supplied_by = Supplier::User;
        e.obtained = Obtained::Measured;
    }
    let edits = [
        write(&store, ProjectRecord::Material(pla)),
        write(&store, ProjectRecord::Material(own)),
    ];
    store.change(&edits, &agent).unwrap();
    let agents = store
        .project()
        .materials
        .iter()
        .filter(|m| m.id.as_str() != "al-6061");
    for material in agents {
        let reading = &material.properties[&Property::TensileStrength][0];
        assert_eq!(
            supplier(&reading.value),
            (Supplier::Agent, None),
            "{}",
            material.id
        );
    }
}

// Versions -------------------------------------------------------------------

#[test]
fn an_older_project_is_upgraded_and_kept() {
    let dir = old_fixture();
    let before = folder::read_all(dir.path()).unwrap().0;
    let (store, notices) = ProjectStore::open_with(dir.path(), OLD).unwrap();
    assert_eq!(*store.project(), folder::tests::sample());
    let [
        Notice::Upgraded {
            from: 0,
            to: 1,
            backup,
        },
    ] = &notices[..]
    else {
        panic!("{notices:?}");
    };
    assert_eq!(
        folder::read_all(&dir.path().join(backup)).unwrap().0,
        before
    );
    drop(store);
    // Once is enough, and the upgraded project needs no steps.
    assert_eq!(*open(dir.path()).project(), folder::tests::sample());
}

#[test]
fn an_older_project_can_be_read_without_changing_it() {
    let dir = old_fixture();
    let before = folder::read_all(dir.path()).unwrap().0;
    let _elsewhere = match take_lock(dir.path()).unwrap() {
        Lock::Ours(lock) => lock,
        Lock::Theirs(why) => panic!("{why:?}"),
    };
    let (store, _) = ProjectStore::open_with(dir.path(), OLD).unwrap();
    assert_eq!(*store.project(), folder::tests::sample());
    assert_eq!(folder::read_all(dir.path()).unwrap().0, before);
}

#[test]
fn a_newer_project_can_be_read_but_never_written() {
    let dir = fixture();
    let change = |path: &str, from: &str, to: &str| {
        let path = dir.path().join(path);
        let text = fs::read_to_string(&path).unwrap();
        fs::write(path, text.replacen(from, to, 1)).unwrap();
    };
    change(
        MANIFEST,
        "\"schema_version\": 1",
        "\"schema_version\": 9, \"theme\": \"dark\"",
    );
    change("parts/servo.json", "\"count\": 3", "\"count\": \"three\"");
    change("tasks/t1.json", "\"title\"", "\"budget\": 5, \"title\"");
    let before = folder::read_all(dir.path()).unwrap().0;

    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    let why = ReadOnlyReason::NewerVersion { found: 9, known: 1 };
    assert_eq!(store.view(vec![]).access, Access::ReadOnly { why });
    let left_out: Vec<&str> = notices
        .iter()
        .map(|n| match n {
            Notice::LeftOut { file, .. } => file.as_str(),
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(left_out, [MANIFEST, "parts/servo.json", "tasks/t1.json"]);
    assert_eq!(store.project().parts.len(), 1);
    assert_eq!(store.project().tasks.len(), 2);

    let edit = write(&store, ProjectRecord::Brief("x".into()));
    let error = store.change(&[edit], &ChangedBy::User).unwrap_err();
    assert!(error.next_step().contains("Update openform"));
    assert_eq!(folder::read_all(dir.path()).unwrap().0, before);
    assert!(!dir.path().join(PRIVATE).exists());
}

// Damage and tricks ----------------------------------------------------------

/// Some Windows editors put an invisible mark at the start of every file.
#[test]
fn a_byte_order_mark_is_not_damage() {
    for start in [fixture, old_fixture] {
        let dir = start();
        for path in [MANIFEST, "parts/lid.json"] {
            let path = dir.path().join(path);
            let text = fs::read_to_string(&path).unwrap();
            fs::write(path, format!("\u{FEFF}{text}")).unwrap();
        }
        let (mut store, _) = ProjectStore::open_with(dir.path(), OLD).unwrap();
        assert_eq!(*store.project(), folder::tests::sample());
        let edits = big_change(&store);
        store.change(&edits, &ChangedBy::User).unwrap();
    }
}

#[test]
fn what_a_save_would_lose_is_not_opened() {
    for (path, from, to, says) in [
        (
            "materials/pla.json",
            "\"tensile_strength\"",
            "\"tensile_strength\": [], \"tensile_strength\"",
            "twice",
        ),
        (
            "parts/servo.json",
            "\"count\": 3",
            "\"count\": 0",
            "none of",
        ),
        (
            "parts/lid.json",
            "\"id\": \"lid\"",
            "\"id\": \"cap\"",
            "not its name",
        ),
        ("tasks/t2.json", "\"t1\"", "\"t9\"", "t9"),
        ("tasks/t1.json", "\"accepted\"", "\"finished\"", "finished"),
        (
            MANIFEST,
            "\"schema_version\": 1",
            "\"schema\": 1",
            "schema_version",
        ),
    ] {
        let dir = fixture();
        let file = dir.path().join(path);
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains(from), "{from}");
        fs::write(&file, text.replacen(from, to, 1)).unwrap();
        let error = ProjectStore::open(dir.path()).err().unwrap();
        assert!(
            error.to_string().contains(says) && !dir.path().join(PRIVATE).exists(),
            "{error}"
        );
    }
}

#[test]
fn a_field_it_does_not_know_opens_to_read() {
    for (start, number, plain) in [
        (fixture as fn() -> TempDir, 1, true),
        (old_fixture, 0, false),
    ] {
        for (from, to, field) in [
            ("\"name\"", "\"colour\": \"red\", \"name\"", "colour"),
            (
                "\"number\": 1000.0",
                "\"nmber\": 1.0, \"number\": 1000.0",
                "nmber",
            ),
        ] {
            let dir = start();
            let file = dir.path().join("parts/lid.json");
            let text = fs::read_to_string(&file).unwrap();
            fs::write(&file, text.replacen(from, to, 1)).unwrap();
            let before = folder::read_all(dir.path()).unwrap().0;
            let (mut store, notices) = ProjectStore::open_with(dir.path(), OLD).unwrap();
            let Access::ReadOnly {
                why: ReadOnlyReason::UnknownField { file, field: found },
            } = store.view(vec![]).access
            else {
                panic!("version {number} was opened to write");
            };
            assert_eq!(file, "parts/lid.json");
            assert!(found.contains(field), "{found}");
            assert!(matches!(&notices[..], [Notice::LeftOut { why, .. }] if why.contains(field)));
            assert_eq!(*store.project(), folder::tests::sample());

            let edit = write(&store, ProjectRecord::Brief("x".into()));
            let error = store.change(&[edit], &ChangedBy::User).unwrap_err();
            assert!(error.to_string().contains(field), "{error}");
            assert_eq!(folder::read_all(dir.path()).unwrap().0, before);
            assert!(!dir.path().join(PRIVATE).exists());
            // The user takes it out, and works on.
            if plain {
                fs::write(dir.path().join("parts/lid.json"), text).unwrap();
                assert_eq!(open(dir.path()).view(vec![]).access, Access::ReadWrite);
            }
        }
    }
}

/// OneDrive adds the computer's name, and "lid-DESKTOP-7F3K" is a usable id.
#[test]
fn a_copy_with_a_usable_name_does_not_block_the_project() {
    let dir = fixture();
    let stray = |from: &str, to: &str| {
        fs::copy(dir.path().join(from), dir.path().join(to)).unwrap();
        to.to_owned()
    };
    let mut strays = vec![
        stray("parts/lid.json", "parts/lid-DESKTOP-7F3K.json"),
        stray(BRIEF, "brief-DESKTOP-7F3K.md"),
        stray(BRIEF, "brief (1).md"),
        stray(
            MANIFEST,
            "openform.sync-conflict-20261227-101010-ABCDEFG.json",
        ),
    ];
    // The user's own.
    fs::write(dir.path().join("brief-notes.md"), "mine").unwrap();
    let named = |notices: &[Notice]| -> Vec<String> {
        let mut files: Vec<String> = notices
            .iter()
            .map(|n| match n {
                Notice::LeftOut { file, why } if why.contains("copy of") => file.clone(),
                other => panic!("{other:?}"),
            })
            .collect();
        files.sort();
        files
    };
    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    strays.sort();
    assert_eq!(named(&notices), strays);

    // One that arrives while the project is open is named once.
    let late = stray("tasks/t1.json", "tasks/t1-LAPTOP.json");
    let edits = big_change(&store);
    let changed = store.change(&edits, &ChangedBy::User).unwrap();
    assert_eq!(named(&changed.notices), std::slice::from_ref(&late));
    assert_eq!(store.read(&[]).unwrap().notices, []);
    for file in strays.iter().chain([&late]) {
        assert!(dir.path().join(file).exists(), "{file}");
    }

    // Two files that hold each other's id are a mistake, and no copies.
    let dir = fixture();
    let part = |name: &str| dir.path().join("parts").join(name);
    fs::rename(part("lid.json"), part("x.json")).unwrap();
    fs::rename(part("servo.json"), part("lid.json")).unwrap();
    fs::rename(part("x.json"), part("servo.json")).unwrap();
    assert!(matches!(
        ProjectStore::open(dir.path()),
        Err(ProjectError::Damaged { .. })
    ));
}

#[test]
fn only_ordinary_files_of_a_sane_size_are_read() {
    let dir = fixture();
    let brief = dir.path().join(BRIEF);
    let file = fs::File::create(&brief).unwrap();
    file.set_len(folder::FILE_LIMIT + 1).unwrap();
    let error = ProjectStore::open(dir.path()).err().unwrap().to_string();
    assert!(error.contains(BRIEF) && error.contains("16 MB"), "{error}");
    file.set_len(folder::FILE_LIMIT).unwrap();
    let mut store = open(dir.path());
    // What is saved can be opened again.
    let limit = usize::try_from(folder::FILE_LIMIT).unwrap();
    let edit = write(&store, ProjectRecord::Brief("x".repeat(limit + 1)));
    let error = store.change(&[edit], &ChangedBy::User).unwrap_err();
    assert!(error.to_string().contains("16 MB"), "{error}");
    drop(store);
    open(dir.path());

    #[cfg(unix)]
    {
        fs::remove_file(&brief).unwrap();
        let made = process::Command::new("mkfifo").arg(&brief).status();
        assert!(made.unwrap().success());
        // A read would wait for ever.
        let error = ProjectStore::open(dir.path()).err().unwrap().to_string();
        assert!(error.contains("ordinary file"), "{error}");
    }
}

#[test]
fn a_sync_programs_copy_is_named_and_left_alone() {
    let dir = fixture();
    let stray = dir.path().join("parts/lid (conflicted copy).json");
    fs::write(&stray, "{}").unwrap();
    fs::write(dir.path().join("parts/._lid.json"), "x").unwrap();
    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert!(
        matches!(&notices[..], [Notice::LeftOut { file, .. }] if file == "parts/lid (conflicted copy).json")
    );
    let edits = big_change(&store);
    store.change(&edits, &ChangedBy::User).unwrap();
    assert!(stray.exists());
}

#[test]
fn a_journal_cannot_name_a_file_outside_the_project() {
    for path in [
        "../outside.json",
        "parts/../../outside.json",
        "/etc/passwd",
        "C:\\x.json",
        "README.md",
        "parts/con.json",
        ".openform/lock",
    ] {
        // One level down, so that "outside" is still a folder of this test's own.
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("project");
        copy(fixture().path(), &root);
        let journal = root.join(".openform/journal");
        fs::create_dir_all(&journal).unwrap();
        fs::write(journal.join("0"), "x").unwrap();
        let after = fingerprint(b"x");
        let plan = serde_json::json!({
            "format": 1, "reason": { "for": "save" },
            "writes": [{ "file": path, "before": null, "after": after }], "removes": [],
        });
        fs::write(journal.join("plan.json"), plan.to_string()).unwrap();
        let error = ProjectStore::open(&root).err().unwrap();
        assert!(
            error.to_string().contains("not part of a project"),
            "{path}: {error}"
        );
        assert!(!dir.path().join("outside.json").exists());
    }
}

#[cfg(unix)]
#[test]
fn links_are_not_followed() {
    for path in ["parts", MANIFEST, ".openform", "tasks/t1.json"] {
        let dir = fixture();
        let outside = TempDir::new().unwrap();
        let place = dir.path().join(path);
        let target = outside.path().join("target");
        if place.exists() {
            fs::rename(&place, &target).unwrap();
        } else {
            fs::create_dir(&target).unwrap();
        }
        std::os::unix::fs::symlink(&target, &place).unwrap();
        let error = ProjectStore::open(dir.path()).err().unwrap();
        assert!(matches!(error, ProjectError::Link(_)), "{path}: {error}");
        assert!(!target.join("lock").exists());
    }
}

/// Every place that openform makes for itself, prepared to lead elsewhere.
#[cfg(unix)]
#[test]
fn openforms_own_writes_do_not_follow_links() {
    let edited = || {
        let dir = start(Job::Recover);
        fs::write(dir.path().join(BRIEF), "Typed after the crash").unwrap();
        dir
    };
    let kept = format!(".openform/kept/{}", fingerprint(b"Typed after the crash"));
    let cases: [(&dyn Fn() -> TempDir, String); 6] = [
        (&edited, ".openform/kept".into()),
        (&edited, kept.clone()),
        (&edited, format!("{kept}/{BRIEF}")),
        (&old_fixture, ".openform/backups".into()),
        (&fixture, ".openform/.gitignore".into()),
        (&fixture, ".openform/lock".into()),
    ];
    for (project, path) in cases {
        for ready in [true, false] {
            let dir = project();
            let outside = TempDir::new().unwrap();
            let target = outside.path().join("target");
            let place = dir.path().join(&path);
            fs::create_dir_all(place.parent().unwrap()).unwrap();
            let _ = fs::remove_file(&place);
            let is_folder = place.extension().is_none() && !path.ends_with("lock");
            if ready && is_folder && !path.ends_with(".gitignore") {
                fs::create_dir(&target).unwrap();
            } else if ready {
                fs::write(&target, "theirs").unwrap();
            }
            std::os::unix::fs::symlink(&target, &place).unwrap();
            let error = ProjectStore::open_with(dir.path(), OLD).err().unwrap();
            assert!(matches!(error, ProjectError::Link(_)), "{path}: {error}");
            if target.is_dir() {
                assert_eq!(fs::read_dir(&target).unwrap().count(), 0, "{path}");
            } else if ready {
                assert_eq!(fs::read(&target).unwrap(), b"theirs", "{path}");
            } else {
                assert!(!target.exists(), "{path}");
            }
        }
    }
}

/// On Windows and macOS, "Lid.json" and "lid.json" are one file.
#[test]
fn an_id_can_change_only_its_case() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mut lid = store.project().parts[0].clone();
    lid.id = id("Lid");
    let edits = [
        remove(&store, RecordRef::Part(id("lid"))),
        write(&store, ProjectRecord::Part(lid.clone())),
    ];
    store.change(&edits, &ChangedBy::User).unwrap();
    drop(store);
    assert!(open(dir.path()).project().parts.contains(&lid));
}

#[cfg(unix)]
#[test]
fn a_folder_that_cannot_be_written_opens_to_read() {
    use std::os::unix::fs::PermissionsExt;
    let dir = fixture();
    let mode = |bits| fs::set_permissions(dir.path(), fs::Permissions::from_mode(bits)).unwrap();
    mode(0o555);
    // The super-user may write anywhere, so there is nothing to test.
    if fs::write(dir.path().join("probe"), "").is_err() {
        let store = open(dir.path());
        let why = ReadOnlyReason::NotAllowed;
        assert_eq!(store.view(vec![]).access, Access::ReadOnly { why });
    }
    mode(0o755);
}

// Crashes --------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq)]
enum Job {
    Save,
    Upgrade,
    Create,
    Recover,
}

fn run(job: Job, root: &Path) -> Result<(), ProjectError> {
    match job {
        Job::Save => {
            let mut store = ProjectStore::open(root)?.0;
            let edits = big_change(&store);
            store.change(&edits, &ChangedBy::User).map(|_| ())
        }
        Job::Create => ProjectStore::create(root, "New", jiff::Timestamp::UNIX_EPOCH).map(|_| ()),
        Job::Upgrade | Job::Recover => ProjectStore::open_with(root, OLD).map(|_| ()),
    }
}

/// Not a test by itself. The crash tests start this one in a new process, which
/// ends at the step it is told to.
#[test]
fn child() {
    let Ok(told) = std::env::var("OPENFORM_CRASH_TEST") else {
        return;
    };
    let (job, rest) = told.split_once('|').unwrap();
    let (step, root) = rest.split_once('|').unwrap();
    let job = [Job::Save, Job::Upgrade, Job::Create, Job::Recover]
        .into_iter()
        .find(|j| format!("{j:?}") == job)
        .unwrap();
    fault::watch(Some((step.parse().unwrap(), Then::Die)));
    run(job, Path::new(root)).unwrap();
    if let Ok(file) = std::env::var("OPENFORM_COUNT_FLUSHES") {
        fs::write(file, fault::seen().flushes.to_string()).unwrap();
    }
}

/// The crash tests believe openform when it says that it waited for the disk.
/// This asks Linux whether it did.
#[cfg(target_os = "linux")]
#[test]
fn every_flush_reaches_the_system() {
    if process::Command::new("strace").arg("-V").output().is_err() {
        assert!(std::env::var_os("CI").is_none(), "strace is missing");
        println!("skipped, because strace is not installed");
        return;
    }
    for job in [Job::Save, Job::Upgrade, Job::Create] {
        let dir = start(job);
        let out = TempDir::new().unwrap();
        let (calls, count) = (out.path().join("calls"), out.path().join("count"));
        let done = process::Command::new("strace")
            .args(["-f", "-qq", "-e", "trace=fsync", "-o"])
            .arg(&calls)
            .arg(std::env::current_exe().unwrap())
            .args(["--exact", "store::tests::child", "--test-threads=1"])
            .env(
                "OPENFORM_CRASH_TEST",
                format!("{job:?}|100000|{}", dir.path().display()),
            )
            .env("OPENFORM_COUNT_FLUSHES", &count)
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
        let calls = fs::read_to_string(calls).unwrap();
        let calls = calls.lines().filter(|l| l.contains("fsync(")).count();
        let said: usize = fs::read_to_string(count).unwrap().parse().unwrap();
        assert!(said >= 8, "{job:?} waited only {said} times");
        assert_eq!(calls, said, "{job:?}");
    }
}

/// Runs the job in another process that ends at `step`. False when the job had
/// fewer steps than that.
fn crash(job: Job, step: usize, root: &Path) -> bool {
    let done = process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "store::tests::child", "--test-threads=1"])
        .env(
            "OPENFORM_CRASH_TEST",
            format!("{job:?}|{step}|{}", root.display()),
        )
        .output()
        .unwrap();
    match done.status.code() {
        Some(DIED) => true,
        Some(0) => false,
        other => panic!("{other:?}: {}", String::from_utf8_lossy(&done.stdout)),
    }
}

/// Does something for each step from 1, a few at a time, and gives how many
/// steps there were.
fn at_every_step(act: impl Fn(usize) -> bool + Sync) -> usize {
    let next = AtomicUsize::new(1);
    let steps = AtomicUsize::new(usize::MAX);
    let workers = thread::available_parallelism().map_or(2, |n| n.get());
    thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| {
                loop {
                    let step = next.fetch_add(1, Ordering::Relaxed);
                    if step >= steps.load(Ordering::Relaxed) {
                        return;
                    }
                    if !act(step) {
                        steps.fetch_min(step, Ordering::Relaxed);
                    }
                }
            });
        }
    });
    steps.into_inner() - 1
}

/// The project before and after the job, when nothing goes wrong.
fn before_and_after(job: Job) -> (Option<Project>, Project) {
    let dir = start(job);
    let before = (job != Job::Create).then(|| look(dir.path(), OLD));
    run(job, dir.path()).unwrap();
    (before, look(dir.path(), OLD))
}

fn start(job: Job) -> TempDir {
    match job {
        Job::Save => fixture(),
        Job::Upgrade => old_fixture(),
        Job::Create => {
            let dir = TempDir::new().unwrap();
            fs::create_dir(dir.path().join("parts")).unwrap();
            fs::write(dir.path().join("parts/notes.txt"), "mine").unwrap();
            dir
        }
        Job::Recover => {
            // The moment the save counts, with nothing in place yet.
            let step = (1..200).find(|n| {
                let dir = start(Job::Save);
                assert!(crash(Job::Save, *n, dir.path()));
                dir.path().join(".openform/journal/plan.json").exists()
            });
            let dir = start(Job::Save);
            crash(Job::Save, step.unwrap(), dir.path());
            dir
        }
    }
}

/// Ids and times are made afresh for a new project, so they differ each time.
fn plain(mut project: Project) -> Project {
    if project.manifest.name == "New" {
        project.manifest.id = id("new");
        project.manifest.created_at = jiff::Timestamp::UNIX_EPOCH;
    }
    project
}

/// Whatever step a job stopped at, the project is whole, and works again.
fn check_what_is_left(
    job: Job,
    step: usize,
    root: &Path,
    before: Option<&Project>,
    after: &Project,
) -> bool {
    let is_there = root.join(MANIFEST).exists() || journal::read_plan(root).unwrap().is_some();
    if !is_there {
        assert!(before.is_none(), "{job:?} {step}: the project is gone");
        run(Job::Create, root).unwrap();
        return false;
    }
    // First as a second window would see it, before anyone repairs anything.
    let seen = plain(look(root, OLD));
    let new = seen == plain(after.clone());
    assert!(
        new || Some(&seen) == before,
        "{job:?} {step}: neither the old project nor the new one"
    );

    let (mut store, notices) = ProjectStore::open_with(root, OLD).unwrap();
    assert_eq!(
        plain(store.project().clone()),
        seen,
        "{job:?} {step}: repairing changed it"
    );
    assert!(!root.join(".openform/journal").exists());
    for notice in &notices {
        match notice {
            Notice::SaveFinished => {}
            Notice::Upgraded { backup, .. } => {
                let kept = folder::read_all(&root.join(backup)).unwrap().0;
                assert_eq!(
                    kept,
                    folder::read_all(start(Job::Upgrade).path()).unwrap().0
                );
            }
            other => panic!("{job:?} {step}: {other:?}"),
        }
    }
    let edit = write(&store, ProjectRecord::Brief("Still works".into()));
    store.change(&[edit], &ChangedBy::User).unwrap();
    drop(store);
    assert_eq!(open(root).project().brief, "Still works");
    assert_eq!(
        fs::read_to_string(root.join("parts/notes.txt")).unwrap(),
        "mine"
    );
    new
}

fn survives_a_crash_anywhere(job: Job, at_least: usize) {
    let (before, after) = before_and_after(job);
    let new = AtomicUsize::new(0);
    let steps = at_every_step(|step| {
        let dir = start(job);
        let crashed = crash(job, step, dir.path());
        if check_what_is_left(job, step, dir.path(), before.as_ref(), &after) && crashed {
            new.fetch_add(1, Ordering::Relaxed);
        }
        crashed
    });
    let new = new.into_inner();
    println!("{job:?}: ended at each of {steps} steps, {new} after the change counted");
    assert!(steps >= at_least, "only {steps} steps were tried");
    assert!(new > 0);
}

#[test]
fn a_save_survives_a_crash_at_every_step() {
    survives_a_crash_anywhere(Job::Save, 25);
}

#[test]
fn an_upgrade_survives_a_crash_at_every_step() {
    survives_a_crash_anywhere(Job::Upgrade, 60);
}

#[test]
fn a_new_project_survives_a_crash_at_every_step() {
    survives_a_crash_anywhere(Job::Create, 20);
}

#[test]
fn a_repair_survives_a_crash_at_every_step() {
    survives_a_crash_anywhere(Job::Recover, 10);
}

#[test]
fn a_full_disk_at_any_step_loses_nothing() {
    for job in [Job::Save, Job::Upgrade, Job::Create] {
        let (before, after) = before_and_after(job);
        let mut step = 1;
        loop {
            let dir = start(job);
            fault::watch(Some((step, Then::Fail)));
            let result = run(job, dir.path());
            let steps = fault::seen().count;
            if steps < step {
                result.unwrap();
                break;
            }
            // Tidying up is allowed to fail. Then the job itself is done.
            if let Err(error) = result {
                let saved = matches!(error, ProjectError::NotInPlace { .. });
                let ready = dir.path().join(".openform/journal/plan.json").exists();
                assert!(!saved || ready, "{job:?} {step}: it says saved, and is not");
            }
            check_what_is_left(job, step, dir.path(), before.as_ref(), &after);
            step += 1;
        }
        assert!(step > 20, "{job:?} had only {step} steps");
    }
}

#[test]
fn a_window_goes_on_after_a_full_disk() {
    for step in 1.. {
        let dir = fixture();
        let mut store = open(dir.path());
        let edits = big_change(&store);
        fault::watch(Some((step, Then::Fail)));
        let result = store.change(&edits, &ChangedBy::User);
        if fault::seen().count < step {
            assert!(step > 20);
            break;
        }
        let saved = matches!(result, Ok(_) | Err(ProjectError::NotInPlace { .. }));
        let edit = write(&store, ProjectRecord::Name("Next".into()));
        store.change(&[edit], &ChangedBy::User).unwrap();
        assert_eq!(store.project().parts[0].count == 2, saved, "step {step}");
        drop(store);
        assert_eq!(open(dir.path()).project().manifest.name, "Next");
    }
}

/// A test cannot cut the power. It can check the order that makes a power cut
/// safe: nothing is given its real name before its contents are on the disk.
#[test]
fn contents_reach_the_disk_before_their_names_do() {
    for job in [Job::Save, Job::Upgrade, Job::Create] {
        let dir = start(job);
        fault::watch(None);
        run(job, dir.path()).unwrap();
        let seen = fault::seen();
        assert!(seen.count > 20);
        assert_eq!(seen.too_early, Vec::<PathBuf>::new(), "{job:?}");
        // The last step removes the journal, and nobody waits for that.
        assert_eq!(seen.contents, Vec::<PathBuf>::new());
        let left: Vec<_> = seen
            .names
            .iter()
            .filter(|p| !p.to_string_lossy().contains("journal"))
            .collect();
        assert!(left.is_empty(), "{job:?} never flushed {left:?}");
    }
}

#[test]
fn every_new_folder_is_flushed_into_the_one_above() {
    let dir = TempDir::new().unwrap();
    fault::watch(None);
    files::make_folder(&dir.path().join("a/b/c")).unwrap();
    let seen = fault::seen();
    assert_eq!(
        (seen.flushes, seen.names),
        (3 * usize::from(cfg!(unix)), vec![])
    );
}

#[test]
fn an_edit_made_between_a_crash_and_the_repair_is_kept() {
    let dir = start(Job::Recover);
    fs::write(dir.path().join(BRIEF), "Typed after the crash").unwrap();
    let (store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert_eq!(store.project().brief, "# Changed\n");
    let [Notice::SaveFinished, Notice::KeptAside { file, kept_at }] = &notices[..] else {
        panic!("{notices:?}");
    };
    assert_eq!(file, BRIEF);
    assert_eq!(
        fs::read_to_string(dir.path().join(kept_at)).unwrap(),
        "Typed after the crash"
    );
}

#[test]
fn an_edit_that_a_later_save_sets_aside_is_not_silent() {
    let (mut told, mut step) = (0, 1);
    loop {
        let dir = fixture();
        let mut store = open(dir.path());
        let edits = big_change(&store);
        fault::watch(Some((step, Then::Fail)));
        let result = store.change(&edits, &ChangedBy::User);
        if fault::seen().count < step {
            break;
        }
        step += 1;
        // The save counts, but another program held a file.
        let Err(ProjectError::NotInPlace { .. }) = result else {
            continue;
        };
        fs::write(dir.path().join(BRIEF), "Typed in between").unwrap();
        let edit = write(&store, ProjectRecord::Name("Next".into()));
        let changed = store.change(&[edit], &ChangedBy::User).unwrap();
        for notice in &changed.notices {
            let Notice::KeptAside { file, kept_at } = notice else {
                panic!("{notice:?}");
            };
            assert_eq!(file, BRIEF);
            let kept = fs::read_to_string(dir.path().join(kept_at)).unwrap();
            assert_eq!(kept, "Typed in between");
            told += 1;
        }
        // Either it was set aside and said so, or it is the brief now.
        assert_eq!(
            changed.notices.is_empty(),
            store.project().brief == "Typed in between"
        );
    }
    assert!(told > 0);
}

#[test]
fn a_file_that_cannot_be_replaced_opens_to_read() {
    let mut step = 1;
    loop {
        let dir = start(Job::Recover);
        let after = look(dir.path(), OLD);
        fault::watch(Some((step, Then::Fail)));
        let opened = ProjectStore::open(dir.path());
        if fault::seen().count < step {
            break;
        }
        step += 1;
        let (store, _) = opened.unwrap();
        assert_eq!(*store.project(), after);
        match store.view(vec![]).access {
            Access::ReadOnly {
                why: ReadOnlyReason::Unfinished { file, .. },
            } => assert!(!file.is_empty()),
            // Only tidying up failed.
            Access::ReadWrite => {}
            other => panic!("{other:?}"),
        }
        drop(store);
        let (store, _) = ProjectStore::open(dir.path()).unwrap();
        assert_eq!(store.view(vec![]).access, Access::ReadWrite);
        assert_eq!(*store.project(), after);
    }
    assert!(step > 8);
}

#[test]
fn a_damaged_journal_stops_the_repair() {
    let dir = start(Job::Recover);
    fs::write(dir.path().join(".openform/journal/0"), "not what was saved").unwrap();
    let before = folder::read_all(dir.path()).unwrap().0;
    assert!(matches!(
        ProjectStore::open(dir.path()),
        Err(ProjectError::Damaged { .. })
    ));
    assert_eq!(folder::read_all(dir.path()).unwrap().0, before);
}
