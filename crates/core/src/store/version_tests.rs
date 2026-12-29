//! Tests of the older versions of results, which are in files of their own.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use openform_contracts::artifact::{Artifact, ArtifactKind, Tool};
use openform_contracts::kinds::NotTaken;
use tempfile::TempDir;

use super::outside_tests::{aside, begun, one};
use super::result_tests::{USER, at, current, kept, make, path, text, versions};
use super::tests::{copy_of, fixture, id, open, write};
use super::*;
use crate::files::fault::{self, Then};
use crate::folder::Files;
use crate::folder::tests::copy;

const KIND: ArtifactKind = ArtifactKind::Document;

/// A result "doc" with versions that say "1", "2" and so on.
fn saved(store: &mut ProjectStore, count: u32) {
    for n in 1..=count {
        make(store, "doc", KIND, &[], &[("out/x", &n.to_string())]).unwrap();
    }
}

fn older(root: &Path, version: u32) -> PathBuf {
    root.join(older::path(&id("doc"), version))
}

fn numbers(store: &mut ProjectStore, before: Option<u32>, most: u32) -> Vec<u32> {
    let all = store.read_versions(&id("doc"), before, most).unwrap();
    all.iter().map(|v| v.version).collect()
}

/// Puts a next version straight into the folder, as another program would.
fn put_next(root: &Path, change: impl FnOnce(&mut ArtifactVersion)) {
    let record = root.join("artifacts/doc.json");
    let mut doc: Artifact = folder::parse(&fs::read(&record).unwrap()).unwrap();
    let place = older(root, doc.latest.version);
    fs::create_dir_all(place.parent().unwrap()).unwrap();
    fs::write(place, folder::json(&doc.latest).unwrap()).unwrap();
    doc.latest.follows = Some(rules::revision_of_version(&doc.latest).unwrap());
    doc.latest.version += 1;
    change(&mut doc.latest);
    fs::write(record, folder::json(&doc).unwrap()).unwrap();
}

#[test]
fn the_record_holds_the_newest_and_the_others_have_files() {
    let dir = fixture();
    let mut store = open(dir.path());
    saved(&mut store, 5);
    let record = fs::read_to_string(dir.path().join("artifacts/doc.json")).unwrap();
    assert_eq!(record.matches("\"made_at\"").count(), 1);
    let names = folder::names(dir.path(), "artifacts/older/doc").unwrap();
    assert_eq!(names, ["1.json", "2.json", "3.json", "4.json"]);

    for again in [false, true] {
        if again {
            drop(store);
            store = open(dir.path());
        }
        assert_eq!(numbers(&mut store, None, 100), [5, 4, 3, 2, 1]);
        assert_eq!(numbers(&mut store, None, 2), [5, 4]);
        assert_eq!(numbers(&mut store, Some(4), 2), [3, 2]);
        assert_eq!(numbers(&mut store, Some(1), 2), [0; 0]);
        assert_eq!(numbers(&mut store, Some(0), 2), [0; 0]);
        assert_eq!(numbers(&mut store, Some(99), 1), [5]);
        for n in 1..=5 {
            let read = store.read_result(&at("doc", n), &path("out/x")).unwrap();
            assert_eq!(read, n.to_string().as_bytes());
        }
    }
    for none in [0, 6] {
        let error = store.version(&at("doc", none)).unwrap_err();
        assert!(matches!(error, ProjectError::Missing(_)), "{error}");
    }
}

/// Not even a project with a very long history is read whole for one question.
#[test]
fn at_most_a_hundred_come_at_once() {
    let dir = fixture();
    let mut store = open(dir.path());
    saved(&mut store, 1);
    drop(store);
    for _ in 1..150 {
        put_next(dir.path(), |_| {});
    }
    let mut store = open(dir.path());
    let all = numbers(&mut store, None, u32::MAX);
    assert_eq!((all.len(), all[0], all[99]), (100, 150, 51));
}

