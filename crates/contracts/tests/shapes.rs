// The lint settings exempt test functions, but not the helpers beside them.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

//! Rust and TypeScript must agree. Run `pnpm contracts` to accept a change.

mod samples;

use std::collections::BTreeSet;
use std::path::PathBuf;

use openform_contracts::artifact::*;
use openform_contracts::assembly::*;
use openform_contracts::event::*;
use openform_contracts::kinds::*;
use openform_contracts::material::*;
use openform_contracts::path::ProjectPath;
use openform_contracts::project::*;
use openform_contracts::record::*;
use openform_contracts::simulation::*;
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
    attempts().iter().for_each(round_trip);
    leases().iter().for_each(round_trip);
    reservations().iter().for_each(round_trip);
    conflicts().iter().for_each(round_trip);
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
         import type {{ Attempt, Batch, Event, Lease, MassReport, MergeConflict, Reply, Request, Reservation }} from \"./generated\";\n\n\
         export const events: Event[] = {};\n\n\
         export const batch: Batch = {};\n\n\
         export const requests: Request[] = {};\n\n\
         export const replies: Reply[] = {};\n\n\
         export const massReports: MassReport[] = {};\n\n\
         export const attempts: Attempt[] = {};\n\n\
         export const leases: Lease[] = {};\n\n\
         export const reservations: Reservation[] = {};\n\n\
         export const conflicts: MergeConflict[] = {};\n",
        list(&events()),
        list(&batch()),
        list(&requests()),
        list(&replies()),
        list(&mass_reports()),
        list(&attempts()),
        list(&leases()),
        list(&reservations()),
        list(&conflicts()),
    );
    same_as_file("samples.ts", &text);
}

/// The project in `tests/fixtures/projects/v4`, which every package tests against.
fn example() -> Project {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/projects/v4");
    fn read<T: DeserializeOwned>(path: PathBuf) -> T {
        serde_json::from_slice(&std::fs::read(&path).unwrap())
            .unwrap_or_else(|e| panic!("{path:?}: {e}"))
    }
    fn list<T: DeserializeOwned>(root: &std::path::Path, name: &str) -> Vec<T> {
        let files = std::fs::read_dir(root.join(name)).unwrap();
        let files = files.map(|f| f.unwrap().path());
        files.filter(|p| p.is_file()).map(read).collect()
    }
    let mut project = Project {
        manifest: read(root.join("openform.json")),
        brief: std::fs::read_to_string(root.join("brief.md")).unwrap(),
        dossier: None,
        parts: list(&root, "parts"),
        materials: list(&root, "materials"),
        requirements: list(&root, "requirements"),
        tasks: list(&root, "tasks"),
        instances: list(&root, "instances"),
        joints: list(&root, "joints"),
        wires: list(&root, "wires"),
        friction: list(&root, "friction"),
        simulations: list(&root, "simulations"),
        artifacts: list(&root, "artifacts"),
    };
    project.sort();
    project
}

