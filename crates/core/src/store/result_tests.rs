//! Tests of saving results, and of telling which are out of date.

use std::fs;
use std::path::Path;

use openform_contracts::artifact::{
    Artifact, ArtifactKind, ArtifactRef, ArtifactVersion, Cause, Content, Links, NewFile,
    NewResult, ShapeRead, SourceAt, SourceRef, Tool,
};
use openform_contracts::command::SavedResult;
use openform_contracts::id::{AgentId, ArtifactId, MaterialId, PartId};
use openform_contracts::kinds::ChangedBy;
use openform_contracts::material::{Geometry, Location, MassProperties, Property, VolumeInertia};
use openform_contracts::path::ProjectPath;
use openform_contracts::project::{Notice, Part};
use openform_contracts::record::{ProjectRecord, RecordField, RecordRef};
use openform_contracts::value::{Evidence, Obtained, Quantity, Supplier, Unit};

use super::tests::{fixture, id, open, part, write};
use super::*;
use crate::files::fault::{self, Then};
use crate::folder::tests::copy;

pub const USER: ChangedBy = ChangedBy::User;

pub fn path(text: &str) -> ProjectPath {
    text.parse().unwrap()
}

pub fn at(name: &str, version: u32) -> ArtifactRef {
    ArtifactRef {
        artifact_id: id(name),
        version,
    }
}

fn from(name: &str) -> SourceRef {
    SourceRef::Artifact {
        artifact_id: id(name),
    }
}

fn file(name: &str) -> SourceRef {
    SourceRef::File { path: path(name) }
}

fn field(part: &str, field: RecordField) -> SourceRef {
    SourceRef::Record {
        target: RecordRef::Part(id::<PartId>(part)),
        fields: vec![field],
    }
}

/// Makes a result from what its sources are now.
pub fn make(
    store: &mut ProjectStore,
    name: &str,
    kind: ArtifactKind,
    sources: &[SourceRef],
    files: &[(&str, &str)],
) -> Result<SavedResult, ProjectError> {
    let sources = store.look_up_sources(sources)?;
    save(store, name, kind, sources, files)
}

fn save(
    store: &mut ProjectStore,
    name: &str,
    kind: ArtifactKind,
    sources: Vec<SourceAt>,
    files: &[(&str, &str)],
) -> Result<SavedResult, ProjectError> {
    let new = NewResult {
        id: id(name),
        name: name.into(),
        kind,
        about: None,
        tool: Some(Tool {
            name: "test".into(),
            version: "1".into(),
        }),
        sources,
        files: files
            .iter()
            .map(|(name, text)| NewFile {
                path: path(name),
                content: Content::Text((*text).into()),
            })
            .collect(),
    };
    store.save_result(new, &USER, jiff::Timestamp::now())
}

pub fn current(store: &ProjectStore, name: &str) -> Artifact {
    let all = &store.project().artifacts;
    all.iter().find(|a| a.id.as_str() == name).unwrap().clone()
}

/// From old to new.
pub fn versions(store: &ProjectStore, name: &str) -> Vec<ArtifactVersion> {
    store.readable_versions(&current(store, name))
}

fn old(store: &mut ProjectStore) -> Vec<String> {
    let all = store.out_of_date().unwrap();
    all.iter().map(|o| o.artifact_id.to_string()).collect()
}

fn why(store: &mut ProjectStore, name: &str) -> Vec<Cause> {
    let all = store.out_of_date().unwrap();
    let found = all.into_iter().find(|o| o.artifact_id.as_str() == name);
    found.map(|o| o.because).unwrap_or_default()
}

fn change_part(store: &mut ProjectStore, name: &str, change: impl FnOnce(&mut Part)) {
    let mut new = part(store.project(), name);
    change(&mut new);
    let edit = write(store, ProjectRecord::Part(new));
    store.change(&[edit], &USER).unwrap();
}

pub fn text(root: &Path, name: &str) -> String {
    fs::read_to_string(locate(root, name)).unwrap()
}

/// How many contents are kept.
pub fn kept(root: &Path) -> usize {
    let names = folder::names(root, "artifacts/files").unwrap();
    names.iter().filter(|n| n.len() == 64).count()
}

// Out of date ----------------------------------------------------------------

/// The case in the brief: weight, then motion, cost and packaging.
#[test]
fn a_changed_material_marks_all_that_follows_and_nothing_else() {
    let dir = fixture();
    let mut store = open(dir.path());
    let al: MaterialId = id("al-6061");
    let material = SourceRef::Record {
        target: RecordRef::Material(al.clone()),
        fields: vec![],
    };
    use ArtifactKind as K;
    let mut add = |name: &str, kind, sources: &[SourceRef]| {
        let file = format!("reports/{name}.json");
        make(&mut store, name, kind, sources, &[(&file, name)]).unwrap();
    };
    add("weight", K::Mass, std::slice::from_ref(&material));
    add("motion", K::Motion, &[from("weight")]);
    add(
        "cost",
        K::Cost,
        &[from("weight"), field("servo", RecordField::Count)],
    );
    add("box", K::Packaging, &[from("motion"), from("cost")]);
    add("unrelated", K::Image, &[field("servo", RecordField::Count)]);
    // A file that a result made stands for that result.
    add("print", K::Document, &[file("reports/weight.json")]);
    let before = old(&mut store);
    assert_eq!(before, Vec::<String>::new());

    let first = store.records[&RecordRef::Material(al.clone())]
        .record
        .clone();
    let ProjectRecord::Material(mut changed) = first.clone() else {
        panic!("{first:?}");
    };
    changed.name = "Another alloy".into();
    let edit = write(&store, ProjectRecord::Material(changed));
    store.change(&[edit], &USER).unwrap();
    let now = old(&mut store);
    for name in ["weight", "motion", "cost", "box", "print"] {
        assert!(now.iter().any(|n| n == name), "{name} is missing: {now:?}");
    }
    assert!(!now.iter().any(|n| n == "unrelated"), "{now:?}");
    assert_eq!(
        why(&mut store, "weight"),
        [Cause::Changed {
            source: material.clone()
        }]
    );
    let behind = |name: &str| Cause::Behind {
        artifact_id: id(name),
        first: material.clone(),
    };
    assert_eq!(why(&mut store, "box"), [behind("motion"), behind("cost")]);
    assert_eq!(why(&mut store, "print"), [behind("weight")]);

    // Changing it back clears every mark.
    let edit = write(&store, first);
    store.change(&[edit], &USER).unwrap();
    assert_eq!(old(&mut store), Vec::<String>::new());
}

/// With what the weight rules and the twin really give for the example project. The
/// run was saved from `packages/twin`, and does not use the weight yet.
#[test]
fn a_real_weight_and_a_real_run_follow_what_they_used() {
    let dir = fixture();
    let mut store = open(dir.path());
    let project = store.project().clone();
    let record = |target, fields: &[RecordField]| SourceRef::Record {
        target,
        fields: fields.to_vec(),
    };
    let mut weighed = vec![];
    for part in &project.parts {
        let used = [RecordField::Mass, RecordField::Count];
        weighed.push(record(RecordRef::Part(part.id.clone()), &used));
    }
    for material in &project.materials {
        let target = RecordRef::Material(material.id.clone());
        weighed.push(record(target, &[RecordField::Properties]));
    }
    let mut ran = vec![from("firmware")];
    let run = &project.simulations[0];
    ran.push(record(RecordRef::Simulation(run.id.clone()), &[]));
    for joint in &project.joints {
        ran.push(record(RecordRef::Joint(joint.id.clone()), &[]));
    }
    use ArtifactKind as K;
    let weight = |store: &mut ProjectStore| {
        let report = serde_json::to_string(&store.weigh().unwrap()).unwrap();
        let files = [("reports/weight.json", &*report)];
        make(store, "weight", K::Mass, &weighed, &files).unwrap();
        report
    };
    let first = weight(&mut store);
    let motion = include_str!("../../../../tests/fixtures/results/motion.json");
    let files = [("reports/motion.json", motion)];
    make(&mut store, "motion", K::Motion, &ran, &files).unwrap();
    assert_eq!(old(&mut store), Vec::<String>::new());

    let mut spool = project.materials.iter();
    let mut spool = spool.find(|m| m.id == id("pla-spool")).unwrap().clone();
    spool.properties.remove(&Property::Density).unwrap();
    let edit = write(&store, ProjectRecord::Material(spool));
    store.change(&[edit], &USER).unwrap();
    assert_eq!(old(&mut store), ["weight"]);
    assert_ne!(weight(&mut store), first);
    assert_eq!(old(&mut store), Vec::<String>::new());

    let mut joints = project.joints.iter();
    let mut joint = joints
        .find(|j| j.id == id("shoulder-turn"))
        .unwrap()
        .clone();
    joint.driven_by = None;
    let edit = write(&store, ProjectRecord::Joint(joint));
    store.change(&[edit], &USER).unwrap();
    // The reach on record was worked out from the same joint.
    assert_eq!(old(&mut store), ["motion", "reach"]);
    let read = store.read_result(&at("motion", 1), &path("reports/motion.json"));
    assert_eq!(read.unwrap(), motion.as_bytes());
}

#[test]
fn making_it_again_clears_what_follows_only_when_it_comes_out_the_same() {
    let dir = fixture();
    let mut store = open(dir.path());
    let count = field("servo", RecordField::Count);
    use ArtifactKind as K;
    let one = std::slice::from_ref(&count);
    make(&mut store, "list", K::Other, one, &[("out/list", "a")]).unwrap();
    make(
        &mut store,
        "cost",
        K::Cost,
        &[from("list")],
        &[("out/cost", "b")],
    )
    .unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    // The parts list of the example counts servos too.
    assert_eq!(old(&mut store), ["cost", "list", "parts-list"]);

    let saved = make(&mut store, "list", K::Other, one, &[("out/list", "a")]).unwrap();
    assert_eq!(saved.result, at("list", 2));
    assert_eq!(old(&mut store), ["parts-list"]);
    make(&mut store, "list", K::Other, one, &[("out/list", "c")]).unwrap();
    assert_eq!(
        why(&mut store, "cost"),
        [Cause::Changed {
            source: from("list")
        }]
    );
}

#[test]
fn a_source_that_changes_during_the_work_counts() {
    let dir = fixture();
    let mut store = open(dir.path());
    let count = field("servo", RecordField::Count);
    let sources = store.look_up_sources(std::slice::from_ref(&count)).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    save(
        &mut store,
        "slow",
        ArtifactKind::Cost,
        sources,
        &[("out/slow", "a")],
    )
    .unwrap();
    assert_eq!(why(&mut store, "slow"), [Cause::Changed { source: count }]);
}