#[test]
fn one_that_was_changed_or_is_gone_is_named_and_the_rest_goes_on() {
    type Spoil = fn(&Path);
    let spoils: [(Spoil, &str); 4] = [
        (|p| fs::remove_file(p).unwrap(), "is missing"),
        (
            |p| {
                let text = fs::read_to_string(p).unwrap();
                fs::write(p, text.replacen("\"bytes\": 1", "\"bytes\": 2", 1)).unwrap();
            },
            "is not one that openform saved",
        ),
        (|p| fs::write(p, "x").unwrap(), "expected value"),
        // Another one in its place.
        (
            |p| assert!(fs::copy(p.with_file_name("1.json"), p).is_ok()),
            "is not one that openform saved",
        ),
    ];
    for (spoil, says) in spoils {
        let dir = fixture();
        let mut store = open(dir.path());
        saved(&mut store, 4);
        drop(store);
        spoil(&older(dir.path(), 2));
        let mut store = open(dir.path());
        for wrong in [
            store.read_versions(&id("doc"), None, 100).err(),
            store.restore_result(&at("doc", 2), &USER, now()).err(),
            // Nobody can vouch for what is behind it.
            store.restore_result(&at("doc", 1), &USER, now()).err(),
            store.read_result(&at("doc", 2), &path("out/x")).err(),
            // It would take the contents for spare.
            store.clean_up_results().err(),
        ] {
            let error = wrong.unwrap().to_string();
            assert!(
                error.contains("artifacts/older/doc/2.json") && error.contains(says),
                "{error}"
            );
        }
        make(&mut store, "doc", KIND, &[], &[("out/x", "5")]).unwrap();
        assert_eq!(text(dir.path(), "out/x"), "5");
        store.links_of_result(&at("doc", 5)).unwrap();
        store.out_of_date().unwrap();
        assert_eq!(kept(dir.path()), kept(fixture().path()) + 5);
    }
}

fn now() -> jiff::Timestamp {
    jiff::Timestamp::now()
}

/// As git on Windows or an editor that tidies a file would.
#[test]
fn one_with_another_layout_is_the_same() {
    let dir = fixture();
    let mut store = open(dir.path());
    saved(&mut store, 3);
    let one = older(dir.path(), 1);
    let whole: serde_json::Value = serde_json::from_slice(&fs::read(&one).unwrap()).unwrap();
    fs::write(&one, whole.to_string()).unwrap();
    let two = older(dir.path(), 2);
    let lines = fs::read_to_string(&two).unwrap().replace('\n', "\r\n");
    fs::write(&two, format!("\u{FEFF}{lines}")).unwrap();
    drop(store);
    let mut store = open(dir.path());
    assert_eq!(numbers(&mut store, None, 9), [3, 2, 1]);
}

/// `git checkout` can bring another line of versions while the project is open.
#[test]
fn another_history_takes_the_place_of_what_was_remembered() {
    let (one, other) = (fixture(), TempDir::new().unwrap());
    let mut store = open(one.path());
    saved(&mut store, 2);
    drop(store);
    copy(one.path(), &other.path().join("p"));
    let mut there = open(&other.path().join("p"));
    for text in ["c", "d"] {
        make(&mut there, "doc", KIND, &[], &[("out/x", text)]).unwrap();
    }
    drop(there);
    let mut store = open(one.path());
    for text in ["3", "4"] {
        make(&mut store, "doc", KIND, &[], &[("out/x", text)]).unwrap();
    }
    let read = |store: &mut ProjectStore, n| {
        let bytes = store.read_result(&at("doc", n), &path("out/x")).unwrap();
        String::from_utf8(bytes).unwrap()
    };
    // This one remembers all of its own.
    assert_eq!(
        [1, 2, 3, 4].map(|n| read(&mut store, n)),
        ["1", "2", "3", "4"]
    );
    for file in ["older/doc/3.json", "doc.json"] {
        let from = other.path().join("p/artifacts").join(file);
        fs::copy(from, one.path().join("artifacts").join(file)).unwrap();
    }
    copy(
        &other.path().join("p/artifacts/files"),
        &one.path().join("artifacts/files"),
    );
    let all = [1, 2, 3, 4].map(|n| read(&mut store, n));
    assert_eq!(all, ["1", "2", "c", "d"]);
}

