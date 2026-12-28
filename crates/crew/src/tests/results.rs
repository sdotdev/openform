//! Results that agents make: a shape, firmware, a report. The record is in `artifacts`
//! and the contents are in `artifacts/files`, by their fingerprint.

use std::fs;
use std::path::Path;

use openform_contracts::artifact::{ArtifactKind, ArtifactRef};
use openform_contracts::kinds::{Body, ChangedBy};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef, Revision};
use openform_contracts::run::{AttemptState, ConflictAnswer};
use serde_json::{Value, json};

use super::bench::{Bench, at, put};
use crate::crew::Begun;
use crate::{CrewError, Outcome};
use openform_core::leave_out::Why;

const FIRST: &str = "solid lid\nendsolid lid\n";

/// Writes a result in a copy, as an agent does by hand.
fn make(folder: &Path, version: u32, contents: &str) {
    let sha256 = crate::disk::hash(contents.as_bytes());
    put(folder, &format!("artifacts/files/{sha256}"), contents);
    record(folder, version, contents.len(), &sha256);
}

fn record(folder: &Path, version: u32, bytes: usize, sha256: &str) {
    let mut result = json!({
        "id": "lid-shape", "name": "Lid", "kind": "shape",
        "latest": {
            "version": version,
            // Whatever it says here, openform knows better.
            "made_at": "2020-01-01T00:00:00Z", "made_by": { "who": "user" },
            "sources": [],
            "files": [{ "path": "out/lid.stl", "bytes": bytes, "sha256": sha256 }],
        },
    });
    if version > 1 {
        // It has to say something here, and openform puts the right one in its place.
        result["latest"]["follows"] = json!("the one before");
    }
    put(folder, "artifacts/lid-shape.json", &result.to_string());
}

fn begin(bench: &mut Bench, task: &str) -> Begun {
    let run = bench.start();
    bench.begin(&run, task)
}

/// Reads one version through the core, which looks at its checksum again.
fn contents(bench: &mut Bench, version: u32) -> String {
    let at = ArtifactRef {
        artifact_id: "lid-shape".parse().unwrap(),
        version,
    };
    let path = "out/lid.stl".parse().unwrap();
    String::from_utf8(bench.project.read_result(&at, &path).unwrap()).unwrap()
}

/// The result as the project has it, with its revision.
fn now(bench: &mut Bench) -> (Value, Revision) {
    let target = RecordRef::Artifact("lid-shape".parse().unwrap());
    let now = bench.project.read(&[target]).unwrap().records.remove(0);
    let ProjectRecord::Artifact(result) = now.record else {
        panic!("no result")
    };
    (serde_json::to_value(result.latest).unwrap(), now.revision)
}

/// How often the history says that the result came to be as it is.
fn told(bench: &mut Bench) -> usize {
    let (_, revision) = now(bench);
    bench.history.count(|_, body| {
        matches!(body, Body::MergeFinished(m)
            if m.changes.iter().any(|c| c.revision.as_ref() == Some(&revision)))
    })
}

#[test]
fn a_new_result_comes_into_the_project_with_its_file() {
    // The first result of a project, too.
    for first in [false, true] {
        let mut bench = Bench::with(|root| {
            if first {
                fs::remove_dir_all(root.join("artifacts")).unwrap();
                fs::remove_dir_all(root.join("simulations")).unwrap();
            }
        });
        let one = begin(&mut bench, "a");
        make(&one.folder, 1, FIRST);
        let handed_in = bench.hand_in(&one);
        assert_eq!(handed_in.left_out, []);
        assert_eq!(bench.merge(&one.attempt.id), Outcome::Merged);
        assert_eq!(contents(&mut bench, 1), FIRST);
        // The copy that people and other programs read.
        assert_eq!(bench.read("out/lid.stl"), FIRST);
        // Git must not change its line endings.
        assert!(
            bench
                .read("artifacts/files/.gitattributes")
                .ends_with("* -text\n")
        );
        let (latest, _) = now(&mut bench);
        assert_eq!(
            latest["made_by"],
            json!({ "who": "agent", "agent_id": "agent-a" })
        );
        assert_eq!(latest["made_at"], json!(at(1)));
        assert_eq!(told(&mut bench), 1, "the history names what is not there");
    }
}