#[test]
fn files_are_sources_too() {
    let dir = fixture();
    let mut store = open(dir.path());
    let notes = dir.path().join("notes.txt");
    fs::write(&notes, "one").unwrap();
    let source = file("notes.txt");
    let sources = std::slice::from_ref(&source);
    make(
        &mut store,
        "summary",
        ArtifactKind::Document,
        sources,
        &[("out/s", "s")],
    )
    .unwrap();
    assert_eq!(why(&mut store, "summary"), []);
    // The same length, and right after it was last looked at.
    fs::write(&notes, "two").unwrap();
    let changed = [Cause::Changed {
        source: source.clone(),
    }];
    assert_eq!(why(&mut store, "summary"), changed);
    fs::write(&notes, "one").unwrap();
    assert_eq!(why(&mut store, "summary"), []);
    // An old date lets it be remembered, and a new one makes it look again.
    let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(1000);
    let date = |when| {
        let file = fs::File::options().write(true).open(&notes).unwrap();
        file.set_modified(when).unwrap();
    };
    // Two changes in one moment can carry the same date, so a new file is not
    // remembered yet.
    let now = std::time::SystemTime::now();
    date(now);
    assert_eq!(why(&mut store, "summary"), []);
    fs::write(&notes, "two").unwrap();
    date(now);
    assert_eq!(why(&mut store, "summary"), changed);
    fs::write(&notes, "one").unwrap();
    date(long_ago);
    assert_eq!(why(&mut store, "summary"), []);
    fs::write(&notes, "two").unwrap();
    assert_eq!(why(&mut store, "summary"), changed);
    date(long_ago + std::time::Duration::from_secs(1));
    assert_eq!(why(&mut store, "summary"), changed);
    // Some programs set the old date again. Windows does not show that.
    if cfg!(unix) {
        fs::write(&notes, "one").unwrap();
        date(long_ago);
        assert_eq!(why(&mut store, "summary"), []);
        fs::write(&notes, "two").unwrap();
        date(long_ago);
        assert_eq!(why(&mut store, "summary"), changed);
    }

    fs::remove_file(&notes).unwrap();
    assert_eq!(
        why(&mut store, "summary"),
        [Cause::Gone {
            source: source.clone()
        }]
    );
    fs::create_dir(&notes).unwrap();
    assert!(matches!(
        &why(&mut store, "summary")[..],
        [Cause::Unreadable { .. }]
    ));
    fs::remove_dir(&notes).unwrap();
    // One that never was there cannot be used.
    let error = store.look_up_sources(sources).unwrap_err();
    assert!(error.to_string().contains("no file notes.txt"), "{error}");
}

/// A link would let a result depend on, and show, anything on the computer.
#[cfg(unix)]
#[test]
fn links_are_not_followed() {
    let dir = fixture();
    let mut store = open(dir.path());
    let outside = tempfile::TempDir::new().unwrap();
    fs::write(outside.path().join("secret"), "x").unwrap();
    std::os::unix::fs::symlink(outside.path(), dir.path().join("way")).unwrap();
    let error = store.look_up_sources(&[file("way/secret")]).unwrap_err();
    assert!(matches!(error, ProjectError::Link(_)), "{error}");
    let write = make(
        &mut store,
        "x",
        ArtifactKind::Other,
        &[],
        &[("way/new", "x")],
    );
    assert!(matches!(write.unwrap_err(), ProjectError::Link(_)));
    assert!(!outside.path().join("new").exists());

    // Nor when the link takes the place of a folder that was looked at before.
    let long_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(1000);
    let folder = dir.path().join("mine");
    fs::create_dir(&folder).unwrap();
    for place in [&folder, outside.path()] {
        fs::write(place.join("note"), "x").unwrap();
        let file = fs::File::options().write(true).open(place.join("note"));
        file.unwrap().set_modified(long_ago).unwrap();
    }
    let source = [file("mine/note")];
    store.look_up_sources(&source).unwrap();
    fs::remove_dir_all(&folder).unwrap();
    std::os::unix::fs::symlink(outside.path(), &folder).unwrap();
    let error = store.look_up_sources(&source).unwrap_err();
    assert!(matches!(error, ProjectError::Link(_)), "{error}");
}

/// The user edits a sketch by hand, and openform takes it in as a new version.
#[test]
fn a_result_may_be_made_from_its_own_file() {
    let dir = fixture();
    let mut store = open(dir.path());
    let own = "firmware/arm.ino";
    let files = [(own, &*text(dir.path(), own))];
    make(
        &mut store,
        "sketch",
        ArtifactKind::Sketch,
        &[file(own)],
        &files,
    )
    .unwrap();
    fs::write(locate(dir.path(), own), "// by hand").unwrap();
    assert_eq!(
        why(&mut store, "sketch"),
        [Cause::Changed { source: file(own) }]
    );
    let files = [(own, "// by hand")];
    make(
        &mut store,
        "sketch",
        ArtifactKind::Sketch,
        &[file(own)],
        &files,
    )
    .unwrap();
    assert_eq!(why(&mut store, "sketch"), []);
    assert_eq!(
        why(&mut store, "firmware"),
        [Cause::Changed {
            source: from("sketch")
        }]
    );
}

#[test]
fn a_ring_is_refused_and_named() {
    let dir = fixture();
    let mut store = open(dir.path());
    use ArtifactKind as K;
    make(&mut store, "one", K::Other, &[], &[("out/1", "1")]).unwrap();
    make(
        &mut store,
        "two",
        K::Other,
        &[from("one")],
        &[("out/2", "2")],
    )
    .unwrap();
    // Also when it is closed by a file that one of them made.
    for last in [from("two"), file("out/2")] {
        let kept_before = kept(dir.path());
        let error = make(&mut store, "one", K::Other, &[last], &[("out/1", "new")]).unwrap_err();
        let error = error.to_string();
        assert!(
            error.contains("one → two") || error.contains("two → one"),
            "{error}"
        );
        assert_eq!(versions(&store, "one").len(), 1);
        assert_eq!(text(dir.path(), "out/1"), "1");
        assert!(kept(dir.path()) <= kept_before + 1);
    }
}

#[test]
fn five_thousand_results_update_in_under_a_second() {
    let dir = fixture();
    let mut store = open(dir.path());
    let count = field("servo", RecordField::Count);
    make(
        &mut store,
        "r0",
        ArtifactKind::Other,
        &[count],
        &[("out/r0", "x")],
    )
    .unwrap();
    let base = current(&store, "r0");
    let from_r = |n: usize| SourceAt {
        source: from(&format!("r{n}")),
        revision: Revision(results::sha256(
            format!("{} out/r{n}\n", base.latest.files[0].sha256).as_bytes(),
        )),
    };
    drop(store);
    // Written straight to the folder, because saving each one waits for the disk.
    for n in 1..5000 {
        let mut new = base.clone();
        new.id = id(&format!("r{n}"));
        new.latest.files[0].path = path(&format!("out/r{n}"));
        // A long line, and many that lean on one.
        new.latest.sources = vec![from_r(if n % 2 == 0 { n - 2 } else { 0 })];
        let to = dir.path().join(format!("artifacts/r{n}.json"));
        fs::write(to, folder::json(&new).unwrap()).unwrap();
        // Or opening the project would make each copy, and wait for the disk.
        fs::write(dir.path().join(format!("out/r{n}")), "x").unwrap();
    }
    let mut store = open(dir.path());
    assert_eq!(old(&mut store).len(), 0);
    let begun = std::time::Instant::now();
    change_part(&mut store, "servo", |p| p.count += 1);
    let changed = begun.elapsed();
    let all = store.out_of_date().unwrap();
    let took = begun.elapsed();
    println!("the change {changed:?}, with the marks {took:?}");
    let ours = all
        .iter()
        .filter(|o| o.artifact_id.as_str().starts_with('r'));
    assert_eq!(ours.count(), 5000);
    // The second in the brief is for the app itself. This may be a debug build, on
    // a machine that does other things as well.
    let limit = if cfg!(debug_assertions) { 20 } else { 1 };
    assert!(took.as_secs() < limit, "{took:?}");
}

// Saving ---------------------------------------------------------------------

#[test]
fn every_version_is_kept_and_the_current_one_is_readable() {
    let dir = fixture();
    let mut store = open(dir.path());
    let make = |store: &mut ProjectStore, files: &[(&str, &str)]| {
        make(store, "report", ArtifactKind::Document, &[], files).unwrap()
    };
    fs::remove_file(dir.path().join("artifacts/files/.gitattributes")).unwrap();
    let saved = make(&mut store, &[("out/a.txt", "one"), ("out/b.txt", "same")]);
    assert_eq!(saved.result, at("report", 1));
    assert_eq!(versions(&store, "report")[0].made_by, USER);
    let contents = kept(dir.path());
    let saved = make(&mut store, &[("out/a.txt", "two"), ("out/b.txt", "same")]);
    assert_eq!(saved.result, at("report", 2));
    assert_eq!(kept(dir.path()), contents + 1, "each content is kept once");
    // Nothing is new, so nothing is saved.
    let again = make(&mut store, &[("out/a.txt", "two"), ("out/b.txt", "same")]);
    assert_eq!(again.result, at("report", 2));
    assert_eq!(text(dir.path(), "out/a.txt"), "two");
    let mut read = |v, name| {
        let bytes = store.read_result(&at("report", v), &path(name));
        bytes.map(|b| String::from_utf8(b).unwrap())
    };
    assert_eq!(read(1, "out/a.txt").unwrap(), "one");
    assert_eq!(read(2, "out/a.txt").unwrap(), "two");
    assert!(
        read(3, "out/a.txt")
            .unwrap_err()
            .to_string()
            .contains("no version 3")
    );
    assert!(
        read(2, "out/c.txt")
            .unwrap_err()
            .to_string()
            .contains("no file")
    );

    // A file that a version no longer has goes, but not one that was edited.
    fs::write(dir.path().join("out/b.txt"), "mine").unwrap();
    make(&mut store, &[("out/c.txt", "three")]);
    assert!(!dir.path().join("out/a.txt").exists());
    assert_eq!(text(dir.path(), "out/b.txt"), "mine");
    // Git on Windows would otherwise change line endings, and with them the SHA-256.
    assert_eq!(
        text(dir.path(), "artifacts/files/.gitattributes"),
        "* -text\n"
    );
    assert_eq!(*open_again(store, dir.path()).project(), {
        let (store, _) = ProjectStore::open(dir.path()).unwrap();
        store.project().clone()
    });
}

/// A copy of a project that is made ready once, for a test that tries every step.
/// Making it ready waits for the disk, and copying does not.
fn begun_as(ready: &Path) -> (tempfile::TempDir, ProjectStore) {
    let dir = tempfile::TempDir::new().unwrap();
    copy(ready, dir.path());
    let (store, _) = ProjectStore::open(dir.path()).unwrap();
    (dir, store)
}

fn open_again(store: ProjectStore, root: &Path) -> ProjectStore {
    drop(store);
    open(root)
}

