use std::fs;

use openform_contracts::artifact::{ArtifactKind, Content, NewFile, NewResult, SourceRef, Tool};
use openform_contracts::id::AgentId;
use openform_contracts::kinds::{Body, ChangedBy, TaskState};
use openform_contracts::project::{Checker, PassCondition};
use openform_contracts::record::{Edit, ProjectRecord, RecordRef};
use openform_contracts::run::{AttemptState, ConflictAt, Kept, Side};

use super::bench::{Bench, SKETCH, at, edit, id, put};
use crate::merge::Answer;
use crate::{Begun, Choice, CrewError, Cut, Outcome, Prepared};

fn text(side: &Side) -> &str {
    match side {
        Side::Text { text } => text,
        other => panic!("{other:?}"),
    }
}

fn wire(id: &str, pin: &str, to: &str) -> String {
    serde_json::json!({
        "id": id,
        "from": { "instance_id": "board", "pin_id": pin },
        "to": { "instance_id": "button", "pin_id": to },
    })
    .to_string()
}

#[test]
fn work_on_different_things_is_joined() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    edit(&one.folder, "code/arm.ino", "speed = 10", "speed = 20");
    edit(
        &one.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 2",
    );
    edit(&two.folder, "code/arm.ino", "wait(5)", "wait(50)");
    edit(
        &two.folder,
        "parts/lid.json",
        "\"count\": 1",
        "\"count\": 3",
    );
    put(&two.folder, "code/two.h", "#define TWO\n");
    fs::remove_file(two.folder.join("firmware/arm.ino")).unwrap();
    bench.finish(&one);
    bench.finish(&two);
    let both = SKETCH.replace("= 10", "= 20").replace("(5)", "(50)");
    assert_eq!(bench.read("code/arm.ino"), both);
    assert_eq!(bench.read("code/two.h"), "#define TWO\n");
    assert!(!bench.root().join("firmware/arm.ino").exists());
    let counts = |name: &str| {
        let parts = &bench.project.project().parts;
        parts.iter().find(|p| p.id.as_str() == name).unwrap().count
    };
    assert_eq!((counts("arm"), counts("lid")), (2, 3));
    assert_eq!(
        bench
            .history
            .count(|_, b| matches!(b, Body::MergeFinished(_))),
        2
    );
}

/// The agent's work is tried on copies that hold no contents of results. They sign
/// a figure as the project would.
fn volume(number: f64) -> serde_json::Value {
    serde_json::json!({
        "state": "known", "number": number, "unit": "mm3",
        "evidence": {
            "supplied_by": "openform", "obtained": "calculated",
            "source": "The shape of the part", "date": "2026-12-27",
        },
    })
}

/// A project with a shape of the arm that openform measured at 7.5, and an agent that
/// claims a volume as openform's. The shape was made from a CAD file, or from another
/// result that was.
fn claims(claimed: f64, through: bool) -> (Bench, Begun) {
    let mut bench = Bench::with(|root| {
        fs::create_dir_all(root.join("cad")).unwrap();
        fs::write(root.join("cad/arm.scad"), "cube(1);\n").unwrap();
    });
    let arm: serde_json::Value = serde_json::from_str(&bench.read("parts/arm.json")).unwrap();
    let mut geometry = arm["mass"]["geometry"].clone();
    geometry["volume"] = volume(7.5);
    let mut save = |id: &str, source: SourceRef, content: serde_json::Value| {
        let shape = NewResult {
            id: id.parse().unwrap(),
            name: id.into(),
            kind: ArtifactKind::Shape,
            about: Some(RecordRef::Part("arm".parse().unwrap())),
            tool: Some(Tool {
                name: "openform CAD".into(),
                version: "1".into(),
            }),
            sources: bench.project.look_up_sources(&[source]).unwrap(),
            files: vec![NewFile {
                path: format!("out/{id}/shape.json").parse().unwrap(),
                content: Content::Text(content.to_string()),
            }],
        };
        let saved = bench.project.save_result(shape, &ChangedBy::User, at(1));
        saved.unwrap();
    };
    let mut source = SourceRef::File {
        path: "cad/arm.scad".parse().unwrap(),
    };
    if through {
        save("first", source, serde_json::json!({}));
        source = SourceRef::Artifact {
            artifact_id: "first".parse().unwrap(),
        };
    }
    save("made", source, serde_json::json!({ "geometry": geometry }));
    let run = bench.start();
    let one = bench.begin(&run, "a");
    let file = one.folder.join("parts/arm.json");
    let mut arm: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    arm["mass"]["geometry"]["volume"] = volume(claimed);
    fs::write(&file, arm.to_string()).unwrap();
    (bench, one)
}

