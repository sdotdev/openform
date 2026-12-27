// The lint settings exempt test functions, but not the helpers beside them.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

//! Rust and TypeScript must agree. Run `pnpm contracts` to accept a change.

mod samples;

use std::collections::BTreeSet;
use std::path::PathBuf;

use openform_contracts::event::*;
use openform_contracts::kinds::*;
use openform_contracts::stream::*;
use openform_contracts::value::*;
use samples::*;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::json;

fn round_trip<T: Serialize + DeserializeOwned + PartialEq + std::fmt::Debug>(value: &T) {
    let text = serde_json::to_string(value).unwrap();
    assert_eq!(&serde_json::from_str::<T>(&text).unwrap(), value, "{text}");
}

#[test]
fn every_shape_reads_back_as_written() {
    events().iter().for_each(round_trip);
    requests().iter().for_each(round_trip);
    replies().iter().for_each(round_trip);
    mass_reports().iter().for_each(round_trip);
}

#[test]
fn there_is_a_sample_of_every_kind() {
    let sampled: BTreeSet<&str> = bodies().iter().map(Body::kind).collect();
    let all: BTreeSet<&str> = Body::KINDS.iter().map(|(kind, _)| *kind).collect();
    assert_eq!(all.len(), Body::KINDS.len(), "a kind is declared twice");
    assert_eq!(sampled, all);
}

/// Compares with the file, or writes it when OPENFORM_WRITE_CONTRACTS is set.
fn same_as_file(name: &str, text: &str) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("ts")
        .join(name);
    if std::env::var_os("OPENFORM_WRITE_CONTRACTS").is_some() {
        std::fs::write(&path, text).unwrap();
        return;
    }
    let saved = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .replace("\r\n", "\n");
    assert!(
        saved == text,
        "ts/{name} is out of date. Run `pnpm contracts` and commit the result."
    );
}

#[test]
fn typescript_matches_the_rust_types() {
    same_as_file("generated.ts", &openform_contracts::typescript::generate());
}

/// What Rust really writes, typed as TypeScript. `tsc` then checks that the
/// generated types describe it, so neither can drift from the other.
#[test]
fn typescript_samples_match_what_rust_writes() {
    let list = |value: &dyn erased::Json| value.text();
    let text = format!(
        "// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.\n\
         import type {{ Batch, Event, MassReport, Reply, Request }} from \"./generated\";\n\n\
         export const events: Event[] = {};\n\n\
         export const batch: Batch = {};\n\n\
         export const requests: Request[] = {};\n\n\
         export const replies: Reply[] = {};\n\n\
         export const massReports: MassReport[] = {};\n",
        list(&events()),
        list(&batch()),
        list(&requests()),
        list(&replies()),
        list(&mass_reports()),
    );
    same_as_file("samples.ts", &text);
}

mod erased {
    pub trait Json {
        fn text(&self) -> String;
    }
    impl<T: serde::Serialize> Json for T {
        fn text(&self) -> String {
            serde_json::to_string_pretty(self).unwrap()
        }
    }
}

// Envelope -------------------------------------------------------------------

#[test]
fn each_kind_refuses_to_go_without_the_ids_it_needs() {
    for body in bodies() {
        let full = context(&body);
        let draft = |context| {
            Draft::new(
                Source::Test,
                jiff::Timestamp::UNIX_EPOCH,
                context,
                body.clone(),
            )
        };
        draft(full.clone()).check().unwrap();
        for field in body.needs() {
            let mut c = full.clone();
            match field {
                Field::ProjectId => c.project_id = None,
                Field::RunId => c.run_id = None,
                Field::TaskId => c.task_id = None,
                Field::AgentId => c.agent_id = None,
                Field::SessionId => c.session_id = None,
                Field::TurnId => c.turn_id = None,
            }
            assert_eq!(
                draft(c).check(),
                Err(BadEvent::Missing {
                    kind: body.kind(),
                    field: *field
                })
            );
        }
    }
}

#[test]
fn an_account_event_cannot_enter_a_project() {
    let body = Body::AccountChanged(AccountChanged {
        provider: "codex".into(),
        status: AccountStatus::SignedOut,
    });
    let context = Context {
        project_id: Some(id("p")),
        ..Default::default()
    };
    let draft = Draft::new(Source::Live, jiff::Timestamp::UNIX_EPOCH, context, body);
    assert_eq!(
        draft.check(),
        Err(BadEvent::AppEventInProject {
            kind: "account.changed"
        })
    );
}

