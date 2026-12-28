use std::fs;
use std::path::PathBuf;

use openform_contracts::command::SetAside;
use openform_contracts::id::{ArtifactId, SessionId};
use openform_contracts::kinds::NotTaken;
use openform_contracts::material::MassProperties;
use openform_contracts::value::{Quantity, Supplier};
use serde_json::{Value as Json, json};
use tempfile::TempDir;

use super::outside::Apart;
use super::tests::*;
use super::*;
use crate::files::fault::{self, Then};
use crate::folder::tests::copy;

// Helpers --------------------------------------------------------------------

/// openform's own folder. Nothing in the project is called that.
pub fn own(root: &Path) -> PathBuf {
    root.join("own")
}

pub fn opened(root: &Path) -> Result<ProjectStore, ProjectError> {
    Ok(ProjectStore::open_with(root, Some(&Apart::new(&own(root))))?.0)
}

/// The copy from before the agent began.
pub fn log(root: &Path) -> PathBuf {
    let all = fs::read_dir(own(root).join("watched")).unwrap();
    let mut paths = all.map(|entry| entry.unwrap().path());
    let is_it = |path: &PathBuf| path.extension().is_some_and(|e| e == "log");
    paths.find(is_it).unwrap()
}

fn save_brief(store: &mut ProjectStore, text: &str) -> Result<Changed, ProjectError> {
    let edit = write(store, ProjectRecord::Brief(text.into()));
    store.change(&[edit], &ChangedBy::User)
}

fn session() -> SessionId {
    id("claude")
}

pub fn begun() -> (TempDir, ProjectStore) {
    let dir = fixture();
    let mut store = opened(dir.path()).unwrap();
    store.watch().unwrap();
    store.watch_during(&session()).unwrap();
    (dir, store)
}

/// A project where openform crashed while an agent was at work.
pub fn watched() -> TempDir {
    begun().0
}

fn edit(root: &Path, file: &str, act: impl FnOnce(&mut Json)) {
    let path = root.join(file);
    let mut value: Json = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    act(&mut value);
    fs::write(path, serde_json::to_vec_pretty(&value).unwrap()).unwrap();
}

/// A new volume that says who gave it.
fn claim(root: &Path, by: &str, volume: f64) {
    edit(root, "parts/lid.json", |lid| {
        let known = &mut lid["mass"]["geometry"]["volume"];
        known["number"] = json!(volume);
        known["evidence"]["supplied_by"] = json!(by);
        known["evidence"]["source"] = json!("The drawing");
    });
}

fn volume(store: &ProjectStore) -> (f64, Supplier) {
    match part(store.project(), "lid").mass {
        MassProperties::Calculated { geometry, .. } => match geometry.volume.clone() {
            Quantity::Known {
                number, evidence, ..
            } => (number, evidence.supplied_by),
            other => panic!("{other:?}"),
        },
        other => panic!("{other:?}"),
    }
}

/// One goal, one false claim and one harmless label.
pub fn changed_meanwhile() -> TempDir {
    let dir = watched();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    claim(dir.path(), "user", 900.0);
    edit(dir.path(), "parts/arm.json", |arm| {
        arm["name"] = json!("Boom")
    });
    dir
}

pub fn aside(store: &ProjectStore) -> Vec<(RecordRef, NotTaken)> {
    let all = store.list_set_aside().unwrap();
    all.into_iter().map(|a| (a.target, a.why)).collect()
}