/// What agents are told is what works, word for word.
#[test]
fn an_agent_that_does_what_it_is_told_hands_in_a_result() {
    let mut bench = Bench::new();
    let run = bench.start();
    let told = crate::drive::HOW_TO_WORK;
    let example = told.lines().find(|line| line.starts_with('{')).unwrap();
    for (task, version, text) in [("a", 1, FIRST), ("b", 2, "solid next\n")] {
        let begun = bench.begin(&run, task);
        let sha256 = crate::disk::hash(text.as_bytes());
        put(&begun.folder, &format!("artifacts/files/{sha256}"), text);
        let mut record = example
            .replace("its SHA-256", &sha256)
            .replace("1234", &text.len().to_string());
        if version == 2 {
            assert!(told.contains(r#"add "follows": "before" to latest"#));
            record = record.replace(r#""version": 1"#, r#""version": 2, "follows": "before""#);
        }
        put(&begun.folder, "artifacts/lid-shape.json", &record);
        bench.finish(&begun);
        assert_eq!(contents(&mut bench, version), text);
        assert_eq!(bench.read("out/lid.stl"), text);
    }
}

/// Each kind that agents are told of exists.
#[test]
fn the_kinds_of_results_are_the_right_ones() {
    let told = crate::drive::HOW_TO_WORK;
    let (_, rest) = told.split_once("kind is one of ").unwrap();
    let (kinds, _) = rest.split_once('.').unwrap();
    for kind in kinds.split(", ").flat_map(|k| k.split(" or ")) {
        let known = serde_json::from_value::<ArtifactKind>(json!(kind));
        assert!(known.is_ok(), "{kind}");
    }
}

/// When it was made is a part of a result, so it must not change with each look.
#[test]
fn the_user_can_say_yes_to_a_new_result() {
    let mut bench = Bench::new();
    let looks_right = PassCondition {
        text: "The lid looks right".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![looks_right.clone()]);
    let one = begin(&mut bench, "a");
    make(&one.folder, 1, FIRST);
    bench.hand_in(&one);
    let id = &one.attempt.id;
    let seen = bench.fits(id).seen;
    std::thread::sleep(std::time::Duration::from_millis(5));
    assert_eq!(bench.fits(id).seen, seen);
    let (crew, store, by) = (&bench.crew, &mut bench.project, &ChangedBy::User);
    crew.checked(store, id, &looks_right, &seen, true, by, "", at(2))
        .unwrap();
    assert_eq!(bench.merge(id), Outcome::Merged);
    assert_eq!(contents(&mut bench, 1), FIRST);
}

#[test]
fn a_new_version_leaves_the_one_before_it_as_it_was() {
    for files_the_old_one in [false, true] {
        let mut bench = Bench::new();
        let run = bench.start();
        let one = bench.begin(&run, "a");
        make(&one.folder, 1, FIRST);
        bench.finish(&one);
        let (before, _) = now(&mut bench);

        let two = bench.begin(&run, "b");
        make(&two.folder, 2, "solid thicker\n");
        if files_the_old_one {
            put(
                &two.folder,
                "artifacts/older/lid-shape/1.json",
                &before.to_string(),
            );
            // Nobody made this one.
            put(&two.folder, "artifacts/older/lid-shape/7.json", "{}");
        }
        let left = bench.hand_in(&two).left_out;
        let left: Vec<_> = left.iter().map(|l| (l.path.as_str(), l.why)).collect();
        if files_the_old_one {
            let odd = "artifacts/older/lid-shape/7.json";
            assert_eq!(left, [(odd, Why::OnlyOpenform)]);
            bench.leave_all(&two.attempt.id);
        } else {
            assert_eq!(left, []);
        }
        assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
        assert_eq!(contents(&mut bench, 1), FIRST);
        assert_eq!(contents(&mut bench, 2), "solid thicker\n");
        assert_eq!(told(&mut bench), 1);
        let older = bench.read("artifacts/older/lid-shape/1.json");
        assert_eq!(serde_json::from_str::<Value>(&older).unwrap(), before);
    }
}

#[test]
fn a_merge_of_a_result_that_was_cut_short_is_finished_once() {
    for all_is_in_place in [false, true] {
        let mut bench = Bench::new();
        let one = begin(&mut bench, "a");
        make(&one.folder, 1, FIRST);
        bench.hand_in(&one);
        let id = &one.attempt.id;
        if all_is_in_place {
            let row = bench.crew.planned(&mut bench.project, id, at(2)).unwrap();
            bench.no_end_is_written(true);
            let done = bench.crew.finish_merge(&mut bench.project, row, at(2));
            assert!(done.is_err(), "{done:?}");
            bench.no_end_is_written(false);
            assert_eq!(contents(&mut bench, 1), FIRST);
        } else {
            bench.crew.planned(&mut bench.project, id, at(2)).unwrap();
        }
        let mut bench = bench.restart();
        let state = bench.crew.attempt(id).unwrap().attempt.state;
        assert_eq!(state, AttemptState::Merged);
        assert_eq!(contents(&mut bench, 1), FIRST);
        assert_eq!(now(&mut bench).0["version"], 1);
        assert_eq!(told(&mut bench), 1);
    }
}

#[test]
fn a_result_whose_file_is_not_what_it_says_is_not_taken() {
    type Break = fn(&Path);
    let cases: [(Break, &str); 4] = [
        (
            |folder| record(folder, 1, 5, &crate::disk::hash(b"never")),
            "not in artifacts/files",
        ),
        (
            |folder| record(folder, 1, 3, &crate::disk::hash(FIRST.as_bytes())),
            "not in artifacts/files",
        ),
        (
            |folder| {
                let name = crate::disk::hash(FIRST.as_bytes());
                put(folder, &format!("artifacts/files/{name}"), "something else");
            },
            "Only openform writes",
        ),
        (
            |folder| {
                let secret = format!("key: {}{}\n", "ghp_", "a1".repeat(18));
                make(folder, 1, &secret);
                let name = crate::disk::hash(FIRST.as_bytes());
                fs::remove_file(folder.join("artifacts/files").join(name)).unwrap();
            },
            "password",
        ),
    ];
    for (breaks, why) in cases {
        let mut bench = Bench::new();
        let one = begin(&mut bench, "a");
        make(&one.folder, 1, FIRST);
        breaks(&one.folder);
        let refused = bench
            .crew
            .hand_in(&mut bench.project, &one.attempt.id, at(1));
        let refused: CrewError = refused.unwrap_err();
        assert!(refused.to_string().contains(why), "{refused}");
        // The agent still holds the task, and can put it right.
        for file in fs::read_dir(one.folder.join("artifacts/files")).unwrap() {
            let file = file.unwrap();
            let kept = bench.root().join("artifacts/files").join(file.file_name());
            if !kept.exists() {
                fs::remove_file(file.path()).unwrap();
            }
        }
        make(&one.folder, 1, FIRST);
        bench.finish(&one);
        assert_eq!(contents(&mut bench, 1), FIRST);
    }
}

/// No version is ever replaced, so the one that the user chooses comes after the other.
#[test]
fn two_agents_can_make_the_same_version_at_once() {
    const OTHER: &str = "solid other\nendsolid other\n";
    for version in [1, 2] {
        for answer in [ConflictAnswer::Project, ConflictAnswer::Attempt] {
            let mut bench = Bench::new();
            let run = bench.start();
            if version == 2 {
                let zero = bench.begin(&run, "c");
                make(&zero.folder, 1, "solid\n");
                bench.finish(&zero);
            }
            let one = bench.begin(&run, "a");
            let two = bench.begin(&run, "b");
            make(&one.folder, version, FIRST);
            make(&two.folder, version, OTHER);
            bench.finish(&one);
            let clashes = bench.clash(&two);
            assert_eq!(clashes.len(), 1);
            let (crew, store, by) = (&bench.crew, &mut bench.project, &ChangedBy::User);
            crew.resolve(store, &clashes[0].id, answer.clone(), by, at(3))
                .unwrap();
            assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
            assert_eq!(contents(&mut bench, version), FIRST);
            let (latest, _) = now(&mut bench);
            if answer == ConflictAnswer::Project {
                assert_eq!(latest["version"], version);
                assert_eq!(bench.read("out/lid.stl"), FIRST);
            } else {
                assert_eq!(latest["version"], version + 1);
                assert_eq!(latest["made_by"]["agent_id"], "agent-b");
                assert_eq!(contents(&mut bench, version + 1), OTHER);
                assert_eq!(bench.read("out/lid.stl"), OTHER);
                assert_eq!(told(&mut bench), 1);
            }
        }
    }
}

/// The user turns work down whose merge was stopped in the middle, and wants what is in
/// the project already to go again.
#[test]
fn a_result_of_a_half_done_merge_can_go_again() {
    const LATER: &str = "solid later\nendsolid later\n";
    for version in [1, 2] {
        let mut bench = Bench::new();
        let run = bench.start();
        if version == 2 {
            let zero = bench.begin(&run, "c");
            make(&zero.folder, 1, FIRST);
            bench.finish(&zero);
        }
        let one = bench.begin(&run, "a");
        make(&one.folder, version, LATER);
        bench.hand_in(&one);
        let id = &one.attempt.id;
        let row = bench.crew.planned(&mut bench.project, id, at(2)).unwrap();
        bench.no_end_is_written(true);
        let done = bench.crew.finish_merge(&mut bench.project, row, at(2));
        assert!(done.is_err(), "{done:?}");
        bench.no_end_is_written(false);
        assert_eq!(contents(&mut bench, version), LATER);

        let (crew, store) = (&bench.crew, &mut bench.project);
        let placed = crew.send_back(store, id, "No.", false, at(3)).unwrap();
        assert!(!placed.is_empty());
        let stays = crew.put_back(store, id, &ChangedBy::User, at(4)).unwrap();
        assert_eq!(stays, Vec::<String>::new());
        let kept = bench.root().join("artifacts/files");
        let kept = kept.join(crate::disk::hash(LATER.as_bytes()));
        if version == 1 {
            assert!(!bench.root().join("artifacts/lid-shape.json").exists());
            assert!(!kept.exists());
        } else {
            let (latest, _) = now(&mut bench);
            assert_eq!(
                (&latest["version"], &latest["restored_from"]),
                (&json!(3), &json!(1))
            );
            assert_eq!(bench.read("out/lid.stl"), FIRST);
            // The version in between is in the history of the result, so it stays whole.
            assert_eq!(contents(&mut bench, 2), LATER);
        }
    }
}

#[test]
fn an_agent_can_go_back_to_an_older_version() {
    let mut bench = Bench::new();
    let run = bench.start();
    for (task, version, contents) in [("a", 1, FIRST), ("b", 2, "solid worse\n")] {
        let begun = bench.begin(&run, task);
        make(&begun.folder, version, contents);
        bench.finish(&begun);
    }
    let three = bench.begin(&run, "c");
    make(&three.folder, 3, FIRST);
    let file = three.folder.join("artifacts/lid-shape.json");
    let mut result: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    result["latest"]["restored_from"] = json!(1);
    fs::write(&file, result.to_string()).unwrap();
    bench.finish(&three);
    assert_eq!(now(&mut bench).0["restored_from"], 1);
    assert_eq!(bench.read("out/lid.stl"), FIRST);
}

/// Contents are kept once, whoever has them.
#[test]
fn what_another_result_holds_too_stays() {
    for it_went_on in [false, true] {
        held_by_another(it_went_on);
    }
}

fn held_by_another(it_went_on: bool) {
    let mut bench = Bench::new();
    let one = begin(&mut bench, "a");
    make(&one.folder, 1, FIRST);
    bench.hand_in(&one);
    let id = &one.attempt.id;
    let row = bench.crew.planned(&mut bench.project, id, at(2)).unwrap();
    bench.no_end_is_written(true);
    let done = bench.crew.finish_merge(&mut bench.project, row, at(2));
    assert!(done.is_err(), "{done:?}");
    bench.no_end_is_written(false);

    let (mut version, _) = now(&mut bench);
    version["files"][0]["path"] = json!("mine/lid.stl");
    let mut based_on = None;
    let mut write = |bench: &mut Bench, version: &Value| {
        let mine = json!({ "id": "mine", "name": "Mine", "kind": "shape", "latest": version });
        let record = ProjectRecord::Artifact(serde_json::from_value(mine).unwrap());
        let write = Edit::Write {
            record: Box::new(record),
            based_on: based_on.take(),
        };
        let done = bench.project.change(&[write], &ChangedBy::User).unwrap();
        based_on = done.changes[0].revision.clone();
    };
    write(&mut bench, &version);
    if it_went_on {
        const NEXT: &str = "solid next\n";
        let sha256 = crate::disk::hash(NEXT.as_bytes());
        put(bench.root(), &format!("artifacts/files/{sha256}"), NEXT);
        version["version"] = json!(2);
        version["follows"] = json!("the one before");
        version["files"][0]["bytes"] = json!(NEXT.len());
        version["files"][0]["sha256"] = json!(sha256);
        write(&mut bench, &version);
    }

    let (crew, store) = (&bench.crew, &mut bench.project);
    crew.send_back(store, id, "No.", false, at(3)).unwrap();
    crew.put_back(store, id, &ChangedBy::User, at(4)).unwrap();
    assert!(!bench.root().join("artifacts/lid-shape.json").exists());
    let at = ArtifactRef {
        artifact_id: "mine".parse().unwrap(),
        version: 1,
    };
    let path = "mine/lid.stl".parse().unwrap();
    let kept = bench.project.read_result(&at, &path).unwrap();
    assert_eq!(kept, FIRST.as_bytes());
}