/// Who the project says gave the volume, when the history of the merge names what is
/// in the project.
fn signed(bench: &mut Bench, claimed: f64) -> String {
    let arm: serde_json::Value = serde_json::from_str(&bench.read("parts/arm.json")).unwrap();
    let found = &arm["mass"]["geometry"]["volume"];
    assert_eq!(found["number"], claimed);
    let target = RecordRef::Part("arm".parse().unwrap());
    let now = bench.project.read(&[target]).unwrap().records.remove(0);
    let merged = bench.history.count(|_, b| {
        matches!(b, Body::MergeFinished(m)
            if m.changes.iter().any(|c| c.revision.as_ref() == Some(&now.revision)))
    });
    assert_eq!(merged, 1, "the history names what is not there");
    found["evidence"]["supplied_by"].as_str().unwrap().into()
}

#[test]
fn figures_that_openform_measured_stay_its_own_in_an_agents_work() {
    for (claimed, expected) in [(7.5, "openform"), (7.6, "agent")] {
        let (mut bench, one) = claims(claimed, true);
        bench.finish(&one);
        assert_eq!(signed(&mut bench, claimed), expected);
    }
}

#[test]
fn figures_of_a_shape_whose_file_the_same_work_changes_are_not_openforms() {
    for through in [false, true] {
        for text in [Some("cube(200);\n"), None] {
            let (mut bench, one) = claims(7.5, through);
            let file = one.folder.join("cad/arm.scad");
            match text {
                Some(text) => fs::write(file, text).unwrap(),
                None => fs::remove_file(file).unwrap(),
            }
            bench.finish(&one);
            assert_eq!(signed(&mut bench, 7.5), "agent", "{through} {text:?}");
        }
    }
}

#[test]
fn such_a_merge_that_was_cut_short_is_finished_at_the_next_start() {
    for changes_the_file in [false, true] {
        let (mut bench, one) = claims(7.5, false);
        if changes_the_file {
            fs::write(one.folder.join("cad/arm.scad"), "cube(200);\n").unwrap();
        }
        bench.hand_in(&one);
        let id = &one.attempt.id;
        bench.crew.planned(&mut bench.project, id, at(2)).unwrap();
        // Everything is put in place, and the end is not written.
        if changes_the_file {
            fs::write(bench.root().join("cad/arm.scad"), "cube(200);\n").unwrap();
        }
        let target = RecordRef::Part("arm".parse().unwrap());
        let now = bench.project.read(&[target]).unwrap().records.remove(0);
        let ProjectRecord::Part(mut part) = now.record else {
            panic!("no part")
        };
        let mut mass = serde_json::to_value(&part.mass).unwrap();
        mass["geometry"]["volume"] = volume(7.5);
        part.mass = serde_json::from_value(mass).unwrap();
        let write = Edit::Write {
            record: Box::new(ProjectRecord::Part(part)),
            based_on: Some(now.revision),
        };
        let by = ChangedBy::Agent {
            agent_id: one.attempt.agent_id.clone(),
        };
        bench.project.change(&[write], &by).unwrap();

        let mut bench = bench.restart();
        let state = bench.crew.attempt(id).unwrap().attempt.state;
        assert_eq!(state, AttemptState::Merged, "{changes_the_file}");
        let expected = if changes_the_file {
            "agent"
        } else {
            "openform"
        };
        assert_eq!(signed(&mut bench, 7.5), expected);
    }
}

#[test]
fn a_clash_in_code_is_shown_and_never_decided() {
    for answer in [
        Answer::Project,
        Answer::Attempt,
        Answer::Text("int speed = 15;".into()),
    ] {
        let mut bench = Bench::new();
        let run = bench.start();
        let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
        edit(
            &one.folder,
            "code/arm.ino",
            "// Arm\nint speed = 10",
            "// Arm\n// Fast\nint speed = 20",
        );
        edit(&two.folder, "code/arm.ino", "speed = 10", "speed = 30");
        edit(&two.folder, "code/arm.ino", "wait(5)", "wait(50)");
        bench.finish(&one);
        let now = bench.read("code/arm.ino");
        let conflicts = bench.clash(&two);
        assert_eq!(conflicts.len(), 1);
        let clash = &conflicts[0];
        assert_eq!(
            clash.at,
            ConflictAt::Text {
                path: "code/arm.ino".parse().unwrap(),
                first_line: 2,
                last_line: 3
            }
        );
        assert_eq!(text(&clash.base), "int speed = 10;\n");
        assert_eq!(text(&clash.project), "// Fast\nint speed = 20;\n");
        assert_eq!(text(&clash.attempt), "int speed = 30;\n");

        // Nothing of the work is in the project, not even what would fit.
        assert_eq!(bench.read("code/arm.ino"), now);
        assert_eq!(bench.state("b"), TaskState::Submitted);
        // Asking again is the same question, not a second one.
        let again = bench.merge(&two.attempt.id);
        assert_eq!(
            again,
            Outcome::NotYet(Prepared::Conflicts(conflicts.clone()))
        );
        assert_eq!(
            bench
                .history
                .count(|_, b| matches!(b, Body::MergeConflicted(_))),
            1
        );

        let by = ChangedBy::Agent {
            agent_id: AgentId::new(),
        };
        let refused = bench
            .crew
            .resolve(&mut bench.project, &clash.id, answer.clone(), &by, at(3));
        assert!(matches!(refused, Err(CrewError::NotForAgents(_))));
        bench
            .crew
            .resolve(
                &mut bench.project,
                &clash.id,
                answer.clone(),
                &ChangedBy::User,
                at(3),
            )
            .unwrap();
        assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
        let kept = match &answer {
            Answer::Project => "// Fast\nint speed = 20;\n",
            Answer::Attempt => "int speed = 30;\n",
            _ => "int speed = 15;\n",
        };
        let want = SKETCH
            .replace("int speed = 10;\n", kept)
            .replace("(5)", "(50)");
        assert_eq!(bench.read("code/arm.ino"), want);
        let kept = match answer {
            Answer::Project => Kept::Project,
            Answer::Attempt => Kept::Attempt,
            _ => Kept::Neither,
        };
        let said = bench.history.count(|_, b| {
            matches!(b, Body::MergeResolved(r) if r.resolution.kept == kept && r.conflict_id == clash.id)
        });
        assert_eq!(said, 1);
    }
}

