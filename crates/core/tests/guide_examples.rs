//! The example design that agents are given, as openform writes it when the user
//! adds it (`apps/desktop/src/guide`, record 0034), against the core's checks.

use openform_contracts::kinds::ChangedBy;
use openform_contracts::record::{Edit, ProjectRecord};
use openform_core::ProjectStore;

#[test]
fn the_example_design_is_taken_in_one_change() {
    let records: Vec<ProjectRecord> =
        serde_json::from_str(include_str!("../../../tests/fixtures/guide/design.json")).unwrap();
    let edits: Vec<Edit> = records
        .into_iter()
        .map(|record| Edit::Write {
            record: Box::new(record),
            based_on: None,
        })
        .collect();
    let folder = tempfile::tempdir().unwrap();
    let now = "2026-12-28T00:00:00Z".parse().unwrap();
    let (mut store, _) = ProjectStore::create(folder.path(), "Macropad", now).unwrap();
    store.change(&edits, &ChangedBy::User).unwrap();
    assert_eq!(store.project().parts.len(), 3);
    assert_eq!(store.project().wires.len(), 2);
}
