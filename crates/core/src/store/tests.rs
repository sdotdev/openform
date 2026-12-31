use std::fs;
use std::process;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use openform_contracts::artifact::{
    Artifact, ArtifactRef, PartShape, ShapeRead, Solid, SourceRef, StoredFile,
};
use openform_contracts::kinds::TaskState;
use openform_contracts::material::{MassProperties, Process, Property};
use openform_contracts::project::{Part, Task};
use openform_contracts::value::{Obtained, Quantity, Supplier};
use serde_json::Value as Json;
use sha2::{Digest, Sha256};
use tempfile::TempDir;

use super::outside_tests;
use super::*;
use crate::files::fault::{self, DIED, Then};
use crate::folder::BRIEF;
use crate::folder::tests::copy;
use crate::mass;

// Helpers --------------------------------------------------------------------

/// A copy of the example project, beside a file of the user's own.
pub fn fixture() -> TempDir {
    copy_of("v4")
}

/// A project as an openform from before wires and joints saved it.
fn old_fixture() -> TempDir {
    copy_of("v1")
}

pub fn copy_of(version: &str) -> TempDir {
    let dir = TempDir::new().unwrap();
    copy(&folder::tests::fixture(version), dir.path());
    fs::write(dir.path().join("parts/notes.txt"), "mine").unwrap();
    dir
}

pub fn open(root: &Path) -> ProjectStore {
    let (store, notices) = ProjectStore::open(root).unwrap();
    assert_eq!(notices, []);
    store
}

/// What someone sees who may only read.
fn look(root: &Path) -> Project {
    understand(&read_steadily(root).unwrap().0).unwrap()
}

pub fn id<T: std::str::FromStr<Err: std::fmt::Debug>>(text: &str) -> T {
    text.parse().unwrap()
}

pub fn part(project: &Project, name: &str) -> Part {
    let found = project.parts.iter().find(|p| p.id.as_str() == name);
    found.unwrap().clone()
}

fn current(store: &ProjectStore, target: &RecordRef) -> CurrentRecord {
    store.records[target].clone()
}

pub fn write(store: &ProjectStore, record: ProjectRecord) -> Edit {
    let based_on = store
        .records
        .get(&record.reference())
        .map(|now| now.revision.clone());
    Edit::Write {
        record: Box::new(record),
        based_on,
    }
}

pub fn remove(store: &ProjectStore, target: RecordRef) -> Edit {
    let based_on = current(store, &target).revision;
    Edit::Remove { target, based_on }
}