#[test]
fn a_clash_in_a_part_is_caught_even_in_two_different_fields() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    // Git would join these two without a word, because the lines are far apart.
    edit(
        &one.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 2",
    );
    edit(
        &two.folder,
        "parts/arm.json",
        "\"pins\": []",
        "\"surface\": \"pla\",\n  \"pins\": []",
    );
    bench.finish(&one);
    let conflicts = bench.clash(&two);
    assert_eq!(conflicts.len(), 1);
    let arm = RecordRef::Part("arm".parse().unwrap());
    assert_eq!(
        conflicts[0].at,
        ConflictAt::Record {
            target: arm.clone(),
            field: None
        }
    );
    let Side::Record { now } = &conflicts[0].project else {
        panic!()
    };
    assert!(matches!(&now.record, ProjectRecord::Part(p) if p.count == 2));

    // The user writes one from both. It is then the user's.
    let Side::Record { now } = &conflicts[0].attempt else {
        panic!()
    };
    let ProjectRecord::Part(mut part) = now.record.clone() else {
        panic!()
    };
    part.count = 7;
    let answer = Answer::Record(Box::new(ProjectRecord::Part(part.clone())));
    bench
        .crew
        .resolve(
            &mut bench.project,
            &conflicts[0].id,
            answer,
            &ChangedBy::User,
            at(3),
        )
        .unwrap();
    assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
    let now = bench.project.read(&[arm]).unwrap().records.remove(0);
    assert_eq!(now.record, ProjectRecord::Part(part));
}

#[test]
fn a_clash_says_which_field_or_pin_when_it_is_that_narrow() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    edit(
        &one.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 2",
    );
    edit(
        &two.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 3",
    );
    let label = |folder: &std::path::Path, new: &str| {
        let file = folder.join("parts/board.json");
        let mut part: serde_json::Value =
            serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        let pins = part["pins"].as_array_mut().unwrap();
        pins.iter_mut().find(|p| p["id"] == "d9").unwrap()["label"] = new.into();
        fs::write(file, part.to_string()).unwrap();
    };
    let parts: Vec<String> = bench
        .project
        .project()
        .parts
        .iter()
        .map(|p| p.id.to_string())
        .collect();
    if !parts.contains(&"board".to_owned()) {
        panic!("{parts:?}");
    }
    label(&one.folder, "nine");
    label(&two.folder, "NINE");
    bench.finish(&one);
    let places: Vec<ConflictAt> = bench.clash(&two).into_iter().map(|c| c.at).collect();
    let part = |id: &str, field: &str| ConflictAt::Record {
        target: RecordRef::Part(id.parse().unwrap()),
        field: Some(field.into()),
    };
    assert_eq!(places, [part("arm", "count"), part("board", "d9")]);
}

#[test]
fn two_new_wires_on_one_signal_pin_clash_and_on_ground_they_do_not() {
    for (answer, left) in [
        (Answer::Project, vec!["one"]),
        (Answer::Attempt, vec!["two"]),
        (Answer::Both, vec!["one", "two"]),
    ] {
        let mut bench = Bench::new();
        let run = bench.start();
        let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
        put(&one.folder, "wires/one.json", &wire("one", "a4", "a2"));
        put(&two.folder, "wires/two.json", &wire("two", "a4", "b2"));
        put(&one.folder, "wires/g1.json", &wire("g1", "gnd-1", "a2"));
        put(&two.folder, "wires/g2.json", &wire("g2", "gnd-1", "b2"));
        bench.finish(&one);
        let conflicts = bench.clash(&two);
        assert_eq!(conflicts.len(), 1, "{conflicts:?}");
        let at_pin = ConflictAt::Record {
            target: RecordRef::Instance("board".parse().unwrap()),
            field: Some("a4".into()),
        };
        assert_eq!(conflicts[0].at, at_pin);
        assert_eq!(conflicts[0].base, Side::Gone);
        bench
            .crew
            .resolve(
                &mut bench.project,
                &conflicts[0].id,
                answer,
                &ChangedBy::User,
                at(3),
            )
            .unwrap();
        assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
        let wires = &bench.project.project().wires;
        let there: Vec<&str> = ["one", "two"]
            .into_iter()
            .filter(|w| wires.iter().any(|x| x.id.as_str() == *w))
            .collect();
        assert_eq!(there, left);
        assert!(wires.iter().any(|w| w.id.as_str() == "g1"));
    }
}

