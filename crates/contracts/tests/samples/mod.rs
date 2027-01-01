//! One example of every shape. The tests check that Rust reads back what it
//! wrote, and that TypeScript agrees about what it looks like.

use std::collections::BTreeMap;

use openform_contracts::agent_list::*;
use openform_contracts::artifact::*;
use openform_contracts::assembly::*;
use openform_contracts::command::*;
use openform_contracts::connection::*;
use openform_contracts::event::*;
use openform_contracts::git::*;
use openform_contracts::kinds::*;
use openform_contracts::material::*;
use openform_contracts::project::*;
use openform_contracts::record::*;
use openform_contracts::run::*;
use openform_contracts::simulation::*;
use openform_contracts::skill::{
    FoundSkill, KeptSkill, SkillFile, SkillKeptNow, SkillLeftOut, SkillMoreNotes, SkillNote,
    SkillNoteKind, SkillReview, SkillText, Skills,
};
use openform_contracts::stream::*;
use openform_contracts::value::*;
use serde_json::json;

pub fn id<T: std::str::FromStr>(text: &str) -> T
where
    T::Err: std::fmt::Debug,
{
    text.parse().unwrap()
}

pub fn bodies() -> Vec<Body> {
    let problem = || Problem {
        kind: ProblemKind::UsageLimit,
        message: "The plan's limit is used up. Try again at 14:00.".into(),
    };
    let shapes = [
        DrawingShape::Outline,
        DrawingShape::Circle {
            at: [1.0, 2.0, 3.5],
        },
        DrawingShape::Measure {
            from: [0.0; 3],
            to: [0.0, 40.0, 0.0],
        },
        DrawingShape::Arrow {
            from: [0.0; 3],
            to: [1.0, 0.0, 0.0],
        },
        DrawingShape::Stroke {
            points: vec![[0.0; 3], [1.0, 1.0, 0.0]],
        },
    ];
    let mut all = vec![
        Body::ConnectionOpened(ConnectionOpened {
            provider: "codex".into(),
            program: "codex".into(),
            version: Some("0.1".into()),
            can_resume: true,
        }),
        Body::ConnectionClosed(ConnectionClosed {
            provider: "codex".into(),
            reason: CloseReason::ProgramEnded,
            problem: Some(problem()),
        }),
        Body::AccountChanged(AccountChanged {
            provider: "opencode".into(),
            status: AccountStatus::NotReported,
        }),
        Body::UsageReported(used()),
        Body::PlanUpdated(PlanUpdated {
            steps: vec![PlanStep {
                text: "Write the brief".into(),
                state: StepState::Now,
            }],
        }),
        Body::ModelsListed(ModelsListed {
            provider: "codex".into(),
            models: vec![OfferedModel {
                id: "gpt-6-luna".into(),
                name: "GPT-6 Luna".into(),
            }],
        }),
        Body::ConnectionChanged(ConnectionChanged {
            provider: "codex".into(),
        }),
        Body::SessionReady(SessionReady {
            given_earlier: false,
            provider: "codex".into(),
            resumed: false,
            model: None,
        }),
        Body::TurnStarted(TurnStarted {
            prompt: "Make the lid 2 mm taller".into(),
            asked_by: Asker::User,
        }),
        Body::ReplyText(ReplyText {
            block: "b1".into(),
            first_piece: 0,
            last_piece: 4,
            text: "Done — the lid is 2 mm taller.".into(),
        }),
        Body::ToolStarted(ToolStarted {
            call: "call_1".into(),
            tool: ToolKind::Edit,
            label: "Change lid height".into(),
            part_id: Some(id("lid")),
            agent: None,
        }),
        Body::ToolRenamed(ToolRenamed {
            call: "call_1".into(),
            label: "Edit parts/lid.json".into(),
        }),
        Body::ToolOutput(ToolOutput {
            call: "call_1".into(),
            first_piece: 0,
            last_piece: 0,
            text: "ok\n".into(),
        }),
        Body::ToolEnded(ToolEnded {
            call: "call_1".into(),
            outcome: ToolOutcome::Completed,
            summary: Some("Lid is 42 mm".into()),
            files: Some(vec![FileChange {
                path: "parts/lid.json".into(),
                diff: None,
                left_out_bytes: None,
            }]),
            interrupted: false,
            show: None,
        }),
        Body::ApprovalRequested(ApprovalRequested {
            approval_id: id("approval-1"),
            asked_by: ApprovalAsker::Agent,
            call: Some("call_1".into()),
            title: "Run npm install".into(),
            details: ApprovalDetails {
                command: Some("npm install".into()),
                folder: Some("/work".into()),
                hosts: Some(vec![]),
                raw: json!({ "cwd": "/work" }),
                ..Default::default()
            },
            choices: vec![Decision::AllowOnce, Decision::Refuse],
            for_run: None,
        }),
        Body::ApprovalRequested(ApprovalRequested {
            approval_id: id("approval-2"),
            asked_by: ApprovalAsker::Openform,
            call: None,
            title: "Download the printer slicer, 90 MB".into(),
            details: ApprovalDetails {
                hosts: Some(vec!["example.com".into()]),
                raw_left_out_bytes: Some(300_000),
                ..Default::default()
            },
            choices: vec![Decision::AllowOnce, Decision::AllowForRun, Decision::Refuse],
            for_run: Some(RunLimits {
                allows: Action::Install {
                    programs: vec![ExactProgram {
                        name: "slicer".into(),
                        version: "1.2.3".into(),
                        sha256: "ab".repeat(32),
                    }],
                },
                times: Some(1),
            }),
        }),
        Body::ProjectChanged(ProjectChanged {
            by: ChangedBy::Agent {
                agent_id: id("mara"),
            },
            changes: revisions(),
            during: vec![id("session-1")],
        }),
        Body::ChangesSetAside(ChangesSetAside {
            items: vec![SetAsideItem {
                id: id("aside-1"),
                target: RecordRef::Brief,
                why: NotTaken::Goals,
            }],
            not_kept: 1,
            during: vec![id("session-1")],
        }),
        Body::ApprovalClosed(ApprovalClosed {
            approval_id: id("approval-1"),
            asked_by: ApprovalAsker::Agent,
            outcome: ApprovalOutcome::Withdrawn,
            decision: None,
            interrupted: true,
            by_rule: false,
        }),
        Body::TurnAdded(TurnAdded {
            text: "And make it blue".into(),
        }),
        Body::ModelPicked(ModelPicked {
            model: "gpt-6-luna".into(),
            effort: Some("low".into()),
            size: WorkSize::Quick,
        }),
        Body::TurnEnded(TurnEnded {
            outcome: TurnOutcome::Failed,
            problem: Some(problem()),
            interrupted: false,
        }),
        Body::RunStarted(RunStarted {
            name: "Build the desk arm".into(),
            started_by: Asker::User,
        }),
        Body::RunEnded(RunEnded {
            outcome: TurnOutcome::Failed,
            problem: Some(Problem {
                kind: ProblemKind::Other,
                message: "openform was closed during this run.".into(),
            }),
            interrupted: true,
        }),
        Body::AgentJoined(AgentJoined {
            name: "Mara".into(),
            discipline: Discipline::Mechanical,
            tier: Tier::Discipline,
            reports_to: Some(id("lead")),
            provider: "codex".into(),
            model: None,
        }),
        Body::AttemptStarted(AttemptStarted {
            title: "Clear the lid".into(),
            from: Asker::Agent {
                agent_id: id("lead"),
            },
            helps: None,
            continues: Some(id("try-0")),
        }),
        Body::AttemptEnded(AttemptEnded {
            state: AttemptState::Interrupted,
            reason: Some("The program ended".into()),
            cost: Cost::Unknown {
                reason: "The provider does not say".into(),
            },
            tokens: Tokens {
                input: Some(1200),
                output: None,
            },
        }),
        Body::MergeFinished(MergeFinished {
            files: vec![],
            changes: revisions(),
        }),
        Body::MergeConflicted(conflicts().remove(0)),
        Body::MergeResolved(MergeResolved {
            conflict_id: id("k1"),
            resolution: Resolution {
                kept: Kept::Neither,
                by: ChangedBy::User,
            },
        }),
        Body::TaskChanged(TaskChanged {
            state: TaskState::Blocked,
            reason: Some("Waiting for the servo's size".into()),
            waits_for: vec![],
        }),
        Body::MessagePublic(MessagePublic {
            text: "The lid clears now".into(),
            to: Some(Asker::User),
        }),
        Body::HandoffSent(HandoffSent {
            to: id("firmware"),
            artifact: ArtifactRef {
                artifact_id: id("sketch"),
                version: 2,
            },
            summary: "Lid moved up 2 mm".into(),
        }),
        Body::CursorPointed(CursorPointed { part_id: id("lid") }),
        Body::CursorLeft(CursorLeft {}),
        Body::DrawingRemoved(DrawingRemoved {
            drawing_ids: vec![id("d1")],
        }),
        Body::ArtifactPublished(ArtifactPublished {
            artifact: ArtifactRef {
                artifact_id: id("sketch"),
                version: 2,
            },
        }),
        Body::TestRecorded(TestRecorded {
            name: "Lid clearance".into(),
            passed: true,
            evidence: "2.0 mm at 135°".into(),
            tested: sources(),
            command: Some("npm test".into()),
            version: Some("9f2c".into()),
        }),
        Body::ProblemReported(ProblemReported {
            problem: problem(),
            retrying: true,
        }),
        Body::ProviderIgnored(ProviderIgnored {
            provider: "codex".into(),
            name: "item/started".into(),
            reason: IgnoredReason::OtherSession,
        }),
        Body::ProviderUnknown(ProviderUnknown {
            provider: "codex".into(),
            name: "thread/moved".into(),
            details: json!({ "to": [1, null] }),
        }),
    ];
    for (n, shape) in shapes.into_iter().enumerate() {
        all.push(Body::DrawingAdded(DrawingAdded {
            drawing_id: id(&format!("d{n}")),
            drawing: Drawing {
                part_id: id("lid"),
                shape,
                text: (n == 0).then(|| "Hits here".into()),
                tone: Tone::Problem,
            },
        }));
    }
    all
}

