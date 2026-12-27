//! The example that comes with openform.

use std::fs;

use openform_contracts::artifact::ShapeRead;
use tempfile::TempDir;

use super::tests::*;
use super::*;
use crate::files::fault::{self, Then};

fn copy_of_it(parent: &Path) -> (ProjectStore, Vec<Notice>) {
    ProjectStore::create_example(parent, jiff::Timestamp::now()).unwrap()
}

/// All that a copy must be, wherever it came from.
fn is_whole(store: &mut ProjectStore) {
    assert_eq!(*store.access(), Access::ReadWrite);
    for file in store.project.artifacts.iter().flat_map(|a| &a.versions) {
        for file in &file.files {
            let found = fs::read(locate(store.root(), file.path.as_str())).unwrap();
            assert_eq!(results::sha256(&found), file.sha256, "{}", file.path);
        }
    }
    assert_eq!(store.out_of_date().unwrap(), []);
}

#[test]
fn all_of_the_example_is_inside_openform() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/example/desk-arm");
    let mut there = Vec::new();
    let mut folders = vec![folder.clone()];
    while let Some(at) = folders.pop() {
        for entry in fs::read_dir(at).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                folders.push(path);
            } else if !path.ends_with(".gitattributes") {
                let name = path.strip_prefix(&folder).unwrap().to_str().unwrap();
                there.push(name.replace('\\', "/"));
            }
        }
    }
    there.sort();
    let inside: Vec<&str> = example::FILES.iter().map(|(path, _)| *path).collect();
    assert_eq!(inside, there);
}

#[test]
fn a_copy_is_a_whole_project_of_the_users_own() {
    let dir = TempDir::new().unwrap();
    // The folder for projects need not be there yet.
    let parent = dir.path().join("openform");
    let (mut store, notices) = copy_of_it(&parent);
    assert_eq!(notices, []);
    assert_eq!(
        store.root(),
        std::path::absolute(parent.join("Desk arm")).unwrap()
    );
    let manifest = &store.project().manifest;
    assert_eq!(manifest.name, "Desk arm");
    assert_ne!(manifest.id.as_str(), "desk-arm");
    is_whole(&mut store);
    let shapes = store.read_shapes().unwrap();
    assert_eq!(shapes.len(), 3);
    for shape in shapes {
        let ShapeRead::Done {
            solids,
            out_of_date,
            ..
        } = shape.shape
        else {
            panic!("{shape:?}");
        };
        assert!(!solids.is_empty() && out_of_date.is_empty());
    }
    // The weight counts, because the figures are those of the shapes.
    for part in &store.project().parts.clone() {
        if let openform_contracts::material::MassProperties::Calculated { geometry, .. } =
            &part.mass
        {
            assert!(store.is_measured(&part.id, geometry), "{}", part.id);
        }
    }
    // It is the user's, so it can be changed and opened again.
    let edit = write(&store, ProjectRecord::Brief("Mine".into()));
    store.change(&[edit], &ChangedBy::User).unwrap();
    drop(store);
    let mut store = open(&parent.join("Desk arm"));
    assert_eq!(store.project().brief, "Mine");
    is_whole(&mut store);
}

#[test]
fn another_copy_leaves_what_is_there_alone() {
    let dir = TempDir::new().unwrap();
    let (mut first, _) = copy_of_it(dir.path());
    let edit = write(&first, ProjectRecord::Brief("Mine".into()));
    first.change(&[edit], &ChangedBy::User).unwrap();
    // A folder of the user's that only has the same name, and one that is a file.
    let theirs = dir.path().join("Desk arm 2");
    fs::create_dir(&theirs).unwrap();
    fs::write(theirs.join("notes.txt"), "mine").unwrap();
    fs::write(dir.path().join("Desk arm 3"), "mine").unwrap();

    let (mut second, notices) = copy_of_it(dir.path());
    assert_eq!(notices, []);
    assert_eq!(second.project().manifest.name, "Desk arm 4");
    assert!(second.root().ends_with("Desk arm 4"));
    assert_ne!(second.project().manifest.id, first.project().manifest.id);
    is_whole(&mut second);
    first.read(&[]).unwrap();
    assert_eq!(first.project().brief, "Mine");
    assert_eq!(folder::names(&theirs, "").unwrap(), ["notes.txt"]);
}

#[test]
fn a_copy_that_was_cut_short_is_finished_or_made_again() {
    let mut again = 0;
    // Each step takes a while, and those of one kind follow each other.
    for n in (1..).step_by(7) {
        let dir = TempDir::new().unwrap();
        fault::watch(Some((n, Then::Fail)));
        let made = ProjectStore::create_example(dir.path(), jiff::Timestamp::now());
        let seen = fault::seen();
        if seen.count < n {
            assert_eq!(seen.too_early, Vec::<PathBuf>::new());
            assert!(n > 60, "{n}");
            break;
        }
        drop(made);
        // The folder opens and is whole, or it is no project yet and is used again.
        let place = dir.path().join("Desk arm");
        let is_there = folder::read_file(&place, MANIFEST).ok().flatten().is_some()
            || journal::read_plan(&place).ok().flatten().is_some();
        let mut store = match is_there {
            true => ProjectStore::open(&place).unwrap().0,
            false => copy_of_it(dir.path()).0,
        };
        again += usize::from(!is_there);
        assert_eq!(
            store.root(),
            std::path::absolute(&place).unwrap(),
            "step {n}"
        );
        is_whole(&mut store);
    }
    assert!(again > 10, "{again}");
}

/// The example is made up, and must never look as if somebody measured it.
#[test]
fn the_example_does_not_pretend() {
    let project = example::project("Desk arm", jiff::Timestamp::now()).unwrap();
    let text = serde_json::to_string(&project).unwrap();
    for never in [
        r#""supplied_by":"user""#,
        r#""supplied_by":"manufacturer""#,
        r#""supplied_by":"agent""#,
        r#""obtained":"measured""#,
        r#""obtained":"datasheet""#,
        r#""confirmed_by_user""#,
        r#""who":"user""#,
        r#""who":"agent""#,
        r#""kind":"test_report""#,
    ] {
        assert!(!text.contains(never), "{never}");
    }
    assert!(project.brief.contains("example that came with openform"));
}