#[test]
fn whole_files_clash_when_they_are_not_text_or_one_is_gone() {
    let mut bench = Bench::with(|root| {
        fs::write(root.join("photo.png"), [0, 1, 2]).unwrap();
        put(root, "old.txt", "old\n");
        put(root, "case.txt", "case\n");
    });
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    fs::write(one.folder.join("photo.png"), [0, 1, 3]).unwrap();
    fs::write(two.folder.join("photo.png"), [0, 1, 4]).unwrap();
    fs::remove_file(one.folder.join("old.txt")).unwrap();
    put(&two.folder, "old.txt", "new\n");
    put(&one.folder, "both.txt", "one\n");
    put(&two.folder, "both.txt", "two\n");
    put(&one.folder, "place", "a file\n");
    put(&two.folder, "place/inside.txt", "a file below\n");
    put(&one.folder, "Readme.md", "one\n");
    put(&two.folder, "README.md", "two\n");
    bench.finish(&one);
    let conflicts = bench.clash(&two);
    let of = |path: &str| {
        conflicts
            .iter()
            .find(|c| match &c.at {
                ConflictAt::Text { path: p, .. } | ConflictAt::File { path: p } => {
                    p.as_str() == path
                }
                _ => false,
            })
            .unwrap_or_else(|| panic!("{path}"))
    };
    assert_eq!(conflicts.len(), 5);
    let Side::File { file } = &of("photo.png").attempt else {
        panic!()
    };
    assert_eq!(bench.crew.contents(&file.sha256).unwrap(), [0, 1, 4]);
    assert_eq!(of("old.txt").project, Side::Gone);
    assert_eq!(text(&of("old.txt").attempt), "new\n");
    assert_eq!(of("both.txt").base, Side::Gone);
    assert!(matches!(of("place/inside.txt").project, Side::File { .. }));
    assert!(matches!(of("README.md").project, Side::File { .. }));

    for clash in &conflicts {
        bench
            .crew
            .resolve(
                &mut bench.project,
                &clash.id,
                Answer::Attempt,
                &ChangedBy::User,
                at(3),
            )
            .unwrap();
    }
    assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
    assert_eq!(fs::read(bench.root().join("photo.png")).unwrap(), [0, 1, 4]);
    assert_eq!(bench.read("old.txt"), "new\n");
    assert_eq!(bench.read("both.txt"), "two\n");
    assert_eq!(bench.read("place/inside.txt"), "a file below\n");
    assert_eq!(bench.read("README.md"), "two\n");
    let names = fs::read_dir(bench.root())
        .unwrap()
        .map(|f| f.unwrap().file_name());
    assert_eq!(
        names
            .filter(|n| n.to_string_lossy().eq_ignore_ascii_case("readme.md"))
            .count(),
        1
    );
}

#[test]
fn the_same_change_by_two_agents_is_no_clash() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    for begun in [&one, &two] {
        edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
        edit(
            &begun.folder,
            "parts/arm.json",
            "\"count\": 1",
            "\"count\": 2",
        );
        put(&begun.folder, "wires/one.json", &wire("one", "a4", "a2"));
    }
    bench.finish(&one);
    bench.finish(&two);
}

#[test]
fn an_answer_counts_only_for_what_the_user_saw() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 30");
    edit(
        bench.project.root(),
        "code/arm.ino",
        "speed = 10",
        "speed = 20",
    );
    let first = bench.clash(&begun);
    bench
        .crew
        .resolve(
            &mut bench.project,
            &first[0].id,
            Answer::Attempt,
            &ChangedBy::User,
            at(3),
        )
        .unwrap();
    // The user changes that line once more before the merge.
    edit(
        bench.project.root(),
        "code/arm.ino",
        "speed = 20",
        "speed = 25",
    );
    let Outcome::NotYet(Prepared::Conflicts(second)) = bench.merge(&begun.attempt.id) else {
        panic!()
    };
    assert_eq!(text(&second[0].project), "int speed = 25;\n");
    assert!(bench.read("code/arm.ino").contains("speed = 25"));
    // The user settles it in the project instead, and the question goes away.
    edit(
        bench.project.root(),
        "code/arm.ino",
        "speed = 25",
        "speed = 30",
    );
    assert_eq!(bench.merge(&begun.attempt.id), Outcome::Merged);
    assert_eq!(bench.crew.conflicts(&begun.attempt.id).unwrap(), []);
    let of = |wanted: fn(&Body) -> bool| bench.history.count(|_, b| wanted(b));
    assert_eq!(of(|b| matches!(b, Body::MergeConflicted(_))), 2);
    assert_eq!(of(|b| matches!(b, Body::MergeResolved(_))), 2);
}

