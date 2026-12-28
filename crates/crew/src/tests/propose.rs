//! What a planning agent may write, and what it hears when it cannot be read.

use std::fs;

use openform_contracts::kinds::Discipline;
use serde_json::{Value, json};

use super::bench::Bench;
use crate::propose::{self, tasks};

fn one(change: impl FnOnce(&mut Value)) -> Value {
    let mut task = json!({
        "name": "lid",
        "title": "Print the lid",
        "detail": "2 mm thick.",
        "kind": "mechanical",
        "requirements": ["r1"],
        "done_when": [{ "text": "It holds" }],
    });
    change(&mut task);
    task
}

#[test]
fn what_is_unclear_in_a_proposal_is_said_to_the_agent() {
    let bench = Bench::new();
    let project = bench.project.project();
    let read = |value: Value| tasks(&value.to_string(), project);
    let made = read(json!([one(|_| {})])).unwrap();
    assert_eq!(made[0].discipline, Some(Discipline::Mechanical));

    let with = |change: fn(&mut Value)| json!([one(change)]);
    let named = |name: &str, after: &str| {
        one(|t| {
            t["name"] = name.into();
            t["after"] = json!([after]);
        })
    };
    let cases = [
        ("cannot be read", json!({})),
        ("from 1 to 40", json!([])),
        ("from 1 to 40", Value::Array(vec![one(|_| {}); 41])),
        ("Two tasks", json!([one(|_| {}), one(|_| {})])),
        ("cannot be read", with(|t| t["agent"] = "me".into())),
        ("cannot be read", with(|t| t["kind"] = "boss".into())),
        ("is planning", with(|t| t["kind"] = "lead".into())),
        ("a title of one line", with(|t| t["title"] = " ".into())),
        ("a title of one line", with(|t| t["title"] = "a\nb".into())),
        (
            "a title of one line",
            with(|t| t["title"] = "a".repeat(121).into()),
        ),
        ("is no task", with(|t| t["after"] = json!(["the moon"]))),
        (
            "does not exist",
            with(|t| t["requirements"] = json!(["r9"])),
        ),
        (
            "id of the requirement",
            with(|t| t["requirements"] = json!([])),
        ),
        ("done_when", with(|t| t["done_when"] = json!([]))),
        (
            "a text of its own",
            with(|t| t["done_when"] = json!([{ "text": "" }])),
        ),
        (
            "empty command",
            with(|t| t["done_when"] = json!([{ "text": "a", "command": [] }])),
        ),
        ("waits for itself", json!([named("lid", "lid")])),
        (
            "waits for itself",
            json!([named("a", "b"), named("b", "a")]),
        ),
    ];
    for (why, value) in cases {
        let e = read(value).unwrap_err().to_string();
        assert!(e.contains(why), "{why:?} in {e:?}");
    }
}

#[test]
fn a_file_that_cannot_be_a_proposal_is_said_to_the_agent() {
    let dir = tempfile::tempdir().unwrap();
    let why = || propose::read(dir.path()).unwrap_err().to_string();
    assert!(why().contains("no file proposed-tasks.json"), "{}", why());
    let file = dir.path().join(propose::FILE);
    let most = 64 * 1024;
    fs::write(&file, "a".repeat(most)).unwrap();
    assert_eq!(propose::read(dir.path()).unwrap().len(), most);
    fs::write(&file, "a".repeat(most + 1)).unwrap();
    assert!(why().contains("longer than 64 KB"), "{}", why());
    fs::write(&file, [0xff, 0xfe]).unwrap();
    assert!(why().contains("not text"), "{}", why());
    #[cfg(unix)]
    {
        let other = dir.path().join("other.json");
        fs::rename(&file, &other).unwrap();
        std::os::unix::fs::symlink(&other, &file).unwrap();
        assert!(why().contains("is a link"), "{}", why());
    }
}