/// A change to four files at once: one new, one gone and two different.
pub fn big_change(store: &ProjectStore) -> Vec<Edit> {
    let p = store.project();
    let mut lid = part(p, "lid");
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

// Saving and opening ---------------------------------------------------------

#[test]
fn the_frozen_project_opens_and_saves_to_the_same_bytes() {
    let dir = fixture();
    let store = open(dir.path());
    assert_eq!(store.project().parts.len(), 8);
    let saved = folder::encode(store.project()).unwrap();
    let read = folder::read_all(dir.path()).unwrap().0;
    assert!(saved.keys().eq(read.keys()));
    for (path, bytes) in &saved {
        let [saved, read] = [bytes, &read[path]].map(|b| String::from_utf8_lossy(b));
        for (saved, read) in saved.lines().zip(read.lines()) {
            assert_eq!(saved, read, "{path}");
        }
        assert_eq!(saved.len(), read.len(), "{path}");
    }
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

    let example = fixture();
    let from = open(example.path());
    // The contents of a result come before its record.
    copy(
        &example.path().join("artifacts/files"),
        &root.join("artifacts/files"),
    );
    copy(
        &example.path().join("artifacts/older"),
        &root.join("artifacts/older"),
    );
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
    let mut lid = part(store.project(), "lid");
    lid.name = "Renamed by the user".into();
    let stale = write(&store, ProjectRecord::Part(lid));
    let brief = write(&store, ProjectRecord::Brief("From the user".into()));

    let mut by_agent = part(store.project(), "lid");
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
    assert_eq!(part(store.project(), "lid"), by_agent);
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
            assert_eq!(look(dir.path()), *second.project());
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
            error.contains("journal/0")
                && error.contains(BRIEF)
                && error.contains("delete .openform"),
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
            let p = folder::decode_each(&files).unwrap();
            let Ok(n) = p.brief.parse::<u32>() else {
                continue;
            };
            assert!(p.parts.iter().all(|part| part.count == n), "half a save");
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
    let volume = |store: &ProjectStore| match part(store.project(), "lid").mass {
        MassProperties::Calculated { geometry, .. } => geometry.volume.clone(),
        MassProperties::Supplied { .. } => panic!(),
    };

    // Renaming a part leaves the user's own measurement alone.
    let mut lid = part(store.project(), "lid");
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
        .filter(|m| ["own", "pla"].contains(&m.id.as_str()));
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

fn mara() -> ChangedBy {
    ChangedBy::Agent {
        agent_id: id("mara"),
    }
}

#[test]
fn a_figure_is_signed_by_whoever_changes_it() {
    let dir = fixture();
    let mut store = open(dir.path());
    let volts =
        |store: &ProjectStore, pin: usize| match &part(store.project(), "servo").pins[pin].volts {
            Quantity::Known { evidence, .. } => evidence.supplied_by,
            Quantity::Unknown { .. } => panic!(),
        };
    // Another label, and pins in another order, are not another voltage.
    let mut servo = part(store.project(), "servo");
    servo.pins[0].label = "Minus".into();
    servo.pins.reverse();
    let Quantity::Known { number, .. } = &mut servo.pins[1].volts else {
        panic!()
    };
    *number = 5.5;
    let edit = write(&store, ProjectRecord::Part(servo));
    store.change(&[edit], &mara()).unwrap();
    assert_eq!(volts(&store, 0), Supplier::Manufacturer);
    assert_eq!(volts(&store, 1), Supplier::Agent);
    assert_eq!(volts(&store, 2), Supplier::Manufacturer);

    // Nobody but the core can say that openform worked something out.
    for (by, signed) in [
        (ChangedBy::User, Supplier::User),
        (mara(), Supplier::Agent),
        (ChangedBy::Openform, Supplier::Openform),
    ] {
        let mut base = part(store.project(), "base");
        let MassProperties::Calculated { geometry, .. } = &mut base.mass else {
            panic!()
        };
        let Quantity::Known {
            number, evidence, ..
        } = &mut geometry.volume
        else {
            panic!()
        };
        *number += 1.0;
        evidence.supplied_by = Supplier::Openform;
        let edit = write(&store, ProjectRecord::Part(base));
        store.change(&[edit], &by).unwrap();
        let MassProperties::Calculated { geometry, .. } = part(store.project(), "base").mass else {
            panic!()
        };
        let Quantity::Known { evidence, .. } = geometry.volume else {
            panic!()
        };
        assert_eq!(evidence.supplied_by, signed, "{by:?}");
    }
}

/// The user measured something. An agent cannot make it say that about something
/// else.
#[test]
fn a_confirmed_figure_cannot_be_moved_onto_something_else() {
    use openform_contracts::assembly::{ActuatorMotion, Motion, PinRole};
    type Change = fn(&mut ProjectRecord);
    /// Marks every figure as measured by the user.
    fn confirm(record: &mut serde_json::Value) {
        if let Some(evidence) = record.get_mut("evidence") {
            evidence["supplied_by"] = "user".into();
            evidence["confirmed_by_user"] = "2026-12-24".into();
        }
        match record {
            serde_json::Value::Object(fields) => fields.values_mut().for_each(confirm),
            serde_json::Value::Array(items) => items.iter_mut().for_each(confirm),
            _ => {}
        }
    }
    let joint = RecordRef::Joint(id("shoulder-turn"));
    let friction = RecordRef::Friction(id("al-on-pla"));
    let servo = RecordRef::Part(id("servo"));
    // How many figures are the agent's afterwards.
    let cases: &[(&RecordRef, Change, usize)] = &[
        (
            &friction,
            |r| {
                if let ProjectRecord::Friction(f) = r {
                    f.materials[0] = id("pla-spool");
                }
            },
            1,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r {
                    j.child = id("button")
                }
            },
            3,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r {
                    j.parent = id("lid")
                }
            },
            3,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r
                    && let Motion::Turns { axis, .. } = &mut j.moves
                {
                    *axis = [0.0, 1.0, 0.0]
                }
            },
            2,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r
                    && let Motion::Turns { about_mm, .. } = &mut j.moves
                {
                    about_mm[1] = 1.0
                }
            },
            2,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r {
                    j.driven_by.as_mut().unwrap().ratio = 0.5
                }
            },
            1,
        ),
        // These change nothing that was measured.
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r {
                    j.name = "Arm".into()
                }
            },
            0,
        ),
        (
            &joint,
            |r| {
                if let ProjectRecord::Joint(j) = r {
                    j.driven_by.as_mut().unwrap().offset = 5.0
                }
            },
            0,
        ),
        (
            &servo,
            |r| {
                if let ProjectRecord::Part(p) = r {
                    p.pins[1].role = PinRole::Output
                }
            },
            1,
        ),
        (
            &servo,
            |r| {
                if let ProjectRecord::Part(p) = r {
                    p.pins[1].label = "V+".into()
                }
            },
            0,
        ),
        (
            &servo,
            |r| {
                if let ProjectRecord::Part(p) = r {
                    p.twin_model = None
                }
            },
            0,
        ),
    ];
    let agents = |record: &ProjectRecord| {
        let text = serde_json::to_string(record).unwrap();
        text.matches("\"supplied_by\":\"agent\"").count()
    };
    let confirmed = |target: &RecordRef| {
        let dir = fixture();
        let mut store = open(dir.path());
        let mut mine = serde_json::to_value(&current(&store, target).record).unwrap();
        confirm(&mut mine);
        let edit = write(&store, serde_json::from_value(mine).unwrap());
        store.change(&[edit], &ChangedBy::User).unwrap();
        (dir, store)
    };
    for (n, (target, change, expected)) in cases.iter().enumerate() {
        let (_dir, mut store) = confirmed(target);
        let mut record = current(&store, target).record;
        assert_eq!(agents(&record), 0);
        change(&mut record);
        let edit = write(&store, record);
        store.change(&[edit], &mara()).unwrap();
        assert_eq!(agents(&current(&store, target).record), *expected, "{n}");
    }

    // A servo that slides instead of turning. None of its figures mean the same.
    let (_dir, store) = confirmed(&servo);
    let before = current(&store, &servo).record;
    let mut after = before.clone();
    let ProjectRecord::Part(part) = &mut after else {
        panic!()
    };
    part.actuator.as_mut().unwrap().moves = ActuatorMotion::Slides;
    let signed = rules::sign(&after, Some(&before), &mara()).unwrap();
    let ProjectRecord::Part(part) = signed else {
        panic!()
    };
    let actuator = serde_json::to_string(&part.actuator).unwrap();
    assert!(!actuator.contains("\"supplied_by\":\"user\""));
    // Another pulse for the same position.
    let mut after = serde_json::to_value(&before).unwrap();
    after["value"]["actuator"]["control"]["shortest"]["number"] = 0.0007.into();
    let after: ProjectRecord = serde_json::from_value(after).unwrap();
    let signed =
        serde_json::to_value(rules::sign(&after, Some(&before), &mara()).unwrap()).unwrap();
    let position = &signed["value"]["actuator"]["control"]["position_at_shortest"];
    assert_eq!(position["evidence"]["supplied_by"], "agent");
}

#[test]
fn an_agent_cannot_make_its_own_test_easier() {
    let dir = fixture();
    let mut store = open(dir.path());
    let task = store.project().tasks[1].clone();
    let with = |change: fn(&mut Task)| {
        let mut new = task.clone();
        change(&mut new);
        ProjectRecord::Task(new)
    };
    let mut goal = store.project().requirements[0].clone();
    goal.text = "Lifts 1 g".into();
    let mut easy = task.clone();
    easy.id = id("easy");
    let edits = [
        write(&store, with(|t| t.done_when.clear())),
        write(&store, with(|t| t.detail = "Look at it.".into())),
        write(&store, ProjectRecord::Brief("Anything goes".into())),
        write(&store, with(|t| t.done_when[1].text = "Fine".into())),
        write(&store, with(|t| t.budget = None)),
        write(&store, with(|t| t.requirements.clear())),
        write(&store, with(|t| t.waits_for.clear())),
        write(&store, with(|t| t.state = TaskState::Accepted)),
        write(&store, ProjectRecord::Requirement(goal)),
        write(&store, ProjectRecord::Task(easy)),
        remove(&store, RecordRef::Task(task.id.clone())),
        remove(&store, RecordRef::Requirement(id("r1"))),
    ];
    let before = folder::read_all(dir.path()).unwrap().0;
    for edit in &edits {
        // Beside something harmless, which must not go through either.
        let name = write(&store, ProjectRecord::Name("x".into()));
        let error = store.change(&[name, edit.clone()], &mara()).unwrap_err();
        assert!(matches!(error, ProjectError::NotForAgents(_)), "{edit:?}");
    }
    assert_eq!(folder::read_all(dir.path()).unwrap().0, before);

    // The title is only a label.
    let words = write(&store, with(|t| t.title = "Check the servo at 135°".into()));
    store.change(&[words], &mara()).unwrap();
    // The lead and the user decide what is asked.
    let edit = write(&store, with(|t| t.done_when.truncate(1)));
    store.change_as_lead(&[edit], &id("lead")).unwrap();
    let edit = write(&store, with(|t| t.budget = None));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_eq!(store.project().tasks[1].budget, None);
}