#[test]
fn an_agent_cannot_make_its_own_test_easier() {
    let mut bench = Bench::new();
    let reviewed = PassCondition {
        text: "It lifts 200 g.".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![reviewed]);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let task = begun.folder.join("tasks/a.json");
    let whole = fs::read_to_string(&task).unwrap();
    for change in [
        whole.replace("200 g", "2 g"),
        whole.replace("\"queued\"", "\"accepted\""),
    ] {
        assert_ne!(change, whole);
        fs::write(&task, change).unwrap();
        let refused = bench
            .crew
            .hand_in(&mut bench.project, &begun.attempt.id, at(1));
        assert!(
            matches!(
                refused,
                Err(CrewError::Project(
                    openform_core::ProjectError::NotForAgents(_)
                ))
            ),
            "{refused:?}"
        );
    }
    fs::remove_file(&task).unwrap();
    assert!(
        bench
            .crew
            .hand_in(&mut bench.project, &begun.attempt.id, at(1))
            .is_err()
    );
    fs::write(&task, &whole).unwrap();
    let project = begun.folder.join("openform.json");
    let manifest = fs::read_to_string(&project).unwrap();
    fs::write(
        &project,
        manifest.replace(bench.project.project().manifest.id.as_str(), "another"),
    )
    .unwrap();
    assert!(matches!(
        bench
            .crew
            .hand_in(&mut bench.project, &begun.attempt.id, at(1)),
        Err(CrewError::NotForAgents(_))
    ));
    fs::write(&project, manifest).unwrap();
    // It still holds the task, and may give it a better name.
    fs::write(&task, whole.replace("Task a", "Lift the arm")).unwrap();
    bench.hand_in(&begun);
    assert!(matches!(bench.merge(&begun.attempt.id), Outcome::NotYet(_)));
    assert_eq!(bench.fits(&begun.attempt.id).unmet.len(), 1);
    assert_eq!(bench.state("a"), TaskState::Submitted);
}

#[test]
fn a_figure_in_a_copy_is_the_agents_whatever_it_says() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    let file = begun.folder.join("materials/pla.json");
    let mut material: serde_json::Value =
        serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let mut changed = 0;
    fn claim(value: &mut serde_json::Value, changed: &mut u32) {
        match value {
            serde_json::Value::Object(fields) => {
                if fields.contains_key("evidence")
                    && fields
                        .get("amount")
                        .or(fields.get("number"))
                        .is_some_and(|n| n.is_number())
                {
                    let name = if fields.contains_key("amount") {
                        "amount"
                    } else {
                        "number"
                    };
                    let old = fields[name].as_f64().unwrap();
                    fields.insert(name.into(), (old * 1.01).into());
                    fields["evidence"]["supplied_by"] = "user".into();
                    *changed += 1;
                }
                fields.values_mut().for_each(|v| claim(v, changed));
            }
            serde_json::Value::Array(items) => items.iter_mut().for_each(|v| claim(v, changed)),
            _ => {}
        }
    }
    claim(&mut material, &mut changed);
    assert!(changed > 0, "{material:#}");
    fs::write(&file, material.to_string()).unwrap();
    bench.finish(&begun);
    let saved = bench.read("materials/pla.json");
    assert!(saved.contains("\"supplied_by\": \"agent\""), "{saved}");
}

#[test]
fn work_that_breaks_the_project_is_refused() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    put(&one.folder, "parts/arm.json", "{ not json");
    let refused = bench
        .crew
        .hand_in(&mut bench.project, &one.attempt.id, at(1));
    assert!(refused.unwrap_err().to_string().contains("parts/arm.json"));
    fs::copy(
        bench.root().join("parts/arm.json"),
        one.folder.join("parts/arm.json"),
    )
    .unwrap();

    // Each is fine alone: one takes a pin off the board, the other wires it up.
    let file = one.folder.join("parts/board.json");
    let mut part: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    part["pins"]
        .as_array_mut()
        .unwrap()
        .retain(|p| p["id"] != "a4");
    for limit in part["shared_limits"].as_array_mut().unwrap() {
        limit["pins"].as_array_mut().unwrap().retain(|p| p != "a4");
    }
    fs::write(&file, part.to_string()).unwrap();
    put(&two.folder, "wires/two.json", &wire("two", "a4", "b2"));
    bench.finish(&one);
    bench.hand_in(&two);
    let refused = bench.crew.merge(&mut bench.project, &two.attempt.id, at(2));
    assert!(matches!(refused, Err(CrewError::Project(_))), "{refused:?}");
    assert!(!bench.root().join("wires/two.json").exists());
}