pub fn revisions() -> Vec<RecordChange> {
    vec![
        RecordChange {
            target: RecordRef::Part(id("lid")),
            revision: Some(Revision("5f1c".into())),
        },
        RecordChange {
            target: RecordRef::Brief,
            revision: None,
        },
    ]
}

/// The ids that a body needs, and no others.
pub fn context(body: &Body) -> Context {
    let mut c = Context::default();
    if matches!(body, Body::ApprovalRequested(a) if a.for_run.is_some()) {
        c.run_id = Some(id("run-1"));
    }
    for field in body.needs() {
        match field {
            Field::ProjectId => c.project_id = Some(id("desk-arm")),
            Field::RunId => c.run_id = Some(id("run-1")),
            Field::TaskId => c.task_id = Some(id("t1")),
            Field::AttemptId => c.attempt_id = Some(id("try-1")),
            Field::AgentId => c.agent_id = Some(id("mara")),
            Field::SessionId => c.session_id = Some(id("s1")),
            Field::TurnId => c.turn_id = Some(id("turn-1")),
        }
    }
    c
}

pub fn event(sequence: u64, body: Body) -> Event {
    let context = context(&body);
    Event {
        event_id: id(&format!("e{sequence}")),
        ..Draft::new(
            Source::Test,
            "2026-12-27T04:00:00.25Z".parse().unwrap(),
            context,
            body,
        )
        .commit(sequence)
    }
}

pub fn events() -> Vec<Event> {
    bodies()
        .into_iter()
        .zip(1..)
        .map(|(body, n)| event(n, body))
        .collect()
}

pub fn batch() -> Batch {
    let events: Vec<Event> = bodies()
        .into_iter()
        .filter(|b| b.needs().contains(&Field::ProjectId))
        .zip(1..)
        .map(|(b, n)| event(n, b))
        .collect();
    Batch {
        stream: StreamId::Project {
            project_id: id("desk-arm"),
        },
        head: events.len() as u64,
        events,
        previews: vec![Preview {
            session_id: id("s1"),
            turn_id: id("turn-1"),
            agent_id: None,
            of: PreviewOf::Thinking,
            block: "b2".into(),
            piece: 0,
            text: "Checking the".into(),
        }],
    }
}

pub fn evidence(supplied_by: Supplier, obtained: Obtained, date: &str) -> Evidence {
    Evidence {
        supplied_by,
        source_id: None,
        as_printed: None,
        obtained,
        source: Some("Example datasheet".into()),
        date: date.parse().unwrap(),
        licence: None,
        conditions: Some("23 °C".into()),
        confirmed_by_user: None,
    }
}

pub fn known(number: f64, unit: Unit) -> Quantity {
    Quantity::Known {
        number,
        unit,
        range: None,
        evidence: evidence(Supplier::Manufacturer, Obtained::Datasheet, "2026-01-02"),
    }
}

fn pin(name: &str, role: PinRole, can: Vec<PinAbility>, volts: f64) -> Pin {
    Pin {
        id: id(name),
        label: name.to_uppercase(),
        role,
        can,
        volts: known(volts, Unit::Volt),
        max_amps: Quantity::unknown("The datasheet does not give it"),
        place: Location::Unknown {
            reason: "Not measured yet".into(),
        },
    }
}