/// Stops at every step. Whoever looks then sees the old state or the new one, with
/// every version there is, also from a window that may only read.
#[test]
fn a_save_that_is_cut_short_never_loses_a_version() {
    let ready = fixture();
    saved(&mut open(ready.path()), 2);
    let mut seen = [false; 2];
    let mut was_late = false;
    for n in 1.. {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("p");
        copy(ready.path(), &root);
        let mut store = open(&root);
        fault::watch(Some((n, Then::Fail)));
        let done = make(&mut store, "doc", KIND, &[], &[("out/x", "3")]);
        let count = fault::seen().count;
        was_late |= matches!(done, Err(ProjectError::NotInPlace { .. }));
        // The first window is still open, so this one only reads.
        let (mut reader, _) = ProjectStore::open(&root).unwrap();
        let all = numbers(&mut reader, None, 9);
        assert!(all == [3, 2, 1] || all == [2, 1], "step {n}: {all:?}");
        drop((store, reader));
        let (mut store, _) = ProjectStore::open(&root).unwrap();
        let after = numbers(&mut store, None, 9);
        assert_eq!(after, all, "step {n}");
        seen[after.len() - 2] = true;
        if done.is_ok() && count < n {
            break;
        }
    }
    assert_eq!((seen, was_late), ([true; 2], true));
}

/// The folder of the versions leads out of the project, so nothing is put there.
#[cfg(unix)]
#[test]
fn a_link_in_the_place_of_the_folder_is_refused() {
    let (dir, elsewhere) = (fixture(), TempDir::new().unwrap());
    let mut store = open(dir.path());
    saved(&mut store, 1);
    let folder = older(dir.path(), 1).parent().unwrap().to_owned();
    fs::create_dir_all(folder.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), &folder).unwrap();
    make(&mut store, "doc", KIND, &[], &[("out/x", "2")]).unwrap_err();
    assert_eq!(fs::read_dir(elsewhere.path()).unwrap().count(), 0);
}

#[test]
fn a_file_in_the_place_of_a_version_is_kept_aside() {
    let dir = fixture();
    let mut store = open(dir.path());
    saved(&mut store, 1);
    fs::create_dir_all(older(dir.path(), 1).parent().unwrap()).unwrap();
    fs::write(older(dir.path(), 1), "mine").unwrap();
    let done = make(&mut store, "doc", KIND, &[], &[("out/x", "2")]).unwrap();
    let [Notice::KeptAside { kept_at, .. }] = &done.changed.notices[..] else {
        panic!("{:?}", done.changed.notices);
    };
    assert_eq!(text(dir.path(), kept_at), "mine");
    assert_eq!(numbers(&mut store, None, 9), [2, 1]);
}

/// Removing a result leaves what it held until the user cleans up, so it can be put
/// back whole.
#[test]
fn a_result_that_was_removed_can_come_back_until_it_is_cleaned_up() {
    let dir = fixture();
    let mut store = open(dir.path());
    let before = kept(dir.path());
    saved(&mut store, 3);
    let doc = current(&store, "doc");
    let target = RecordRef::Artifact(doc.id.clone());
    let remove = |store: &mut ProjectStore| {
        let based_on = store.records[&target].revision.clone();
        let target = target.clone();
        let edit = Edit::Remove { target, based_on };
        store.change(&[edit], &USER).unwrap();
    };
    remove(&mut store);
    let back = write(&store, ProjectRecord::Artifact(doc.clone()));
    store.change(&[back], &USER).unwrap();
    assert_eq!(numbers(&mut store, None, 9), [3, 2, 1]);
    assert_eq!(versions(&store, "doc").len(), 3);

    // While it is there, nothing of it is cleaned up. What is not openform's never is.
    let notes = older(dir.path(), 1).with_file_name("notes.txt");
    fs::write(&notes, "mine").unwrap();
    store.clean_up_results().unwrap();
    assert_eq!(numbers(&mut store, None, 9), [3, 2, 1]);
    remove(&mut store);
    assert!(store.clean_up_results().unwrap() > 0);
    assert_eq!(kept(dir.path()), before);
    let left = fs::read_dir(notes.parent().unwrap()).unwrap();
    let left: Vec<_> = left.map(|e| e.unwrap().path()).collect();
    assert_eq!(left, [notes]);
    let back = write(&store, ProjectRecord::Artifact(doc));
    let error = store.change(&[back], &USER).unwrap_err();
    assert!(error.to_string().contains("is missing"), "{error}");
    assert!(dir.path().join("artifacts/older/sketch/1.json").exists());
}