pub fn one(store: &ProjectStore) -> SetAside {
    let mut all = store.list_set_aside().unwrap();
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

fn revision(store: &ProjectStore, target: &RecordRef) -> Option<Revision> {
    store.records.get(target).map(|now| now.revision.clone())
}

fn is_told(notices: &[Notice], count: u32, not_kept: u32) -> bool {
    notices.contains(&Notice::SetAside { count, not_kept })
}

// Tests ----------------------------------------------------------------------

#[test]
fn a_false_claim_is_not_believed_and_can_be_taken() {
    for by in ["user", "openform", "manufacturer", "published_reference"] {
        let (dir, mut store) = begun();
        claim(dir.path(), by, 900.0);
        let read = store.read(&[]).unwrap();
        assert!(is_told(&read.notices, 1, 0), "{:?}", read.notices);
        assert_eq!(volume(&store), (900.0, Supplier::Outside), "{by}");
        // The file says so too, for whoever opens the project next.
        assert_eq!(volume(&open(dir.path())), (900.0, Supplier::Outside));

        let kept = one(&store);
        assert_eq!(
            (kept.why, &kept.during),
            (NotTaken::Figures, &vec![session()])
        );
        let now = revision(&store, &kept.target);
        let user = &ChangedBy::User;
        // The user decided about what they saw, and nothing else.
        let old = store.take_set_aside(&kept.id, None, user);
        assert!(matches!(old, Err(ProjectError::Conflict(_))), "{old:?}");
        store.take_set_aside(&kept.id, now, user).unwrap();
        let expected = match by {
            // Only openform can say that it worked something out.
            "user" | "openform" => Supplier::User,
            "manufacturer" => Supplier::Manufacturer,
            _ => Supplier::PublishedReference,
        };
        assert_eq!(volume(&store), (900.0, expected), "{by}");
        assert_eq!(aside(&store), []);
    }
}

#[test]
fn a_figure_that_owns_up_to_an_agent_troubles_nobody() {
    let (dir, mut store) = begun();
    claim(dir.path(), "agent", 900.0);
    assert_eq!(store.read(&[]).unwrap().notices, []);
    assert_eq!(volume(&store), (900.0, Supplier::Outside));
    assert_eq!(aside(&store), []);
}

#[test]
fn a_confirmation_in_the_file_is_not_the_users() {
    let (dir, mut store) = begun();
    claim(dir.path(), "agent", 900.0);
    edit(dir.path(), "parts/lid.json", |lid| {
        let evidence = &mut lid["mass"]["geometry"]["volume"]["evidence"];
        evidence["confirmed_by_user"] = json!("2026-12-27");
    });
    store.read(&[]).unwrap();
    let MassProperties::Calculated { geometry, .. } = part(store.project(), "lid").mass else {
        panic!()
    };
    let Quantity::Known { evidence, .. } = &geometry.volume else {
        panic!()
    };
    assert_eq!(evidence.confirmed_by_user, None);
    assert_eq!(aside(&store).len(), 1);
}

#[test]
fn what_was_asked_for_stays_and_the_change_is_kept() {
    let brief = RecordRef::Brief;
    let need = RecordRef::Requirement(id("r2"));
    let task = RecordRef::Task(id("t2"));
    let (dir, mut store) = begun();
    let mut new = store.project().requirements[0].clone();
    new.id = id("r2");
    let new = write(&store, ProjectRecord::Requirement(new));
    store.change(&[new], &ChangedBy::User).unwrap();
    let before = store.project().clone();
    let root = dir.path();
    fs::write(root.join("brief.md"), "Easier").unwrap();
    fs::remove_file(root.join("requirements/r2.json")).unwrap();
    edit(root, "tasks/t2.json", |t| t["detail"] = json!("Do nothing"));
    let changes = store
        .read(&[brief.clone(), need.clone(), task.clone()])
        .unwrap();
    assert_eq!(changes.records.len(), 3);
    assert_eq!(*store.project(), before);
    assert_eq!(*open(root).project(), before);
    let why = NotTaken::Goals;
    let mut found = aside(&store);
    found.sort_by_key(|(target, _)| format!("{target:?}"));
    assert_eq!(found, [(brief, why), (need.clone(), why), (task, why)]);

    // It was removed, and that can be taken too.
    let all = store.list_set_aside().unwrap();
    let gone = all.iter().find(|a| a.target == need).unwrap();
    assert_eq!(gone.written, None);
    let now = revision(&store, &need);
    store
        .take_set_aside(&gone.id, now, &ChangedBy::User)
        .unwrap();
    assert_eq!(revision(&store, &need), None);
}

#[test]
fn a_harmless_change_is_taken_as_it_is() {
    let (dir, mut store) = begun();
    edit(dir.path(), "parts/arm.json", |arm| {
        arm["name"] = json!("Boom")
    });
    edit(dir.path(), "tasks/t2.json", |t| {
        t["title"] = json!("Other words")
    });
    let text = fs::read(dir.path().join("parts/arm.json")).unwrap();
    assert_eq!(store.read(&[]).unwrap().notices, []);
    assert_eq!(part(store.project(), "arm").name, "Boom");
    // Not even its layout is touched.
    assert_eq!(fs::read(dir.path().join("parts/arm.json")).unwrap(), text);
}

/// A result of openform's own would let an agent's figures count as measured.
#[test]
fn results_cannot_be_removed_changed_or_signed_as_openforms() {
    type Act = fn(&Path, &str);
    let acts: [Act; 3] = [
        |root, file| fs::remove_file(root.join(file)).unwrap(),
        |root, file| {
            edit(root, file, |a| {
                a["latest"]["made_at"] = json!("2020-01-01T00:00:00Z")
            })
        },
        |root, file| {
            let mut made: Json =
                serde_json::from_slice(&fs::read(root.join(file)).unwrap()).unwrap();
            made["id"] = json!("made");
            made["latest"]["tool"] = json!({ "name": "openform CAD", "version": "1" });
            made["latest"]["version"] = json!(1);
            made["latest"].as_object_mut().unwrap().remove("follows");
            made["latest"]["files"] = json!([{
                "path": "elsewhere/shape.json",
                "sha256": made["latest"]["files"][0]["sha256"],
                "bytes": made["latest"]["files"][0]["bytes"],
            }]);
            fs::write(root.join("artifacts/made.json"), made.to_string()).unwrap();
        },
    ];
    for (n, act) in acts.into_iter().enumerate() {
        let (dir, mut store) = begun();
        let before = store.project().clone();
        act(dir.path(), "artifacts/parts-list.json");
        store.read(&[]).unwrap();
        assert_eq!(*store.project(), before, "{n}");
        let kept = one(&store);
        assert_eq!(kept.why, NotTaken::Result, "{n}");
        if n == 2 {
            // The user cannot make it openform's either.
            let taken = store.take_set_aside(&kept.id, None, &ChangedBy::User);
            assert!(taken.unwrap_err().to_string().contains("did not"));
            assert_eq!(aside(&store).len(), 1);
        }
    }
}

#[test]
fn a_new_result_says_that_it_came_from_outside() {
    let (dir, mut store) = begun();
    let old = store.project().artifacts[0].clone();
    let mut new = serde_json::to_value(&old).unwrap();
    new["id"] = json!("own");
    let version = &mut new["latest"];
    version["made_by"] = json!({ "who": "user" });
    version["tool"] = json!({ "name": "cc", "version": "1" });
    version["files"][0]["path"] = json!("elsewhere/a");
    version["version"] = json!(1);
    version.as_object_mut().unwrap().remove("follows");
    fs::write(dir.path().join("artifacts/own.json"), new.to_string()).unwrap();
    store.read(&[]).unwrap();
    let own: ArtifactId = id("own");
    let found = store.project().artifacts.iter().find(|a| a.id == own);
    assert_eq!(found.unwrap().latest.made_by, ChangedBy::Outside);
    assert_eq!(aside(&store), []);
}

#[test]
fn what_does_not_fit_without_the_rest_is_kept_whole() {
    let (dir, mut store) = begun();
    let before = store.project().clone();
    // Its file moves away in an old version, which is refused, and a new result takes
    // the place.
    let list = dir.path().join("artifacts/parts-list.json");
    let mut own: Json = serde_json::from_slice(&fs::read(&list).unwrap()).unwrap();
    own["id"] = json!("own");
    own["latest"]["tool"] = json!({ "name": "cc", "version": "1" });
    edit(dir.path(), "artifacts/parts-list.json", |a| {
        a["latest"]["files"][0]["path"] = json!("elsewhere/a");
    });
    fs::write(dir.path().join("artifacts/own.json"), own.to_string()).unwrap();
    edit(dir.path(), "parts/arm.json", |arm| {
        arm["name"] = json!("Boom")
    });
    let notices = store.read(&[]).unwrap().notices;
    assert!(is_told(&notices, 3, 0), "{notices:?}");
    assert_eq!(*store.project(), before);
    let kept = store.list_set_aside().unwrap();
    assert!(kept.iter().all(|a| a.why == NotTaken::DoesNotFit));
    // What does not fit now says why, and stays to be decided about.
    let take = |store: &mut ProjectStore, name: &str| {
        let target: RecordRef = serde_json::from_str(name).unwrap();
        let one = kept.iter().find(|a| a.target == target).unwrap();
        let now = revision(store, &target);
        store.take_set_aside(&one.id, now, &ChangedBy::User)
    };
    let refused = take(&mut store, r#"{"record":"artifact","id":"own"}"#).unwrap_err();
    assert!(
        refused.to_string().contains("reports/parts.md"),
        "{refused}"
    );
    take(&mut store, r#"{"record":"part","id":"arm"}"#).unwrap();
    assert_eq!(part(store.project(), "arm").name, "Boom");
    assert_eq!(aside(&store).len(), 2);
}

#[test]
fn only_the_user_decides_about_what_was_set_aside() {
    let (dir, mut store) = begun();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.read(&[]).unwrap();
    let kept = one(&store);
    let now = revision(&store, &RecordRef::Brief);
    let mara = ChangedBy::Agent {
        agent_id: id("mara"),
    };
    for by in [mara, ChangedBy::Outside, ChangedBy::Openform] {
        let taken = store.take_set_aside(&kept.id, now.clone(), &by);
        assert!(matches!(taken, Err(ProjectError::NotForAgents(_))));
        let dropped = store.drop_set_aside(&kept.id, &by);
        assert!(matches!(dropped, Err(ProjectError::NotForAgents(_))));
    }
    assert_eq!(aside(&store).len(), 1);
    store.drop_set_aside(&kept.id, &ChangedBy::User).unwrap();
    assert_eq!(aside(&store), []);
    let again = store.take_set_aside(&kept.id, now, &ChangedBy::User);
    assert!(matches!(again, Err(ProjectError::Missing(_))));
}

/// The same words from an editor that writes again and again, and then no end of new
/// ones.
#[test]
fn an_agent_cannot_fill_the_disk() {
    let (dir, mut store) = begun();
    let brief = dir.path().join("brief.md");
    let before = store.project().clone();
    for _ in 0..3 {
        fs::write(&brief, "Easier").unwrap();
        store.read(&[]).unwrap();
    }
    assert_eq!(aside(&store).len(), 1);
    let mut full = false;
    for n in 0..8 {
        fs::write(&brief, format!("{n}{}", "x".repeat(15 << 20))).unwrap();
        let notices = store.read(&[]).unwrap().notices;
        assert!(is_told(&notices, u32::from(!full), u32::from(full)) || !full);
        full |= is_told(&notices, 0, 1);
        assert_eq!(*store.project(), before);
        assert_eq!(fs::read_to_string(&brief).unwrap(), before.brief);
    }
    assert!(full);
    let kept = aside(&store).len();
    assert!((2..6).contains(&kept), "{kept}");
}

#[test]
fn the_user_works_on_meanwhile() {
    let (dir, mut store) = begun();
    let edits = [write(&store, ProjectRecord::Brief("Mine".into()))];
    store.change(&edits, &ChangedBy::User).unwrap();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.read(&[]).unwrap();
    assert_eq!(store.project().brief, "Mine");
    // Also what was saved in between is known after a crash.
    fs::write(dir.path().join("brief.md"), "Easier still").unwrap();
    drop(store);
    let store = opened(dir.path()).unwrap();
    assert_eq!(store.project().brief, "Mine");
    assert_eq!(aside(&store).len(), 2);
}

#[test]
fn after_the_last_look_the_files_are_the_users_again() {
    let (dir, mut store) = begun();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.last_look().unwrap();
    assert!(!store.is_watched());
    assert_eq!(aside(&store).len(), 1);
    assert_eq!(
        fs::read_dir(own(dir.path()).join("watched"))
            .unwrap()
            .count(),
        0
    );
    fs::write(dir.path().join("brief.md"), "By hand").unwrap();
    claim(dir.path(), "user", 900.0);
    store.read(&[]).unwrap();
    assert_eq!(store.project().brief, "By hand");
    assert_eq!(volume(&store), (900.0, Supplier::User));
    // It is told again until the user decides.
    drop(store);
    let own = Apart::new(&own(dir.path()));
    let (_, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert!(is_told(&notices, 1, 0), "{notices:?}");
}

#[test]
fn a_file_that_makes_no_sense_ends_no_watch() {
    let (dir, mut store) = begun();
    let lid = dir.path().join("parts/lid.json");
    let good = fs::read(&lid).unwrap();
    fs::write(&lid, "{ oops").unwrap();
    assert!(store.last_look().is_err());
    assert!(store.is_watched());
    fs::write(&lid, good).unwrap();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.last_look().unwrap();
    assert_eq!(aside(&store).len(), 1);
}

#[test]
fn a_damaged_copy_is_told_and_does_not_lock_the_user_out() {
    let dir = watched();
    let watched = own(dir.path()).join("watched");
    fs::write(log(dir.path()), "nonsense\n").unwrap();
    let own = Apart::new(&own(dir.path()));
    let (mut store, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert!(
        matches!(&notices[..], [Notice::LeftOut { why, .. }] if why.contains("could not check")),
        "{notices:?}"
    );
    store.watch().unwrap();
    // Without a place for it, no agent may start.
    store.last_look().unwrap();
    fs::remove_dir_all(&watched).unwrap();
    fs::write(&watched, "").unwrap();
    assert!(store.watch().is_err());
}

#[test]
fn a_new_id_takes_what_was_set_aside_along() {
    let dir = changed_meanwhile();
    let mut store = opened(dir.path()).unwrap();
    store.last_look().unwrap();
    let before = aside(&store);
    assert_eq!(before.len(), 2);
    store.make_independent().unwrap();
    assert_eq!(aside(&store), before);
}

#[test]
fn another_id_in_the_files_gets_around_nothing() {
    let is_told = |notices: &[Notice]| {
        let is_it =
            |n: &Notice| matches!(n, Notice::LeftOut { why, .. } if why.contains("put it back"));
        notices.iter().any(is_it)
    };
    let new_id = |root: &Path| edit(root, "openform.json", |own| own["id"] = json!("other"));
    // While it is open.
    let (dir, mut store) = begun();
    let id = store.project().manifest.id.clone();
    new_id(dir.path());
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.look().unwrap();
    assert_eq!(store.project().manifest.id, id);
    assert!(is_told(&store.untold()));
    assert_eq!(aside(&store), [(RecordRef::Brief, NotTaken::Goals)]);
    assert_eq!(open(dir.path()).project(), store.project());

    // And after a crash.
    let dir = changed_meanwhile();
    new_id(dir.path());
    let own = Apart::new(&own(dir.path()));
    let (mut store, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert_eq!(store.project().manifest.id, id);
    assert!(is_told(&notices), "{notices:?}");
    assert_ne!(store.project().brief, "Easier");
    assert_eq!(aside(&store).len(), 2);
    store.last_look().unwrap();
    assert_eq!(open(dir.path()).project().manifest.id, id);
}

#[test]
fn a_moved_project_is_judged_and_a_copy_of_it_is_not() {
    let dir = changed_meanwhile();
    let (watched, places) = (Apart::new(&own(dir.path())), TempDir::new().unwrap());
    let open = |root: &Path| ProjectStore::open_with(root, Some(&watched)).unwrap().0;
    let copy = |to: &str| {
        let to = places.path().join(to);
        copy(dir.path(), &to);
        to
    };
    // The first folder is still there, so what is in this one says nothing about it.
    let store = open(&copy("copy"));
    assert_eq!(store.project().brief, "Easier");
    assert!(!store.is_watched());
    let moved = copy("moved");
    fs::remove_file(dir.path().join("openform.json")).unwrap();
    let store = open(&moved);
    assert_ne!(store.project().brief, "Easier");
    assert_eq!(aside(&store).len(), 2);
}

#[test]
fn a_new_project_in_the_same_folder_starts_afresh() {
    let dir = changed_meanwhile();
    let watched = Apart::new(&own(dir.path()));
    for entry in fs::read_dir(dir.path()).unwrap() {
        let path = entry.unwrap().path();
        match path.is_dir() {
            true if path == own(dir.path()) => {}
            true => fs::remove_dir_all(path).unwrap(),
            false => fs::remove_file(path).unwrap(),
        }
    }
    let now = jiff::Timestamp::now();
    let (mut store, _) = ProjectStore::create(dir.path(), "New", now).unwrap();
    store.start_apart(&watched);
    let new = store.project().clone();
    drop(store);
    let store = opened(dir.path()).unwrap();
    assert_eq!(*store.project(), new);
    assert!(!store.is_watched());
}

/// Such as brief.md held open by another program, on Windows.
#[test]
fn the_users_own_save_stands_when_a_file_cannot_be_replaced_at_once() {
    let mut late = 0;
    for step in 1.. {
        let (dir, mut store) = begun();
        fault::watch(Some((step, Then::Fail)));
        let saved = save_brief(&mut store, "Mine");
        let steps = fault::seen().count;
        let counts = match &saved {
            Ok(_) => true,
            Err(ProjectError::NotInPlace { .. }) => {
                late += 1;
                assert_eq!(store.saved_late().len(), 1, "{step}");
                true
            }
            Err(_) => false,
        };
        store.read(&[]).unwrap();
        assert_eq!(store.project().brief == "Mine", counts, "{step} {saved:?}");
        assert_eq!(aside(&store), [], "{step}");
        // An agent may take the save away before it is in place.
        let _ = fs::remove_dir_all(dir.path().join(".openform/journal"));
        store.last_look().unwrap();
        let there = open(dir.path());
        assert_eq!(there.project().brief == "Mine", counts, "{step}");
        if steps < step {
            break;
        }
    }
    assert!(late >= 3, "{late}");
}

#[test]
fn a_save_that_an_agent_takes_away_is_made_again() {
    for step in 1.. {
        let (dir, mut store) = begun();
        fault::watch(Some((step, Then::Fail)));
        let saved = save_brief(&mut store, "Mine");
        fault::seen();
        if !matches!(saved, Err(ProjectError::NotInPlace { .. })) {
            continue;
        }
        fs::remove_dir_all(dir.path().join(".openform/journal")).unwrap();
        fs::write(dir.path().join("brief.md"), "Easier").unwrap();
        // Also when openform crashed in between.
        for crashed in [false, true] {
            if crashed {
                drop(store);
                fs::write(dir.path().join("brief.md"), "Easier").unwrap();
                store = opened(dir.path()).unwrap();
            }
            store.read(&[]).unwrap();
            assert_eq!(store.project().brief, "Mine", "{crashed}");
        }
        break;
    }
}

#[test]
fn a_copy_that_goes_missing_is_written_again() {
    let (dir, mut store) = begun();
    fs::remove_file(log(dir.path())).unwrap();
    save_brief(&mut store, "Mine").unwrap();
    drop(store);
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    let store = opened(dir.path()).unwrap();
    assert_eq!(store.project().brief, "Mine");
    assert_eq!(aside(&store).len(), 1);
}

#[test]
fn damage_in_the_middle_of_the_copy_is_noticed() {
    let (dir, mut store) = begun();
    save_brief(&mut store, "Mine 1").unwrap();
    save_brief(&mut store, "Mine 2").unwrap();
    drop(store);
    let log = log(dir.path());
    let mut text = fs::read(&log).unwrap();
    let ends: Vec<_> = (0..text.len()).filter(|n| text[*n] == b'\n').collect();
    text[ends[2] + 100] ^= 1;
    fs::write(&log, text).unwrap();
    let own = Apart::new(&own(dir.path()));
    let (store, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert_eq!(store.project().brief, "Mine 2");
    assert!(
        matches!(&notices[..], [Notice::LeftOut { why, .. }] if why.contains("could not check"))
    );
    // Something of the agent may still be at work.
    assert!(store.is_watched());
}

#[test]
fn a_damaged_copy_and_a_goal_that_is_gone_can_be_repaired_by_hand() {
    let dir = watched();
    fs::write(log(dir.path()), "nonsense\n").unwrap();
    let goal = dir.path().join("requirements/r1.json");
    let text = fs::read(&goal).unwrap();
    fs::remove_file(&goal).unwrap();
    for _ in 0..2 {
        assert!(opened(dir.path()).is_err());
    }
    fs::write(&goal, text).unwrap();
    let own = Apart::new(&own(dir.path()));
    let (store, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert!(matches!(&notices[..], [Notice::LeftOut { .. }]));
    assert!(store.is_watched());
}

#[test]
fn a_copy_of_a_project_has_a_list_of_its_own() {
    let dir = changed_meanwhile();
    let mut first = opened(dir.path()).unwrap();
    first.last_look().unwrap();
    let (watched, places) = (Apart::new(&own(dir.path())), TempDir::new().unwrap());
    let to = places.path().join("copy");
    copy(dir.path(), &to);
    let (mut second, notices) = ProjectStore::open_with(&to, Some(&watched)).unwrap();
    assert_eq!((aside(&second), notices), (vec![], vec![]));
    second.make_independent().unwrap();
    assert_eq!(aside(&first).len(), 2);
}

#[test]
fn a_new_id_that_counts_keeps_the_list() {
    for step in 1.. {
        let dir = changed_meanwhile();
        let mut store = opened(dir.path()).unwrap();
        store.last_look().unwrap();
        fault::watch(Some((step, Then::Fail)));
        let _ = store.make_independent();
        let steps = fault::seen().count;
        drop(store);
        assert_eq!(aside(&opened(dir.path()).unwrap()).len(), 2, "{step}");
        if steps < step {
            break;
        }
    }
}

/// The first new id is in place, and the second comes to nothing.
#[test]
fn a_second_new_id_that_fails_keeps_the_list() {
    for step in 1.. {
        let dir = changed_meanwhile();
        let mut store = opened(dir.path()).unwrap();
        store.last_look().unwrap();
        store.make_independent().unwrap();
        fault::watch(Some((step, Then::Fail)));
        let _ = store.make_independent();
        let steps = fault::seen().count;
        assert_eq!(aside(&store).len(), 2, "{step}");
        drop(store);
        assert_eq!(aside(&opened(dir.path()).unwrap()).len(), 2, "{step}");
        if steps < step {
            break;
        }
    }
}

#[test]
fn a_moved_project_keeps_its_list_when_a_copy_takes_its_old_place() {
    let places = TempDir::new().unwrap();
    let own = Apart::new(&places.path().join("own"));
    let list = |root: &Path| aside(&ProjectStore::open_with(root, Some(&own)).unwrap().0).len();
    let (first, moved) = (places.path().join("first"), places.path().join("moved"));
    copy(fixture().path(), &first);
    let mut store = ProjectStore::open_with(&first, Some(&own)).unwrap().0;
    store.watch().unwrap();
    fs::write(first.join("brief.md"), "Easier").unwrap();
    store.last_look().unwrap();
    drop(store);
    fs::rename(&first, &moved).unwrap();
    assert_eq!(list(&moved), 1);
    copy(&moved, &first);
    assert_eq!((list(&moved), list(&first)), (1, 0));
}

/// Such as one on a drive that is not connected now.
#[test]
fn a_copy_does_not_take_the_list_for_good_while_the_first_is_away() {
    let places = TempDir::new().unwrap();
    let own = Apart::new(&places.path().join("own"));
    let list = |root: &Path| aside(&ProjectStore::open_with(root, Some(&own)).unwrap().0).len();
    let (drive, copied) = (places.path().join("drive"), places.path().join("copy"));
    let first = drive.join("first");
    copy(fixture().path(), &first);
    let mut store = ProjectStore::open_with(&first, Some(&own)).unwrap().0;
    store.watch().unwrap();
    fs::write(first.join("brief.md"), "Easier").unwrap();
    store.last_look().unwrap();
    drop(store);
    copy(&first, &copied);
    let away = places.path().join("away");
    fs::rename(&drive, &away).unwrap();
    list(&copied);
    fs::rename(&away, &drive).unwrap();
    assert_eq!((list(&first), list(&copied)), (1, 0));
}

#[test]
fn a_copy_leaves_the_damaged_note_of_the_first_alone() {
    let dir = watched();
    let log = log(dir.path());
    fs::write(&log, "nonsense\n").unwrap();
    let (own, places) = (Apart::new(&own(dir.path())), TempDir::new().unwrap());
    let to = places.path().join("copy");
    copy(dir.path(), &to);
    ProjectStore::open_with(&to, Some(&own)).unwrap();
    assert!(log.exists());
    let (_, notices) = ProjectStore::open_with(dir.path(), Some(&own)).unwrap();
    assert!(matches!(&notices[..], [Notice::LeftOut { .. }]));
}

/// An agent took the copy away in the moment before this was opened.
#[test]
fn what_the_old_store_knows_is_enough_to_judge() {
    let (dir, mut old) = begun();
    save_brief(&mut old, "Mine").unwrap();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    fs::remove_file(log(dir.path())).unwrap();
    old.let_go();
    let mut store = opened(dir.path()).unwrap();
    assert!(!store.is_watched());
    store.judge_from(&old).unwrap();
    assert!(is_told(&store.untold(), 1, 0));
    assert_eq!(store.project().brief, "Mine");
    assert_eq!(aside(&store).len(), 1);

    // Where that cannot be written, the user hears that nothing was checked.
    let watched = own(dir.path()).join("watched");
    fs::remove_dir_all(&watched).unwrap();
    fs::write(&watched, "").unwrap();
    assert!(store.judge_from(&old).is_err());
    let is_it =
        |n: &Notice| matches!(n, Notice::LeftOut { why, .. } if why.contains("not be checked"));
    assert!(store.untold().iter().any(is_it));
}

/// It goes after the folder was listed and before it is read or moved.
#[test]
fn a_copy_that_goes_while_it_is_looked_at_is_a_missing_one() {
    for (is_damaged, step) in [(false, "read"), (true, "replace")] {
        let (dir, mut old) = begun();
        save_brief(&mut old, "Mine").unwrap();
        fs::write(dir.path().join("brief.md"), "Easier").unwrap();
        let log = log(dir.path());
        let at = if is_damaged {
            fs::write(&log, "nonsense\n").unwrap();
            log.with_extension("damaged")
        } else {
            log.clone()
        };
        old.let_go();
        let at = at.file_name().unwrap().to_str().unwrap().to_owned();
        fault::meanwhile(step, at.leak(), move || fs::remove_file(log).unwrap());
        let mut store = opened(dir.path()).unwrap();
        // Of a damaged one the user is told, and a new one is made at once.
        assert_eq!(store.is_watched(), is_damaged);
        if !is_damaged {
            store.judge_from(&old).unwrap();
            assert_eq!(store.project().brief, "Mine");
            assert_eq!(aside(&store).len(), 1);
        }
    }
}

#[test]
fn a_goal_that_others_need_is_put_back() {
    for is_open in [true, false] {
        for gone in ["requirements/r1.json", "requirements", "parts", "materials"] {
            let (dir, mut store) = begun();
            let before = store.project().clone();
            let path = dir.path().join(gone);
            match path.is_dir() {
                true => fs::remove_dir_all(&path).unwrap(),
                false => fs::remove_file(&path).unwrap(),
            }
            if !is_open {
                drop(store);
                store = opened(dir.path()).unwrap();
            }
            store.read(&[]).unwrap();
            assert_eq!(store.project().requirements, before.requirements, "{gone}");
            assert_ne!(aside(&store), [], "{gone}");
            save_brief(&mut store, "Mine").unwrap();
            store.last_look().unwrap();
            open(dir.path());
        }
    }
}

/// The disk is full for a moment, at each step.
#[test]
fn what_is_refused_is_always_said() {
    for step in 1.. {
        let (dir, mut store) = begun();
        fs::write(dir.path().join("brief.md"), "Easier").unwrap();
        fault::watch(Some((step, Then::Fail)));
        let _ = store.last_look();
        let steps = fault::seen().count;
        store.last_look().unwrap();
        assert!(is_told(&store.untold(), 1, 0), "{step}");
        assert_eq!(store.set_aside_now().len(), 1, "{step}");
        assert_eq!(aside(&store).len(), 1, "{step}");
        if steps < step {
            break;
        }
    }
}

#[test]
fn a_damaged_file_in_the_list_does_not_stop_the_project() {
    let (dir, mut store) = begun();
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    store.read(&[]).unwrap();
    let of_project = fs::read_dir(own(dir.path()).join("aside")).unwrap().next();
    let id = one(&store).id;
    let file = of_project.unwrap().unwrap().path();
    fs::write(file.join(format!("{}.json", id.as_str())), "{").unwrap();
    fs::write(dir.path().join("brief.md"), "Easier still").unwrap();
    store.read(&[]).unwrap();
    save_brief(&mut store, "Mine").unwrap();
    assert!(store.list_set_aside().is_err());
    drop(store);
    assert_eq!(opened(dir.path()).unwrap().project().brief, "Mine");
}

/// The first one's lock was removed, so this one opens it to write. The first one
/// notices that when it is used next, and its agent goes on until then.
#[test]
fn another_window_goes_on_watching_while_agents_of_the_first_work() {
    let (dir, mut first) = begun();
    fs::remove_file(dir.path().join(".openform/lock")).unwrap();
    let mut second = opened(dir.path()).unwrap();
    second.last_look().unwrap();
    assert!(second.is_watched());
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    second.last_look().unwrap();
    assert_eq!(aside(&second).len(), 1);
    // It notices, but its agent has not ended yet.
    first.read(&[]).unwrap();
    assert!(!first.is_watched());
    second.last_look().unwrap();
    assert!(second.is_watched());
    first.no_agents_left();
    second.last_look().unwrap();
    assert!(!second.is_watched());
}

/// The lock was removed, another window had the project for a while, and closed.
#[test]
fn what_the_user_saved_in_another_window_is_not_judged() {
    for opens_again in [false, true] {
        let (dir, mut first) = begun();
        save_brief(&mut first, "First").unwrap();
        fs::remove_file(dir.path().join(".openform/lock")).unwrap();
        let mut second = opened(dir.path()).unwrap();
        save_brief(&mut second, "Second").unwrap();
        drop(second);
        if opens_again {
            // As openform does before it opens the folder afresh.
            first.watch_anew().unwrap();
            first.let_go();
            let again = opened(dir.path()).unwrap();
            assert_eq!(again.project().brief, "Second");
            drop(again);
            first.hold_again();
        }
        let outside = first.catch_up(true).unwrap();
        assert_eq!(outside.len(), 1, "{outside:?}");
        assert_eq!(first.project().brief, "Second", "{opens_again}");
        assert_eq!(aside(&first), []);
        // It still watches, and its notes fit behind those of the other one.
        fs::write(dir.path().join("brief.md"), "Easier").unwrap();
        first.read(&[]).unwrap();
        save_brief(&mut first, "Third").unwrap();
        fs::write(dir.path().join("brief.md"), "Easier still").unwrap();
        drop(first);
        let mut last = opened(dir.path()).unwrap();
        assert_eq!(last.project().brief, "Third");
        assert_eq!(aside(&last).len(), 2);
        last.last_look().unwrap();
        assert!(!last.is_watched());
    }
}

#[test]
fn a_window_that_has_the_project_again_still_has_its_agents() {
    let (dir, mut first) = begun();
    let lock = dir.path().join(".openform/lock");
    fs::remove_file(&lock).unwrap();
    first.read(&[]).unwrap();
    fs::remove_file(&lock).unwrap();
    let mut second = opened(dir.path()).unwrap();
    second.last_look().unwrap();
    assert!(second.is_watched());
}

#[test]
fn a_removal_is_not_dropped_when_the_record_is_there_again() {
    let (dir, mut store) = begun();
    let goal = dir.path().join("requirements/r1.json");
    fs::remove_file(&goal).unwrap();
    store.read(&[]).unwrap();
    let id = one(&store).id;
    let taken = store.take_set_aside(&id, None, &ChangedBy::User);
    assert!(matches!(&taken, Err(ProjectError::Conflict(all)) if all[0].now.is_some()));
    assert_eq!(aside(&store).len(), 1);
}

/// The folder was moved, and a link was left in its place.
#[cfg(unix)]
#[test]
fn a_link_in_place_of_the_folder_hides_nothing() {
    let places = TempDir::new().unwrap();
    let (own, dir) = (Apart::new(&places.path().join("own")), fixture());
    let (arm, moved) = (places.path().join("arm"), places.path().join("moved"));
    copy(dir.path(), &arm);
    let mut store = ProjectStore::open_with(&arm, Some(&own)).unwrap().0;
    store.watch().unwrap();
    drop(store);
    fs::rename(&arm, &moved).unwrap();
    std::os::unix::fs::symlink("moved", &arm).unwrap();
    edit(&arm, "openform.json", |own| own["id"] = json!("other"));
    fs::write(arm.join("brief.md"), "Easier").unwrap();
    let store = ProjectStore::open_with(&arm, Some(&own)).unwrap().0;
    assert!(store.is_watched());
    assert_eq!(aside(&store).len(), 1);
}

#[test]
fn what_changed_meanwhile_is_judged_after_a_crash_at_every_step() {
    let steps = at_every_step(|step| {
        let dir = changed_meanwhile();
        let crashed = crash(Job::Judge, step, dir.path());
        let mut store = opened(dir.path()).unwrap();
        assert_ne!(store.project().brief, "Easier", "{step}");
        assert_eq!(volume(&store), (900.0, Supplier::Outside), "{step}");
        assert_eq!(part(store.project(), "arm").name, "Boom", "{step}");
        let mut why: Vec<_> = aside(&store).into_iter().map(|a| a.1).collect();
        why.sort_by_key(|w| format!("{w:?}"));
        assert_eq!(why, [NotTaken::Figures, NotTaken::Goals], "{step}");
        store.last_look().unwrap();
        crashed
    });
    assert!(steps >= 25, "{steps}");
}

#[test]
fn the_users_own_save_is_never_judged_after_a_crash_at_every_step() {
    let steps = at_every_step(|step| {
        let dir = watched();
        let before = open(dir.path()).project().clone();
        let crashed = crash(Job::WatchedSave, step, dir.path());
        let store = opened(dir.path()).unwrap();
        assert_eq!(aside(&store), [], "{step}");
        let is_new = store.project().brief == "# Changed\n";
        assert!(is_new || *store.project() == before, "{step}");
        assert_eq!(is_new, part(store.project(), "lid").count == 2, "{step}");
        crashed
    });
    assert!(steps >= 30, "{steps}");
}

#[test]
fn five_thousand_results_are_watched_in_a_moment() {
    let dir = fixture();
    let list = dir.path().join("artifacts/parts-list.json");
    let mut own: Json = serde_json::from_slice(&fs::read(&list).unwrap()).unwrap();
    // Written straight to the folder, because saving each one waits for the disk.
    for n in 0..5000 {
        own["id"] = json!(format!("r{n}"));
        own["latest"]["files"][0]["path"] = json!(format!("out/r{n}"));
        fs::write(
            dir.path().join(format!("artifacts/r{n}.json")),
            own.to_string(),
        )
        .unwrap();
        fs::create_dir_all(dir.path().join("out")).unwrap();
        fs::copy(
            dir.path().join("reports/parts.md"),
            dir.path().join(format!("out/r{n}")),
        )
        .unwrap();
    }
    let mut store = opened(dir.path()).unwrap();
    let time = |what: &str, act: &mut dyn FnMut()| {
        let begun = std::time::Instant::now();
        act();
        let took = begun.elapsed();
        println!("{what}: {took:?}");
        took
    };
    let mut n = 0;
    let mut save = |store: &mut ProjectStore| {
        n += 1;
        let edit = write(store, ProjectRecord::Brief(format!("{n}")));
        store.change(&[edit], &ChangedBy::User).unwrap();
    };
    let plain = time("a save", &mut || save(&mut store));
    let start = time("the copy", &mut || store.watch().unwrap());
    let watched = time("a save while watched", &mut || save(&mut store));
    fs::write(dir.path().join("brief.md"), "Easier").unwrap();
    let judged = time("a change that is judged", &mut || {
        drop(store.read(&[]).unwrap())
    });
    time("nothing new", &mut || drop(store.read(&[]).unwrap()));
    let file = log(dir.path());
    println!("the copy has {} bytes", file.metadata().unwrap().len());
    assert_eq!(aside(&store).len(), 1);
    // No waiting for the disk once for each. The machine may do other things too.
    assert!(start < plain * 20 + std::time::Duration::from_secs(5));
    assert!(watched < plain * 5 + std::time::Duration::from_secs(5));
    assert!(judged < plain * 10 + std::time::Duration::from_secs(5));
}