fn actuator() -> Actuator {
    Actuator {
        moves: ActuatorMotion::Turns,
        control: Control::Pulse {
            shortest: known(0.000_544, Unit::Second),
            position_at_shortest: known(0.0, Unit::Degree),
            longest: known(0.0024, Unit::Second),
            position_at_longest: known(180.0, Unit::Degree),
            shortest_accepted: known(0.0004, Unit::Second),
            longest_accepted: known(0.0026, Unit::Second),
            longest_gap: Quantity::unknown("The maker gives no figure"),
            dead_band: known(0.000_005, Unit::Second),
        },
        ratings: vec![Rating {
            volts: known(5.0, Unit::Volt),
            stall_strength: Quantity::unknown("The maker gives no figure"),
            free_speed: known(600.0, Unit::DegreePerSecond),
            free_amps: known(0.1, Unit::Ampere),
            stall_amps: known(0.7, Unit::Ampere),
            idle_amps: known(0.01, Unit::Ampere),
        }],
        inertia: Quantity::unknown("The maker gives no figure"),
    }
}

fn simulation() -> Simulation {
    let inputs = [
        Input::Press {
            instance_id: id("wrist"),
            key: None,
        },
        Input::LetGo {
            instance_id: id("wrist"),
            key: None,
        },
        Input::Dial {
            instance_id: id("wrist"),
            share: 0.5,
            axis: None,
        },
        Input::MoveJoint {
            joint: JointAt {
                joint_id: id("j2"),
                position: 4.0,
            },
        },
        Input::Serial {
            instance_id: id("shoulder"),
            text: "go".into(),
        },
    ];
    Simulation {
        id: id("lift"),
        name: "Lift".into(),
        boards: vec![LoadedBoard {
            instance_id: id("shoulder"),
            firmware: ArtifactRef {
                artifact_id: id("build"),
                version: 1,
            },
        }],
        start: vec![JointAt {
            joint_id: id("j1"),
            position: 10.0,
        }],
        up: Some([0.0, 0.0, -1.0]),
        contact: Contact::IsReported,
        inputs: inputs
            .into_iter()
            .zip(1..)
            .map(|(input, n)| TimedInput {
                at_seconds: f64::from(n) / 2.0,
                input,
            })
            .collect(),
        seconds: 5.0,
        checks: vec![Check {
            requirement_id: id("r1"),
            at_seconds: 1.0,
            instance_id: Some(id("shoulder")),
            field: Some("lit".into()),
            equals: Some(Seen::Words("yes".into())),
            min: None,
            max: None,
            contains: None,
        }],
    }
}

fn money() -> Money {
    Money {
        millionths: 1_500_000,
        currency: "USD".into(),
    }
}

fn file(path: &str) -> StoredFile {
    StoredFile {
        path: id(path),
        bytes: 12,
        sha256: "5f1c".repeat(16),
    }
}

fn sources() -> Vec<SourceAt> {
    [
        SourceRef::Record {
            target: RecordRef::Wire(id("w1")),
            fields: vec![RecordField::From, RecordField::To],
        },
        SourceRef::Artifact {
            artifact_id: id("shape"),
        },
        SourceRef::File {
            path: id("firmware/arm.ino"),
        },
    ]
    .into_iter()
    .map(|source| SourceAt {
        source,
        revision: Revision("5f1c".into()),
    })
    .collect()
}

fn version(version: u32, restored_from: Option<u32>) -> ArtifactVersion {
    ArtifactVersion {
        version,
        made_at: "2026-12-27T04:00:00Z".parse().unwrap(),
        made_by: ChangedBy::User,
        tool: restored_from.is_none().then(|| Tool {
            name: "arduino-cli".into(),
            version: "1.5.1".into(),
        }),
        sources: sources(),
        files: vec![file("firmware/arm.ino")],
        restored_from,
        follows: (version > 1).then(|| Revision("5f".repeat(32))),
    }
}

fn path(text: &str) -> openform_contracts::path::ProjectPath {
    text.parse().unwrap()
}

fn changed(name: &str) -> FileChange {
    FileChange {
        path: name.into(),
        diff: Some("+one line\n".into()),
        left_out_bytes: None,
    }
}

fn looks_right() -> PassCondition {
    PassCondition {
        text: "It looks right".into(),
        checked_by: Checker::User,
    }
}

fn proposed() -> Task {
    Task {
        id: id("t9"),
        title: "Print the lid".into(),
        detail: "2 mm thick.".into(),
        state: TaskState::Queued,
        waits_for: vec![id("t1")],
        requirements: vec![id("r1")],
        discipline: Some(Discipline::Mechanical),
        done_when: vec![looks_right()],
        budget: None,
    }
}

/// One of each.
fn decisions() -> Vec<WorkDecision> {
    let answers = [
        ConflictAnswer::Project,
        ConflictAnswer::Attempt,
        ConflictAnswer::Both,
        ConflictAnswer::Text("both lines".into()),
        ConflictAnswer::Record(Box::new(current().record)),
    ];
    let settle = answers.into_iter().map(|answer| WorkDecision::Settle {
        conflict_id: id("k1"),
        answer,
    });
    settle
        .chain([
            WorkDecision::NewConditions {
                seen: "5f8d".into(),
            },
            WorkDecision::Confirm {
                condition: looks_right(),
                seen: "5f8d".into(),
                note: "I tried it.".into(),
            },
            WorkDecision::Agree {
                path: path(".vscode/settings.json"),
                seen: "5f8d".into(),
            },
            WorkDecision::LeftOut {
                path: ".env".into(),
                take: false,
            },
            WorkDecision::Accept {
                seen: "5f8d".into(),
            },
            WorkDecision::TakeTasks {
                seen: "5f8d".into(),
                tasks: vec![proposed()],
            },
            WorkDecision::CheckAgain,
            WorkDecision::SendBack {
                why: "The lid is missing.".into(),
                again: true,
            },
            WorkDecision::PutBack,
        ])
        .collect()
}

pub fn conflicts() -> Vec<MergeConflict> {
    let record = || Side::Record {
        now: Box::new(current()),
    };
    let text = |text: &str| Side::Text { text: text.into() };
    let conflict = |n, at, base, project, attempt| MergeConflict {
        id: id(&format!("k{n}")),
        attempt_id: id("try-1"),
        at,
        base,
        project,
        attempt,
        resolved: None,
    };
    vec![
        conflict(
            1,
            ConflictAt::Record {
                target: RecordRef::Requirement(id("r1")),
                field: None,
            },
            record(),
            record(),
            Side::Gone,
        ),
        conflict(
            2,
            ConflictAt::Text {
                path: id("firmware/arm.ino"),
                first_line: 3,
                last_line: 4,
            },
            text("a"),
            text("b"),
            text("c"),
        ),
        conflict(
            3,
            ConflictAt::File {
                path: id("photo.png"),
            },
            Side::Gone,
            Side::File {
                file: file("photo.png"),
            },
            Side::File {
                file: file("photo.png"),
            },
        ),
    ]
}

