//! Opens each damaged project with the real core.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use openform_contracts::command::CommandError;
use openform_contracts::project::Access;
use openform_core::ProjectStore;
use openform_damaged_projects::{Expect, all, fixture};

/// Every file and link, but not what openform makes for its own lock.
fn snapshot(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut found = BTreeMap::new();
    let mut folders = vec![root.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            let kind = fs::symlink_metadata(&path).unwrap().file_type();
            if kind.is_dir() {
                folders.push(path);
            } else if !(path.ends_with(".openform/lock") || path.ends_with(".openform/.gitignore"))
            {
                let bytes = if kind.is_symlink() {
                    b"a link".to_vec()
                } else {
                    fs::read(&path).unwrap()
                };
                found.insert(path.strip_prefix(root).unwrap().to_path_buf(), bytes);
            }
        }
    }
    found
}

/// The files that are not as they were.
fn changed(
    before: &BTreeMap<PathBuf, Vec<u8>>,
    after: &BTreeMap<PathBuf, Vec<u8>>,
) -> Option<String> {
    let names: std::collections::BTreeSet<_> = before.keys().chain(after.keys()).collect();
    let changed: Vec<_> = names
        .into_iter()
        .filter(|n| before.get(*n) != after.get(*n))
        .collect();
    (!changed.is_empty()).then(|| format!("changed {changed:?}"))
}

fn tag(value: &impl serde::Serialize, name: &str) -> String {
    serde_json::to_value(value).unwrap()[name]
        .as_str()
        .unwrap()
        .into()
}

#[test]
fn each_damaged_project_is_met_as_it_should_be() {
    let parent = tempfile::Builder::new()
        .prefix("damaged é ")
        .tempdir()
        .unwrap();
    let mut wrong = vec![];
    for case in all() {
        let folder = case.make(parent.path()).unwrap();
        let before = snapshot(&folder);
        let opened = ProjectStore::open(&folder);
        let problem = match (case.expect, opened) {
            (Expect::Refused(part), Err(error)) => {
                let said: CommandError = error.into();
                if !said.message.contains(part) {
                    Some(format!("said \"{}\", without \"{part}\"", said.message))
                } else if said.next_step.is_empty() {
                    Some("did not say what to do".into())
                } else {
                    changed(&before, &snapshot(&folder))
                }
            }
            (Expect::ReadOnly(reason), Ok((store, _))) => match store.view(vec![]).access {
                Access::ReadOnly { why } if tag(&why, "reason") == reason => {
                    changed(&before, &snapshot(&folder))
                }
                other => Some(format!("opened as {other:?}")),
            },
            (Expect::Opens(notices), Ok((store, told))) => {
                let told: Vec<String> = told.iter().map(|n| tag(n, "notice")).collect();
                let access = store.view(vec![]).access;
                if access != Access::ReadWrite {
                    Some(format!("opened as {access:?}"))
                } else {
                    (told != notices).then(|| format!("told {told:?}"))
                }
            }
            (expected, Ok((store, told))) => Some(format!(
                "wanted {expected:?}, opened as {:?} {told:?}",
                store.view(vec![]).access
            )),
            (expected, Err(error)) => Some(format!("wanted {expected:?}, got {error}")),
        };
        if let Some(problem) = problem {
            wrong.push(format!("{}: {problem}", case.name));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn the_project_they_start_from_is_healthy() {
    let parent = tempfile::tempdir().unwrap();
    let case = all()
        .into_iter()
        .find(|c| c.name == "windows_editor")
        .unwrap();
    let healthy = case.make(parent.path()).unwrap();
    let (store, notices) = ProjectStore::open(&healthy).unwrap();
    assert!(notices.is_empty(), "{notices:?}");
    let parts = fs::read_dir(fixture().join("parts")).unwrap().count();
    assert_eq!(store.project().parts.len(), parts);
}

#[test]
fn a_cut_save_ends_with_the_new_state_and_nothing_left_over() {
    let parent = tempfile::tempdir().unwrap();
    let cases = all();
    let case = |name: &str| cases.iter().find(|c| c.name == name).unwrap();
    for (name, brief) in [
        ("cut_save", "The brief as it was being saved.\n"),
        ("cut_save_then_edited", "The brief as it was being saved.\n"),
    ] {
        let folder = case(name).make(parent.path()).unwrap();
        let (store, _) = ProjectStore::open(&folder).unwrap();
        assert_eq!(store.project().brief, brief, "{name}");
        assert!(!folder.join(".openform/journal").exists(), "{name}");
    }
    let folder = case("cut_before_it_counted").make(parent.path()).unwrap();
    let old = fs::read_to_string(fixture().join("brief.md")).unwrap();
    assert_eq!(ProjectStore::open(&folder).unwrap().0.project().brief, old);
}