#[test]
fn an_edit_by_hand_is_set_aside_and_never_lost() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    // Also something of the user's that was there before the first version.
    for (name, text_of_theirs) in [("first", "mine"), ("second", "mine too")] {
        fs::create_dir_all(dir.path().join("out")).unwrap();
        fs::write(dir.path().join("out/x.txt"), text_of_theirs).unwrap();
        fault::watch(None);
        let saved = make(&mut store, "doc", kind, &[], &[("out/x.txt", name)]).unwrap();
        // The disk has it in its new place before anything else takes the old one.
        assert_eq!(fault::seen().too_early, Vec::<std::path::PathBuf>::new());
        let [Notice::KeptAside { file, kept_at }] = &saved.changed.notices[..] else {
            panic!("{:?}", saved.changed.notices);
        };
        assert_eq!(file, "out/x.txt");
        assert_eq!(text(dir.path(), kept_at), text_of_theirs);
        assert_eq!(text(dir.path(), "out/x.txt"), name);
    }
}

/// A project can come with a note that a copy is still to be made, and with a git
/// repository in that place.
#[test]
fn a_copy_that_waited_is_not_put_into_a_repository() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Other;
    make(&mut store, "doc", kind, &[], &[("repo/config", "[core]")]).unwrap();
    drop(store);
    let copy = dir.path().join("repo/config");
    let note = || {
        fs::write(
            dir.path().join(".openform/copies.json"),
            r#"{"waiting": {"doc": 1}}"#,
        )
        .unwrap()
    };
    fs::remove_file(&copy).unwrap();
    note();
    open(dir.path());
    assert!(copy.exists(), "an ordinary one is made");

    fs::remove_file(&copy).unwrap();
    for name in ["objects", "refs"] {
        fs::create_dir(dir.path().join("repo").join(name)).unwrap();
    }
    fs::write(dir.path().join("repo/HEAD"), "ref: refs/heads/main").unwrap();
    note();
    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert!(!copy.exists());
    let [Notice::CopyLate { file, why }] = &notices[..] else {
        panic!("{notices:?}");
    };
    assert_eq!(file, "repo/config");
    assert!(why.contains("in a git repository"), "{why}");
    // Nor by the next save.
    make(&mut store, "other", kind, &[], &[("out/x", "x")]).unwrap();
    assert!(!copy.exists());
}

#[test]
fn damaged_contents_are_never_given_out() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "good")]).unwrap();
    let sha256 = versions(&store, "doc")[0].files[0].sha256.clone();
    let contents = locate(dir.path(), &format!("artifacts/files/{sha256}"));
    for bad in [Some("evil"), Some("longer than it was"), None] {
        match bad {
            Some(bad) => fs::write(&contents, bad).unwrap(),
            None => fs::remove_file(&contents).unwrap(),
        }
        let error = store
            .read_result(&at("doc", 1), &path("out/x.txt"))
            .unwrap_err();
        assert!(matches!(error, ProjectError::Damaged { .. }), "{error}");
        // Saving the same again puts it right.
        make(&mut store, "doc", kind, &[], &[("out/x.txt", "good")]).unwrap();
        store
            .read_result(&at("doc", 1), &path("out/x.txt"))
            .unwrap();
    }
}

#[test]
fn a_version_without_its_contents_is_refused() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mut sketch = current(&store, "sketch");
    sketch.latest.version = 3;
    sketch.latest.files[0].sha256 = "0".repeat(64);
    let edit = write(&store, ProjectRecord::Artifact(sketch));
    let error = store.change(&[edit], &USER).unwrap_err();
    assert!(error.to_string().contains("with its files"), "{error}");
}

#[test]
fn what_makes_no_sense_is_refused() {
    let dir = fixture();
    let mut store = open(dir.path());
    let before = kept(dir.path());
    let mut refused = |kind, name: &str, files: &[(&str, &str)], says: &str| {
        let error = make(&mut store, name, kind, &[], files)
            .unwrap_err()
            .to_string();
        assert!(error.contains(says), "{error}");
    };
    use ArtifactKind as K;
    refused(K::Image, "sketch", &[("out/x", "x")], "another kind");
    refused(
        K::Other,
        "x",
        &[(".github/workflows/x.yml", "x")],
        "GitHub runs",
    );
    refused(
        K::Other,
        "x",
        &[("a/HEAD", "x"), ("a/objects/x", "x"), ("a/refs/x", "x")],
        "in a git repository",
    );
    fs::create_dir_all(dir.path().join("b/refs")).unwrap();
    fs::create_dir_all(dir.path().join("b/objects")).unwrap();
    refused(K::Other, "x", &[("b/HEAD", "x")], "in a git repository");
    // macOS and Windows take these for the same names.
    refused(
        K::Other,
        "x",
        &[("Aa/head", "x"), ("aa/Objects/x", "x"), ("Aa/Refs/x", "x")],
        "in a git repository",
    );
    refused(
        K::Other,
        "x",
        &[("a/head", "x"), ("a/Objects/x", "x"), ("a/Refs/x", "x")],
        "in a git repository",
    );
    fs::create_dir(dir.path().join("b/HEAD")).unwrap();
    refused(K::Other, "x", &[("tasks/t1.json", "{}")], "its own records");
    refused(
        K::Other,
        "x",
        &[("artifacts/files/x", "x")],
        "its own records",
    );
    refused(
        K::Other,
        "x",
        &[("out/x", "x"), ("OUT/X", "y")],
        "two files",
    );
    refused(
        K::Other,
        "x",
        &[("firmware/arm.hex", "x")],
        "firmware/arm.hex",
    );
    assert!(kept(dir.path()) <= before + 1);
    // A robot has a head, here as a folder that is there and as one that is new.
    let heads = [
        ("b/HEAD/arm.stl", "x"),
        ("c/HEAD/arm.stl", "x"),
        ("c/objects/x", "x"),
        ("c/refs/x", "x"),
    ];
    make(&mut store, "heads", K::Other, &[], &heads).unwrap();
    let bad = NewFile {
        path: path("out/x"),
        content: Content::Base64("not base64!".into()),
    };
    let new = NewResult {
        id: id("x"),
        name: "x".into(),
        kind: K::Other,
        about: None,
        tool: None,
        sources: vec![],
        files: vec![bad],
    };
    let error = store
        .save_result(new, &USER, jiff::Timestamp::now())
        .unwrap_err();
    assert!(error.to_string().contains("out/x"), "{error}");
}

#[test]
fn an_agent_signs_its_own_versions() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mara = ChangedBy::Agent {
        agent_id: id::<AgentId>("mara"),
    };
    let new = NewResult {
        id: id("x"),
        name: "x".into(),
        kind: ArtifactKind::Other,
        about: None,
        tool: None,
        sources: vec![],
        files: vec![],
    };
    store
        .save_result(new, &mara, jiff::Timestamp::now())
        .unwrap();
    assert_eq!(versions(&store, "x")[0].made_by, mara);
}

/// Another program may hold a readable copy for a while.
#[test]
fn a_copy_that_cannot_be_made_yet_holds_up_nothing_else() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
    let copy = dir.path().join("out/x.txt");
    fs::remove_file(&copy).unwrap();
    fs::create_dir(&copy).unwrap();
    // As a save leaves it that was stopped here.
    let note = dir.path().join(".openform/copies.json");
    fs::write(&note, r#"{"waiting": {"gone": 1, "doc": 1}}"#).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    make(&mut store, "other", kind, &[], &[("out/y.txt", "mine")]).unwrap();
    assert_eq!(text(dir.path(), "out/y.txt"), "mine");
    // It is known before a save that this can never work.
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]).unwrap_err();
    assert_eq!(versions(&store, "doc").len(), 1);
    drop(store);
    let (mut store, notices) = ProjectStore::open(dir.path()).unwrap();
    assert!(
        matches!(&notices[..], [Notice::CopyLate { file, .. }] if file == "out/x.txt"),
        "{notices:?}"
    );
    fs::remove_dir(&copy).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
    assert!(
        fs::read_to_string(note)
            .unwrap()
            .contains(r#""waiting": {}"#)
    );
}

/// How often a text is anywhere in the project.
fn copies_of(root: &Path, what: &str) -> usize {
    let all = fs::read_dir(root).unwrap().map(|e| e.unwrap().path());
    // Windows lets nobody read the lock while the project is open.
    let all = all.filter(|at| !at.ends_with(LOCK));
    all.map(|at| match at.is_dir() {
        true => copies_of(&at, what),
        false => usize::from(fs::read(at).unwrap() == what.as_bytes()),
    })
    .sum()
}

fn kept_aside(notices: &[Notice]) -> Vec<&str> {
    let all = notices.iter().filter_map(|n| match n {
        Notice::KeptAside { kept_at, .. } => Some(&**kept_at),
        _ => None,
    });
    all.collect()
}

/// The user saves the readable copy while openform is about to replace it.
#[test]
fn an_edit_during_a_save_is_kept() {
    let kind = ArtifactKind::Document;
    // Before the old copy moves, in the time when nothing is there, and in the last
    // moment of it.
    for (what, at) in [
        ("flush contents", "out/x.txt"),
        ("flush folder", "out"),
        ("put in free place", "out/x.txt"),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
        let copy = dir.path().join("out/x.txt");
        fault::meanwhile(what, at, move || fs::write(&copy, "just now").unwrap());
        let saved = make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]).unwrap();
        let [kept_at] = kept_aside(&saved.changed.notices)[..] else {
            panic!("{what}: {:?}", saved.changed.notices);
        };
        assert_eq!(text(dir.path(), kept_at), "just now");
        assert_eq!(text(dir.path(), "out/x.txt"), "two");
        // What openform had put there itself is not kept twice.
        assert_eq!(copies_of(dir.path(), "one"), 1);
        assert_eq!(open_again(store, dir.path()).untold(), []);
    }
}

#[test]
fn an_ordinary_save_leaves_nothing_behind() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    for (name, says) in [("a/x", "one"), ("a/x", "two"), ("b/x", "three")] {
        let saved = make(&mut store, "doc", kind, &[], &[(name, says)]).unwrap();
        assert_eq!(saved.changed.notices, []);
    }
    let private = folder::names(dir.path(), ".openform").unwrap();
    assert_eq!(private, [".gitignore", "copies.json", "kept", "lock"]);
    assert_eq!(
        folder::names(dir.path(), ".openform/kept").unwrap().len(),
        0
    );
}

/// Someone deleted or changed what is kept, so the readable copy is the last one.
#[test]
fn the_last_copy_of_a_version_is_put_back() {
    for (damage, next) in [
        (None, "out/x.txt"),
        (Some("evil"), "out/x.txt"),
        // The new version has no file there.
        (None, "out/y.txt"),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        let kind = ArtifactKind::Document;
        make(&mut store, "doc", kind, &[], &[("out/x.txt", "only")]).unwrap();
        let sha256 = &versions(&store, "doc")[0].files[0].sha256;
        let contents = locate(dir.path(), &format!("artifacts/files/{sha256}"));
        match damage {
            Some(bad) => fs::write(&contents, bad).unwrap(),
            None => fs::remove_file(&contents).unwrap(),
        }
        make(&mut store, "doc", kind, &[], &[(next, "two")]).unwrap();
        let read = store.read_result(&at("doc", 1), &path("out/x.txt"));
        assert_eq!(read.unwrap(), b"only");
    }
}