pub fn attempts() -> Vec<Attempt> {
    let at = |text: &str| text.parse::<jiff::Timestamp>().unwrap();
    let attempt = |name: &str, state, prompt_sent| Attempt {
        id: id(name),
        run_id: id("run-1"),
        task_id: id("t1"),
        agent_id: id("mara"),
        helps: None,
        continues: None,
        state,
        prompt_sent,
        started_at: at("2026-12-27T04:00:00Z"),
        ended_at: None,
    };
    vec![
        Attempt {
            ended_at: Some(at("2026-12-27T04:10:00Z")),
            ..attempt("try-0", AttemptState::Interrupted, true)
        },
        Attempt {
            continues: Some(id("try-0")),
            ..attempt("try-1", AttemptState::Running, false)
        },
        Attempt {
            helps: Some(id("try-1")),
            ..attempt("try-2", AttemptState::Submitted, true)
        },
    ]
}

pub fn leases() -> Vec<Lease> {
    vec![Lease {
        task_id: id("t1"),
        attempt_id: id("try-1"),
        number: 2,
        until: "2026-12-27T04:12:00Z".parse().unwrap(),
    }]
}

pub fn reservations() -> Vec<Reservation> {
    [
        ReservationState::Held,
        ReservationState::Released,
        ReservationState::Settled {
            cost: Cost::Included,
        },
        ReservationState::Settled {
            cost: Cost::Known { money: money() },
        },
    ]
    .into_iter()
    .zip(1..)
    .map(|(state, n)| Reservation {
        id: id(&format!("hold-{n}")),
        project_id: id("desk-arm"),
        run_id: id("run-1"),
        attempt_id: id("try-1"),
        held: money(),
        state,
        made_at: "2026-12-27T04:00:00Z".parse().unwrap(),
    })
    .collect()
}