#[test]
fn nothing_is_merged_before_its_checks_pass() {
    let mut bench = Bench::new();
    let command = PassCondition {
        text: "It builds.".into(),
        checked_by: Checker::Command {
            program: "make".into(),
            arguments: vec![],
        },
    };
    let review = PassCondition {
        text: "It reads well.".into(),
        checked_by: Checker::Reviewer,
    };
    bench.conditions("a", vec![command.clone(), review.clone()]);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    // Something the agent installed. It is not part of the work.
    put(&begun.folder, ".gitignore", "tools/\n");
    put(&begun.folder, "tools/lib.txt", "installed");
    bench.hand_in(&begun);
    let attempt = begun.attempt.id.clone();
    // Only the agent says that git ignores it.
    bench.leave_all(&attempt);
    let first = bench.fits(&attempt);
    assert_eq!(first.unmet, [command.clone(), review.clone()]);
    let folder = bench
        .crew
        .to_check(&attempt, &command, &first.seen)
        .unwrap()
        .folder;

    let check = |bench: &mut Bench, condition: &PassCondition, passed, by: ChangedBy| {
        let seen = bench.fits(&attempt).seen;
        bench.crew.checked(
            &mut bench.project,
            &attempt,
            condition,
            &seen,
            passed,
            &by,
            "seen",
            at(2),
        )
    };
    let agent = |name: &str| ChangedBy::Agent {
        agent_id: name.parse().unwrap(),
    };
    // Nobody passes their own work, and no agent says how a command came out.
    for by in [agent("agent-a"), ChangedBy::Openform] {
        assert!(check(&mut bench, &review, true, by).is_err());
    }
    assert!(check(&mut bench, &command, true, agent("agent-b")).is_err());
    check(&mut bench, &command, true, ChangedBy::Openform).unwrap();
    check(&mut bench, &review, true, agent("agent-b")).unwrap();
    assert_eq!(bench.fits(&attempt).unmet, []);
    assert!(!folder.exists());

    // The project moves on. The review was about this work, and the build was about
    // all of it together, so it has to be done again, on both together.
    put(bench.root(), "code/other.h", "#define OTHER\n");
    let crate::Fits { unmet, seen, .. } = bench.fits(&attempt);
    let folder = bench
        .crew
        .to_check(&attempt, &command, &seen)
        .unwrap()
        .folder;
    assert_eq!(unmet, std::slice::from_ref(&command));
    assert_eq!(
        fs::read_to_string(folder.join("code/other.h")).unwrap(),
        "#define OTHER\n"
    );
    // A command sees what the project will hold, and nothing that only the agent has.
    assert!(!folder.join("tools").exists());
    check(&mut bench, &command, true, ChangedBy::Openform).unwrap();
    check(&mut bench, &review, false, agent("agent-b")).unwrap();
    assert!(matches!(
        bench.merge(&attempt),
        Outcome::NotYet(Prepared::Fits(_))
    ));
    assert_eq!(bench.read("code/arm.ino"), SKETCH);
    check(&mut bench, &review, true, ChangedBy::User).unwrap();
    // A task that another agent finished is no reason to build again.
    bench.set_task("c", |t| t.state = TaskState::Cancelled);
    assert_eq!(bench.merge(&attempt), Outcome::Merged);
    assert!(!bench.root().join("tools").exists());
}

#[test]
fn work_that_is_sent_back_can_be_gone_on_with() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    bench.hand_in(&begun);
    bench
        .crew
        .send_back(
            &mut bench.project,
            &begun.attempt.id,
            "Too fast.",
            true,
            at(2),
        )
        .unwrap();
    assert_eq!(bench.state("a"), TaskState::Queued);
    let again = bench.begin(&run, "a");
    assert_eq!(again.attempt.continues, Some(begun.attempt.id.clone()));
    edit(&again.folder, "code/arm.ino", "speed = 20", "speed = 12");
    bench.finish(&again);
    assert!(bench.read("code/arm.ino").contains("speed = 12"));
    let old = bench.crew.attempt(&begun.attempt.id).unwrap();
    assert_eq!(old.attempt.state, AttemptState::Rejected);
    // Work that was turned down is never merged after all.
    assert!(
        bench
            .crew
            .merge(&mut bench.project, &begun.attempt.id, at(3))
            .is_err()
    );
}

#[test]
fn work_to_go_on_from_is_still_there_after_a_crash_before_the_first_prompt() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    bench.hand_in(&begun);
    bench
        .crew
        .send_back(
            &mut bench.project,
            &begun.attempt.id,
            "Too fast.",
            true,
            at(2),
        )
        .unwrap();
    bench.begin(&run, "a");
    let mut bench = bench.restart();
    assert_eq!(bench.state("a"), TaskState::Queued);
    let run = bench.start();
    let again = bench.begin(&run, "a");
    let text = fs::read_to_string(again.folder.join("code/arm.ino")).unwrap();
    assert!(text.contains("speed = 20"));
}