/// Stops at every change to the disk after the user's file was in the way.
#[test]
fn a_file_that_was_moved_is_told_also_after_a_crash() {
    let kind = ArtifactKind::Document;
    let mut told = 0;
    let ready = fixture();
    let one = [("out/x.txt", "one")];
    make(&mut open(ready.path()), "doc", kind, &[], &one).unwrap();
    for n in 1.. {
        let (dir, mut store) = begun_as(ready.path());
        fs::write(dir.path().join("out/x.txt"), "my own").unwrap();
        fault::watch(Some((n, Then::Fail)));
        let _ = make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]);
        let watched = fault::seen();
        assert_eq!(watched.too_early, Vec::<std::path::PathBuf>::new(), "{n}");
        if watched.count < n {
            break;
        }
        let aside = !fs::read(dir.path().join("out/x.txt")).is_ok_and(|t| t == b"my own");
        drop(store);
        let (store, notices) = ProjectStore::open(dir.path()).unwrap();
        assert_eq!(copies_of(dir.path(), "my own"), 1, "step {n}");
        let versions = versions(&store, "doc").len();
        let at_kept = kept_aside(&notices);
        assert_eq!(at_kept.len(), versions - 1, "step {n}: {notices:?}");
        assert!(!aside || versions == 2, "step {n}");
        told += at_kept.len();
        // Once is enough.
        open_again(store, dir.path());
    }
    assert!(told > 3, "{told}");
}

#[test]
fn a_kept_file_is_never_replaced() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    let copy = dir.path().join("out/x.txt");
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
    let mut replace = |says| {
        fs::write(&copy, "mine").unwrap();
        let saved = make(&mut store, "doc", kind, &[], &[("out/x.txt", says)]).unwrap();
        kept_aside(&saved.changed.notices)[0].to_owned()
    };
    let first = replace("two");
    fs::write(locate(dir.path(), &first), "mine, and more").unwrap();
    let second = replace("three");
    assert_ne!(first, second);
    assert_eq!(text(dir.path(), &first), "mine, and more");
    assert_eq!(text(dir.path(), &second), "mine");
}

/// The note may have come with the project, from anywhere.
#[test]
fn a_forged_note_of_moves_reaches_nothing_else() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
    drop(store);
    fs::create_dir_all(dir.path().join(".openform/kept")).unwrap();
    let note = r#"[{"file":"out/x.txt","to":"../.."}]"#;
    fs::write(dir.path().join(".openform/moved.json"), note).unwrap();
    open(dir.path());
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
}

/// The version counts, so the answer is that it is saved.
#[test]
fn a_save_whose_copy_is_late_is_still_saved() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
    // As when another program holds the copy: it cannot be moved.
    let kept = dir.path().join(".openform/kept");
    let _ = fs::remove_dir_all(&kept);
    fs::write(&kept, "in the way").unwrap();
    let saved = make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]).unwrap();
    assert_eq!(saved.result, at("doc", 2));
    let [Notice::CopyLate { file, why }] = &saved.changed.notices[..] else {
        panic!("{:?}", saved.changed.notices);
    };
    assert_eq!(file, "out/x.txt");
    assert!(why.ends_with("using it."), "{why}");
    assert_eq!(text(dir.path(), "out/x.txt"), "one");

    fs::remove_file(&kept).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), "out/x.txt"), "two");
}

#[test]
fn a_file_where_a_folder_has_to_be() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Other;
    let mut refused = |name: &str, files: &[(&str, &str)], says: &str| {
        let before = store.project().artifacts.len();
        let error = make(&mut store, name, kind, &[], files).unwrap_err();
        assert!(error.to_string().contains(says), "{error}");
        assert_eq!(store.project().artifacts.len(), before);
    };
    refused("x", &[("n", "x"), ("n/y", "y")], "no folder");
    refused("x", &[("n/a/b", "x"), ("N", "y")], "no folder");
    refused("x", &[("firmware/arm.hex/y", "y")], "no folder");
    fs::write(dir.path().join("own"), "mine").unwrap();
    refused("x", &[("own/y", "y")], "which is a file");
    fs::create_dir(dir.path().join("folder")).unwrap();
    refused("x", &[("folder", "y")], "is not a file");
    assert_eq!(text(dir.path(), "own"), "mine");

    // Its own file makes room by itself, unless the user changed it.
    make(&mut store, "x", kind, &[], &[("out/n", "x")]).unwrap();
    let saved = make(&mut store, "x", kind, &[], &[("out/n/y", "y")]).unwrap();
    assert_eq!(saved.changed.notices, []);
    assert_eq!(text(dir.path(), "out/n/y"), "y");
    make(&mut store, "z", kind, &[], &[("out/m", "x")]).unwrap();
    fs::write(dir.path().join("out/m"), "mine").unwrap();
    make(&mut store, "z", kind, &[], &[("out/m/y", "y")]).unwrap_err();
    assert_eq!(text(dir.path(), "out/m"), "mine");
}

// Files that other results made ----------------------------------------------

/// Excel holds the copy open on Windows, so that the old one is still there.
#[test]
fn a_report_is_late_as_soon_as_its_file_has_a_newer_version() {
    let dir = fixture();
    let mut store = open(dir.path());
    use ArtifactKind as K;
    let table = "out/parts.csv";
    let changed = [Cause::Changed {
        source: file(table),
    }];
    make(&mut store, "parts", K::Document, &[], &[(table, "one")]).unwrap();
    let report = |store: &mut ProjectStore| {
        make(store, "report", K::Image, &[file(table)], &[("out/r", "r")]).unwrap();
    };
    report(&mut store);
    assert_eq!(why(&mut store, "report"), []);
    let kept = dir.path().join(".openform/kept");
    let _ = fs::remove_dir_all(&kept);
    fs::write(&kept, "in the way").unwrap();
    make(&mut store, "parts", K::Document, &[], &[(table, "two")]).unwrap();
    assert_eq!(text(dir.path(), table), "one");
    assert_eq!(why(&mut store, "report"), changed);

    // Also one that was made from an edit by hand, while the copy waits.
    fs::write(dir.path().join(table), "by hand").unwrap();
    report(&mut store);
    assert_eq!(why(&mut store, "report"), changed);
    // Once nothing waits, the edit is what the user wants.
    fs::remove_file(&kept).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), table), "two");
    fs::write(dir.path().join(table), "by hand").unwrap();
    assert_eq!(why(&mut store, "report"), []);
    fs::write(dir.path().join(table), "two").unwrap();
    assert_eq!(why(&mut store, "report"), changed);
}

/// A pull can bring the copy too, and results that were never here.
#[test]
fn what_comes_from_outside_with_its_copy_is_in_place() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    let (copy, record) = (
        dir.path().join("out/x.txt"),
        dir.path().join("artifacts/doc.json"),
    );
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "one")]).unwrap();
    let one = fs::read(&record).unwrap();
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]).unwrap();
    fs::write(&record, &one).unwrap();
    fs::write(&copy, "one").unwrap();
    old(&mut store);
    // So this is an edit by hand, and stays.
    fs::write(&copy, "mine").unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), "out/x.txt"), "mine");

    // Gone, and back again with nothing known about it.
    let gone = super::tests::remove(&store, RecordRef::Artifact(id("doc")));
    store.change(&[gone], &USER).unwrap();
    let note = || text(dir.path(), ".openform/copies.json");
    let mut store = open_again(store, dir.path());
    assert!(!note().contains("doc"), "{}", note());
    fs::remove_file(&copy).unwrap();
    fs::write(&record, &one).unwrap();
    old(&mut store);
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
    // The same where the user has a file of their own.
    let gone = super::tests::remove(&store, RecordRef::Artifact(id("doc")));
    store.change(&[gone], &USER).unwrap();
    let mut store = open_again(store, dir.path());
    fs::write(&copy, "theirs").unwrap();
    fs::write(&record, &one).unwrap();
    old(&mut store);
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
    assert_eq!(copies_of(dir.path(), "theirs"), 1);
    // Also as a fresh `git clone` has it.
    drop(store);
    fs::remove_dir_all(dir.path().join(".openform")).unwrap();
    fs::remove_file(&copy).unwrap();
    open(dir.path());
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
}

/// A user edits the file and makes a report from it. Then `git pull` brings a version.
#[test]
fn a_version_from_outside_is_told_over_an_edit() {
    use ArtifactKind as K;
    let table = "out/parts.csv";
    for closed in [false, true] {
        let dir = fixture();
        let mut store = open(dir.path());
        let record = dir.path().join("artifacts/parts.json");
        make(&mut store, "parts", K::Document, &[], &[(table, "two")]).unwrap();
        let mut two: Artifact = serde_json::from_slice(&fs::read(&record).unwrap()).unwrap();
        make(&mut store, "parts", K::Document, &[], &[(table, "one")]).unwrap();
        let last = versions(&store, "parts").pop().unwrap();
        // Version 3 has the contents of the first.
        two.latest.version = 3;
        two.latest.follows = Some(rules::revision_of_version(&last).unwrap());
        let older = folder::json(&last).unwrap();
        fs::write(dir.path().join("artifacts/older/parts/2.json"), older).unwrap();

        fs::write(dir.path().join(table), "by hand").unwrap();
        make(
            &mut store,
            "report",
            K::Image,
            &[file(table)],
            &[("out/r", "r")],
        )
        .unwrap();
        assert_eq!(why(&mut store, "report"), []);
        let still_open = (!closed).then_some(store);
        fs::write(&record, folder::json(&two).unwrap()).unwrap();
        let (mut store, mut notices) = match still_open {
            Some(store) => (store, vec![]),
            None => ProjectStore::open(dir.path()).unwrap(),
        };
        assert!(!why(&mut store, "report").is_empty(), "{closed}");
        let mut servo = part(store.project(), "servo");
        servo.count += 1;
        let edit = write(&store, ProjectRecord::Part(servo));
        notices.extend(store.change(&[edit], &USER).unwrap().notices);
        let [kept_at] = kept_aside(&notices)[..] else {
            panic!("{closed}: {notices:?}");
        };
        assert_eq!(text(dir.path(), kept_at), "by hand");
        assert_eq!(text(dir.path(), table), "two");
        assert!(!why(&mut store, "report").is_empty(), "{closed}");
    }
}

/// `git pull` brings a version that has one file less, and nothing else is new.
#[test]
fn a_version_from_outside_takes_away_what_it_no_longer_has() {
    use ArtifactKind as K;
    for (closed, edited) in [(false, false), (true, false), (false, true), (true, true)] {
        let dir = fixture();
        let mut store = open(dir.path());
        let record = dir.path().join("artifacts/parts.json");
        let gone = dir.path().join("out/b");
        let both = [("out/a", "a"), ("out/b", "b")];
        make(&mut store, "parts", K::Document, &[], &both).unwrap();
        let one = fs::read(&record).unwrap();
        make(&mut store, "parts", K::Document, &[], &both[..1]).unwrap();
        let two = fs::read(&record).unwrap();
        fs::write(&record, &one).unwrap();
        change_part(&mut store, "servo", |p| p.count += 1);
        assert_eq!(text(dir.path(), "out/b"), "b");
        let sources = [file("out/b")];
        make(&mut store, "report", K::Image, &sources, &[("out/r", "r")]).unwrap();
        if edited {
            fs::write(&gone, "mine").unwrap();
        }
        let mut still_open = (!closed).then_some(store);
        fs::write(&record, &two).unwrap();
        let mut store = still_open.take().unwrap_or_else(|| open(dir.path()));
        old(&mut store);
        change_part(&mut store, "servo", |p| p.count += 1);
        // An edit is the user's, and stays where it is.
        assert_eq!(gone.exists(), edited, "{closed}");
        assert!(old(&mut store).contains(&"report".into()), "{closed}");

        // Without a new version, so is an old file that was put back.
        fs::write(&gone, "b").unwrap();
        let mut store = open_again(store, dir.path());
        change_part(&mut store, "servo", |p| p.count += 1);
        assert!(gone.exists(), "{closed}");
    }
}