pub fn project() -> Project {
    let e = || evidence(Supplier::User, Obtained::Measured, "2026-12-27");
    Project {
        manifest: Manifest {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: id("desk-arm"),
            name: "Desk arm".into(),
            created_at: "2026-12-27T04:00:00Z".parse().unwrap(),
            up: [0.0, 1.0, 0.0],
            software: false,
            theirs: false,
        },
        brief: "# Desk arm\n\nHolds a lamp – and *moves*.\n".into(),
        dossier: Some(Dossier {
            tagline: "A small desk lamp arm".into(),
            summary: "Moves a light lamp over the desk.".into(),
            concepts: vec![Concept {
                name: "Minimal".into(),
                idea: "One joint and a straight arm.".into(),
                sketch: String::new(),
            }],
            areas: vec![Area {
                name: "Base".into(),
                what: "Stands on the desk.".into(),
                parts: vec!["Base".into()],
                open: String::new(),
            }],
            constraints: vec!["Under 30 €".into()],
            assumptions: vec![],
            questions: vec!["How far must it turn?".into()],
            links: vec![DossierLink {
                of: "Lifts 200 g".into(),
                parts: vec!["Arm".into()],
                also: vec![DossierPlace::Buy],
            }],
            by: "the user".into(),
        }),
        parts: vec![
            Part {
                id: id("lid"),
                name: "Lid".into(),
                count: 1,
                mass: MassProperties::Calculated {
                    material_id: id("al-6061"),
                    process: Process::Solid,
                    geometry: Geometry {
                        volume: known(1000.0, Unit::CubicMillimetre),
                        centre: Location::Unknown {
                            reason: "Not measured yet".into(),
                        },
                        volume_inertia: VolumeInertia::Known {
                            moments: [2.0e4, 2.0e4, 3.0e4],
                            products: [0.0; 3],
                            evidence: Evidence {
                                source: Some("openform's CAD engine".into()),
                                ..evidence(Supplier::Openform, Obtained::Calculated, "2026-12-27")
                            },
                        },
                    },
                    masses: vec![MassOnRecord {
                        made_for: Revision("5f1c".into()),
                        mass: Quantity::Known {
                            number: 0.0027,
                            unit: Unit::Kilogram,
                            range: None,
                            evidence: Evidence {
                                source_id: Some(id("slicer")),
                                as_printed: Some("2.70 g".into()),
                                ..evidence(Supplier::Openform, Obtained::Sliced, "2026-12-27")
                            },
                        },
                    }],
                },
                pins: vec![],
                joined_pins: vec![],
                shared_limits: vec![],
                settings: BTreeMap::new(),
                surface: None,
                actuator: None,
                twin_model: None,
                behaviour: None,
            },
            Part {
                id: id("servo"),
                name: "Servo".into(),
                count: 3,
                mass: MassProperties::Supplied {
                    mass: known(0.009, Unit::Kilogram),
                    centre_of_gravity: Location::Known {
                        at_mm: [0.0, 1.5, 0.0],
                        evidence: e(),
                    },
                    inertia: Inertia::Known {
                        moments: [1.0, 2.0, 3.0],
                        products: [0.0; 3],
                        about_mm: [0.0, 1.5, 0.0],
                        axes: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
                        evidence: e(),
                    },
                },
                pins: vec![
                    pin("gnd", PinRole::Ground, vec![], 0.0),
                    pin("signal", PinRole::Input, vec![], 5.0),
                    pin("spare", PinRole::InputOrOutput, vec![PinAbility::Pwm], 5.0),
                ],
                joined_pins: vec![vec![id("gnd"), id("spare")]],
                shared_limits: vec![SharedLimit {
                    name: "Both".into(),
                    pins: vec![id("signal"), id("spare")],
                    max_amps: known(0.2, Unit::Ampere),
                }],
                settings: BTreeMap::from([
                    (
                        "resistance".into(),
                        Setting::Measured {
                            value: Quantity::unknown("Not measured yet"),
                        },
                    ),
                    ("address".into(), Setting::Whole { value: 0x3C }),
                    (
                        "common".into(),
                        Setting::Word {
                            value: "anode".into(),
                        },
                    ),
                    ("inverted".into(), Setting::Yes { value: false }),
                ]),
                surface: Some(id("own-6061")),
                actuator: Some(actuator()),
                twin_model: Some("servo".into()),
                behaviour: None,
            },
        ],
        materials: vec![
            Material {
                id: id("al-6061"),
                name: "Aluminium 6061".into(),
                family: MaterialFamily::Metal,
                based_on: None,
                maker: None,
                properties: BTreeMap::from([
                    (
                        Property::Density,
                        vec![Reading {
                            value: Quantity::Known {
                                number: 2.7e-6,
                                unit: Unit::KilogramPerCubicMillimetre,
                                range: Some(Range {
                                    low: 2.68e-6,
                                    high: 2.72e-6,
                                }),
                                evidence: evidence(
                                    Supplier::PublishedReference,
                                    Obtained::Reference,
                                    "2026-01-02",
                                ),
                            },
                            direction: None,
                            moisture: Some(0.12),
                        }],
                    ),
                    (
                        Property::Friction,
                        vec![Reading {
                            value: Quantity::unknown("The source does not give it"),
                            direction: Some(Direction::AlongLayers),
                            moisture: None,
                        }],
                    ),
                ]),
            },
            Material {
                id: id("own-6061"),
                name: "My aluminium".into(),
                family: MaterialFamily::Metal,
                based_on: Some(id("al-6061")),
                maker: None,
                properties: BTreeMap::new(),
            },
        ],
        requirements: vec![Requirement {
            sources: vec![],
            id: id("r1"),
            text: "Lifts 200 g".into(),
            priority: Priority::Must,
        }],
        tasks: vec![Task {
            id: id("t1"),
            title: "Clear the lid".into(),
            detail: String::new(),
            state: TaskState::Queued,
            waits_for: vec![],
            requirements: vec![id("r1")],
            discipline: Some(Discipline::Mechanical),
            done_when: vec![
                PassCondition {
                    text: "The lid clears the arm by 1 mm".into(),
                    checked_by: Checker::Command {
                        program: "pnpm".into(),
                        arguments: vec!["test".into()],
                    },
                },
                PassCondition {
                    text: "Someone else has looked".into(),
                    checked_by: Checker::Reviewer,
                },
                PassCondition {
                    text: "It looks right".into(),
                    checked_by: Checker::User,
                },
            ],
            budget: Some(Budget {
                money: Some(money()),
                minutes: Some(30),
                ..Budget::default()
            }),
        }],
        instances: vec![
            Instance {
                id: id("lid-1"),
                part_id: id("lid"),
                name: "Lid".into(),
                place: Place::Unknown {
                    reason: "Not placed yet".into(),
                },
                held: false,
                strung: None,
            },
            Instance {
                id: id("shoulder"),
                part_id: id("servo"),
                name: "Shoulder".into(),
                place: Place::Known {
                    at_mm: [0.0, 40.0, 0.0],
                    turn: [0.0, 0.0, 0.0, 1.0],
                },
                held: true,
                strung: None,
            },
            Instance {
                id: id("wrist"),
                part_id: id("servo"),
                name: "Wrist".into(),
                place: Place::Known {
                    at_mm: [80.0, 40.0, 0.0],
                    turn: [0.0, 0.0, 0.0, 1.0],
                },
                held: false,
                strung: None,
            },
        ],
        joints: vec![
            Joint {
                id: id("j1"),
                name: "Shoulder joint".into(),
                parent: id("shoulder"),
                child: id("wrist"),
                moves: Motion::Turns {
                    about_mm: [0.0, 40.0, 0.0],
                    axis: [0.0, 0.0, 1.0],
                    lowest: known(0.0, Unit::Degree),
                    highest: known(150.0, Unit::Degree),
                    friction: Quantity::unknown("Not measured yet"),
                    to_start: known(3.0, Unit::NewtonMillimetre),
                },
                follows: None,
                driven_by: Some(Drive {
                    motor: id("shoulder"),
                    ratio: -0.5,
                    offset: 90.0,
                    efficiency: known(0.9, Unit::Ratio),
                }),
            },
            Joint {
                id: id("j2"),
                name: "Lid slide".into(),
                parent: id("wrist"),
                child: id("lid-1"),
                moves: Motion::Slides {
                    axis: [1.0, 0.0, 0.0],
                    lowest: known(0.0, Unit::Millimetre),
                    highest: Quantity::unknown("Not decided yet"),
                    friction: known(0.2, Unit::Newton),
                    to_start: known(0.3, Unit::Newton),
                },
                driven_by: None,
                follows: None,
            },
        ],
        wires: vec![Wire {
            id: id("w1"),
            from: PinAt {
                instance_id: id("shoulder"),
                pin_id: id("gnd"),
            },
            to: PinAt {
                instance_id: id("wrist"),
                pin_id: id("gnd"),
            },
            colour: Some("black".into()),
            via: None,
            via_on: None,
        }],
        friction: vec![FrictionPair {
            id: id("f1"),
            materials: [id("own-6061"), id("al-6061")],
            at_rest: vec![known(1.05, Unit::Ratio)],
            sliding: vec![],
        }],
        simulations: vec![simulation()],
        artifacts: vec![
            Artifact {
                id: id("sketch"),
                name: "Arm sketch".into(),
                kind: ArtifactKind::Sketch,
                about: Some(RecordRef::Part(id("servo"))),
                latest: version(2, Some(1)),
            },
            Artifact {
                id: id("build"),
                name: "Arm firmware".into(),
                kind: ArtifactKind::Firmware,
                about: None,
                latest: ArtifactVersion {
                    files: vec![file("firmware/arm.hex")],
                    ..version(1, None)
                },
            },
        ],
    }
}

pub fn records() -> Vec<ProjectRecord> {
    let p = project();
    vec![
        ProjectRecord::Name(p.manifest.name),
        ProjectRecord::Brief(p.brief),
        ProjectRecord::Dossier(p.dossier.clone().expect("the sample has one")),
        ProjectRecord::Part(p.parts[0].clone()),
        ProjectRecord::Material(p.materials[0].clone()),
        ProjectRecord::Requirement(p.requirements[0].clone()),
        ProjectRecord::Task(p.tasks[0].clone()),
        ProjectRecord::Instance(p.instances[0].clone()),
        ProjectRecord::Joint(p.joints[0].clone()),
        ProjectRecord::Wire(p.wires[0].clone()),
        ProjectRecord::Friction(p.friction[0].clone()),
        ProjectRecord::Up(p.manifest.up),
        ProjectRecord::Software(p.manifest.software),
        ProjectRecord::Simulation(p.simulations[0].clone()),
        ProjectRecord::Artifact(p.artifacts[0].clone()),
    ]
}

fn used() -> UsageReported {
    UsageReported {
        provider: "codex".into(),
        plan: Some("plus".into()),
        windows: vec![PlanWindow {
            name: "5 hours".into(),
            used_percent: Some(42),
            resets: Some(jiff::Timestamp::UNIX_EPOCH),
        }],
    }
}

