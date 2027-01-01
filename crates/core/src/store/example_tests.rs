//! The example that comes with openform.

use std::fs;

use openform_contracts::artifact::ShapeRead;
use tempfile::TempDir;

use super::tests::*;
use super::*;
use crate::files::fault::{self, Then};

fn copy_of_it(parent: &Path) -> (ProjectStore, Vec<Notice>) {
    ProjectStore::create_example(parent, None, jiff::Timestamp::now()).unwrap()
}

/// All that a copy must be, wherever it came from.
fn is_whole(store: &mut ProjectStore) {
    assert_eq!(*store.access(), Access::ReadWrite);
    for file in store.project.artifacts.iter().map(|a| &a.latest) {
        for file in &file.files {
            let found = fs::read(locate(store.root(), file.path.as_str())).unwrap();
            assert_eq!(results::sha256(&found), file.sha256, "{}", file.path);
        }
    }
    assert_eq!(store.out_of_date().unwrap(), []);
    // Git on Windows must not change what results hold.
    let rule = fs::read(locate(store.root(), "artifacts/files/.gitattributes")).unwrap();
    assert_eq!(rule, b"* -text\n");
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
    assert_eq!(shapes.len(), 8);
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

/// Folders named as a copy names them, with files that no copy left there.
#[test]
fn a_folder_with_something_of_the_users_is_never_used() {
    let (first, _) = example::ALL[0].contents().next().unwrap();
    for file in [
        "artifacts/files/.gitattributes",
        "artifacts/files/mine.step",
        "artifacts/notes.txt",
        "artifacts/older/doc/1.json",
        first,
    ] {
        let dir = TempDir::new().unwrap();
        let theirs = dir.path().join("Desk arm").join(file);
        fs::create_dir_all(theirs.parent().unwrap()).unwrap();
        fs::write(&theirs, "mine").unwrap();
        let (store, _) = copy_of_it(dir.path());
        assert!(store.root().ends_with("Desk arm 2"), "{file}");
        assert_eq!(fs::read(&theirs).unwrap(), b"mine", "{file}");
        assert!(!dir.path().join("Desk arm/openform.json").exists());
    }
}

/// Two windows, and a click in each at the same time.
#[test]
fn two_copies_at_once_get_a_place_each() {
    let dir = TempDir::new().unwrap();
    let parent = dir.path().to_owned();
    let theirs = std::rc::Rc::new(std::cell::RefCell::new(None));
    let kept = theirs.clone();
    // Just before this one makes the folder that it found free.
    fault::meanwhile("make folder", "Desk arm", move || {
        *kept.borrow_mut() = Some(copy_of_it(&parent).0);
    });
    let (mut mine, _) = copy_of_it(dir.path());
    let mut theirs = theirs.take().unwrap();
    assert!(theirs.root().ends_with("Desk arm"));
    assert!(mine.root().ends_with("Desk arm 2"));
    is_whole(&mut mine);
    is_whole(&mut theirs);
}

#[test]
fn a_copy_that_was_cut_short_is_finished_or_made_again() {
    let mut again = 0;
    // Each step takes a while, and those of one kind follow each other.
    for n in (1..).step_by(7) {
        let dir = TempDir::new().unwrap();
        fault::watch(Some((n, Then::Fail)));
        let made = ProjectStore::create_example(dir.path(), None, jiff::Timestamp::now());
        let seen = fault::seen();
        if seen.count < n {
            assert_eq!(seen.too_early, Vec::<PathBuf>::new());
            // The names of the contents too, which nothing else waits for.
            let contents = Path::new("artifacts/files");
            assert!(seen.flushed.iter().any(|path| path.ends_with(contents)));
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

#[test]
fn each_other_example_is_whole_and_takes_only_its_own_results() {
    for example in &example::ALL[1..] {
        let dir = TempDir::new().unwrap();
        let made =
            ProjectStore::create_example(dir.path(), Some(example.key), jiff::Timestamp::now());
        let (mut store, notices) = made.unwrap();
        assert_eq!(notices, []);
        assert!(store.root().ends_with(example.name));
        is_whole(&mut store);
        for (path, bytes) in example.beside() {
            assert_eq!(std::fs::read(store.root().join(path)).unwrap(), bytes);
        }
        // The desk arm has no guide or page, and the table of parts is only looked at.
        let bare = ["desk-arm-fixed", "every-part"];
        assert!(!example.beside().is_empty() || bare.contains(&example.key));
        let gaps = crate::look::guide_gaps(store.root(), store.project()).unwrap();
        assert!(gaps.is_empty(), "{}: {gaps:?}", example.key);
        for shape in store.read_shapes().unwrap() {
            let ShapeRead::Done { out_of_date, .. } = shape.shape else {
                panic!("{shape:?}");
            };
            assert!(out_of_date.is_empty(), "{}", example.key);
        }
        for part in &store.project().parts.clone() {
            if let openform_contracts::material::MassProperties::Calculated { geometry, .. } =
                &part.mass
            {
                assert!(store.is_measured(&part.id, geometry), "{}", part.id);
            }
        }
        // Another shape of the desk arm brings none of the desk arm's own shapes along.
        if !stands_alone(example) {
            assert!(example.contents().count() == example::ALL[0].contents().count());
        }
    }
}

fn stands_alone(example: &example::Example) -> bool {
    // The mended desk arm lies over the desk arm, but brings the library's batteries.
    if example.key == "desk-arm-fixed" {
        return true;
    }
    let manifest = format!("src/example/{}/openform.json", example.key);
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(manifest)
        .exists()
        && example.key != "desk-arm"
}

/// The example is made up, and must never look as if somebody measured it.
#[test]
fn the_example_does_not_pretend() {
    for example in example::ALL {
        let project = example
            .project(example.name, jiff::Timestamp::now())
            .unwrap();
        let text = serde_json::to_string(&project).unwrap();
        // A product of its own takes its parts from the library, with their data sheets.
        let desk_arms = !stands_alone(example);
        if desk_arms {
            assert!(!text.contains(r#""supplied_by":"manufacturer""#));
            assert!(!text.contains(r#""obtained":"datasheet""#));
        }
        for never in [
            r#""supplied_by":"user""#,
            r#""supplied_by":"agent""#,
            r#""obtained":"measured""#,
            r#""confirmed_by_user""#,
            r#""who":"user""#,
            r#""who":"agent""#,
            r#""kind":"test_report""#,
        ] {
            assert!(!text.contains(never), "{never}");
        }
        assert!(project.brief.contains("example that came with openform"));
    }
}

/// Many tests use the project in `tests/fixtures`, so what they prove is only true of
/// this one while both have the same shapes, wires and firmware.
#[test]
fn the_example_works_like_the_one_that_the_tests_use() {
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects");
    let tested = |path: &str| {
        let on_top = fixtures.join("v3-shapes").join(path);
        fs::read(on_top).or_else(|_| fs::read(fixtures.join("v4").join(path)))
    };
    let shipped = example::ALL[0]
        .project("Desk arm", jiff::Timestamp::now())
        .unwrap();
    let json = |path: String| -> serde_json::Value {
        serde_json::from_slice(&tested(&path).unwrap()).unwrap()
    };
    let same = |list: &str, all: Vec<(&str, serde_json::Value)>| {
        let mut names = folder::names(&fixtures.join("v4"), list).unwrap();
        names.retain(|name| name.ends_with(".json"));
        assert_eq!(names.len(), all.len(), "{list}");
        for (id, shipped) in all {
            let mut both = [shipped, json(format!("{list}/{id}.json"))];
            both.iter_mut().for_each(without_origin);
            assert_eq!(both[0], both[1], "{list}/{id}");
        }
    };
    fn value(x: &impl serde::Serialize) -> serde_json::Value {
        serde_json::to_value(x).unwrap()
    }
    let all = |list: &str| -> Vec<(String, serde_json::Value)> {
        let whole = value(&shipped);
        let list = whole[list].as_array().unwrap().iter();
        list.map(|x| (x["id"].as_str().unwrap().to_owned(), x.clone()))
            .collect()
    };
    // Where the button, the light and the resistor stand on the plate is for the eye only,
    // and no run reads it. The tests' project keeps them off the plate.
    const MOUNTED: [&str; 3] = ["button", "light", "resistor"];
    for list in ["joints", "wires", "simulations"] {
        let mut all = all(list);
        all.retain(|(id, _)| !MOUNTED.iter().any(|m| *id == format!("{m}-on-base")));
        same(list, all.iter().map(|(id, x)| (&**id, x.clone())).collect());
    }
    for (id, mut piece) in all("instances") {
        let mut tested = json(format!("instances/{id}.json"));
        if MOUNTED.contains(&&*id) {
            for x in [&mut piece, &mut tested] {
                x.as_object_mut().unwrap().remove("place");
            }
        }
        without_origin(&mut piece);
        without_origin(&mut tested);
        assert_eq!(piece, tested, "instances/{id}");
    }
    // What a run reads of each part: its pins, its motor and its settings.
    for (id, mut part) in all("parts") {
        let mut tested = json(format!("parts/{id}.json"));
        for x in [&mut part, &mut tested] {
            let x = x.as_object_mut().unwrap();
            x.remove("mass");
            x.remove("count");
            // Nor where a pin is, which only the drawing of the wires reads.
            for pin in x["pins"].as_array_mut().unwrap() {
                pin.as_object_mut().unwrap().remove("place");
            }
        }
        without_origin(&mut part);
        without_origin(&mut tested);
        assert_eq!(part, tested, "{id}");
    }
    let files = shipped.artifacts.iter().flat_map(|a| &a.latest.files);
    // The shipped plate is wider, to hold the button, the light and the resistor.
    for file in files.filter(|f| !f.path.as_str().starts_with("cad/Base/")) {
        let there = tested(file.path.as_str()).unwrap();
        assert_eq!(results::sha256(&there), file.sha256, "{}", file.path);
    }
}

/// Takes out who said a figure, and why one is not known.
fn without_origin(x: &mut serde_json::Value) {
    match x {
        serde_json::Value::Object(all) => {
            all.remove("evidence");
            all.remove("reason");
            all.values_mut().for_each(without_origin);
        }
        serde_json::Value::Array(all) => all.iter_mut().for_each(without_origin),
        _ => {}
    }
}