/// One that is made anew has nothing to do with the versions of the one before it.
#[test]
fn a_new_result_does_not_trip_over_an_old_one() {
    let dir = fixture();
    let mut store = open(dir.path());
    saved(&mut store, 3);
    let target = RecordRef::Artifact(id("doc"));
    let based_on = store.records[&target].revision.clone();
    let edit = Edit::Remove { target, based_on };
    store.change(&[edit], &USER).unwrap();
    for text in ["a", "b", "c"] {
        let done = make(&mut store, "doc", KIND, &[], &[("out/x", text)]).unwrap();
        let told = format!("{:?}", done.changed.notices);
        assert!(!told.contains("older"), "{text}: {told}");
    }
    assert_eq!(numbers(&mut store, None, 9), [3, 2, 1]);
}

// While an agent works -------------------------------------------------------

/// Like [`begun`], with a result that has two versions.
fn begun_with_doc() -> (TempDir, ProjectStore) {
    let (dir, mut store) = begun();
    saved(&mut store, 2);
    assert_eq!(aside(&store), []);
    (dir, store)
}

#[test]
fn versions_that_an_agent_adds_are_signed_all_of_them() {
    for count in [1, 3] {
        let (dir, mut store) = begun_with_doc();
        let known = versions(&store, "doc");
        for n in 0..count {
            put_next(dir.path(), |v| {
                v.made_by = ChangedBy::User;
                v.files[0].path = path(&format!("out/{n}"));
            });
        }
        store.read(&[]).unwrap();
        assert_eq!(aside(&store), []);
        drop(store);
        // Also when they are read from the files, and those still fit together.
        let mut store = open(dir.path());
        let mut all = store.read_versions(&id("doc"), None, 9).unwrap();
        all.reverse();
        assert_eq!(all.len(), 2 + count);
        assert_eq!(all[..2], known);
        assert!(all[2..].iter().all(|v| v.made_by == ChangedBy::Outside));
    }
}

/// The same while the signed ones take the place of the agent's, for a window that may
/// only read.
#[test]
fn signing_that_is_cut_short_is_read_as_a_whole() {
    let mut signed = [false; 2];
    for n in 1.. {
        let (dir, mut store) = begun_with_doc();
        put_next(dir.path(), |v| v.made_by = ChangedBy::User);
        put_next(dir.path(), |v| v.made_by = ChangedBy::User);
        fault::watch(Some((n, Then::Fail)));
        let done = store.read(&[]);
        let count = fault::seen().count;
        let (mut reader, _) = ProjectStore::open(dir.path()).unwrap();
        let all = reader.read_versions(&id("doc"), None, 9).unwrap();
        let by = |v: &ArtifactVersion| v.made_by == ChangedBy::Outside;
        // Both or none of them.
        assert_eq!((all.len(), by(&all[0])), (4, by(&all[1])), "step {n}");
        signed[usize::from(by(&all[0]))] = true;
        if done.is_ok() && count < n {
            break;
        }
    }
    assert_eq!(signed, [true; 2]);
}