fn checked() -> ConnectionSetup {
    ConnectionSetup {
        provider: "codex".into(),
        title: "Codex".into(),
        state: ConnectionState::Ready,
        connected: true,
        says: None,
        busy: None,
        check: Some(ConnectionCheck {
            at: jiff::Timestamp::UNIX_EPOCH,
            version: Some("0.180.0".into()),
            tested: true,
            account: AccountStatus::SignedIn,
            reply: Some("ready".into()),
        }),
        key_since: Some(jiff::Timestamp::UNIX_EPOCH),
        gets: vec!["codex".into()],
        usage: Some(used()),
        models: vec![ListedModel {
            id: "gpt-6-luna".into(),
            name: "GPT-6 Luna".into(),
            on: true,
        }],
        choice: ConnectionChoice {
            on: true,
            pays: Some(Pays::Plan),
            accepts_plan_risk: false,
            crew_on_plan: false,
        },
        facts: ConnectionFacts {
            needs: "An account".into(),
            costs: "Counts towards your plan".into(),
            data: "The provider gets your prompts".into(),
            links: vec!["https://example.com/terms".into()],
            at_start: "It can change the project's parts and goals.".into(),
            terms_read: Some("2026-12-27".into()),
            asks_who_pays: true,
            plan_warning: Some("It is not certain that this is allowed".into()),
            takes_key: false,
            keeps_key: false,
            crew_warning: Some("The risk is yours".into()),
            can_sign_in: true,
            sign_in: "The browser opens".into(),
            can_sign_out: false,
            sign_out: "Sign out in the program itself".into(),
        },
    }
}

/// With nothing in it that can be absent.
fn unknown() -> ConnectionSetup {
    let checked = checked();
    ConnectionSetup {
        state: ConnectionState::Off,
        says: Some("You turned it off".into()),
        busy: Some(ConnectionWork::SigningIn),
        check: None,
        key_since: None,
        choice: ConnectionChoice {
            on: false,
            pays: None,
            accepts_plan_risk: false,
            crew_on_plan: false,
        },
        facts: ConnectionFacts {
            terms_read: None,
            plan_warning: None,
            crew_warning: None,
            ..checked.facts
        },
        ..checked
    }
}

fn current() -> CurrentRecord {
    CurrentRecord {
        record: ProjectRecord::Requirement(project().requirements[0].clone()),
        revision: Revision("5f1c".into()),
    }
}

pub fn requests() -> Vec<Request> {
    let (project_id, session_id) = (|| id("desk-arm"), || id("s1"));
    [
        Command::About,
        Command::CreateProject {
            folder: "/work/Größe".into(),
            name: "Desk arm".into(),
        },
        Command::CreateExample {
            parent: "/work".into(),
            example: Some("waving-cat".into()),
        },
        Command::OpenProject {
            folder: "/work".into(),
        },
        Command::ChangeProject {
            project_id: project_id(),
            edits: records()
                .into_iter()
                .map(|record| Edit::Write {
                    record: Box::new(record),
                    based_on: None,
                })
                .chain([Edit::Remove {
                    target: RecordRef::Task(id("t1")),
                    based_on: Revision("5f1c".into()),
                }])
                .collect(),
        },
        Command::ReadRecords {
            project_id: project_id(),
            targets: records().iter().map(ProjectRecord::reference).collect(),
        },
        Command::MakeIndependent {
            project_id: project_id(),
        },
        Command::CloseProject {
            project_id: project_id(),
        },
        Command::ReadEvents {
            stream: StreamId::App,
            after: 0,
        },
        Command::ReadSkills { project_id: None },
        Command::LookAtSkill {
            folder: "/home/me/skills/solder".into(),
        },
        Command::ReadSkill {
            name: "solder".into(),
        },
        Command::KeepSkill {
            folder: "/home/me/skills/solder".into(),
            sha256: "0".repeat(64),
            project_id: Some(project_id()),
        },
        Command::ChooseSkill {
            project_id: project_id(),
            name: "solder".into(),
            on: false,
        },
        Command::RemoveSkill {
            name: "solder".into(),
            project_id: None,
        },
        Command::ReadConnections,
        Command::ReadAsking,
        Command::SetAsking { every_change: true },
        Command::CheckConnection {
            provider: "codex".into(),
            ask_ai: true,
        },
        Command::SignIn {
            provider: "codex".into(),
        },
        Command::SignOut {
            provider: "grok".into(),
        },
        Command::KeepKey {
            provider: "claude".into(),
            key: TypedKey("not-a-key".into()),
        },
        Command::ForgetKey {
            provider: "claude".into(),
        },
        Command::ChooseConnection {
            provider: "codex".into(),
            choice: ConnectionChoice {
                on: true,
                pays: Some(Pays::Plan),
                accepts_plan_risk: false,
                crew_on_plan: false,
            },
        },
        Command::ReadAgentList { refresh: true },
        Command::DescribeAgent {
            agent: AgentFrom::List {
                id: "sample".into(),
                way: AgentWay::Npx,
            },
        },
        Command::AddAgent {
            agent: AgentFrom::Program {
                name: "My agent".into(),
                path: "/opt/my-agent".into(),
                args: vec!["acp".into()],
            },
            fingerprint: "ab".repeat(32),
            keys: vec!["SAMPLE_KEY".into()],
        },
        Command::RemoveAgent {
            provider: "other/my-agent".into(),
        },
        Command::StartSession {
            continues: None,
            project_id: project_id(),
            provider: "codex".into(),
            model: None,
            run_id: Some(id("run-1")),
            agent_id: None,
        },
        Command::ResumeSession {
            project_id: project_id(),
            session_id: session_id(),
        },
        Command::Prompt {
            project_id: project_id(),
            session_id: session_id(),
            text: "Go".into(),
        },
        Command::Attach {
            project_id: project_id(),
            name: "board.png".into(),
            data: "aGk=".into(),
        },
        Command::AddToTurn {
            project_id: project_id(),
            session_id: session_id(),
            text: "Go".into(),
        },
        Command::Answer {
            approval_id: id("approval-1"),
            decision: Decision::AllowForRun,
        },
        Command::Stop {
            project_id: project_id(),
            session_id: session_id(),
        },
        Command::StartRun {
            project_id: project_id(),
            run: Box::new(NewRun {
                name: "Build the desk arm".into(),
                models: vec![
                    ModelsFor {
                        auto: false,
                        discipline: None,
                        models: vec![
                            WorkModel {
                                provider: "codex".into(),
                                model: None,
                                paid: Paid::Plan,
                                most_per_prompt: None,
                            },
                            WorkModel {
                                provider: "opencode".into(),
                                model: Some("some/model".into()),
                                paid: Paid::Key,
                                most_per_prompt: Some(dollars(500_000)),
                            },
                        ],
                    },
                    ModelsFor {
                        auto: false,
                        discipline: Some(Discipline::Tester),
                        models: vec![],
                    },
                ],
                budget: Budget {
                    money: Some(dollars(5_000_000)),
                    ..Budget::default()
                },
                without_cap: false,
                at_once: Some(2),
                allowed: vec![],
                only: vec![id("t1")],
            }),
        },
        Command::PauseRun {
            project_id: project_id(),
            run_id: id("run-1"),
        },
        Command::ResumeRun {
            project_id: project_id(),
            run_id: id("run-1"),
        },
        Command::StopRun {
            project_id: project_id(),
            run_id: id("run-1"),
        },
        Command::ReadRun {
            project_id: project_id(),
        },
        Command::ReadGit {
            project_id: project_id(),
        },
        Command::KeepInGit {
            project_id: project_id(),
            on: true,
            name: Some("Arm works".into()),
        },
        Command::SaveState {
            project_id: project_id(),
            message: "The first one that holds a cup".into(),
            branch: Some("main".into()),
        },
        Command::ReadWork {
            project_id: project_id(),
            attempt_id: id("try-2"),
        },
        Command::DecideTask {
            project_id: project_id(),
            task_id: id("t1"),
            choice: TaskChoice::Restart,
        },
    ]
    .into_iter()
    .chain(decisions().into_iter().map(|decision| Command::DecideWork {
        project_id: project_id(),
        attempt_id: id("try-2"),
        decision,
    }))
    .zip(1..)
    .map(|(command, n)| Request {
        command_id: id(&format!("c{n}")),
        command,
    })
    .collect()
}