/// The user settled a conflict about the task itself, and sent the work back.
#[test]
fn a_record_that_the_user_settled_is_no_way_around_the_rules() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "tasks/a.json", "Task a", "The arm");
    bench.set_task("a", |t| t.title = "Task one".into());
    let clash = bench.clash(&begun);
    bench
        .crew
        .resolve(
            &mut bench.project,
            &clash[0].id,
            Answer::Attempt,
            &ChangedBy::User,
            at(2),
        )
        .unwrap();
    bench
        .crew
        .prepare(&mut bench.project, &begun.attempt.id, at(2))
        .unwrap();
    let send_back = |bench: &mut Bench, attempt: &openform_contracts::id::AttemptId| {
        bench
            .crew
            .send_back(&mut bench.project, attempt, "Not yet.", true, at(2))
            .unwrap();
    };
    send_back(&mut bench, &begun.attempt.id);
    let settled = [RecordRef::Task(super::bench::id("a"))];

    // While no agent touches it, it stays what the user chose.
    let again = bench.begin(&run, "a");
    bench.hand_in(&again);
    let row = bench.crew.attempt(&again.attempt.id).unwrap();
    assert_eq!(row.decided, settled);
    send_back(&mut bench, &again.attempt.id);

    let last = bench.begin(&run, "a");
    let task = last.folder.join("tasks/a.json");
    let whole = fs::read_to_string(&task).unwrap();
    assert!(whole.contains("The arm"));
    fs::write(&task, whole.replace("\"submitted\"", "\"accepted\"")).unwrap();
    let refused = bench
        .crew
        .hand_in(&mut bench.project, &last.attempt.id, at(3));
    assert!(
        matches!(
            refused,
            Err(CrewError::Project(
                openform_core::ProjectError::NotForAgents(_)
            ))
        ),
        "{refused:?}"
    );
    // A better name is the agent's to give, and then it is the agent's.
    fs::write(&task, whole.replace("The arm", "The whole arm")).unwrap();
    bench.finish(&last);
    let row = bench.crew.attempt(&last.attempt.id).unwrap();
    assert_eq!(row.decided, []);
    assert_eq!(bench.task("a").title, "The whole arm");
}

#[test]
fn what_the_user_saves_during_a_merge_is_not_overwritten() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    put(&begun.folder, "code/new.h", "#define NEW\n");
    edit(
        &begun.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 2",
    );
    bench.hand_in(&begun);
    // The plan is made, and before it is carried out the user saves two of them.
    let mut row = bench
        .crew
        .planned(&mut bench.project, &begun.attempt.id, at(2))
        .unwrap();
    edit(
        bench.project.root(),
        "code/arm.ino",
        "speed = 10",
        "speed = 30",
    );
    edit(
        bench.project.root(),
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 5",
    );
    assert!(
        !bench
            .crew
            .finish_merge(&mut bench.project, row.clone(), at(2))
            .unwrap()
    );
    assert!(bench.read("code/arm.ino").contains("speed = 30"));
    assert_eq!(bench.read("code/new.h"), "#define NEW\n");
    let Outcome::NotYet(Prepared::Conflicts(conflicts)) = bench.merge(&begun.attempt.id) else {
        panic!()
    };
    assert_eq!(conflicts.len(), 2);
    assert_eq!(text(&conflicts[0].project), "int speed = 30;\n");
    row = bench.crew.attempt(&begun.attempt.id).unwrap();
    assert_eq!(row.attempt.state, AttemptState::Submitted);
    for clash in &conflicts {
        bench
            .crew
            .resolve(
                &mut bench.project,
                &clash.id,
                Answer::Project,
                &ChangedBy::User,
                at(3),
            )
            .unwrap();
    }
    assert_eq!(bench.merge(&begun.attempt.id), Outcome::Merged);
    assert!(bench.read("code/arm.ino").contains("speed = 30"));
}

#[test]
fn a_merge_that_was_cut_short_is_finished_at_the_next_start() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    edit(&begun.folder, "code/arm.ino", "speed = 10", "speed = 20");
    edit(
        &begun.folder,
        "parts/arm.json",
        "\"count\": 1",
        "\"count\": 2",
    );
    bench.hand_in(&begun);
    bench
        .crew
        .planned(&mut bench.project, &begun.attempt.id, at(2))
        .unwrap();
    assert_eq!(bench.read("code/arm.ino"), SKETCH);
    let mut bench = bench.restart();
    assert_eq!(
        bench.recovered.merged,
        std::slice::from_ref(&begun.attempt.id)
    );
    assert!(bench.read("code/arm.ino").contains("speed = 20"));
    assert!(bench.read("parts/arm.json").contains("\"count\": 2"));
    assert_eq!(bench.state("a"), TaskState::Accepted);
    assert!(!begun.folder.exists());
}