/// A fresh `git clone` has no readable copies, so the first opening makes them all.
/// It can be ended at any moment.
#[test]
fn the_first_opening_of_a_clone_can_be_cut_short() {
    let clone = fixture();
    let mut store = open(clone.path());
    let files = [("out/a", "a"), ("out/b", "b")];
    make(&mut store, "two", ArtifactKind::Other, &[], &files).unwrap();
    make(
        &mut store,
        "one",
        ArtifactKind::Other,
        &[],
        &[("out/c", "c")],
    )
    .unwrap();
    drop(store);
    fs::remove_dir_all(clone.path().join("out")).unwrap();
    fs::remove_dir_all(clone.path().join(".openform")).unwrap();
    for n in 1.. {
        let dir = tempfile::TempDir::new().unwrap();
        copy(clone.path(), dir.path());
        fault::watch(Some((n, Then::Fail)));
        let _ = ProjectStore::open(dir.path());
        if fault::seen().count < n {
            assert!(n > 10, "{n}");
            break;
        }
        // Nothing is told, because nothing of the user's was in the way.
        open(dir.path());
        for name in ["a", "b", "c"] {
            assert_eq!(text(dir.path(), &format!("out/{name}")), name, "step {n}");
        }
    }
}

/// Someone else renames a result in its file. That is no new version.
#[test]
fn a_new_name_from_outside_leaves_the_users_files_alone() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    let both = [("out/a", "a"), ("out/b", "b")];
    make(&mut store, "doc", kind, &[], &both).unwrap();
    make(&mut store, "doc", kind, &[], &both[..1]).unwrap();
    fs::write(dir.path().join("out/a"), "my own").unwrap();
    fs::write(dir.path().join("out/b"), "b").unwrap();
    let mut doc = current(&store, "doc");
    doc.name = "Another name".into();
    let record = dir.path().join("artifacts/doc.json");
    fs::write(record, folder::json(&doc).unwrap()).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    assert_eq!(current(&store, "doc").name, "Another name");
    assert_eq!(text(dir.path(), "out/a"), "my own");
    assert_eq!(text(dir.path(), "out/b"), "b");
}

/// The user goes to another git branch and back. There, another result has the place,
/// or they delete the file.
#[test]
fn a_result_that_goes_and_comes_back_gets_its_copy() {
    for (closed, away) in [
        (false, "gone"),
        (false, "removed"),
        (false, "taken"),
        (true, "taken"),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        let kind = ArtifactKind::Document;
        let record = dir.path().join("artifacts/parts.json");
        make(&mut store, "parts", kind, &[], &[("out/a", "a")]).unwrap();
        let parts = fs::read(&record).unwrap();
        if away == "removed" {
            // In openform, and then git brings it back.
            let target = RecordRef::Artifact(id("parts"));
            let based_on = store.records[&target].revision.clone();
            let edit = Edit::Remove { target, based_on };
            store.change(&[edit], &USER).unwrap();
        } else {
            fs::remove_file(&record).unwrap();
            old(&mut store);
        }
        if away == "taken" {
            make(&mut store, "other", kind, &[], &[("out/a", "other")]).unwrap();
            fs::remove_file(dir.path().join("artifacts/other.json")).unwrap();
        } else {
            fs::remove_file(dir.path().join("out/a")).unwrap();
        }
        if closed {
            store = open_again(store, dir.path());
        }
        let mut still_open = (!closed).then_some(store);
        fs::write(&record, &parts).unwrap();
        let open_now = || ProjectStore::open(dir.path()).unwrap().0;
        let mut store = still_open.take().unwrap_or_else(open_now);
        change_part(&mut store, "servo", |p| p.count += 1);
        assert_eq!(text(dir.path(), "out/a"), "a", "{closed} {away}");
    }
}

/// git holds a file that a result had once, and the clone has no memory of it.
#[test]
fn a_clone_keeps_an_old_file_that_was_put_back() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    let both = [("out/a", "a"), ("out/b", "b")];
    make(&mut store, "parts", kind, &[], &both).unwrap();
    make(&mut store, "parts", kind, &[], &both[..1]).unwrap();
    drop(store);
    fs::write(dir.path().join("out/b"), "b").unwrap();
    fs::remove_dir_all(dir.path().join(".openform")).unwrap();
    open(dir.path());
    assert_eq!(text(dir.path(), "out/b"), "b");
}

/// The same, but git does not hold the file that the result has now. The first opening
/// makes that one, and can be ended at any moment.
#[test]
fn a_clone_without_the_copies_keeps_an_old_file_that_was_put_back() {
    let clone = fixture();
    let mut store = open(clone.path());
    let kind = ArtifactKind::Document;
    let both = [("out/a", "a"), ("out/b", "b")];
    make(&mut store, "parts", kind, &[], &both).unwrap();
    make(&mut store, "parts", kind, &[], &both[..1]).unwrap();
    drop(store);
    fs::write(clone.path().join("out/b"), "b").unwrap();
    fs::remove_file(clone.path().join("out/a")).unwrap();
    fs::remove_dir_all(clone.path().join(".openform")).unwrap();
    for n in 1.. {
        let dir = tempfile::TempDir::new().unwrap();
        copy(clone.path(), dir.path());
        fault::watch(Some((n, Then::Fail)));
        let _ = ProjectStore::open(dir.path());
        let ended = fault::seen().count < n;
        let mut store = open(dir.path());
        assert_eq!(text(dir.path(), "out/a"), "a", "step {n}");
        assert_eq!(text(dir.path(), "out/b"), "b", "step {n}");
        if ended {
            assert!(n > 5, "{n}");
            // From here on openform knows what it put there, and takes it away again.
            make(&mut store, "parts", kind, &[], &[("out/c", "c")]).unwrap();
            assert!(!dir.path().join("out/a").exists());
            assert_eq!(text(dir.path(), "out/c"), "c");
            break;
        }
    }
}

/// `git pull` brings a result that is new here, and an old file of it that somebody
/// put back.
#[test]
fn a_new_result_from_outside_comes_with_its_old_file() {
    for has_copy in [false, true] {
        let dir = fixture();
        let mut store = open(dir.path());
        let kind = ArtifactKind::Document;
        let record = dir.path().join("artifacts/parts.json");
        let both = [("out/a", "a"), ("out/b", "b")];
        make(&mut store, "parts", kind, &[], &both).unwrap();
        make(&mut store, "parts", kind, &[], &both[..1]).unwrap();
        let parts = fs::read(&record).unwrap();
        fs::remove_file(&record).unwrap();
        change_part(&mut store, "servo", |p| p.count += 1);
        fs::write(&record, &parts).unwrap();
        fs::write(dir.path().join("out/b"), "b").unwrap();
        if !has_copy {
            fs::remove_file(dir.path().join("out/a")).unwrap();
        }
        change_part(&mut store, "servo", |p| p.count += 1);
        assert_eq!(text(dir.path(), "out/a"), "a", "{has_copy}");
        assert_eq!(text(dir.path(), "out/b"), "b", "{has_copy}");
    }
}

/// On some disks a file gets its place as a second name. After a crash the first can
/// still be there.
#[test]
fn a_draft_that_is_a_copy_in_its_place_is_not_written_to() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "one", kind, &[], &[("out/a", "a")]).unwrap();
    let draft = dir.path().join(".openform/copy.new");
    fs::hard_link(dir.path().join("out/a"), &draft).unwrap();
    make(&mut store, "two", kind, &[], &[("out/b", "b")]).unwrap();
    assert_eq!(text(dir.path(), "out/a"), "a");
    assert_eq!(text(dir.path(), "out/b"), "b");
    assert!(!draft.exists());
}

/// Two results change places in one change. Nobody edited anything.
#[test]
fn two_results_that_change_places_set_nothing_aside() {
    for edited in [false, true] {
        let dir = fixture();
        let mut store = open(dir.path());
        for (name, at) in [("a", "out/x"), ("b", "out/y")] {
            make(&mut store, name, ArtifactKind::Other, &[], &[(at, name)]).unwrap();
        }
        if edited {
            fs::write(dir.path().join("out/x"), "my own").unwrap();
        }
        let edits = [("a", "out/y"), ("b", "out/x")].map(|(name, to)| {
            let mut new = current(&store, name);
            new.latest.version = 2;
            new.latest.files[0].path = path(to);
            write(&store, ProjectRecord::Artifact(new))
        });
        let changed = store.change(&edits, &USER).unwrap();
        assert_eq!(text(dir.path(), "out/x"), "b");
        assert_eq!(text(dir.path(), "out/y"), "a");
        let aside = kept_aside(&changed.notices);
        assert_eq!(aside.len(), usize::from(edited), "{aside:?}");
        assert_eq!(copies_of(dir.path(), "my own"), aside.len());
    }
}

/// Version 2 waits for its place when a save of version 3 does not count.
#[test]
fn a_copy_that_waits_outlives_a_save_that_does_not_count() {
    use ArtifactKind as K;
    let table = "out/parts.csv";
    let begin = |hand: Option<&str>| {
        let dir = fixture();
        let mut store = open(dir.path());
        make(&mut store, "other", K::Other, &[], &[("out/o", "o")]).unwrap();
        make(&mut store, "parts", K::Document, &[], &[(table, "one")]).unwrap();
        let kept = dir.path().join(".openform/kept");
        let _ = fs::remove_dir_all(&kept);
        fs::write(&kept, "in the way").unwrap();
        make(&mut store, "parts", K::Document, &[], &[(table, "two")]).unwrap();
        if let Some(hand) = hand {
            fs::write(dir.path().join(table), hand).unwrap();
        }
        make(
            &mut store,
            "report",
            K::Image,
            &[file(table)],
            &[("out/r", "r")],
        )
        .unwrap();
        assert_eq!(old(&mut store), ["report"]);
        (dir, store)
    };
    let end = |dir: tempfile::TempDir, store: ProjectStore, reopen: bool, case: &str| {
        fs::remove_file(dir.path().join(".openform/kept")).unwrap();
        let mut store = match reopen {
            true => {
                drop(store);
                ProjectStore::open(dir.path()).unwrap().0
            }
            false => store,
        };
        change_part(&mut store, "servo", |p| p.count += 1);
        let versions = versions(&store, "parts").len();
        assert_eq!(
            text(dir.path(), table),
            ["two", "three"][versions - 2],
            "{case}"
        );
        assert!(old(&mut store).contains(&"report".into()), "{case}");
    };
    for (hand, reopen) in [
        (None, false),
        (None, true),
        (Some("by hand"), false),
        (Some("by hand"), true),
    ] {
        // Refused, because the second file is another result's.
        let (dir, mut store) = begin(hand);
        let files = [(table, "three"), ("out/o", "taken")];
        make(&mut store, "parts", K::Document, &[], &files).unwrap_err();
        end(dir, store, reopen, "refused");
        // Cut short at every step.
        let ready = begin(hand).0;
        for n in 1.. {
            let (dir, mut store) = begun_as(ready.path());
            fault::watch(Some((n, Then::Fail)));
            let _ = make(&mut store, "parts", K::Document, &[], &[(table, "three")]);
            if fault::seen().count < n {
                break;
            }
            end(dir, store, reopen, &format!("{hand:?}, step {n}"));
        }
    }
}