pub fn replies() -> Vec<Reply> {
    let opened = |access, notices| {
        Answer::Project(Box::new(OpenedProject {
            project: project(),
            revisions: revisions(),
            folder: "/work".into(),
            access,
            notices,
        }))
    };
    let read_only = |why| Access::ReadOnly { why };
    let answers = [
        Answer::Done,
        Answer::About(About {
            version: "0.1.0".into(),
            project_schema: PROJECT_SCHEMA_VERSION,
            event_schema: 1,
        }),
        opened(
            Access::ReadWrite,
            vec![
                Notice::SaveFinished,
                Notice::Upgraded {
                    from: 1,
                    to: 2,
                    backup: ".openform/backups/v1".into(),
                },
                Notice::Copied {
                    other: "/old".into(),
                },
                Notice::Moved {
                    from: "/old".into(),
                },
                Notice::KeptAside {
                    file: "brief.md".into(),
                    kept_at: ".openform/kept/1/brief.md".into(),
                },
                Notice::CopyLate {
                    file: "out/parts.csv".into(),
                    why: "Another program is using it.".into(),
                },
                Notice::CopyCheckFailed {
                    why: "The list of projects could not be read.".into(),
                },
                Notice::HistoryRepaired {
                    kept_at: "/data/history/projects/x/events-1.db".into(),
                    saved: 1200,
                    lost: 3,
                },
                Notice::WorkInterrupted,
                Notice::SetAside { count: 2, not_kept: 1 },
                Notice::NotInGit {
                    why: "A merge has begun in this Git repository and is not finished.".into(),
                    next_step: "Finish it with the program that you use for Git, then try again.".into(),
                },
                Notice::HistoryFailed {
                    why: "The disk is full, so the history could not be saved. Free some space on the disk, then try again.".into(),
                },
            ],
        ),
        opened(
            read_only(ReadOnlyReason::OpenElsewhere),
            vec![Notice::LeftOut {
                file: "parts/x.json".into(),
                why: "Not understood".into(),
            }],
        ),
        opened(
            read_only(ReadOnlyReason::NewerVersion {
                found: 9,
                known: PROJECT_SCHEMA_VERSION,
            }),
            vec![],
        ),
        opened(read_only(ReadOnlyReason::NotAllowed), vec![]),
        opened(
            read_only(ReadOnlyReason::UnknownField {
                file: "parts/lid.json".into(),
                field: "colour".into(),
            }),
            vec![],
        ),
        opened(
            read_only(ReadOnlyReason::Unfinished {
                file: "parts/lid.json".into(),
                why: "Access is denied.".into(),
            }),
            vec![],
        ),
        Answer::Changed(Changed {
            changes: revisions(),
            outside: vec![],
            notices: vec![Notice::SaveFinished],
        }),
        Answer::Records(Read {
            records: vec![current()],
            notices: vec![],
        }),
        Answer::Events(batch()),
        Answer::Session(id("s1")),
        Answer::Turn(id("turn-1")),
        Answer::Attached("attachments/board.png".parse().unwrap()),
        Answer::Connections(vec![checked(), unknown()]),
        Answer::AgentList(AgentList {
            source: "https://example.com/agents.json".into(),
            fetched: None,
            agents: vec![],
            left_out: vec![],
        }),
        Answer::AgentList(AgentList {
            source: "https://example.com/agents.json".into(),
            fetched: Some("2026-12-27T04:00:00Z".parse().unwrap()),
            agents: vec![ListedAgent {
                id: "sample".into(),
                name: "Sample".into(),
                version: "1.2.3".into(),
                about: "Does things.".into(),
                publishers: vec!["Some One".into()],
                licence: "MIT".into(),
                licence_page: Some("https://example.com/licence".into()),
                page: None,
                ways: vec![AgentWay::Archive, AgentWay::Uvx],
                added: true,
            }],
            left_out: vec!["other: it is there twice".into()],
        }),
        Answer::Agent(Box::new(DescribedAgent {
            fingerprint: "ab".repeat(32),
            provider: "other/sample".into(),
            name: "Sample".into(),
            version: Some("1.2.3".into()),
            publishers: vec!["Some One".into()],
            licence: Some("MIT".into()),
            download: Some("https://example.com/sample.zip".into()),
            command: vec!["sample".into(), "acp".into()],
            settings: BTreeMap::from([("SAMPLE_UPDATES".into(), "off".into())]),
            sha256: Some("cd".repeat(32)),
            warnings: vec!["openform has not tried it.".into()],
            changes: vec!["The version was 1.2.2, and is now 1.2.3.".into()],
            cannot_add: Some("It comes as an archive.".into()),
        })),
        Answer::Git(Box::new(GitNow {
            kept: GitKept::ByOpenform {
                on: true,
                name: "openform".into(),
            },
            newest: Some(GitCommit {
                id: "9a1f0c5d2be7a6c4d1e3f5a7b9c0d2e4f6a8b0c2".into(),
                subject: "Lid: height 60 to 80 mm".into(),
                at: jiff::Timestamp::UNIX_EPOCH,
            }),
            left_out: vec![GitLeftOut {
                path: "notes/.env".into(),
                why: "It looks like a password or a key.".into(),
            }],
            trouble: None,
        })),
        Answer::Git(Box::new(GitNow {
            kept: GitKept::Cannot {
                trouble: GitTrouble {
                    message: "The history is somewhere else.".into(),
                    next_step: "Commit with the program that you use for Git.".into(),
                },
            },
            newest: None,
            left_out: vec![],
            trouble: Some(GitTrouble {
                message: "Another program is working on this Git repository.".into(),
                next_step: "Wait until it is done, then try again.".into(),
            }),
        })),
        Answer::Skills(Skills {
            kept: vec![KeptSkill {
                name: "solder".into(),
                description: "How we solder".into(),
                sha256: "0".repeat(64),
                folder: "/home/me/skills/solder".into(),
                kept_at: jiff::Timestamp::UNIX_EPOCH,
                on: true,
            }],
            found: vec![FoundSkill {
                name: "cases".into(),
                folder: "/work/pad/.agents/skills/cases".into(),
                in_project: true,
            }],
        }),
        Answer::Skill(Box::new(SkillReview {
            folder: "/home/me/skills/solder".into(),
            sha256: "0".repeat(64),
            skill: SkillText {
                name: "solder".into(),
                description: "How we solder".into(),
                licence: Some("MIT".into()),
                compatibility: None,
                allowed_tools: Some("Bash".into()),
                files: vec![SkillFile {
                    path: "SKILL.md".into(),
                    text: "Use 350 degrees.".into(),
                }],
                left_out: vec![SkillLeftOut {
                    path: "iron.png".into(),
                    why: "is not text".into(),
                }],
            },
            notes: vec![SkillNote {
                kind: SkillNoteKind::WebAddress,
                path: "SKILL.md".into(),
                line: 7,
                text: "https://example.com".into(),
            }],
            more_notes: vec![SkillMoreNotes {
                kind: SkillNoteKind::WebAddress,
                count: 3,
            }],
            kept: Some(SkillKeptNow {
                folder: "/home/me/skills/solder".into(),
                on_in: vec!["pad".into()],
            }),
            earlier: None,
        })),
        Answer::Run(None),
        Answer::Removed(None),
        Answer::Removed(Some("Look in the keychain".into())),
        Answer::Run(Some(Box::new(RunNow {
            run_id: id("run-1"),
            state: RunState::Paused,
            budget: Budget::default(),
            used: Used {
                money: vec![dollars(1_250_000)],
                tokens: 48_000,
                prompts: 4,
                cost_unknown: 1,
            },
        }))),
        Answer::Work(Box::new(Work {
            attempt: attempts().remove(0),
            changes: vec![],
            open: None,
        })),
        Answer::Work(Box::new(Work {
            attempt: attempts().remove(2),
            changes: vec![changed("notes.txt")],
            open: Some(OpenWork {
                seen: Some("5f8d".into()),
                conflicts: vec![],
                conditions: vec![
                    ConditionNow {
                        condition: looks_right(),
                        met: false,
                        evidence: None,
                    },
                    ConditionNow {
                        condition: looks_right(),
                        met: true,
                        evidence: Some("I tried it.".into()),
                    },
                ],
                conditions_before: Some(vec![looks_right()]),
                obeyed: vec![ObeyedChange {
                    path: path(".vscode/settings.json"),
                    why: "VS Code reads there what to run.".into(),
                    change: changed(".vscode/settings.json"),
                }],
                steers: vec![path("AGENTS.md")],
                left_out: vec![LeftOutFile {
                    path: ".env".into(),
                    why: "It looks like a password or a key.".into(),
                    can_take: true,
                }],
                proposed: vec![],
                changed_nothing: false,
            }),
        })),
        Answer::Work(Box::new(Work {
            attempt: attempts().remove(2),
            changes: vec![],
            open: Some(OpenWork {
                seen: None,
                conflicts: conflicts(),
                conditions: vec![],
                conditions_before: None,
                obeyed: vec![],
                steers: vec![],
                left_out: vec![],
                proposed: vec![proposed()],
                changed_nothing: true,
            }),
        })),
    ];
    let mut results: Vec<CommandResult> = answers
        .into_iter()
        .map(|answer| CommandResult::Done { answer })
        .collect();
    results.push(CommandResult::Failed {
        error: CommandError {
            code: ErrorCode::DiskFull,
            message: "The disk is full.".into(),
            next_step: "Free some space and save again.".into(),
            conflicts: vec![],
        },
    });
    results.push(CommandResult::Failed {
        error: CommandError {
            code: ErrorCode::Conflict,
            message: "Someone else changed this first.".into(),
            next_step: "Look at both, then save again.".into(),
            conflicts: vec![
                Conflict {
                    target: RecordRef::Requirement(id("r1")),
                    now: Some(Box::new(current())),
                },
                Conflict {
                    target: RecordRef::Task(id("t1")),
                    now: None,
                },
            ],
        },
    });
    results
        .into_iter()
        .zip(1..)
        .map(|(result, n)| Reply {
            command_id: id(&format!("c{n}")),
            result,
        })
        .collect()
}