#[test]
fn an_event_from_a_newer_version_is_refused() {
    let mut e = events().remove(0);
    e.schema_version = EVENT_SCHEMA_VERSION + 1;
    assert!(matches!(e.check(), Err(BadEvent::TooNew { .. })));
}

#[test]
fn always_present_fields_are_required() {
    let whole = serde_json::to_value(&events()[0]).unwrap();
    for field in [
        "event_id",
        "sequence",
        "timestamp",
        "source",
        "kind",
        "payload",
        "schema_version",
    ] {
        let mut cut = whole.clone();
        cut.as_object_mut()
            .unwrap()
            .remove(field)
            .unwrap_or_else(|| panic!("{field} is not written"));
        assert!(
            serde_json::from_value::<Event>(cut).is_err(),
            "{field} can be left out"
        );
    }
}

#[test]
fn ids_are_safe_as_file_names() {
    for bad in [
        "",
        "..",
        "a/b",
        "a\\b",
        "a:b",
        "-rf",
        "é",
        "a b",
        "a.json",
        &"x".repeat(65),
    ] {
        assert!(
            serde_json::from_value::<openform_contracts::id::PartId>(json!(bad)).is_err(),
            "{bad:?} was accepted"
        );
    }
    let made = openform_contracts::id::PartId::new();
    assert_eq!(made.as_str().parse(), Ok(made.clone()));
}

// Provider keys --------------------------------------------------------------

fn key<'a>(turn: Option<&'a str>, item: Option<&'a str>, position: u64) -> Option<ProviderKey> {
    ProviderKey::new(ProviderKeyParts {
        provider: "codex",
        session: "s",
        turn,
        kind: "tool.started",
        item,
        position,
    })
}

#[test]
fn the_same_tool_id_in_two_turns_is_two_tools() {
    assert_ne!(
        key(Some("t1"), Some("call_1"), 0),
        key(Some("t2"), Some("call_1"), 0)
    );
    assert_eq!(
        key(Some("t1"), Some("call_1"), 0),
        key(Some("t1"), Some("call_1"), 0)
    );
}

#[test]
fn pieces_of_one_item_have_their_own_keys() {
    assert_ne!(
        key(Some("t1"), Some("call_1"), 0),
        key(Some("t1"), Some("call_1"), 1)
    );
}

#[test]
fn no_stable_name_means_no_key() {
    for (turn, item) in [
        (None, Some("a")),
        (Some("t"), None),
        (Some(""), Some("a")),
        (Some("t"), Some("")),
    ] {
        assert_eq!(key(turn, item, 0), None);
    }
}

#[test]
fn keys_cannot_run_into_each_other() {
    assert_ne!(key(Some("a"), Some("bc"), 0), key(Some("ab"), Some("c"), 0));
    assert_ne!(
        key(Some("a\",\"b"), Some("c"), 0),
        key(Some("a"), Some("b\",\"c"), 0)
    );
}

// Batches --------------------------------------------------------------------

#[test]
fn a_whole_batch_passes_its_check() {
    batch().check().unwrap();
    Batch {
        stream: StreamId::App,
        events: vec![],
        previews: vec![],
        head: 0,
    }
    .check()
    .unwrap();
}

#[test]
fn a_batch_with_a_gap_a_repeat_or_a_stranger_does_not() {
    let mut gap = batch();
    gap.events.remove(3);
    assert_eq!(
        gap.check(),
        Err(BadBatch::OutOfOrder {
            expected: 4,
            found: 5
        })
    );

    let mut repeat = batch();
    repeat.events.insert(1, repeat.events[0].clone());
    assert_eq!(
        repeat.check(),
        Err(BadBatch::OutOfOrder {
            expected: 2,
            found: 1
        })
    );

    let mut stranger = batch();
    stranger.events[2].context.project_id = Some(id("other"));
    assert_eq!(stranger.check(), Err(BadBatch::OtherStream { sequence: 3 }));

    let mut behind = batch();
    behind.head = 1;
    assert_eq!(
        behind.check(),
        Err(BadBatch::PastHead { head: 1, found: 2 })
    );

    let mut zero = batch();
    zero.events[0].sequence = 0;
    assert_eq!(
        zero.check(),
        Err(BadBatch::OutOfOrder {
            expected: 1,
            found: 0
        })
    );
}