/// `git pull` brings a new version, and not the readable copy.
#[test]
fn a_version_from_outside_gets_its_copy() {
    use ArtifactKind as K;
    let table = "out/parts.csv";
    for (closed, copy) in [
        (false, Some("one")),
        (false, None),
        (false, Some("by hand")),
        (true, Some("one")),
        (true, None),
        (true, Some("by hand")),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        let record = dir.path().join("artifacts/parts.json");
        make(&mut store, "parts", K::Document, &[], &[(table, "one")]).unwrap();
        make(
            &mut store,
            "report",
            K::Image,
            &[file(table)],
            &[("out/r", "r")],
        )
        .unwrap();
        let one = fs::read(&record).unwrap();
        make(&mut store, "parts", K::Document, &[], &[(table, "two")]).unwrap();
        let two = fs::read(&record).unwrap();
        fs::write(&record, &one).unwrap();
        fs::write(dir.path().join(table), "one").unwrap();
        assert_eq!(why(&mut store, "report"), []);
        let mut still_open = (!closed).then_some(store);
        fs::write(&record, &two).unwrap();
        match copy {
            Some(copy) => fs::write(dir.path().join(table), copy).unwrap(),
            None => fs::remove_file(dir.path().join(table)).unwrap(),
        }
        let mut store = still_open
            .take()
            .unwrap_or_else(|| ProjectStore::open(dir.path()).unwrap().0);
        assert!(!why(&mut store, "report").is_empty(), "{closed} {copy:?}");
        change_part(&mut store, "servo", |p| p.count += 1);
        assert_eq!(text(dir.path(), table), "two", "{closed} {copy:?}");
        let kept = copies_of(dir.path(), "by hand");
        assert_eq!(kept, usize::from(copy == Some("by hand")));

        // Without a new version, the file is the user's to edit or delete.
        fs::write(dir.path().join(table), "mine now").unwrap();
        let mut store = open_again(store, dir.path());
        change_part(&mut store, "servo", |p| p.count += 1);
        assert_eq!(text(dir.path(), table), "mine now");
        fs::remove_file(dir.path().join(table)).unwrap();
        let mut store = open_again(store, dir.path());
        change_part(&mut store, "servo", |p| p.count += 1);
        assert!(!dir.path().join(table).exists());
    }
}

// Agents ---------------------------------------------------------------------

#[test]
fn an_agent_cannot_pass_a_result_off_as_something_else() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mara = ChangedBy::Agent {
        agent_id: id::<AgentId>("mara"),
    };
    use ArtifactKind as K;
    make(&mut store, "test", K::TestReport, &[], &[("out/t", "bad")]).unwrap();
    make(&mut store, "good", K::TestReport, &[], &[("out/g", "good")]).unwrap();
    let test = current(&store, "test");
    let next = |change: &dyn Fn(&mut ArtifactVersion)| {
        let mut new = test.clone();
        new.latest.version = 2;
        change(&mut new.latest);
        new
    };
    let with = |change: &dyn Fn(&mut Artifact)| {
        let mut new = test.clone();
        change(&mut new);
        new
    };
    let good = versions(&store, "good")[0].files.clone();
    let ours = |name: &str| {
        Some(Tool {
            name: name.into(),
            version: "1".into(),
        })
    };
    let arm = Some(RecordRef::Part(id("arm")));
    // What it tries, and whether the user may do it.
    let tries = [
        (with(&|a| a.name = "Passed".into()), true),
        (with(&|a| a.about = arm.clone()), true),
        (with(&|a| a.kind = K::Document), false),
        (next(&|v| v.tool = ours(" OpenForm twin")), true),
        (next(&|v| v.restored_from = Some(1)), true),
        (
            next(&|v| {
                v.restored_from = Some(1);
                v.files[0].sha256.clone_from(&good[0].sha256);
                v.files[0].bytes = good[0].bytes;
            }),
            false,
        ),
        (
            next(&|v| {
                v.restored_from = Some(1);
                v.tool = ours("openform twin");
            }),
            false,
        ),
        (
            next(&|v| {
                v.restored_from = Some(1);
                v.sources = vec![SourceAt {
                    source: file("brief.md"),
                    revision: Revision("0".into()),
                }];
            }),
            false,
        ),
    ];
    for (n, (new, user_may)) in tries.into_iter().enumerate() {
        let restores = new.latest.version == 2 && user_may && new.latest.tool == test.latest.tool;
        let edit = write(&store, ProjectRecord::Artifact(new));
        let done = store.change(std::slice::from_ref(&edit), &mara);
        assert_eq!(done.is_ok(), restores, "{n}: {done:?}");
        if restores {
            let made = &versions(&store, "test")[1];
            assert_eq!(made.made_by, mara);
            continue;
        }
        assert_eq!(versions(&store, "test").len() == 1, n < 5, "{n}");
        // On a copy, so that each begins with the same.
        let dir = fixture();
        let mut store = open(dir.path());
        make(&mut store, "test", K::TestReport, &[], &[("out/t", "bad")]).unwrap();
        make(&mut store, "good", K::TestReport, &[], &[("out/g", "good")]).unwrap();
        let Edit::Write { record, .. } = edit else {
            panic!("{edit:?}");
        };
        let ProjectRecord::Artifact(mut new) = *record else {
            panic!("{record:?}");
        };
        if new.latest.version == 1 {
            new.latest = current(&store, "test").latest;
        }
        let edit = write(&store, ProjectRecord::Artifact(new));
        let done = store.change(&[edit], &USER);
        assert_eq!(done.is_ok(), user_may, "{n}, the user: {done:?}");
    }
}

/// It begins results of its own all the time, and gives them better names.
#[test]
fn an_agent_may_rename_its_own_result_and_restore_any() {
    let dir = fixture();
    let mut store = open(dir.path());
    let mara = ChangedBy::Agent {
        agent_id: id::<AgentId>("mara"),
    };
    let new = |name: &str, tool: &str, text: &str| NewResult {
        id: id("x"),
        name: name.into(),
        kind: ArtifactKind::Other,
        about: None,
        tool: Some(Tool {
            name: tool.into(),
            version: "1".into(),
        }),
        sources: vec![],
        files: vec![NewFile {
            path: path("out/x"),
            content: Content::Text(text.into()),
        }],
    };
    let now = jiff::Timestamp::now;
    store
        .save_result(new("x", "cc", "1"), &mara, now())
        .unwrap();
    store
        .save_result(new("y", "cc", "2"), &mara, now())
        .unwrap();
    assert_eq!(current(&store, "x").name, "y");
    // Nothing is left behind by one that is refused.
    let before = kept(dir.path());
    let refused = store.save_result(new("y", "openform CAD", "3"), &mara, now());
    assert!(matches!(refused, Err(ProjectError::NotForAgents(_))));
    assert_eq!(kept(dir.path()), before);
    store
        .save_result(new("y", "openform CAD", "3"), &USER, now())
        .unwrap();
    store
        .save_result(new("y", "cc", "4"), &mara, now())
        .unwrap();
    store.restore_result(&at("x", 3), &mara, now()).unwrap();
    assert_eq!(versions(&store, "x")[4].made_by, mara);
    // It is not its own alone any more, since the user added a version.
    let renamed = store.save_result(new("passed", "cc", "5"), &mara, now());
    assert!(matches!(renamed, Err(ProjectError::NotForAgents(_))));
    for tool in ["\u{200b}openform", "o\u{440}enform", "the OpenForm twin"] {
        let refused = store.save_result(new("y", tool, "5"), &mara, now());
        assert!(
            matches!(refused, Err(ProjectError::NotForAgents(_))),
            "{tool}"
        );
    }
}

/// Nobody can say that something was made earlier than it was.
#[test]
fn the_core_dates_each_version() {
    let dir = fixture();
    let mut store = open(dir.path());
    make(&mut store, "x", ArtifactKind::Other, &[], &[("out/x", "1")]).unwrap();
    let mut new = current(&store, "x");
    new.latest.version = 2;
    new.latest.made_at = "2001-01-01T00:00:00Z".parse().unwrap();
    let edit = write(&store, ProjectRecord::Artifact(new));
    store.change(&[edit], &USER).unwrap();
    let all = versions(&store, "x");
    assert!(all[1].made_at >= all[0].made_at, "{:?}", all[1]);
}

// Versions -------------------------------------------------------------------

#[test]
fn an_old_version_comes_back_as_a_new_one() {
    let dir = fixture();
    let mut store = open(dir.path());
    let now = jiff::Timestamp::now;
    let count = field("servo", RecordField::Count);
    let sources = std::slice::from_ref(&count);
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, sources, &[("out/x.txt", "one")]).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    make(&mut store, "doc", kind, sources, &[("out/x.txt", "two")]).unwrap();
    let before = versions(&store, "doc");
    assert_eq!(why(&mut store, "doc"), []);

    let saved = store.restore_result(&at("doc", 1), &USER, now()).unwrap();
    assert_eq!(saved.result, at("doc", 3));
    let after = versions(&store, "doc");
    assert_eq!(after[..2], before);
    assert_eq!(after[2].restored_from, Some(1));
    assert_eq!(after[2].files, after[0].files);
    assert_eq!(text(dir.path(), "out/x.txt"), "one");
    // It was made from the servos of that time.
    assert_eq!(why(&mut store, "doc"), [Cause::Changed { source: count }]);
    let error = store
        .restore_result(&at("doc", 3), &USER, now())
        .unwrap_err();
    assert!(error.to_string().contains("current one already"), "{error}");
    assert!(store.restore_result(&at("doc", 9), &USER, now()).is_err());
}