// Results --------------------------------------------------------------------

fn result(store: &ProjectStore, name: &str) -> Artifact {
    let all = &store.project().artifacts;
    all.iter().find(|a| a.id.as_str() == name).unwrap().clone()
}

#[test]
fn versions_of_a_result_are_added_and_never_changed() {
    let dir = fixture();
    let mut store = open(dir.path());
    let old = result(&store, "sketch");
    let first = store.readable_versions(&old)[0].clone();
    let spoil: [&dyn Fn(&mut Artifact); 3] = [
        &|a| a.latest.files.clear(),
        &|a| a.latest = first.clone(),
        &|a| a.latest.made_by = ChangedBy::Openform,
    ];
    for by in [ChangedBy::User, mara()] {
        for spoil in spoil {
            let mut new = old.clone();
            spoil(&mut new);
            let edit = write(&store, ProjectRecord::Artifact(new));
            let error = store.change(&[edit], &by).unwrap_err();
            assert!(error.to_string().contains("earlier version"), "{error}");
        }
    }
    let gone = remove(&store, RecordRef::Artifact(id("parts-list")));
    let error = store
        .change(std::slice::from_ref(&gone), &mara())
        .unwrap_err();
    assert!(matches!(error, ProjectError::NotForAgents(_)));

    // Restoring the first adds a third. It says who really did it.
    let mut new = old.clone();
    let mut third = first.clone();
    third.version = 3;
    third.restored_from = Some(1);
    third.made_by = ChangedBy::User;
    new.latest = third;
    let edit = write(&store, ProjectRecord::Artifact(new));
    store.change(&[edit], &mara()).unwrap();
    let now = result(&store, "sketch");
    assert_eq!(
        store.readable_versions(&now)[..2],
        [first, old.latest.clone()]
    );
    assert_eq!(now.latest.made_by, mara());
    store.change(&[gone], &ChangedBy::User).unwrap();
}

/// The results whose sources are not what they were.
fn out_of_date(store: &ProjectStore) -> Vec<String> {
    let changed = |a: &Artifact| {
        let sources = &a.latest.sources;
        sources.iter().any(|s| match &s.source {
            SourceRef::Record { target, fields } => {
                store.revision_of(target, fields).unwrap().as_ref() != Some(&s.revision)
            }
            SourceRef::Artifact { artifact_id } => {
                let files = &result(store, artifact_id.as_str()).latest.files.clone();
                let line = |f: &StoredFile| format!("{} {}\n", f.sha256, f.path);
                let all: String = files.iter().map(line).collect();
                sha256(all.as_bytes()) != s.revision.0
            }
            SourceRef::File { path } => {
                let bytes = fs::read(locate(store.root(), path.as_str())).unwrap();
                sha256(&bytes) != s.revision.0
            }
        })
    };
    let all = store.project().artifacts.iter();
    all.filter(|a| changed(a))
        .map(|a| a.id.to_string())
        .collect()
}