#[test]
fn a_history_that_does_not_lead_back_is_set_aside() {
    let ours = || {
        Some(Tool {
            name: "openform CAD".into(),
            version: "1".into(),
        })
    };
    type Act<'a> = &'a dyn Fn(&Path);
    let acts: [Act; 6] = [
        // Another second version.
        &|root| {
            let record = root.join("artifacts/doc.json");
            let text = fs::read_to_string(&record).unwrap();
            fs::write(&record, text.replacen("\"test\"", "\"cc\"", 1)).unwrap();
            put_next(root, |_| {});
            put_next(root, |_| {});
        },
        // One of them is gone.
        &|root| {
            put_next(root, |_| {});
            put_next(root, |_| {});
            fs::remove_file(older(root, 3)).unwrap();
        },
        // The newest is an earlier one again.
        &|root| {
            let record = root.join("artifacts/doc.json");
            let mut doc: Artifact = folder::parse(&fs::read(&record).unwrap()).unwrap();
            doc.latest = folder::parse(&fs::read(older(root, 1)).unwrap()).unwrap();
            fs::write(record, folder::json(&doc).unwrap()).unwrap();
        },
        // One in the middle is signed as openform's own.
        &|root| {
            put_next(root, |v| v.tool = ours());
            put_next(root, |v| v.tool = None);
        },
        &|root| put_next(root, |v| v.version = 7),
        // One in the middle is a copy of itself. Whoever looks for the first would never end.
        &|root| {
            put_next(root, |v| v.restored_from = Some(3));
            put_next(root, |v| v.restored_from = None);
        },
    ];
    for (n, act) in acts.into_iter().enumerate() {
        let (dir, mut store) = begun_with_doc();
        let before = store.project().clone();
        act(dir.path());
        store.read(&[]).unwrap();
        assert_eq!(*store.project(), before, "{n}");
        assert_eq!(one(&store).why, NotTaken::Result, "{n}");
        if n == 3 {
            let target = RecordRef::Artifact(id("doc"));
            let based_on = Some(store.records[&target].revision.clone());
            let taken = store.take_set_aside(&one(&store).id, based_on, &USER);
            let why = taken.unwrap_err().to_string();
            assert!(why.contains("openform did not"), "{why}");
        }
        // Work goes on.
        make(&mut store, "doc", KIND, &[], &[("out/x", "next")]).unwrap();
        assert_eq!(numbers(&mut store, None, 9), [3, 2, 1], "{n}");
    }
}

// The upgrade ----------------------------------------------------------------

#[test]
fn an_upgrade_gives_each_older_version_its_file() {
    let dir = copy_of("v2");
    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert!(matches!(
        &notices[..],
        [Notice::Upgraded { from: 2, to: 4, .. }]
    ));
    assert_eq!(*store.project(), folder::tests::sample());
    let sketch = store.read_versions(&id("sketch"), None, 9).unwrap();
    assert_eq!(sketch.len(), 2);
    drop(store);
    let one = "artifacts/older/sketch/1.json";
    assert_eq!(
        text(dir.path(), one),
        text(&folder::tests::fixture("v4"), one)
    );
    // Once is enough.
    open(dir.path());
}

/// Another window has it, so nothing in the folder may change.
#[test]
fn an_old_project_shows_its_older_versions_before_it_is_upgraded() {
    let dir = copy_of("v2");
    let _elsewhere = match take_lock(dir.path()).unwrap() {
        Lock::Ours(lock) => lock,
        Lock::Theirs(why) => panic!("{why:?}"),
    };
    let (mut store, _) = ProjectStore::open(dir.path()).unwrap();
    let all = store.read_versions(&id("sketch"), None, 9).unwrap();
    assert_eq!(all.len(), 2);
    assert!(!dir.path().join("artifacts/older").exists());
}

#[test]
fn an_upgrade_that_is_cut_short_goes_on() {
    let ready = copy_of("v2");
    let expected = open_whatever(&fixture());
    for n in 1.. {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("p");
        copy(ready.path(), &root);
        fault::watch(Some((n, Then::Fail)));
        let _ = ProjectStore::open(&root);
        let count = fault::seen().count;
        let (mut store, _) = ProjectStore::open(&root).unwrap();
        let sketch = store.read_versions(&id("sketch"), None, 9).unwrap();
        assert_eq!(sketch, expected, "step {n}");
        if count < n {
            break;
        }
    }
}

fn open_whatever(dir: &TempDir) -> Vec<ArtifactVersion> {
    let mut store = open(dir.path());
    store.read_versions(&id("sketch"), None, 9).unwrap()
}