#[test]
fn two_versions_can_be_compared() {
    let dir = fixture();
    let mut store = open(dir.path());
    let count = field("servo", RecordField::Count);
    let kind = ArtifactKind::Document;
    let sources = [count.clone(), file("brief.md")];
    let files = [("out/a", "one"), ("out/b", "same"), ("out/c", "gone")];
    make(&mut store, "doc", kind, &sources, &files).unwrap();
    change_part(&mut store, "servo", |p| p.count += 1);
    let files = [("out/a", "two"), ("out/b", "same"), ("out/d", "new")];
    make(&mut store, "doc", kind, &sources, &files).unwrap();
    let found = store
        .compare_results(&id::<ArtifactId>("doc"), 1, 2)
        .unwrap();
    let files: Vec<_> = found
        .files
        .iter()
        .map(|f| (f.path.as_str(), f.one.is_some(), f.two.is_some()))
        .collect();
    assert_eq!(
        files,
        [
            ("out/a", true, true),
            ("out/c", true, false),
            ("out/d", false, true)
        ]
    );
    assert_eq!(found.sources.len(), 1);
    assert_eq!(found.sources[0].source, count);
    assert_eq!(found.tools, None);
    let same = store
        .compare_results(&id::<ArtifactId>("doc"), 2, 2)
        .unwrap();
    assert!(same.files.is_empty() && same.sources.is_empty());
}

/// A report is about the version that was tested, also after a newer one.
#[test]
fn a_report_belongs_to_the_version_it_tested() {
    let dir = fixture();
    let mut store = open(dir.path());
    use ArtifactKind as K;
    make(&mut store, "hex", K::Other, &[], &[("out/hex", "1")]).unwrap();
    make(
        &mut store,
        "test",
        K::TestReport,
        &[from("hex")],
        &[("out/t", "ok")],
    )
    .unwrap();
    make(&mut store, "hex", K::Other, &[], &[("out/hex", "2")]).unwrap();
    let links =
        |store: &mut ProjectStore, name: &str, v| store.links_of_result(&at(name, v)).unwrap();
    assert_eq!(links(&mut store, "test", 1).made_from, [at("hex", 1)]);
    assert_eq!(links(&mut store, "hex", 1).used_by, [at("test", 1)]);
    let none = Links {
        made_from: vec![],
        used_by: vec![],
    };
    assert_eq!(links(&mut store, "hex", 2), none);

    // The first contents come back. The old report is still about version 1, and a
    // new one is about version 3, though both hold the same.
    make(&mut store, "hex", K::Other, &[], &[("out/hex", "1")]).unwrap();
    let from_hex = &[from("hex")];
    make(
        &mut store,
        "test",
        K::TestReport,
        from_hex,
        &[("out/t", "2")],
    )
    .unwrap();
    assert_eq!(links(&mut store, "test", 1).made_from, [at("hex", 1)]);
    assert_eq!(links(&mut store, "test", 2).made_from, [at("hex", 3)]);
    assert_eq!(links(&mut store, "hex", 1).used_by, [at("test", 1)]);
    assert_eq!(links(&mut store, "hex", 3).used_by, [at("test", 2)]);

    // The first report comes back, twice over. It still never saw version 3.
    for (older, newer) in [(1, 3), (2, 4), (3, 5)] {
        store
            .restore_result(&at("test", older), &USER, jiff::Timestamp::now())
            .unwrap();
        let hex = if older == 2 { 3 } else { 1 };
        assert_eq!(links(&mut store, "test", newer).made_from, [at("hex", hex)]);
    }
    let used = [1, 3, 5].map(|v| at("test", v));
    assert_eq!(links(&mut store, "hex", 1).used_by, used);
}

/// The same files made by a newer tool are a new version, because the tool may be
/// what someone asks about later.
#[test]
fn another_tool_makes_another_version() {
    let dir = fixture();
    let mut store = open(dir.path());
    let made_with = |version: &str| NewResult {
        id: id("doc"),
        name: "doc".into(),
        kind: ArtifactKind::Document,
        about: None,
        tool: Some(Tool {
            name: "test".into(),
            version: version.into(),
        }),
        sources: vec![],
        files: vec![NewFile {
            path: path("out/x"),
            content: Content::Text("one".into()),
        }],
    };
    for (tool, version) in [("1", 1), ("1", 1), ("2", 2)] {
        let saved = store.save_result(made_with(tool), &USER, jiff::Timestamp::now());
        assert_eq!(saved.unwrap().result, at("doc", version));
    }
    let doc = id::<ArtifactId>("doc");
    let found = store.compare_results(&doc, 1, 2).unwrap();
    let tools = found.tools.unwrap();
    assert_eq!(
        [tools.one, tools.two].map(|t| t.unwrap().version),
        ["1", "2"]
    );
    assert!(found.files.is_empty());

    let mut large = made_with("3");
    large.files[0].content = Content::Text("x".repeat(1024 * 1024 + 1));
    let error = store
        .save_result(large, &USER, jiff::Timestamp::now())
        .unwrap_err();
    assert!(error.to_string().contains("256 MB"), "{error}");

    let mut many = made_with("3");
    let some = |n| NewFile {
        path: path(&format!("out/{n}")),
        content: Content::Text("x".repeat(1024 * 1024)),
    };
    many.files = (0..2).map(some).collect();
    let now = jiff::Timestamp::now;
    store.save_result(many.clone(), &USER, now()).unwrap();
    many.files = (0..3).map(some).collect();
    let error = store.save_result(many, &USER, now()).unwrap_err();
    assert!(error.to_string().contains("512 MB"), "{error}");
}

/// Two files that change places are a change, though both contents stay the same.
#[test]
fn a_swap_of_two_files_is_a_change() {
    let dir = fixture();
    let mut store = open(dir.path());
    use ArtifactKind as K;
    let hex = |store: &mut ProjectStore, files: &[(&str, &str)]| {
        make(store, "hex", K::Other, &[], files).unwrap();
    };
    hex(&mut store, &[("out/left", "L"), ("out/right", "R")]);
    make(
        &mut store,
        "test",
        K::Image,
        &[from("hex")],
        &[("out/t", "ok")],
    )
    .unwrap();
    hex(&mut store, &[("out/right", "L"), ("out/left", "R")]);
    assert_eq!(text(dir.path(), "out/left"), "R");
    assert_eq!(old(&mut store), ["test"]);
}

/// Testing the same again is another test, and it is about what was tested then.
#[test]
fn a_test_that_is_done_again_counts() {
    let dir = fixture();
    let mut store = open(dir.path());
    use ArtifactKind as K;
    let test = |store: &mut ProjectStore, hex: &str| {
        make(store, "hex", K::Other, &[], &[("out/hex", hex)]).unwrap();
        let files = [("out/t", "ok")];
        let test = make(store, "test", K::TestReport, &[from("hex")], &files);
        store
            .links_of_result(&test.unwrap().result)
            .unwrap()
            .made_from
    };
    assert_eq!(test(&mut store, "1"), [at("hex", 1)]);
    make(&mut store, "hex", K::Other, &[], &[("out/hex", "2")]).unwrap();
    assert_eq!(test(&mut store, "1"), [at("hex", 3)]);
}

/// Only what is new is signed and looked at.
#[test]
fn ten_thousand_versions_do_not_slow_a_save() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Other;
    make(&mut store, "doc", kind, &[], &[("out/a", "0")]).unwrap();
    let mut doc = current(&store, "doc");
    drop(store);
    fs::create_dir_all(dir.path().join("artifacts/older/doc")).unwrap();
    for n in 1..10_000 {
        let older = folder::json(&doc.latest).unwrap();
        fs::write(dir.path().join(older::path(&doc.id, n)), older).unwrap();
        doc.latest.follows = Some(rules::revision_of_version(&doc.latest).unwrap());
        doc.latest.version = n + 1;
    }
    let record = dir.path().join("artifacts/doc.json");
    fs::write(record, folder::json(&doc).unwrap()).unwrap();
    let mut store = open(dir.path());
    let begun = std::time::Instant::now();
    make(&mut store, "doc", kind, &[], &[("out/a", "1")]).unwrap();
    let took = begun.elapsed();
    println!("one more after ten thousand: {took:?}");
    // It was 12.7 s in the released build when each was compared with all others.
    let limit = if cfg!(debug_assertions) { 30 } else { 2 };
    assert!(took.as_secs() < limit, "{took:?}");
}

// Trouble --------------------------------------------------------------------

/// Stops at every change to the disk, as a crash would, and opens it again.
#[test]
fn a_save_that_is_cut_short_leaves_the_old_version_or_the_new_one() {
    let mut n = 0;
    let mut seen = [0, 0];
    let ready = fixture();
    let kind = ArtifactKind::Document;
    let first = [("out/x.txt", "one"), ("out/y.txt", "y")];
    make(&mut open(ready.path()), "doc", kind, &[], &first).unwrap();
    loop {
        n += 1;
        let (dir, mut store) = begun_as(ready.path());
        fault::watch(Some((n, Then::Fail)));
        let done = make(&mut store, "doc", kind, &[], &[("out/x.txt", "two")]);
        let watched = fault::seen();
        drop(store);
        if done.is_ok() && watched.count < n {
            break;
        }
        assert_eq!(
            watched.too_early,
            Vec::<std::path::PathBuf>::new(),
            "step {n}"
        );
        let (mut store, _) = ProjectStore::open(dir.path()).unwrap();
        let versions = versions(&store, "doc").len();
        seen[versions - 1] += 1;
        for version in 1..=versions as u32 {
            store
                .read_result(&at("doc", version), &path("out/x.txt"))
                .unwrap();
        }
        let says = ["one", "two"][versions - 1];
        assert_eq!(text(dir.path(), "out/x.txt"), says, "step {n}");
        assert_eq!(
            dir.path().join("out/y.txt").exists(),
            versions == 1,
            "step {n}"
        );
        // What the first try left behind is cleaned up, and nothing else is.
        store.clean_up_results().unwrap();
        store
            .read_result(&at("doc", 1), &path("out/y.txt"))
            .unwrap();
        store
            .read_result(&at("firmware", 1), &path("firmware/arm.hex"))
            .unwrap();
    }
    assert!(seen.iter().all(|n| *n > 3), "{seen:?} of {n}");
}

#[test]
fn only_what_no_version_names_is_cleaned_up() {
    let dir = fixture();
    let mut store = open(dir.path());
    let kind = ArtifactKind::Document;
    make(&mut store, "doc", kind, &[], &[("out/x.txt", "12345")]).unwrap();
    assert_eq!(store.clean_up_results().unwrap(), 0);
    let before = kept(dir.path());
    let gone = super::tests::remove(&store, RecordRef::Artifact(id("doc")));
    store.change(&[gone], &USER).unwrap();
    let mine = dir.path().join("artifacts/files/mine.txt");
    fs::write(&mine, "mine").unwrap();
    assert_eq!(store.clean_up_results().unwrap(), 5);
    assert_eq!(kept(dir.path()), before - 1);
    assert!(mine.exists());
    // A record that cannot be understood may need them.
    fs::write(
        dir.path().join("artifacts/doc (copy).json"),
        "{\"id\":\"doc\"}",
    )
    .unwrap();
    assert!(store.clean_up_results().is_err());
}

// Shapes ---------------------------------------------------------------------