#[test]
fn the_example_project_is_the_same_in_typescript() {
    let example = example();
    example.check().unwrap();
    round_trip(&example);
    let text = format!(
        "// Written from tests/fixtures/projects/v4 by `pnpm contracts`. Do not edit by hand.\n\
         import type {{ Project }} from \"./generated\";\n\n\
         /** The project that every package tests against. Not a real product. */\n\
         export const example: Project = {};\n",
        erased::Json::text(&example)
    );
    same_as_file("example.ts", &text);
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
                Field::AttemptId => c.attempt_id = None,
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

/// An agent that could send these could close a run, or name one as it liked.
#[test]
fn only_the_core_starts_and_ends_a_run() {
    let ended = |outcome| {
        Body::RunEnded(RunEnded {
            outcome,
            problem: None,
            interrupted: false,
        })
    };
    let check = |context, body: &Body| {
        Draft::new(
            Source::Live,
            jiff::Timestamp::UNIX_EPOCH,
            context,
            body.clone(),
        )
        .check()
    };
    let started = Body::RunStarted(RunStarted {
        name: "Build the desk arm".into(),
        started_by: Asker::User,
    });
    let changes: [fn(&mut Context); 6] = [
        |c| c.agent_id = Some(id("mara")),
        |c| c.session_id = Some(id("s1")),
        |c| c.turn_id = Some(id("turn-1")),
        |c| c.task_id = Some(id("t1")),
        |c| c.attempt_id = Some(id("try-1")),
        |c| {
            c.provider_key = ProviderKey::new(ProviderKeyParts {
                provider: "codex",
                session: "s1",
                turn: Some("t1"),
                kind: "run.ended",
                item: Some("i1"),
                position: 0,
            });
        },
    ];
    for body in [started, ended(TurnOutcome::Completed)] {
        check(context(&body), &body).unwrap();
        for change in changes {
            let mut context = context(&body);
            change(&mut context);
            let kind = body.kind();
            assert_eq!(
                check(context, &body),
                Err(BadEvent::NotFromTheCore { kind })
            );
        }
    }
    let refused = ended(TurnOutcome::ModelRefused);
    assert_eq!(
        check(context(&refused), &refused),
        Err(BadEvent::RunRefused)
    );
}

/// A new kind, a new choice in a known kind, and a newer version, in one batch.
#[test]
fn what_cannot_be_read_is_kept_and_counted() {
    let mut wire = serde_json::to_value(batch()).unwrap();
    wire["events"][1]["kind"] = json!("engine.warmed");
    wire["events"][2]["payload"] = json!({ "surprise": [1, 2.5] });
    wire["events"][3]["schema_version"] = json!(EVENT_SCHEMA_VERSION + 1);
    // A new optional field is simply not seen.
    wire["events"][4]["payload"]["new_field"] = json!(true);
    wire["events"][4]["new_id"] = json!("x");

    let read: Batch = serde_json::from_value(wire.clone()).unwrap();
    read.check().unwrap();
    let known: Vec<bool> = read.events.iter().map(|e| e.known().is_some()).collect();
    assert_eq!(known[..5], [true, false, false, false, true]);
    assert!(known[5..].iter().all(|k| *k));

    // Written again, the unknown ones are the same as they came.
    let again = serde_json::to_value(&read).unwrap();
    for n in 1..4 {
        assert_eq!(again["events"][n]["unreadable"], json!(true));
        wire["events"][n]["unreadable"] = json!(true);
        assert_eq!(again["events"][n], wire["events"][n]);
    }
    assert_eq!(again["events"][0].get("unreadable"), None);
    // The mark is not believed when it comes back. A newer openform may know more.
    wire = serde_json::to_value(batch()).unwrap();
    wire["events"][1]["unreadable"] = json!(true);
    // A new source is no reason to lose the batch, or to call it live.
    wire["events"][2]["source"] = json!("rehearsal");
    let read: Batch = serde_json::from_value(wire).unwrap();
    assert!(read.events[1].known().is_some());
    assert_eq!(read.events[2].source, Source::Other);
}

#[test]
fn an_approval_needs_a_turn_only_when_an_agent_asks() {
    let ask = |asked_by, choices, for_run, run_id| {
        let body = Body::ApprovalRequested(ApprovalRequested {
            approval_id: id("a"),
            asked_by,
            call: None,
            title: "Flash the board".into(),
            details: ApprovalDetails::default(),
            choices,
            for_run,
        });
        let context = Context {
            run_id,
            ..Default::default()
        };
        Draft::new(Source::Test, jiff::Timestamp::UNIX_EPOCH, context, body).check()
    };
    let limits = || {
        Some(RunLimits {
            allows: Action::UseDevice {
                devices: vec!["/dev/ttyACM0".into()],
            },
            times: None,
        })
    };
    let run = || Some(id("run-1"));
    let once = || vec![Decision::AllowOnce];
    let always = || vec![Decision::AllowForRun];
    assert_eq!(
        ask(ApprovalAsker::Openform, once(), None, None),
        Ok(StreamId::App)
    );
    assert!(matches!(
        ask(ApprovalAsker::Agent, once(), None, None),
        Err(BadEvent::Missing { .. })
    ));
    assert_eq!(
        ask(ApprovalAsker::Openform, always(), limits(), run()),
        Ok(StreamId::App)
    );
    for (choices, for_run, run_id) in [
        (always(), limits(), None),
        (always(), None, run()),
        (once(), limits(), run()),
    ] {
        assert_eq!(
            ask(ApprovalAsker::Openform, choices, for_run, run_id),
            Err(BadEvent::NoRunLimits)
        );
    }
}

#[test]
fn a_yes_for_the_run_covers_only_what_it_names() {
    let root = if cfg!(windows) { "C:\\work" } else { "/work" };
    let at = |rest: &str| format!("{root}/{rest}");
    let command = |arguments: &[&str]| ExactCommand {
        program: at("bin/npm"),
        arguments: arguments.iter().map(|a| (*a).into()).collect(),
        folder: root.into(),
    };
    let run = |commands| Action::RunCommand { commands };
    let yes = |allows, times| RunLimits { allows, times };

    let install = yes(run(vec![command(&["install"])]), Some(2));
    assert!(install.cover(&run(vec![command(&["install"])]), 0));
    // The same program, in the same folder, doing something else.
    assert!(!install.cover(&run(vec![command(&["run", "deploy"])]), 0));
    assert!(!install.cover(&run(vec![command(&["install"]), command(&["publish"])]), 0));
    assert!(install.cover(&run(vec![command(&["install"])]), 1));
    assert!(!install.cover(&run(vec![command(&["install"])]), 2));
    // Only the gate knows which folders are work copies.
    let agents = Action::StartAgents {
        program: command(&[]).program,
        arguments: vec!["install".into()],
        inside: root.into(),
        at_once: 3,
        pays: "your plan".into(),
    };
    assert!(!yes(agents.clone(), None).cover(&run(vec![command(&["install"])]), 0));
    assert!(!yes(agents.clone(), None).cover(&agents, 0));
    // Another kind of action, and a request that names nothing.
    let write = |folders: &[String]| Action::WriteFiles {
        folders: folders.to_vec(),
    };
    assert!(!install.cover(&write(&[root.into()]), 0));
    assert!(!install.cover(&run(vec![]), 0));
    assert!(!yes(run(vec![]), None).cover(&run(vec![command(&["install"])]), 0));

    let parts = yes(write(&[at("parts")]), None);
    assert!(parts.cover(&write(&[at("parts"), at("parts/lid.json")]), 99));
    for outside in [
        at("parts2/lid.json"),
        at("parts/../brief.md"),
        root.into(),
        "parts".into(),
    ] {
        assert!(
            !parts.cover(&write(std::slice::from_ref(&outside)), 0),
            "{outside}"
        );
    }
    let program = |sha256: &str| Action::Install {
        programs: vec![ExactProgram {
            name: "slicer".into(),
            version: "1".into(),
            sha256: sha256.into(),
        }],
    };
    assert!(!yes(program("aa"), None).cover(&program("bb"), 0));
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
        "con",
        "NUL",
        "Com1",
        "lpt9",
        &"x".repeat(65),
    ] {
        assert!(
            serde_json::from_value::<openform_contracts::id::PartId>(json!(bad)).is_err(),
            "{bad:?} was accepted"
        );
    }
    for good in ["console", "com10", "lpt", "0-a_B"] {
        good.parse::<openform_contracts::id::PartId>().unwrap();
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

fn weight(by: Supplier, how: Obtained, date: &str, number: f64) -> Quantity {
    Quantity::Known {
        number,
        unit: Unit::NewtonPerSquareMillimetre,
        range: None,
        evidence: evidence(by, how, date),
    }
}

fn with(readings: impl IntoIterator<Item = (Quantity, Option<Direction>)>) -> Material {
    let readings = readings
        .into_iter()
        .map(|(value, direction)| Reading {
            value,
            direction,
            moisture: None,
        })
        .collect();
    Material {
        properties: [(Property::TensileStrength, readings)].into(),
        ..project().materials.remove(0)
    }
}

#[test]
fn the_most_trusted_value_wins_then_the_newest() {
    use Obtained::*;
    use Supplier::*;
    let confirmed = |mut q: Quantity| {
        if let Quantity::Known { evidence, .. } = &mut q {
            evidence.confirmed_by_user = Some("2026-12-27".parse().unwrap());
        }
        q
    };
    // From the best to the worst.
    let order = [
        weight(User, Measured, "2018-01-01", 1.0),
        confirmed(weight(Agent, Datasheet, "2021-01-01", 2.0)),
        weight(Manufacturer, Datasheet, "2019-01-01", 3.0),
        weight(PublishedReference, Reference, "2020-01-01", 4.0),
        // An agent's word, whatever it says it read, until the user agrees.
        weight(Agent, Datasheet, "2026-12-27", 5.0),
        weight(Agent, Measured, "2026-12-26", 6.0),
        weight(Agent, Estimate, "2026-12-01", 7.0),
        Quantity::unknown("not weighed"),
    ];
    for n in 0..order.len() {
        let left = order[n..].iter().rev().cloned().map(|q| (q, None));
        assert_eq!(with(left).value(Property::TensileStrength, None), order[n]);
    }
    assert!(
        with([])
            .value(Property::TensileStrength, None)
            .trust()
            .is_none()
    );
}

/// Nobody knows who changed a file while an agent was at work.
#[test]
fn a_figure_from_outside_is_worth_what_an_agents_is() {
    use Obtained::*;
    for how in [Measured, Datasheet, Reference, Calculated, Sliced, Estimate] {
        let trust = |by, confirmed| {
            let mut figure = weight(by, how, "2026-12-27", 5.0);
            let evidence = figure.evidence_mut().unwrap();
            evidence.confirmed_by_user = confirmed;
            evidence.trust()
        };
        let day = Some("2026-12-27".parse().unwrap());
        assert_eq!(trust(Supplier::Outside, None), Trust::Estimate, "{how:?}");
        let confirmed = trust(Supplier::Outside, day);
        assert_eq!(confirmed, trust(Supplier::Agent, day), "{how:?}");
    }
}

#[test]
fn a_figure_never_stands_in_for_another_direction() {
    use openform_contracts::material::Direction::*;
    let q = |n| weight(Supplier::User, Obtained::Measured, "2026-01-01", n);
    let strength = Property::TensileStrength;

    let along_only = with([(q(50.0), Some(AlongLayers))]);
    assert_eq!(along_only.value(strength, Some(AlongLayers)), q(50.0));
    for asked in [Some(AcrossLayers), None] {
        let Quantity::Unknown { reason } = along_only.value(strength, asked) else {
            panic!("{asked:?} was answered with the strength along the layers");
        };
        assert!(reason.contains("along the printed layers"), "{reason}");
    }

    // The same in every direction, so it answers for any.
    let even = with([(q(20.0), None)]);
    assert_eq!(even.value(strength, Some(AcrossLayers)), q(20.0));
    // A figure for the direction itself comes first, even a less trusted one.
    let rough = weight(Supplier::Agent, Obtained::Estimate, "2026-01-01", 5.0);
    let both = with([(q(20.0), None), (rough.clone(), Some(AcrossLayers))]);
    assert_eq!(both.value(strength, Some(AcrossLayers)), rough);
}

#[test]
fn impossible_figures_are_refused() {
    let density = |n| Property::Density.check(&known(n, Unit::KilogramPerCubicMillimetre));
    assert_eq!(density(0.0), Err(BadValue::NotPositive(0.0)));
    assert_eq!(density(-1.0), Err(BadValue::Negative(-1.0)));
    let friction = |n| Property::Friction.check(&known(n, Unit::Ratio));
    assert_eq!(friction(0.0), Ok(()));
    assert_eq!(friction(-0.1), Err(BadValue::Negative(-0.1)));
    for (property, unit) in [
        (Property::SofteningTemperature, Unit::Celsius),
        (Property::ThermalExpansion, Unit::PerCelsius),
    ] {
        assert_eq!(property.check(&known(-5.0, unit)), Ok(()));
    }

    let supplied = |mass, moments, products, axes| {
        let e = || evidence(Supplier::User, Obtained::Measured, "2026-01-01");
        MassProperties::Supplied {
            mass: known(mass, Unit::Kilogram),
            centre_of_gravity: Location::Unknown { reason: "x".into() },
            inertia: Inertia::Known {
                moments,
                products,
                about_mm: [0.0; 3],
                axes,
                evidence: e(),
            },
        }
        .check()
    };
    let straight = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let none = [0.0; 3];
    assert_eq!(supplied(1.0, [1.0, 1.0, 1.0], none, straight), Ok(()));
    // A thin rod and a flat plate sit exactly on the limit.
    assert_eq!(supplied(1.0, [0.0, 2.0, 2.0], none, straight), Ok(()));
    assert_eq!(supplied(1.0, [1.0, 2.0, 3.0], none, straight), Ok(()));
    assert_eq!(
        supplied(0.0, [1.0; 3], none, straight),
        Err(BadValue::NotPositive(0.0))
    );
    let bad = Err(BadValue::BadInertia);
    assert_eq!(supplied(1.0, none, none, straight), bad);
    assert_eq!(supplied(1.0, [1.0, 1.0, 3.0], none, straight), bad);
    assert_eq!(supplied(1.0, [-1.0, 1.0, 1.0], none, straight), bad);
    // Two points on the line x = y: the products of a real object, then too large ones.
    assert_eq!(
        supplied(1.0, [1.0, 1.0, 2.0], [1.0, 0.0, 0.0], straight),
        Ok(())
    );
    assert_eq!(
        supplied(1.0, [1.0, 1.0, 2.0], [1.1, 0.0, 0.0], straight),
        bad
    );
    assert_eq!(
        supplied(1.0, [1.0, 1.0, 1.0], [-0.4, 0.4, 0.4], straight),
        bad
    );
    assert_eq!(
        supplied(1.0, [1.0, 1.0, 1.0], [0.4, 0.4, 0.4], straight),
        Ok(())
    );
    for axes in [
        [[2.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        [[1.0, 0.0, 0.0], [0.6, 0.8, 0.0], [0.0, 0.0, 1.0]],
    ] {
        assert_eq!(supplied(1.0, [1.0; 3], none, axes), Err(BadValue::BadAxes));
    }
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

    let mut p = project();
    p.parts[0].count = 0;
    assert!(matches!(p.check(), Err(BadProject::NoPieces(_))));

    // "LID" and "lid" are one file on Windows and macOS.
    let mut p = project();
    p.parts[1].id = id("LID");
    assert!(matches!(p.check(), Err(BadProject::SameId(_))));
}

type Broken = (&'static str, fn(&mut Project), fn(&BadProject) -> bool);

#[test]
fn a_product_that_cannot_be_put_together_is_refused() {
    fn turns(p: &mut Project) -> (&mut Point, &mut Quantity, &mut Quantity) {
        let Motion::Turns {
            axis,
            lowest,
            friction,
            ..
        } = &mut p.joints[0].moves
        else {
            panic!()
        };
        (axis, lowest, friction)
    }
    let value: fn(&BadProject) -> bool = |b| matches!(b, BadProject::Value { .. });
    let cases: &[Broken] = &[
        (
            "a piece of no part",
            |p| p.instances[0].part_id = id("gone"),
            |b| matches!(b, BadProject::NoPart { .. }),
        ),
        (
            "two pieces of one lid",
            |p| p.instances[1].part_id = id("lid"),
            |b| matches!(b, BadProject::TooManyPieces { pieces: 2, .. }),
        ),
        (
            "a turn that also stretches",
            |p| {
                p.instances[1].place = Place::Known {
                    at_mm: [0.0; 3],
                    turn: [0.0, 0.0, 0.0, 2.0],
                }
            },
            value,
        ),
        ("a slanted axis", |p| turns(p).0[0] = 1.0, value),
        (
            "limits in the wrong unit",
            |p| *turns(p).1 = known(0.0, Unit::Millimetre),
            value,
        ),
        (
            "limits the wrong way round",
            |p| *turns(p).1 = known(170.0, Unit::Degree),
            value,
        ),
        (
            "friction that pushes",
            |p| *turns(p).2 = known(-1.0, Unit::NewtonMillimetre),
            value,
        ),
        (
            "a fixed joint with a motor",
            |p| p.joints[0].moves = Motion::Fixed,
            value,
        ),
        (
            "a motor that is a lid",
            |p| p.joints[0].driven_by.as_mut().unwrap().motor = id("lid-1"),
            |b| matches!(b, BadProject::NotAMotor { .. }),
        ),
        (
            "a drive that gains torque",
            |p| p.joints[0].driven_by.as_mut().unwrap().efficiency = known(1.1, Unit::Ratio),
            value,
        ),
        (
            "a drive that does nothing",
            |p| p.joints[0].driven_by.as_mut().unwrap().ratio = 0.0,
            value,
        ),
        (
            "a piece that hangs from two",
            |p| p.joints[1].child = id("wrist"),
            |b| matches!(b, BadProject::TwoParents(_)),
        ),
        (
            "a ring of joints",
            |p| p.joints[1].child = id("shoulder"),
            |b| b.to_string().contains("Shoulder → Wrist → Shoulder"),
        ),
        (
            "a wire to no pin",
            |p| p.wires[0].to.pin_id = id("gone"),
            |b| matches!(b, BadProject::NoPin { .. }),
        ),
        (
            "a wire to itself",
            |p| p.wires[0].to = p.wires[0].from.clone(),
            |b| matches!(b, BadProject::WireToItself(_)),
        ),
        (
            "two pins of one name",
            |p| p.parts[1].pins[1].id = id("gnd"),
            |b| matches!(b, BadProject::SameId(_)),
        ),
        (
            "a joined pin that is not there",
            |p| p.parts[1].joined_pins[0].push(id("gone")),
            |b| matches!(b, BadProject::JoinedPin { .. }),
        ),
        (
            "a pin in two groups",
            |p| p.parts[1].joined_pins.push(vec![id("gnd"), id("signal")]),
            |b| matches!(b, BadProject::JoinedPin { .. }),
        ),
        (
            "volts in amperes",
            |p| p.parts[1].pins[0].volts = known(5.0, Unit::Ampere),
            value,
        ),
        (
            "a torque in newtons",
            |p| {
                p.parts[1].actuator.as_mut().unwrap().ratings[0].stall_strength =
                    known(5.0, Unit::Newton)
            },
            value,
        ),
        (
            "a setting that is not a number",
            |p| {
                let value = known(f64::NAN, Unit::Ohm);
                let settings = &mut p.parts[1].settings;
                settings.insert("resistance".into(), Setting::Measured { value });
            },
            value,
        ),
        (
            "a limit on a pin that is not there",
            |p| p.parts[1].shared_limits[0].pins.push(id("gone")),
            |b| matches!(b, BadProject::LimitedPin { .. }),
        ),
        (
            "a surface that is not there",
            |p| p.parts[0].surface = Some(id("gone")),
            |b| matches!(b, BadProject::NoMaterial { .. }),
        ),
        (
            "a held piece on a joint",
            |p| p.instances[2].held = true,
            |b| matches!(b, BadProject::HeldByTwo(_)),
        ),
        ("no way up", |p| p.manifest.up = [0.0; 3], value),
        (
            "pulses that are used but not accepted",
            |p| {
                let Control::Pulse {
                    shortest_accepted, ..
                } = &mut p.parts[1].actuator.as_mut().unwrap().control
                else {
                    panic!()
                };
                *shortest_accepted = known(0.001, Unit::Second);
            },
            value,
        ),
        (
            "firmware that was never made",
            |p| p.simulations[0].boards[0].firmware.version = 2,
            |b| matches!(b, BadProject::NoArtifact { version: 2, .. }),
        ),
        (
            "a sketch that was not built",
            |p| p.simulations[0].boards[0].firmware.artifact_id = id("sketch"),
            |b| matches!(b, BadProject::NotFirmware { .. }),
        ),
        (
            "a build of two files",
            |p| {
                let files = &mut p.artifacts[1].latest.files;
                files.push(files[0].clone());
                files[1].path = "firmware/other.hex".parse().unwrap();
            },
            |b| matches!(b, BadProject::NotFirmware { .. }),
        ),
        (
            "two results at one place",
            |p| {
                let path = "Firmware/ARM.ino".parse().unwrap();
                p.artifacts[1].latest.files[0].path = path;
            },
            |b| matches!(b, BadProject::SamePath { .. }),
        ),
        (
            "a file inside the file of another result",
            |p| {
                let path = "Firmware/ARM.ino/deep/arm.hex".parse().unwrap();
                p.artifacts[1].latest.files[0].path = path;
            },
            |b| matches!(b, BadProject::PathInPath { above, .. } if above == "firmware/arm.ino"),
        ),
        (
            "a button that is not there",
            |p| {
                p.simulations[0].inputs[0].input = Input::Press {
                    instance_id: id("gone"),
                    key: None,
                }
            },
            |b| matches!(b, BadProject::NoInstance { .. }),
        ),
        (
            "a start for no joint",
            |p| p.simulations[0].start[0].joint_id = id("gone"),
            |b| matches!(b, BadProject::NoJoint { .. }),
        ),
        (
            "inputs out of order",
            |p| p.simulations[0].inputs.swap(0, 1),
            value,
        ),
        (
            "an input after the end",
            |p| p.simulations[0].seconds = 2.0,
            value,
        ),
        (
            "a dial past its end",
            |p| {
                p.simulations[0].inputs[2].input = Input::Dial {
                    instance_id: id("wrist"),
                    share: 1.5,
                    axis: None,
                }
            },
            value,
        ),
    ];
    for (what, spoil, is_named) in cases {
        let mut p = project();
        spoil(&mut p);
        let bad = p.check().expect_err(what);
        assert!(is_named(&bad), "{what}: {bad}");
    }
}

#[test]
fn rings_are_refused_and_named() {
    let mut p = project();
    let task = |name: &str, needs: &[&str]| {
        let mut task = project().tasks[0].clone();
        task.id = id(name);
        task.title = name.to_uppercase();
        task.waits_for = needs.iter().map(|n| id(n)).collect();
        task
    };
    p.tasks = vec![
        task("a", &["b"]),
        task("b", &["c", "d"]),
        task("c", &["b"]),
        task("d", &[]),
    ];
    let ring = p.check().unwrap_err().to_string();
    assert!(ring.ends_with("ring: B → C → B"), "{ring}");

    // Results.
    let mut p = project();
    let from = |name: &str| SourceAt {
        source: SourceRef::Artifact {
            artifact_id: id(name),
        },
        revision: Revision("1".into()),
    };
    let mut other = p.artifacts[0].clone();
    other.id = id("other");
    other.latest.files.clear();
    other.latest.sources = vec![];
    p.artifacts[0].latest.sources = vec![from("other")];
    p.artifacts.insert(1, other);
    p.check().unwrap();
    p.artifacts[1].latest.sources = vec![from("sketch")];
    assert!(matches!(p.check(), Err(BadProject::Ring(_))));

    // Materials. One that is based on something from the library is fine.
    let mut p = project();
    p.materials[0].based_on = Some(id("library-metal"));
    p.check().unwrap();
    p.materials[0].based_on = Some(id("own-6061"));
    assert!(matches!(p.check(), Err(BadProject::Ring(_))));
}

/// 2.7 needs 5,000 results, and this runs on every save.
#[test]
fn a_long_chain_of_results_is_not_slow() {
    let mut p = project();
    p.simulations.clear();
    let one = p.artifacts[0].clone();
    p.artifacts = (0..5000)
        .map(|n| {
            let mut a = one.clone();
            a.id = id(&format!("a{n}"));
            a.latest.files[0].path = format!("firmware/{n}.ino").parse().unwrap();
            a.latest.sources = vec![SourceAt {
                source: SourceRef::Artifact {
                    artifact_id: id(&format!("a{}", n + 1)),
                },
                revision: Revision("1".into()),
            }];
            a
        })
        .collect();
    let started = std::time::Instant::now();
    p.check().unwrap();
    // It takes a few hundredths of a second. The old way took many seconds.
    assert!(started.elapsed().as_secs() < 5);
}

#[test]
fn a_result_with_a_false_history_is_refused() {
    type Case = (fn(&mut Artifact), fn(&BadArtifact) -> bool);
    let cases: &[Case] = &[
        (|a| a.latest.version = 0, |b| *b == BadArtifact::Versions),
        (|a| a.latest.follows = None, |b| *b == BadArtifact::Versions),
        (|a| a.latest.version = 1, |b| *b == BadArtifact::Versions),
        (
            |a| a.latest.restored_from = Some(2),
            |b| *b == BadArtifact::Restored(2),
        ),
        (
            |a| {
                let again = a.latest.sources[0].clone();
                a.latest.sources.push(again);
            },
            |b| *b == BadArtifact::SameSource(2),
        ),
        (
            |a| {
                if let SourceRef::Record { fields, .. } = &mut a.latest.sources[0].source {
                    fields.push(RecordField::Mass);
                }
            },
            |b| matches!(b, BadArtifact::Field { version: 2, field } if field == "mass"),
        ),
        (
            |a| {
                a.latest.sources[0].source = SourceRef::Record {
                    target: RecordRef::Artifact(id("other")),
                    fields: vec![],
                }
            },
            |b| *b == BadArtifact::ArtifactAsRecord(2),
        ),
        (
            |a| a.latest.files[0].sha256 = "5f1c".into(),
            |b| matches!(b, BadArtifact::Fingerprint(_)),
        ),
        (
            |a| {
                let mut again = a.latest.files[0].clone();
                again.path = "firmware/ARM.INO".parse().unwrap();
                a.latest.files.push(again);
            },
            |b| matches!(b, BadArtifact::SamePath { version: 2, .. }),
        ),
        // One letter, and a letter with an accent after it. macOS sees one file.
        (
            |a| {
                let mut again = a.latest.files[0].clone();
                a.latest.files[0].path = "h\u{F6}he.txt".parse().unwrap();
                again.path = "HO\u{308}HE.txt".parse().unwrap();
                a.latest.files.push(again);
            },
            |b| matches!(b, BadArtifact::SamePath { version: 2, .. }),
        ),
        (
            |a| a.latest.files[0].path = "Tasks/T1.JSON".parse().unwrap(),
            |b| matches!(b, BadArtifact::RecordPath(_)),
        ),
        (
            |a| a.latest.files[0].path = ".github/Workflows/ci.yml".parse().unwrap(),
            |b| matches!(b, BadArtifact::Obeyed { why, .. } if why.contains("GitHub")),
        ),
        (
            |a| a.latest.files[0].sha256 = "../../x".into(),
            |b| matches!(b, BadArtifact::Fingerprint(_)),
        ),
    ];
    for (n, (spoil, is_named)) in cases.iter().enumerate() {
        let mut p = project();
        spoil(&mut p.artifacts[0]);
        match p.check() {
            Err(BadProject::Artifact { why, .. }) => assert!(is_named(&why), "{n}: {why}"),
            other => panic!("{n}: {other:?}"),
        }
    }
}

/// A result there would replace a record, and be read back as the user's own edit.
#[test]
fn a_result_cannot_take_the_place_of_a_record() {
    for theirs in [
        "openform.json",
        "OpenForm.JSON",
        "OPENFO~2.JSO",
        "brief.md",
        "Brief.md",
        "tasks/t1.json",
        "Tasks/T1.JSON",
        "ta\u{17F}ks/t1.json",
        "tas\u{212A}s/t1.json",
        "in\u{FB06}ances/arm.json",
        "REQUIR~1/r1.json",
        "RE4F1C~1/r1.json",
        "parts/lid.json",
        "parts",
        "artifacts/reach.json",
        "artifacts/files/x",
        "simulations/a/b.csv",
    ] {
        assert!(
            theirs.parse::<ProjectPath>().unwrap().is_a_records(),
            "{theirs}"
        );
    }
    for free in [
        "firmware/parts/lid.json",
        "docs/brief.md",
        "tasks.md",
        "parts-list.md",
        "openform.json.txt",
        "a~1",
        "task~x/y",
        "reports/reach.md",
    ] {
        assert!(
            !free.parse::<ProjectPath>().unwrap().is_a_records(),
            "{free}"
        );
    }
}

/// A name that no record has would never change, and so never be out of date.
#[test]
fn every_field_a_result_can_name_is_a_real_one() {
    let p = project();
    let whole = [
        ProjectRecord::Part(p.parts[1].clone()),
        ProjectRecord::Material(p.materials[0].clone()),
        ProjectRecord::Instance(p.instances[0].clone()),
        ProjectRecord::Joint(p.joints[0].clone()),
        ProjectRecord::Wire(p.wires[0].clone()),
    ];
    let mut seen = 0;
    for record in &whole {
        let json = serde_json::to_value(record).unwrap();
        for field in record.reference().fields() {
            assert!(json["value"].get(field.name()).is_some(), "{field:?}");
            seen += 1;
        }
    }
    assert_eq!(seen, 19);
}

#[test]
fn a_path_stays_inside_the_project_on_every_system() {
    for good in [
        "firmware/arm.ino",
        "Größe 模型/a b.step",
        ".gitignore",
        ".github/workflows/ci.yml",
        ".claude/settings.json",
        "opencode.json",
        "git/config",
        "a~1",
        "console.txt",
    ] {
        good.parse::<ProjectPath>().unwrap();
    }
    for bad in [
        "",
        "/etc/passwd",
        "../x",
        "a/../x",
        "a//b",
        "a/",
        "./a",
        "C:/x",
        "a\\b",
        ".openform/journal/plan.json",
        ".OpenForm/lock",
        ".git/hooks/pre-commit",
        "lib/.GIT/config",
        ".git./config",
        ".git /config",
        "GIT~1/config",
        "OPENFO~1/lock",
        "GI4F1C~1/config",
        ".codex./x",
        ".g\u{200C}it/config",
        "a.txt:hidden",
        "nul",
        "aux.txt",
        "a/Com1.tar.gz",
        "end.",
        "end ",
        "new\nline",
    ] {
        assert!(bad.parse::<ProjectPath>().is_err(), "{bad:?}");
        assert!(serde_json::from_value::<ProjectPath>(json!(bad)).is_err());
    }
}

#[test]
fn wood_is_compared_at_one_moisture() {
    let reading = |number, moisture| Reading {
        value: weight(
            Supplier::PublishedReference,
            Obtained::Reference,
            "2026-01-01",
            number,
        ),
        direction: None,
        moisture,
    };
    let of = |readings: Vec<Reading>| {
        let mut wood = project().materials[0].clone();
        wood.properties = std::collections::BTreeMap::from([(Property::Density, readings)]);
        wood.value(Property::Density, None).number()
    };
    let (dry, usual, wet) = (
        reading(4e-7, Some(0.0)),
        reading(5e-7, Some(0.12)),
        reading(8e-7, Some(0.3)),
    );
    assert_eq!(of(vec![wet.clone()]), Some(8e-7));
    assert_eq!(of(vec![wet.clone(), usual, dry.clone()]), Some(5e-7));
    // Neither is a fair answer, so there is none.
    assert_eq!(of(vec![wet, dry.clone()]), None);
    assert_eq!(of(vec![reading(6e-7, None), dry]), None);
}

#[test]
fn a_weighed_print_beats_the_slicer_which_beats_an_estimate() {
    let figure = |by, how, number| Quantity::Known {
        number,
        unit: Unit::Kilogram,
        range: None,
        evidence: Evidence {
            source: Some("x".into()),
            ..evidence(by, how, "2026-01-01")
        },
    };
    let record = |mass| MassOnRecord {
        mass,
        made_for: Revision(String::new()),
    };
    // The better ones are older, so that the newest does not win by its date.
    let mut all = [
        figure(Supplier::Openform, Obtained::Estimate, 1.0),
        figure(Supplier::Openform, Obtained::Sliced, 2.0),
        figure(Supplier::User, Obtained::Measured, 3.0),
    ];
    if let Quantity::Known { evidence, .. } = &mut all[0] {
        evidence.date = "2026-12-01".parse().unwrap();
    }
    let MassProperties::Calculated {
        material_id,
        process,
        geometry,
        ..
    } = project().parts[0].mass.clone()
    else {
        panic!()
    };
    let mut mass = MassProperties::Calculated {
        material_id,
        process,
        geometry,
        masses: vec![],
    };
    assert_eq!(mass.on_record(|_| true), None);
    for n in 1..=3 {
        let MassProperties::Calculated { masses, .. } = &mut mass else {
            panic!()
        };
        *masses = all[..n].iter().cloned().map(record).collect();
        assert_eq!(mass.on_record(|_| true).unwrap().number(), Some(n as f64));
    }
    // An agent that says it ran the slicer is only guessing until the user agrees.
    let MassProperties::Calculated { masses, .. } = &mut mass else {
        panic!()
    };
    *masses = vec![record(figure(Supplier::Agent, Obtained::Sliced, 1.0))];
    assert_eq!(
        mass.on_record(|_| true).unwrap().trust(),
        Some(Trust::Estimate)
    );
}

#[test]
fn a_check_that_cannot_fail_is_refused() {
    let project = samples::project();
    let mut run = project.simulations[0].clone();
    assert_eq!(run.check(), Ok(()));
    run.checks[0].equals = None;
    assert_eq!(run.check(), Err(BadValue::EmptyCheck));
    run.checks[0].contains = Some(String::new());
    assert_eq!(run.check(), Err(BadValue::EmptyCheck));
}