fn sha256(bytes: &[u8]) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Git on Windows changes line endings, unless the folder says not to.
#[test]
fn git_does_not_change_the_files_of_results() {
    let dir = fixture();
    let mixed = b"one\r\ntwo\nthree\r\n\0four\n";
    let (kept, plain) = ("artifacts/files/mixed", "artifacts/files/unix");
    fs::write(dir.path().join(kept), mixed).unwrap();
    fs::write(dir.path().join(plain), "one\ntwo\n").unwrap();
    let git = |args: &[&str]| {
        let done = process::Command::new("git")
            .args(["-c", "core.autocrlf=true", "-c", "core.safecrlf=false"])
            .args(["-c", "user.name=x", "-c", "user.email=x@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(dir.path())
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
    };
    git(&["init", "-q"]);
    git(&["add", "-A"]);
    git(&["commit", "-qm", "x"]);
    let check_out = |file: &str| {
        fs::remove_file(dir.path().join(file)).unwrap();
        git(&["checkout", "-q", "--", file]);
        fs::read(dir.path().join(file)).unwrap()
    };
    assert_eq!(check_out(kept), mixed);
    assert_eq!(check_out(plain), b"one\ntwo\n");
    // Elsewhere git does change them, so this test can tell.
    assert!(check_out(BRIEF).windows(2).any(|w| w == b"\r\n"));
}

/// Every package tests against the example, so what it says must be true.
#[test]
fn the_examples_results_are_real() {
    let dir = fixture();
    let store = open(dir.path());
    for artifact in &store.project().artifacts {
        for version in store.readable_versions(artifact) {
            for file in &version.files {
                let kept = locate(dir.path(), &format!("artifacts/files/{}", file.sha256));
                let bytes = fs::read(kept).unwrap();
                assert_eq!(sha256(&bytes), file.sha256);
                assert_eq!(bytes.len() as u64, file.bytes);
            }
        }
        for file in &artifact.latest.files {
            let bytes = fs::read(locate(dir.path(), file.path.as_str())).unwrap();
            assert_eq!(sha256(&bytes), file.sha256, "{}", file.path);
        }
        for source in &artifact.latest.sources {
            if let SourceRef::Record { target, fields } = &source.source {
                let now = store.revision_of(target, fields).unwrap().unwrap();
                assert_eq!(source.revision, now, "{target:?}");
            }
        }
    }
    assert_eq!(out_of_date(&store), Vec::<String>::new());
}

#[test]
fn a_result_is_out_of_date_only_when_what_it_used_has_changed() {
    let dir = fixture();
    let mut store = open(dir.path());
    let first = part(store.project(), "servo");
    let mut servo = first.clone();
    let mut save = |servo: &Part| {
        let edit = write(&store, ProjectRecord::Part(servo.clone()));
        store.change(&[edit], &ChangedBy::User).unwrap();
        out_of_date(&store)
    };
    servo.name = "Big servo".into();
    servo.pins[0].label = "Minus".into();
    assert_eq!(save(&servo), Vec::<String>::new());
    servo.count = 4;
    assert_eq!(save(&servo), ["parts-list"]);
    servo.count = first.count;
    assert_eq!(save(&servo), Vec::<String>::new());

    // The weight goes with the material, and not with the name.
    let mass = [RecordField::Mass];
    let lid = RecordRef::Part(id("lid"));
    let before = store.revision_of(&lid, &mass).unwrap();
    let mut cover = part(store.project(), "lid");
    cover.name = "Cover".into();
    let edit = write(&store, ProjectRecord::Part(cover.clone()));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_eq!(store.revision_of(&lid, &mass).unwrap(), before);
    let MassProperties::Calculated { material_id, .. } = &mut cover.mass else {
        panic!()
    };
    *material_id = id("pla");
    let edit = write(&store, ProjectRecord::Part(cover));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_ne!(store.revision_of(&lid, &mass).unwrap(), before);
    // An optional field that appears is a change too.
    let surface = |store: &ProjectStore| store.revision_of(&lid, &[RecordField::Surface]).unwrap();
    let none = surface(&store);
    let mut cover = part(store.project(), "lid");
    cover.surface = Some(id("pla"));
    let edit = write(&store, ProjectRecord::Part(cover));
    store.change(&[edit], &ChangedBy::User).unwrap();
    assert_ne!(surface(&store), none);
    let gone = RecordRef::Part(id("gone"));
    assert_eq!(store.revision_of(&gone, &mass).unwrap(), None);
}

#[test]
fn a_mass_counts_only_while_the_part_is_what_was_weighed() {
    type Change = fn(&mut ProjectStore, bool);
    fn save(store: &mut ProjectStore, record: ProjectRecord) {
        let edit = write(store, record);
        store.change(&[edit], &ChangedBy::User).unwrap();
    }
    fn arm(store: &mut ProjectStore, change: impl Fn(&mut MassProperties)) {
        let mut arm = part(store.project(), "arm");
        change(&mut arm.mass);
        save(store, ProjectRecord::Part(arm));
    }
    fn density(store: &mut ProjectStore, new: f64) {
        let all = &store.project().materials;
        let mut spool = all
            .iter()
            .find(|m| m.id.as_str() == "pla-spool")
            .unwrap()
            .clone();
        let readings = spool.properties.get_mut(&Property::Density).unwrap();
        if let Quantity::Known { number, .. } = &mut readings[0].value {
            *number = new;
        }
        save(store, ProjectRecord::Material(spool));
    }
    let material: Change = |store, away| {
        arm(store, |mass| {
            if let MassProperties::Calculated { material_id, .. } = mass {
                *material_id = id(if away { "al-6061" } else { "pla-spool" });
            }
        });
    };
    let infill: Change = |store, away| {
        arm(store, |mass| {
            if let MassProperties::Calculated {
                process:
                    Process::Printed {
                        settings: Some(settings),
                    },
                ..
            } = mass
            {
                settings.infill = if away { 1.0 } else { 0.15 };
            }
        });
    };
    let volume: Change = |store, away| {
        arm(store, |mass| {
            if let MassProperties::Calculated { geometry, .. } = mass
                && let Quantity::Known { number, .. } = &mut geometry.volume
            {
                *number = if away { 11_520.0 } else { 5_760.0 };
            }
        });
    };
    let spool: Change = |store, away| density(store, if away { 1.3e-6 } else { 1.25e-6 });

    let dir = fixture();
    let mut store = open(dir.path());
    let kg = |store: &ProjectStore| {
        let arm = part(store.project(), "arm");
        mass::of_part(store.project(), &arm).map(|m| m.kg)
    };
    assert_eq!(kg(&store), Ok(0.0046));
    for change in [material, infill, volume, spool] {
        change(&mut store, true);
        let why = kg(&store).unwrap_err();
        assert!(why.contains("before the part changed"), "{why}");
        change(&mut store, false);
        assert_eq!(kg(&store), Ok(0.0046));
    }

    // A better source for an old mass does not make it a new one.
    infill(&mut store, true);
    let source = |store: &mut ProjectStore, new: &str| {
        arm(store, |mass| {
            if let MassProperties::Calculated { masses, .. } = mass {
                let evidence = masses[0].mass.evidence_mut().unwrap();
                evidence.source = Some(new.into());
                evidence.confirmed_by_user = Some(evidence.date);
            }
        });
    };
    source(&mut store, "The slicer, version 2.7");
    assert!(kg(&store).is_err());
    infill(&mut store, false);
    assert_eq!(kg(&store), Ok(0.0046));

    // Now the user puts it on the scales. The core says what it was made for.
    arm(&mut store, |mass| {
        if let MassProperties::Calculated { masses, .. } = mass {
            let mut weighed = masses[0].clone();
            weighed.made_for = Revision("anything".into());
            if let Quantity::Known {
                number, evidence, ..
            } = &mut weighed.mass
            {
                *number = 0.005;
                evidence.supplied_by = Supplier::User;
                evidence.obtained = Obtained::Measured;
            }
            masses.push(weighed);
        }
    });
    assert_eq!(kg(&store), Ok(0.005));
    // Another figure for the density does not change what the scales said.
    spool(&mut store, true);
    assert_eq!(kg(&store), Ok(0.005));
    for change in [material, infill, volume] {
        change(&mut store, true);
        assert!(kg(&store).is_err());
        change(&mut store, false);
        assert_eq!(kg(&store), Ok(0.005));
    }

    // It is weighed again on the same day, and the scales say the same.
    volume(&mut store, true);
    assert!(kg(&store).is_err());
    arm(&mut store, |mass| {
        if let MassProperties::Calculated { masses, .. } = mass {
            masses.last_mut().unwrap().made_for = Revision(String::new());
        }
    });
    assert_eq!(kg(&store), Ok(0.005));
    volume(&mut store, false);
    assert!(kg(&store).is_err());
    arm(&mut store, |mass| {
        if let MassProperties::Calculated { masses, .. } = mass {
            masses.last_mut().unwrap().made_for = Revision(String::new());
        }
    });

    // A solid part can still be worked out from its volume.
    let mut base = part(store.project(), "base");
    if let MassProperties::Calculated { masses, .. } = &mut base.mass {
        *masses = match part(store.project(), "arm").mass {
            MassProperties::Calculated { masses, .. } => masses[1..].to_vec(),
            MassProperties::Supplied { .. } => panic!(),
        };
    }
    save(&mut store, ProjectRecord::Part(base.clone()));
    let of_base = |store: &ProjectStore| {
        let base = part(store.project(), "base");
        mass::of_part(store.project(), &base).unwrap().kg
    };
    assert_eq!(of_base(&store), 0.005);
    base = part(store.project(), "base");
    if let MassProperties::Calculated { geometry, .. } = &mut base.mass
        && let Quantity::Known { number, .. } = &mut geometry.volume
    {
        *number = 20_000.0;
    }
    save(&mut store, ProjectRecord::Part(base));
    assert!((of_base(&store) - 0.054).abs() < 1e-12);
}

// Versions -------------------------------------------------------------------

#[test]
fn an_older_project_is_upgraded_and_kept() {
    let dir = old_fixture();
    let before = folder::read_all(dir.path()).unwrap().0;
    let (store, notices) = ProjectStore::open(dir.path()).unwrap();
    let after = folder::read_all(dir.path()).unwrap().0;
    // Everything that was there still is, and says the same.
    fn kept(old: &Json, new: &Json) -> bool {
        match (old, new) {
            (Json::Object(old), Json::Object(new)) => old.iter().all(|(name, value)| {
                name == "schema_version" || new.get(name).is_some_and(|new| kept(value, new))
            }),
            _ => old == new,
        }
    }
    assert_eq!(before.len(), after.len());
    for (path, old) in &before {
        if path == BRIEF {
            assert_eq!(*old, after[path]);
            continue;
        }
        let [old, new] = [old, &after[path]].map(|b| folder::parse::<Json>(b).unwrap());
        assert!(kept(&old, &new), "{path}: {old}\n{new}");
    }
    let servo = part(store.project(), "servo");
    assert!(servo.pins.is_empty() && servo.actuator.is_none());
    assert_eq!(store.project().manifest.up, [0.0, 0.0, 1.0]);
    let [
        Notice::Upgraded {
            from: 1,
            to: 4,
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
    // Once is enough.
    assert_eq!(*open(dir.path()).project(), folder::tests::old_sample());
}

#[test]
fn an_older_project_can_be_read_without_changing_it() {
    let dir = old_fixture();
    let before = folder::read_all(dir.path()).unwrap().0;
    let _elsewhere = match take_lock(dir.path()).unwrap() {
        Lock::Ours(lock) => lock,
        Lock::Theirs(why) => panic!("{why:?}"),
    };
    let (store, _) = ProjectStore::open(dir.path()).unwrap();
    assert_eq!(*store.project(), folder::tests::old_sample());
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
        "\"schema_version\": 4",
        "\"schema_version\": 9, \"theme\": \"dark\"",
    );
    change("parts/servo.json", "\"count\": 3", "\"count\": \"three\"");
    change("tasks/t1.json", "\"title\"", "\"mood\": 5, \"title\"");
    let before = folder::read_all(dir.path()).unwrap().0;

    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    let why = ReadOnlyReason::NewerVersion { found: 9, known: 4 };
    assert_eq!(store.view(vec![]).access, Access::ReadOnly { why });
    let left_out: Vec<&str> = notices
        .iter()
        .map(|n| match n {
            Notice::LeftOut { file, .. } => file.as_str(),
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(left_out, [MANIFEST, "parts/servo.json", "tasks/t1.json"]);
    assert_eq!(store.project().parts.len(), 7);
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
    let (new, old) = (folder::tests::sample(), folder::tests::old_sample());
    for (dir, expected) in [(fixture(), new), (old_fixture(), old)] {
        for path in [MANIFEST, "parts/lid.json"] {
            let path = dir.path().join(path);
            let text = fs::read_to_string(&path).unwrap();
            fs::write(path, format!("\u{FEFF}{text}")).unwrap();
        }
        let (mut store, _) = ProjectStore::open(dir.path()).unwrap();
        assert_eq!(*store.project(), expected);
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
        // It is left out, and something still needs it.
        (
            "parts/lid.json",
            "\"id\": \"lid\"",
            "\"id\": \"cap\"",
            "lid",
        ),
        ("tasks/t2.json", "\"t1\"", "\"t9\"", "t9"),
        ("tasks/t1.json", "\"accepted\"", "\"finished\"", "finished"),
        (
            MANIFEST,
            "\"schema_version\": 4",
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
    let (new, old) = (folder::tests::sample(), folder::tests::old_sample());
    for (start, number, expected) in [(fixture as fn() -> TempDir, 3, new), (old_fixture, 1, old)] {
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
            let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
            let Access::ReadOnly {
                why: ReadOnlyReason::UnknownField { file, field: found },
            } = store.view(vec![]).access
            else {
                panic!("version {number} was opened to write");
            };
            assert_eq!(file, "parts/lid.json");
            assert!(found.contains(field), "{found}");
            assert!(matches!(&notices[..], [Notice::LeftOut { why, .. }] if why.contains(field)));
            assert_eq!(*store.project(), expected);

            let edit = write(&store, ProjectRecord::Brief("x".into()));
            let error = store.change(&[edit], &ChangedBy::User).unwrap_err();
            assert!(error.to_string().contains(field), "{error}");
            assert_eq!(folder::read_all(dir.path()).unwrap().0, before);
            assert!(!dir.path().join(PRIVATE).exists());
            // The user takes it out, and works on.
            if number == 3 {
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

    // Removing the original does not turn the copy into a mistake.
    let dir = fixture();
    let copy = "tasks/t2-PC.json".to_owned();
    fs::copy(dir.path().join("tasks/t2.json"), dir.path().join(&copy)).unwrap();
    let mut store = ProjectStore::open(dir.path()).unwrap().0;
    let gone = remove(&store, RecordRef::Task(id("t2")));
    store.change(&[gone], &ChangedBy::User).unwrap();
    assert!(!dir.path().join("tasks/t2.json").exists());
    let name = write(&store, ProjectRecord::Name("Still saves".into()));
    store.change(&[name], &ChangedBy::User).unwrap();
    drop(store);
    let (store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert_eq!(store.project().manifest.name, "Still saves");
    assert!(named(&notices).contains(&copy));
}

#[test]
fn a_file_of_the_users_own_in_a_record_folder_is_left_alone() {
    for start in [fixture, old_fixture] {
        let dir = start();
        let own = dir.path().join("simulations/run1.json");
        fs::create_dir_all(own.parent().unwrap()).unwrap();
        for text in [
            "{\"speed\": 3}",
            "[1, 2]",
            "{\"id\": 7}",
            "{\"id\": \"run1\", \"name\": \"Fast\", \"speed\": 3}",
        ] {
            fs::write(&own, text).unwrap();
            let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
            assert!(notices.iter().any(
                |n| matches!(n, Notice::LeftOut { file, why } if file == "simulations/run1.json" && why.contains("your own"))
            ));
            let name = write(&store, ProjectRecord::Name(text.into()));
            store.change(&[name], &ChangedBy::User).unwrap();
            assert_eq!(fs::read_to_string(&own).unwrap(), text);
        }
    }
}

#[test]
fn a_damaged_old_part_is_named() {
    for bad in ["\"x\"", "[]", "7", "null"] {
        let dir = old_fixture();
        let lid = dir.path().join("parts/lid.json");
        let mut part: serde_json::Value = serde_json::from_slice(&fs::read(&lid).unwrap()).unwrap();
        part["mass"]["geometry"] = serde_json::from_str(bad).unwrap();
        fs::write(&lid, part.to_string()).unwrap();
        let error = ProjectStore::open(dir.path()).err().unwrap();
        assert!(error.to_string().starts_with("parts/lid.json"), "{error}");
    }
}

/// Another program can hold a file for as long as it likes.
#[test]
fn reads_go_on_while_a_save_cannot_be_put_in_place() {
    let (mut held, mut step) = (0, 1);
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
        if !matches!(result, Err(ProjectError::NotInPlace { .. })) {
            continue;
        }
        held += 1;
        fault::watch(Some((1, Then::Fail)));
        let read = store.read(&[RecordRef::Brief]).unwrap();
        assert_eq!(
            read.records[0].record,
            ProjectRecord::Brief("# Changed\n".into())
        );
        // A write still waits, and says so.
        let edit = write(&store, ProjectRecord::Name("Next".into()));
        assert!(matches!(
            store.change(std::slice::from_ref(&edit), &ChangedBy::User),
            Err(ProjectError::NotInPlace { .. })
        ));
        fault::watch(None);
        store.change(&[edit], &ChangedBy::User).unwrap();
        assert_eq!(store.project().brief, "# Changed\n");
    }
    assert!(held > 5);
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
            let error = ProjectStore::open(dir.path()).err().unwrap();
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
    let mut lid = part(store.project(), "lid");
    lid.id = id("Lid");
    let mut piece = store.project().instances.clone();
    piece.retain(|i| i.id.as_str() == "lid");
    piece[0].part_id = id("Lid");
    let edits = [
        write(&store, ProjectRecord::Instance(piece.remove(0))),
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
pub enum Job {
    Save,
    Upgrade,
    Create,
    Recover,
    /// Opening it after files changed while an agent was at work.
    Judge,
    /// A save of the user's own at such a time.
    WatchedSave,
    /// The same two for `buying.json`.
    JudgeList,
    WatchedList,
}

fn run(job: Job, root: &Path) -> Result<(), ProjectError> {
    match job {
        Job::Save => {
            let mut store = ProjectStore::open(root)?.0;
            let edits = big_change(&store);
            store.change(&edits, &ChangedBy::User).map(|_| ())
        }
        Job::Create => ProjectStore::create(root, "New", jiff::Timestamp::UNIX_EPOCH).map(|_| ()),
        Job::Upgrade | Job::Recover => ProjectStore::open(root).map(|_| ()),
        Job::Judge => outside_tests::opened(root).map(|_| ()),
        Job::WatchedSave => {
            let mut store = outside_tests::opened(root)?;
            let edits = big_change(&store);
            store.change(&edits, &ChangedBy::User).map(|_| ())
        }
        Job::JudgeList => outside_tests::opened(root)?.last_look(),
        Job::WatchedList => buying_tests::save_mine(&mut outside_tests::opened(root)?),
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
    let all = [Job::Save, Job::Upgrade, Job::Create, Job::Recover];
    let job = (all.into_iter())
        .chain([
            Job::Judge,
            Job::WatchedSave,
            Job::JudgeList,
            Job::WatchedList,
        ])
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
pub fn crash(job: Job, step: usize, root: &Path) -> bool {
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
pub fn at_every_step(act: impl Fn(usize) -> bool + Sync) -> usize {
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
    let before = (job != Job::Create).then(|| look(dir.path()));
    run(job, dir.path()).unwrap();
    (before, look(dir.path()))
}

fn start(job: Job) -> TempDir {
    match job {
        Job::Save => fixture(),
        Job::Upgrade => old_fixture(),
        Job::Judge => outside_tests::changed_meanwhile(),
        Job::WatchedSave => outside_tests::watched(),
        Job::JudgeList | Job::WatchedList => buying_tests::watched(),
        Job::Create => {
            let dir = TempDir::new().unwrap();
            fs::create_dir(dir.path().join("parts")).unwrap();
            fs::write(dir.path().join("parts/notes.txt"), "mine").unwrap();
            dir
        }
        Job::Recover => {
            // The moment the save counts, with nothing in place yet.
            static STEP: OnceLock<usize> = OnceLock::new();
            let step = STEP.get_or_init(|| {
                let counts = |n: &usize| {
                    let dir = start(Job::Save);
                    assert!(crash(Job::Save, *n, dir.path()));
                    dir.path().join(".openform/journal/plan.json").exists()
                };
                (1..200).find(counts).unwrap()
            });
            let dir = start(Job::Save);
            crash(Job::Save, *step, dir.path());
            assert!(dir.path().join(".openform/journal/plan.json").exists());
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
    let seen = plain(look(root));
    let new = seen == plain(after.clone());
    assert!(
        new || Some(&seen) == before,
        "{job:?} {step}: neither the old project nor the new one"
    );

    let (mut store, notices) = ProjectStore::open(root).unwrap();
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
        assert_eq!(
            part(store.project(), "lid").count == 2,
            saved,
            "step {step}"
        );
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
    assert_eq!((seen.flushes, seen.names), (3, vec![]));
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
        let after = look(dir.path());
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

// Reading results ------------------------------------------------------------

/// Puts a result straight into the folder, with its contents kept.
fn put_result(root: &Path, name: &str, kind: &str, about: Option<&str>, files: &[(&str, &[u8])]) {
    let files: Vec<Json> = files
        .iter()
        .map(|(path, bytes)| {
            let digest = Sha256::digest(bytes);
            let sha256: String = digest.iter().map(|b| format!("{b:02x}")).collect();
            fs::write(root.join("artifacts/files").join(&sha256), bytes).unwrap();
            serde_json::json!({ "path": path, "bytes": bytes.len(), "sha256": sha256 })
        })
        .collect();
    let mut artifact = serde_json::json!({
        "id": name, "name": name, "kind": kind,
        "latest": {
            "version": 1, "made_at": "2026-12-27T00:00:00Z", "made_by": { "who": "user" },
            "sources": [], "files": files,
        },
    });
    if let Some(part) = about {
        artifact["about"] = serde_json::to_value(RecordRef::Part(id(part))).unwrap();
    }
    let to = root.join(format!("artifacts/{name}.json"));
    fs::write(to, folder::json(&artifact).unwrap()).unwrap();
}

fn version_of(name: &str, version: u32) -> ArtifactRef {
    ArtifactRef {
        artifact_id: id(name),
        version,
    }
}

const BOX: &str =
    r#"{"solids":[{"solid":"box","half_mm":[60,6,8],"at_mm":[60,0,0],"turn":[0,0,0,1]}]}"#;

#[test]
fn a_firmware_is_read_as_it_was_built() {
    let dir = fixture();
    let mut store = open(dir.path());
    let hex = fs::read(dir.path().join("firmware/arm.hex")).unwrap();
    let path = id("firmware/arm.hex");
    let newest = result(&store, "firmware");
    let at = version_of("firmware", newest.latest.version);
    // What is in the readable place does not matter: this version is asked for.
    fs::write(dir.path().join("firmware/arm.hex"), "by hand").unwrap();
    assert_eq!(store.read_result(&at, &path).unwrap(), hex);

    for (at, path, says) in [
        (version_of("nothing", 1), "firmware/arm.hex", "no result"),
        (
            version_of("firmware", 99),
            "firmware/arm.hex",
            "no version 99",
        ),
        (at, "firmware/arm.ino", "no file"),
    ] {
        let error = store.read_result(&at, &id(path)).unwrap_err();
        assert!(error.to_string().contains(says), "{error}");
        assert!(matches!(error, ProjectError::Missing(_)), "{error}");
    }
}

#[test]
fn a_kept_file_that_was_changed_is_never_handed_out() {
    let dir = fixture();
    put_result(
        dir.path(),
        "doc",
        "document",
        None,
        &[("out/x.txt", b"one")],
    );
    let mut store = open(dir.path());
    let sha256 = result(&store, "doc").latest.files[0].sha256.clone();
    let kept = dir.path().join("artifacts/files").join(sha256);
    let mut read = || store.read_result(&version_of("doc", 1), &id("out/x.txt"));
    assert_eq!(read().unwrap(), b"one");
    for wrong in ["two", "longer", ""] {
        fs::write(&kept, wrong).unwrap();
        assert!(
            matches!(read(), Err(ProjectError::Damaged { .. })),
            "{wrong}"
        );
    }
    fs::remove_file(&kept).unwrap();
    assert!(matches!(read(), Err(ProjectError::Damaged { .. })));
    #[cfg(unix)]
    {
        fs::write(dir.path().join("secret"), "one").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret"), &kept).unwrap();
        read().unwrap_err();
    }
}

#[test]
fn one_bad_shape_does_not_hide_the_others() {
    let dir = fixture();
    let root = dir.path();
    let shape = |name: &str, part: &str, files: &[(&str, &[u8])]| {
        put_result(root, name, "shape", Some(part), files);
    };
    let good = BOX.as_bytes();
    shape(
        "arm-s",
        "arm",
        &[("s/arm.step", b"exact"), ("s/arm.solids.json", good)],
    );
    shape(
        "base-s",
        "base",
        &[("s/base.solids.json", br#"{"solids":[]}"#)],
    );
    shape("lid-s", "lid", &[("s/lid.step", b"exact")]);
    // Beside it is the user's own file, which was made into it.
    shape(
        "arm-own",
        "arm",
        &[("c/arm.step", b"exact"), ("c/source.json", b"{}")],
    );
    let none = br#"{"solids":[],"why_none":"Two bodies overlap."}"#;
    shape(
        "resistor-s",
        "resistor",
        &[("s/resistor.solids.json", none)],
    );
    shape("light-1", "light", &[("s/one.solids.json", good)]);
    shape("light-2", "light", &[("s/two.solids.json", good)]);
    shape("servo-s", "servo", &[("s/servo.solids.json", b"{ half")]);
    // A picture of a part is not its shape.
    put_result(
        root,
        "pic",
        "image",
        Some("board"),
        &[("p.solids.json", good)],
    );

    let read = open(root).read_shapes().unwrap();
    let mut seen: Vec<(&str, &str)> = vec![];
    for one in &read {
        let says = match &one.shape {
            ShapeRead::Done {
                result: at, solids, ..
            } => {
                assert_eq!((at, solids.len()), (&version_of("arm-s", 1), 1));
                "done"
            }
            ShapeRead::Failed { why } => why,
        };
        seen.push((one.part_id.as_str(), says));
    }
    seen.sort_unstable();
    let expected = [
        ("arm", "done"),
        ("base", "no solids"),
        ("lid", "Nothing has been made from \"lid-s\""),
        ("light", "Both \"light-1\" and \"light-2\""),
        ("resistor", "Two bodies overlap."),
        ("servo", "s/servo.solids.json"),
    ];
    assert_eq!(seen.len(), expected.len(), "{seen:?}");
    for ((part, says), (expected_part, words)) in seen.iter().zip(expected) {
        assert_eq!(*part, expected_part);
        assert!(says.contains(words), "{part}: {says}");
        assert_eq!(
            says.contains("could not be read"),
            ["base", "servo"].contains(part)
        );
    }
}

/// The screen may ask again at any time, and an agent may have written meanwhile.
#[test]
fn a_shape_is_read_as_the_folder_is_now() {
    let dir = fixture();
    let root = dir.path();
    let mut store = open(root);
    assert_eq!(store.read_shapes().unwrap(), []);
    let files: [(&str, &[u8]); 2] = [("s/arm.solids.json", BOX.as_bytes()), ("s/arm.json", b"{}")];
    put_result(root, "arm-s", "shape", Some("arm"), &files);
    let read = store.read_result(&version_of("arm-s", 1), &id("s/arm.json"));
    assert_eq!(read.unwrap(), b"{}");

    // A second version, beside the first.
    let long = BOX.replace("60,6,8", "70,6,8");
    let long = long.replacen('{', r#"{"past_mm":0.5,"mesh_mm":0.02,"#, 1);
    let record = root.join("artifacts/arm-s.json");
    let first = fs::read(&record).unwrap();
    let files: [(&str, &[u8]); 2] = [("s/arm.solids.json", long.as_bytes()), files[1]];
    put_result(root, "arm-s", "shape", Some("arm"), &files);
    let [first, mut both] =
        [first, fs::read(&record).unwrap()].map(|b| folder::parse::<Artifact>(&b).unwrap());
    both.latest.version = 2;
    both.latest.follows = Some(rules::revision_of_version(&first.latest).unwrap());
    fs::create_dir_all(root.join("artifacts/older/arm-s")).unwrap();
    let older = folder::json(&first.latest).unwrap();
    fs::write(root.join("artifacts/older/arm-s/1.json"), older).unwrap();
    fs::write(&record, folder::json(&both).unwrap()).unwrap();
    let read = store.read_shapes().unwrap();
    let [
        PartShape {
            shape:
                ShapeRead::Done {
                    result,
                    solids,
                    off,
                    ..
                },
            ..
        },
    ] = &read[..]
    else {
        panic!("{read:?}");
    };
    assert_eq!(*result, version_of("arm-s", 2));
    assert_eq!((off.past_mm, off.mesh_mm), (Some(0.5), Some(0.02)));
    assert!(matches!(
        solids[0],
        Solid::Box {
            half_mm: [70.0, ..],
            ..
        }
    ));

    // Two of them in one version would be a guess.
    let good = BOX.as_bytes();
    let files = [("s/a.solids.json", good), ("s/b.solids.json", good)];
    put_result(root, "lid-s", "shape", Some("lid"), &files);
    let read = store.read_shapes().unwrap();
    let lid = read.iter().find(|s| s.part_id == id("lid")).unwrap();
    assert!(matches!(&lid.shape, ShapeRead::Failed { why } if why.contains("one file")));
}

/// The project of the fixture, for tests of what is worked out from one.
pub fn fixture_project() -> Project {
    let dir = fixture();
    open(dir.path()).project().clone()
}

fn a_list(units: u32) -> openform_contracts::buying::BuyingList {
    openform_contracts::buying::BuyingList {
        selling: None,
        format: 1,
        currency: "GBP".into(),
        country: None,
        units,
        items: vec![],
    }
}

#[test]
fn a_buying_list_is_saved_read_and_never_written_over_blind() {
    let dir = fixture();
    let mut store = open(dir.path());
    let today = jiff::civil::date(2026, 12, 27);
    assert_eq!(store.read_buying(today).unwrap().list, None);
    let saved = store.save_buying(&a_list(2), None, today).unwrap();
    assert_eq!(saved.list, Some(a_list(2)));
    assert_eq!(store.read_buying(today).unwrap(), saved);
    // Made before the list was there.
    assert!(matches!(
        store.save_buying(&a_list(3), None, today),
        Err(ProjectError::Conflict(_))
    ));
    store
        .save_buying(&a_list(3), saved.revision.as_ref(), today)
        .unwrap();
    // What another program wrote wrongly is said, and left as it is.
    let file = dir.path().join("buying.json");
    std::fs::write(&file, b"{").unwrap();
    assert!(store.read_buying(today).is_err());
    assert!(store.save_buying(&a_list(1), None, today).is_err());
    assert_eq!(std::fs::read(&file).unwrap(), b"{");
}

#[cfg(unix)]
#[test]
fn a_buying_list_that_is_a_link_is_not_followed() {
    let dir = fixture();
    let mut store = open(dir.path());
    let elsewhere = dir.path().join("elsewhere.txt");
    std::fs::write(&elsewhere, b"private").unwrap();
    std::os::unix::fs::symlink(&elsewhere, dir.path().join("buying.json")).unwrap();
    assert!(matches!(
        store.read_buying(jiff::civil::date(2026, 12, 27)),
        Err(ProjectError::Link(_))
    ));
}

#[test]
fn a_buying_list_with_more_than_is_known_is_not_read() {
    let dir = fixture();
    let mut store = open(dir.path());
    let today = jiff::civil::date(2026, 12, 27);
    let file = dir.path().join("buying.json");
    let with = |supply: &str| {
        format!(
            r#"{{"format":1,"currency":"GBP","units":1,"items":[
            {{"id":"a","name":"A","each":1,"supply":{supply},"offers":[]}}]}}"#
        )
    };
    for supply in [
        r#"{"by":"have","later":true}"#,
        r#"{"by":"printed","per_kg":{"millionths":1,"currency":"GBP","later":1}}"#,
    ] {
        std::fs::write(&file, with(supply)).unwrap();
        assert!(store.read_buying(today).is_err(), "{supply}");
    }
    std::fs::write(&file, with(r#"{"by":"printed","per_kg":null}"#)).unwrap();
    store.read_buying(today).unwrap();
}

#[test]
fn the_sum_follows_a_part_that_another_program_changed() {
    let dir = fixture();
    let mut store = open(dir.path());
    let today = jiff::civil::date(2026, 12, 27);
    store.read_buying(today).unwrap();
    let file = dir.path().join("parts/lid.json");
    let lid = std::fs::read_to_string(&file).unwrap();
    std::fs::write(&file, lid.replace("\"count\": 1", "\"count\": 7")).unwrap();
    let found = store.read_buying(today).unwrap().tally;
    assert!(found.lines.iter().any(|l| l.name == "Lid" && l.needed == 7));
}

/// Whoever compares only what is there would never hear of it.
#[test]
fn what_others_changed_is_known_also_when_openform_changed_it_after() {
    let dir = TempDir::new().unwrap();
    let (mut store, _) = ProjectStore::create(dir.path(), "Arm", jiff::Timestamp::now()).unwrap();
    assert_eq!(store.covered(), []);
    let brief = dir.path().join("brief.md");
    fs::write(&brief, "By another program").unwrap();
    let read = store.read(&[RecordRef::Brief]).unwrap();
    let theirs = read.records[0].revision.clone();
    // Whoever compares now finds it.
    assert_eq!(store.covered(), []);
    let edit = |text: &str, based_on| Edit::Write {
        record: Box::new(ProjectRecord::Brief(text.into())),
        based_on: Some(based_on),
    };
    let ours = edit("By openform", theirs.clone());
    let done = store.change(&[ours], &ChangedBy::Openform).unwrap();
    assert_eq!(done.outside, []);
    let covered = store.covered();
    assert_eq!(covered.len(), 1);
    assert_eq!(covered[0].revision, Some(theirs.clone()));

    // A change that is refused has read the folder too.
    fs::write(&brief, "Once more by another program").unwrap();
    let late = store.change(&[edit("Too late", theirs)], &ChangedBy::Openform);
    let Err(ProjectError::Conflict(conflicts)) = late else {
        panic!("{late:?}");
    };
    let now = conflicts[0].now.as_ref().unwrap().revision.clone();
    let done = store
        .change(&[edit("Now", now)], &ChangedBy::Openform)
        .unwrap();
    assert_eq!((done.outside.len(), store.covered().len()), (0, 2));

    store.covered_is_told();
    assert_eq!(store.covered(), []);
    // The answer to a change names what it found itself.
    fs::write(&brief, "A third time").unwrap();
    let done = store.change(&[], &ChangedBy::Openform).unwrap();
    assert_eq!(done.outside.len(), 1);
    assert_eq!(store.covered(), []);
}

#[test]
fn a_folder_with_work_in_it_is_continued_and_never_written_over() {
    let dir = TempDir::new().unwrap();
    fs::write(dir.path().join("main.ino"), "void setup() {}").unwrap();
    let (store, _) = ProjectStore::create(dir.path(), "Mine", jiff::Timestamp::now()).unwrap();
    assert!(store.project().manifest.theirs);
    let main = fs::read_to_string(dir.path().join("main.ino")).unwrap();
    assert_eq!(main, "void setup() {}");

    let empty = TempDir::new().unwrap();
    let (store, _) = ProjectStore::create(empty.path(), "New", jiff::Timestamp::now()).unwrap();
    assert!(!store.project().manifest.theirs);

    for (name, theirs) in [(".env", true), (".DS_Store", false)] {
        let hidden = TempDir::new().unwrap();
        fs::write(hidden.path().join(name), "x").unwrap();
        let (store, _) = ProjectStore::create(hidden.path(), "H", jiff::Timestamp::now()).unwrap();
        assert_eq!(store.project().manifest.theirs, theirs, "{name}");
    }

    let taken = TempDir::new().unwrap();
    fs::write(taken.path().join("brief.md"), "my notes").unwrap();
    assert!(ProjectStore::create(taken.path(), "No", jiff::Timestamp::now()).is_err());
    let notes = fs::read_to_string(taken.path().join("brief.md")).unwrap();
    assert_eq!(notes, "my notes");
}