/// An upgrade writes the files anew, so what it does not know would be lost.
#[test]
fn an_upgrade_loses_nothing_without_a_word() {
    let spoils = [
        // In the version that gets a file of its own, and in the record.
        ("\"sources\": []", "\"sources\": [], \"mood\": 5", "mood"),
        ("\"kind\"", "\"mood\": 5, \"kind\"", "mood"),
        (
            "\"sources\": []",
            "\"sources\": [], \"sources\": []",
            "twice",
        ),
        ("\"name\"", "\"name\": \"x\", \"name\"", "twice"),
        ("\"version\": 1", "\"version\": 4", "numbered"),
    ];
    for (from, to, says) in spoils {
        let dir = copy_of("v2");
        let sketch = dir.path().join("artifacts/sketch.json");
        let old = fs::read_to_string(&sketch).unwrap();
        assert!(old.contains(from), "{from}");
        fs::write(&sketch, old.replacen(from, to, 1)).unwrap();
        let before: Files = folder::read_all(dir.path()).unwrap().0;
        let found = match ProjectStore::open(dir.path()) {
            Err(why) => why.to_string(),
            Ok((store, notices)) => {
                assert_ne!(*store.access(), Access::ReadWrite, "{to}");
                format!("{:?} {notices:?}", store.access())
            }
        };
        assert!(
            found.contains(says) && found.contains("artifacts/sketch.json"),
            "{found}"
        );
        assert_eq!(folder::read_all(dir.path()).unwrap().0, before, "{to}");
    }
}

// How long it takes ----------------------------------------------------------

/// What a project costs at each command must not grow with its history.
#[test]
fn a_long_history_costs_nothing_until_somebody_asks() {
    let mut read = Vec::new();
    for count in [1, 5_000] {
        let dir = fixture();
        let mut store = open(dir.path());
        saved(&mut store, 1);
        let mut doc = current(&store, "doc");
        drop(store);
        let source = |n: u32| openform_contracts::artifact::SourceAt {
            source: openform_contracts::artifact::SourceRef::File {
                path: path(&format!("src/a-file-with-a-usual-name-{n}.ts")),
            },
            revision: Revision("5f".repeat(32)),
        };
        doc.latest.sources = (0..50).map(source).collect();
        let folder = older(dir.path(), 1);
        fs::create_dir_all(folder.parent().unwrap()).unwrap();
        while doc.latest.version < count {
            let bytes = folder::json(&doc.latest).unwrap();
            fs::write(older(dir.path(), doc.latest.version), bytes).unwrap();
            doc.latest.follows = Some(rules::revision_of_version(&doc.latest).unwrap());
            doc.latest.version += 1;
        }
        let record = dir.path().join("artifacts/doc.json");
        fs::write(record, folder::json(&doc).unwrap()).unwrap();

        let begun = Instant::now();
        let mut store = open(dir.path());
        let opened = begun.elapsed();
        let begun = Instant::now();
        for _ in 0..10 {
            store.read(&[]).unwrap();
        }
        let one_read = begun.elapsed() / 10;
        // One alone says little on a computer that others use too.
        let mut saves = [Duration::ZERO; 11];
        for (n, save) in saves.iter_mut().enumerate() {
            let begun = Instant::now();
            make(&mut store, "doc", KIND, &[], &[("out/x", &format!("{n}"))]).unwrap();
            *save = begun.elapsed();
        }
        saves.sort();
        let [quickest, .., slowest] = saves;
        let save = saves[5];
        let begun = Instant::now();
        store.version(&at("doc", 1)).unwrap();
        let first = begun.elapsed();
        println!(
            "{count} versions: open {opened:?}, one read {one_read:?}, a save {quickest:?} to {slowest:?}, most often {save:?}, the first version {first:?}"
        );
        read.push(one_read);
    }
    // It would be hundreds of times as long if they were read each time.
    assert!(
        read[1] < read[0] * 20 + Duration::from_millis(5),
        "{read:?}"
    );
}