/// A box that is `half` mm long from its middle, about the arm.
fn shape(store: &mut ProjectStore, name: &str, sources: &[SourceRef], half: &str) {
    let solids =
        format!(r#"{{"solids":[{{"solid":"box","half_mm":[{half},1,1],"at_mm":[0,0,0]}}]}}"#);
    about_arm(
        store,
        name,
        sources,
        (&format!("s/{name}.solids.json"), &solids),
    )
    .unwrap();
}

fn about_arm(
    store: &mut ProjectStore,
    name: &str,
    sources: &[SourceRef],
    (at, text): (&str, &str),
) -> Result<SavedResult, ProjectError> {
    let new = NewResult {
        id: id(name),
        name: name.into(),
        kind: ArtifactKind::Shape,
        about: Some(RecordRef::Part(id("arm"))),
        tool: None,
        sources: store.look_up_sources(sources)?,
        files: vec![NewFile {
            path: path(at),
            content: Content::Text(text.into()),
        }],
    };
    store.save_result(new, &USER, jiff::Timestamp::now())
}

/// Which result the arm's shape is from and why it is late, or why it has none.
fn arm(store: &mut ProjectStore) -> Result<(String, Vec<Cause>), String> {
    match store.read_shapes().unwrap().remove(0).shape {
        ShapeRead::Done {
            result,
            out_of_date,
            ..
        } => Ok((result.artifact_id.to_string(), out_of_date)),
        ShapeRead::Failed { why } => Err(why),
    }
}

#[test]
fn a_shape_of_an_older_file_says_so() {
    let dir = fixture();
    let mut store = open(dir.path());
    about_arm(&mut store, "own", &[], ("c/arm.step", "first")).unwrap();
    shape(&mut store, "made", &[from("own")], "1");
    assert_eq!(arm(&mut store), Ok(("made".into(), vec![])));

    about_arm(&mut store, "own", &[], ("c/arm.step", "second")).unwrap();
    let late = vec![Cause::Changed {
        source: from("own"),
    }];
    assert_eq!(arm(&mut store), Ok(("made".into(), late)));

    // Of two, the one from the file that is there now.
    shape(&mut store, "again", &[from("own")], "2");
    assert_eq!(arm(&mut store), Ok(("again".into(), vec![])));
    // Both are.
    shape(&mut store, "third", &[from("own")], "3");
    assert!(arm(&mut store).unwrap_err().contains("Remove one"));
    // None is.
    about_arm(&mut store, "own", &[], ("c/arm.step", "third")).unwrap();
    assert!(arm(&mut store).unwrap_err().contains("Remove one"));
}

/// A volume that openform worked out from a shape.
fn geometry(number: f64) -> Geometry {
    let evidence: Evidence = serde_json::from_value(serde_json::json!({
        "supplied_by": "openform", "obtained": "calculated",
        "source": "The shape of the part", "date": "2026-12-27",
    }))
    .unwrap();
    let unknown = || "not needed here".to_owned();
    Geometry {
        volume: Quantity::Known {
            number,
            unit: Unit::CubicMillimetre,
            range: None,
            evidence,
        },
        centre: Location::Unknown { reason: unknown() },
        volume_inertia: VolumeInertia::Unknown { reason: unknown() },
    }
}

/// Who brought the volume of the arm.
fn supplier(store: &ProjectStore) -> Supplier {
    let MassProperties::Calculated { geometry, .. } = part(store.project(), "arm").mass else {
        panic!("it is calculated");
    };
    let Quantity::Known { evidence, .. } = geometry.volume else {
        panic!("it is known");
    };
    assert_eq!(evidence.obtained, Obtained::Calculated);
    evidence.supplied_by
}

/// Saves the shape of a part with this volume.
fn measured(
    store: &mut ProjectStore,
    name: &str,
    about: &str,
    tool: &str,
    sources: Vec<SourceAt>,
    volume: f64,
) {
    let text = serde_json::json!({"format": 1, "geometry": geometry(volume)}).to_string();
    let new = NewResult {
        id: id(name),
        name: name.into(),
        kind: ArtifactKind::Shape,
        about: Some(RecordRef::Part(id(about))),
        tool: Some(Tool {
            name: tool.into(),
            version: "1".into(),
        }),
        sources,
        files: vec![NewFile {
            path: path(&format!("cad/{name}/shape.json")),
            content: Content::Text(text),
        }],
    };
    store
        .save_result(new, &USER, jiff::Timestamp::now())
        .unwrap();
}

/// Gives the arm this volume, as openform's.
fn claim(store: &mut ProjectStore, volume: f64, by: &ChangedBy) -> Supplier {
    let mut arm = part(store.project(), "arm");
    let MassProperties::Calculated { geometry: g, .. } = &mut arm.mass else {
        panic!("{:?}", arm.mass);
    };
    *g = geometry(volume);
    let edit = write(store, ProjectRecord::Part(arm));
    store.change(&[edit], by).unwrap();
    supplier(store)
}

/// The weight of an opened CAD file comes from openform's own figures, and they say
/// so. Nobody else's do.
#[test]
fn figures_from_the_shape_stay_openforms() {
    let mara = ChangedBy::Agent {
        agent_id: id::<AgentId>("mara"),
    };
    // Which tool made the shape, about which part, what is claimed, and by whom.
    let ours = Supplier::Openform;
    for (tool, about, claimed, by, expected) in [
        ("openform CAD", "arm", 7.5, &USER, ours),
        ("openform CAD", "arm", 7.5, &mara, ours),
        ("openform CAD", "arm", 7.6, &USER, Supplier::User),
        ("openform CAD", "arm", 7.6, &mara, Supplier::Agent),
        ("openform CAD", "servo", 7.5, &USER, Supplier::User),
        ("cc", "arm", 7.5, &USER, Supplier::User),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        measured(&mut store, "made", about, tool, vec![], 7.5);
        claim(&mut store, claimed, by);
        assert_eq!(
            supplier(&store),
            expected,
            "{tool}, {about}, {claimed}, {by:?}"
        );
    }
}

/// The part has another shape by now, so the old figures are no longer openform's.
#[test]
fn figures_of_a_shape_that_is_out_of_date_are_not_openforms() {
    let mara = ChangedBy::Agent {
        agent_id: id::<AgentId>("mara"),
    };
    let dir = fixture();
    let mut store = open(dir.path());
    let cad = dir.path().join("arm.step");
    let make = |store: &mut ProjectStore, name: &str, says: &str, volume: f64| {
        fs::write(&cad, says).unwrap();
        let sources = store.look_up_sources(&[file("arm.step")]).unwrap();
        measured(store, name, "arm", "openform CAD", sources, volume);
    };
    make(&mut store, "first", "one", 7.5);
    assert_eq!(claim(&mut store, 7.5, &mara), Supplier::Openform);
    // Of two shapes, only the one of today's file counts.
    make(&mut store, "second", "two", 15.0);
    assert_eq!(claim(&mut store, 15.0, &mara), Supplier::Openform);
    assert_eq!(claim(&mut store, 7.5, &mara), Supplier::Agent);
    // Nor does an old version count that the agent brings back.
    make(&mut store, "first", "three", 30.0);
    assert_eq!(claim(&mut store, 30.0, &mara), Supplier::Openform);
    let now = jiff::Timestamp::now();
    store.restore_result(&at("first", 1), &mara, now).unwrap();
    assert_eq!(claim(&mut store, 7.5, &mara), Supplier::Agent);
}

/// The crew tries work on a copy that has the records alone.
#[test]
fn a_copy_without_contents_signs_like_the_project() {
    let dir = fixture();
    let mut store = open(dir.path());
    measured(&mut store, "made", "arm", "openform CAD", vec![], 7.5);
    let copied = tempfile::TempDir::new().unwrap();
    copy(dir.path(), copied.path());
    fs::remove_dir_all(copied.path().join("artifacts/files")).unwrap();
    fs::remove_dir_all(copied.path().join(".openform")).unwrap();
    let mut trial = open(copied.path());
    trial.sign_like(store.figures().unwrap());
    let arm = RecordRef::Part(id("arm"));
    for (volume, expected) in [(7.5, Supplier::Openform), (7.6, Supplier::User)] {
        for store in [&mut store, &mut trial] {
            assert_eq!(claim(store, volume, &USER), expected);
        }
        let revision = |store: &ProjectStore| store.records[&arm].revision.clone();
        assert_eq!(revision(&store), revision(&trial));
    }
}

/// It cannot see the files that shapes were made from either.
#[test]
fn a_copy_with_records_alone_knows_which_shapes_are_out_of_date() {
    let arm = RecordRef::Part(id("arm"));
    for (change, expected) in [
        ("none", Supplier::Openform),
        ("now", Supplier::User),
        ("later", Supplier::User),
        ("waits", Supplier::User),
    ] {
        let dir = fixture();
        let mut store = open(dir.path());
        let kind = ArtifactKind::Document;
        save(&mut store, "doc", kind, vec![], &[("out/a", "one")]).unwrap();
        // The user's own text, which the result above never had.
        fs::write(dir.path().join("out/a"), "two").unwrap();
        let sources = store.look_up_sources(&[file("out/a")]).unwrap();
        measured(&mut store, "made", "arm", "openform CAD", sources, 7.5);
        let copied = tempfile::TempDir::new().unwrap();
        copy(dir.path(), copied.path());
        for gone in ["artifacts/files", ".openform", "out", "cad"] {
            fs::remove_dir_all(copied.path().join(gone)).unwrap();
        }
        let (mut trial, _) = ProjectStore::open(copied.path()).unwrap();
        match change {
            "now" => fs::write(dir.path().join("out/a"), "three").unwrap(),
            "waits" => {
                let note = dir.path().join(".openform/copies.json");
                fs::write(note, r#"{"waiting": {"doc": 1}, "placed": {}}"#).unwrap();
            }
            _ => {}
        }
        let mut figures = store.figures().unwrap();
        if change == "later" {
            figures.with_file(path("out/a"), Some("0".repeat(64)));
            fs::write(dir.path().join("out/a"), "three").unwrap();
        }
        trial.sign_like(figures);
        assert_eq!(claim(&mut trial, 7.5, &USER), expected, "{change}");
        assert_eq!(claim(&mut store, 7.5, &USER), expected, "{change}");
        let revision = |store: &ProjectStore| store.records[&arm].revision.clone();
        assert_eq!(revision(&store), revision(&trial), "{change}");
    }
}

/// They are read for every part at once, so they have a limit of their own.
#[test]
fn a_shape_with_too_many_solids() {
    let dir = fixture();
    let mut store = open(dir.path());
    let long = " ".repeat(600 * 1024);
    about_arm(&mut store, "own", &[], ("c/arm.step", &long)).unwrap();
    let refused = about_arm(&mut store, "made", &[], ("c/arm.solids.json", &long));
    assert!(refused.unwrap_err().to_string().contains("16 MB"));

    // Someone else may have written it.
    shape(&mut store, "made", &[], "1");
    let record = dir.path().join("artifacts/made.json");
    let size = versions(&store, "made")[0].files[0].bytes;
    let text = fs::read_to_string(&record).unwrap();
    let edited = text.replace(&format!("\"bytes\": {size}"), "\"bytes\": 600000");
    assert_ne!(edited, text);
    fs::write(&record, edited).unwrap();
    assert!(arm(&mut store).unwrap_err().contains("16 MB"));
}