#[test]
fn new_conditions_count_only_when_the_user_agrees_to_them() {
    let mut bench = Bench::new();
    let fits_well = PassCondition {
        text: "It fits".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![fits_well.clone()]);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, "notes/a.txt", "a");
    bench.hand_in(&begun);
    let attempt = &begun.attempt.id;
    assert_eq!(bench.fits(attempt).conditions_before, None);
    // Somebody takes the check away, and by itself nothing would be open any more.
    bench.conditions("a", vec![]);
    let fits = bench.fits(attempt);
    assert_eq!(fits.conditions_before, Some(vec![fits_well]));
    assert!(fits.unmet.is_empty());
    let merged = bench
        .crew
        .merge(&mut bench.project, attempt, at(3))
        .unwrap();
    assert!(matches!(merged, Outcome::NotYet(_)), "{merged:?}");

    let mut agree = |seen: &str, by: &ChangedBy| {
        let Bench { crew, project, .. } = &mut bench;
        crew.agree_to_conditions(project, attempt, seen, by, at(4))
    };
    let agent = ChangedBy::Agent {
        agent_id: begun.attempt.agent_id.clone(),
    };
    assert!(matches!(
        agree(&fits.seen, &agent),
        Err(CrewError::NotForAgents(_))
    ));
    let e = agree("something else", &ChangedBy::User);
    assert!(matches!(e, Err(CrewError::OutOfDate)));
    agree(&fits.seen, &ChangedBy::User).unwrap();
    let merged = bench
        .crew
        .merge(&mut bench.project, attempt, at(5))
        .unwrap();
    assert!(matches!(merged, Outcome::Merged), "{merged:?}");
}

/// Between the last comparison with the history and the crew's own change to the same.
#[test]
fn what_another_program_changed_is_told_before_the_change_that_covers_it() {
    let mut bench = Bench::new();
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, "notes/a.txt", "a");
    let told = bench.history.events().len();
    let mut files = fs::read_dir(bench.root().join("tasks")).unwrap();
    let file = files
        .find_map(|file| {
            let path = file.unwrap().path();
            let text = fs::read_to_string(&path).unwrap();
            text.contains("\"Task a\"").then_some((path, text))
        })
        .unwrap();
    fs::write(&file.0, file.1.replace("\"Task a\"", "\"By another\"")).unwrap();
    bench.project.read(&[]).unwrap();
    bench.hand_in(&begun);
    let events = bench.history.events().split_off(told);
    let of_task = |e: &openform_contracts::event::Event| match e.known() {
        Some(Body::ProjectChanged(c))
            if c.changes
                .iter()
                .any(|c| c.target == RecordRef::Task(id("a"))) =>
        {
            Some(c.by.clone())
        }
        _ => None,
    };
    let by: Vec<_> = events.iter().filter_map(of_task).collect();
    assert_eq!(by, [ChangedBy::Outside, ChangedBy::Openform]);
}

/// Otherwise an agent would get easier ones by being cut short.
#[test]
fn work_that_goes_on_keeps_the_question_about_its_conditions() {
    let mut bench = Bench::new();
    let fits_well = PassCondition {
        text: "It fits".into(),
        checked_by: Checker::User,
    };
    bench.conditions("a", vec![fits_well.clone()]);
    let run = bench.start();
    let begun = bench.begin(&run, "a");
    put(&begun.folder, "notes/a.txt", "a");
    let Bench { crew, project, .. } = &mut bench;
    let attempt = &begun.attempt.id;
    crew.cut(project, attempt, Cut::Stopped, "You stopped it.", at(1))
        .unwrap();
    bench.conditions("a", vec![]);
    let Bench { crew, project, .. } = &mut bench;
    crew.choose(project, &id("a"), Choice::Continue, at(2))
        .unwrap();
    let again = bench.begin(&run, "a");
    bench.hand_in(&again);
    let fits = bench.fits(&again.attempt.id);
    assert_eq!(fits.conditions_before, Some(vec![fits_well]));
}

#[test]
fn a_file_that_takes_a_folder_s_place_clashes_with_all_in_it() {
    let mut bench = Bench::new();
    let run = bench.start();
    let (one, two) = (bench.begin(&run, "a"), bench.begin(&run, "b"));
    put(&one.folder, "place/first.txt", "first\n");
    put(&one.folder, "place/second.txt", "second\n");
    put(&two.folder, "place", "a file\n");
    bench.finish(&one);
    let conflicts = bench.clash(&two);
    // Each file that would go is asked about.
    assert_eq!(conflicts.len(), 2);
    for conflict in &conflicts {
        bench
            .crew
            .resolve(
                &mut bench.project,
                &conflict.id,
                Answer::Attempt,
                &ChangedBy::User,
                at(3),
            )
            .unwrap();
    }
    assert_eq!(bench.merge(&two.attempt.id), Outcome::Merged);
    assert_eq!(bench.read("place"), "a file\n");
}