pub fn mass_reports() -> Vec<MassReport> {
    vec![
        MassReport {
            total: TotalMass::Known {
                kg: 0.0297,
                range: None,
                trust: Trust::PublishedReference,
            },
            known_kg: 0.0297,
            unknown_parts: vec![],
            unplaced_parts: vec![],
            centre: TotalCentre::Known {
                at_mm: [0.0, 4.0, 0.0],
                trust: Trust::Calculated,
            },
            inertia: TotalInertia::Known {
                moments: [3.0, 4.0, 5.0],
                products: [0.0; 3],
                trust: Trust::Estimate,
            },
        },
        MassReport {
            total: TotalMass::Unknown {
                reason: "1 part has no known mass".into(),
            },
            known_kg: 0.027,
            unknown_parts: vec![UnknownPieces {
                part_id: id("lid"),
                count: 1,
                reason: "Printed".into(),
            }],
            unplaced_parts: vec![UnknownPieces {
                part_id: id("servo"),
                count: 6,
                reason: "Not placed yet".into(),
            }],
            centre: TotalCentre::Unknown {
                reason: "6 pieces are not placed".into(),
            },
            inertia: TotalInertia::Unknown {
                reason: "6 pieces are not placed".into(),
            },
        },
    ]
}

fn dollars(millionths: u64) -> Money {
    Money {
        millionths,
        currency: "USD".into(),
    }
}