#[test]
fn thinking_is_not_an_event() {
    assert!(Body::KINDS.iter().all(|(kind, _)| !kind.contains("think")));
}

// Values ---------------------------------------------------------------------

#[test]
fn the_most_trusted_value_wins_then_the_newest() {
    let q = |by, how, date: &str, number| Quantity::Known {
        number,
        unit: Unit::Kilogram,
        range: None,
        evidence: evidence(by, how, date),
    };
    let estimate = q(Supplier::Agent, Obtained::Estimate, "2026-12-01", 1.0);
    let reference = q(
        Supplier::PublishedReference,
        Obtained::Reference,
        "2020-01-01",
        2.0,
    );
    let sheet_old = q(
        Supplier::Manufacturer,
        Obtained::Datasheet,
        "2019-01-01",
        3.0,
    );
    let sheet_new = q(Supplier::Agent, Obtained::Datasheet, "2021-01-01", 4.0);
    let weighed = q(Supplier::User, Obtained::Measured, "2018-01-01", 5.0);
    let claimed = q(Supplier::Agent, Obtained::Measured, "2026-12-26", 6.0);
    let unknown = Quantity::unknown("not weighed");
    let mut all = vec![
        &unknown, &claimed, &estimate, &reference, &sheet_old, &sheet_new, &weighed,
    ];
    for expected in [
        &weighed, &sheet_new, &sheet_old, &reference, &claimed, &estimate, &unknown,
    ] {
        assert_eq!(Quantity::best(all.iter().copied()), Some(expected));
        all.retain(|q| *q != expected);
    }
    assert_eq!(Quantity::best([]), None);
}

#[test]
fn a_bad_value_is_refused() {
    let sound = known(1.0, Unit::Kilogram);
    sound.check(Unit::Kilogram).unwrap();
    assert!(matches!(
        sound.check(Unit::Second),
        Err(BadValue::WrongUnit { .. })
    ));
    assert!(matches!(
        known(f64::NAN, Unit::Kilogram).check(Unit::Kilogram),
        Err(BadValue::NotANumber(_))
    ));
    assert_eq!(
        Quantity::unknown(" ").check(Unit::Kilogram),
        Err(BadValue::NoReason)
    );

    let with = |range, source: Option<&str>, by| {
        let evidence = Evidence {
            source: source.map(Into::into),
            ..evidence(by, Obtained::Reference, "2026-01-01")
        };
        Quantity::Known {
            number: 1.0,
            unit: Unit::Kilogram,
            range,
            evidence,
        }
        .check(Unit::Kilogram)
    };
    let range = |low, high| Some(Range { low, high });
    assert!(matches!(
        with(range(2.0, 3.0), Some("x"), Supplier::Agent),
        Err(BadValue::OutsideRange { .. })
    ));
    assert!(matches!(
        with(range(f64::NAN, 3.0), Some("x"), Supplier::Agent),
        Err(BadValue::NotANumber(_))
    ));
    assert_eq!(with(None, None, Supplier::Agent), Err(BadValue::NoSource));
    assert_eq!(with(None, None, Supplier::User), Ok(()));
}

#[test]
fn a_missing_number_is_never_read_as_zero() {
    for text in [
        json!({ "state": "known", "number": null, "unit": "kg" }),
        json!({ "state": "unknown" }),
        json!(null),
        json!(0),
    ] {
        assert!(serde_json::from_value::<Quantity>(text).is_err());
    }
}

// Projects -------------------------------------------------------------------

#[test]
fn a_project_that_points_nowhere_is_refused() {
    use openform_contracts::project::BadProject;
    project().check().unwrap();

    let mut p = project();
    p.materials.clear();
    assert!(matches!(p.check(), Err(BadProject::NoMaterial { .. })));

    let mut p = project();
    p.requirements.clear();
    assert!(matches!(p.check(), Err(BadProject::NoRequirement { .. })));

    let mut p = project();
    p.tasks[0].waits_for.push(id("gone"));
    assert!(matches!(p.check(), Err(BadProject::NoTask { .. })));

    // "LID" and "lid" are one file on Windows and macOS.
    let mut p = project();
    p.parts[1].id = id("LID");
    assert!(matches!(p.check(), Err(BadProject::SameId(_))));
}
