//! One example of every shape. The tests check that Rust reads back what it
//! wrote, and that TypeScript agrees about what it looks like.

use std::collections::BTreeMap;

use openform_contracts::command::*;
use openform_contracts::event::*;
use openform_contracts::kinds::*;
use openform_contracts::material::*;
use openform_contracts::project::*;
use openform_contracts::record::*;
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
        Body::SessionReady(SessionReady {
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
        }),
        Body::ApprovalClosed(ApprovalClosed {
            approval_id: id("approval-1"),
            asked_by: ApprovalAsker::Agent,
            outcome: ApprovalOutcome::Withdrawn,
            decision: None,
            interrupted: true,
        }),
        Body::TurnEnded(TurnEnded {
            outcome: TurnOutcome::Failed,
            problem: Some(problem()),
            interrupted: false,
        }),
        Body::AgentJoined(AgentJoined {
            name: "Mara".into(),
            discipline: Discipline::Mechanical,
            tier: Tier::Discipline,
            reports_to: Some(id("lead")),
            provider: "codex".into(),
            model: None,
        }),
        Body::TaskAssigned(TaskAssigned {
            title: "Clear the lid".into(),
            from: Asker::Agent {
                agent_id: id("lead"),
            },
            waits_for: vec![id("t0")],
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
                name: "Arm assembly".into(),
                revision: 3,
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
                name: "Arm assembly".into(),
                revision: 3,
            },
        }),
        Body::TestRecorded(TestRecorded {
            name: "Lid clearance".into(),
            passed: true,
            evidence: "2.0 mm at 135°".into(),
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

pub fn project() -> Project {
    let e = || evidence(Supplier::User, Obtained::Measured, "2026-12-27");
    Project {
        manifest: Manifest {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: id("desk-arm"),
            name: "Desk arm".into(),
            created_at: "2026-12-27T04:00:00Z".parse().unwrap(),
        },
        brief: "# Desk arm\n\nHolds a lamp – and *moves*.\n".into(),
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
                    },
                },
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
            },
        ],
        materials: vec![Material {
            id: id("al-6061"),
            name: "Aluminium 6061".into(),
            family: MaterialFamily::Metal,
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
                    }],
                ),
                (
                    Property::Friction,
                    vec![Reading {
                        value: Quantity::unknown("The source does not give it"),
                        direction: Some(Direction::AlongLayers),
                    }],
                ),
            ]),
        }],
        requirements: vec![Requirement {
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
        }],
    }
}

pub fn records() -> Vec<ProjectRecord> {
    let p = project();
    vec![
        ProjectRecord::Name(p.manifest.name),
        ProjectRecord::Brief(p.brief),
        ProjectRecord::Part(p.parts[0].clone()),
        ProjectRecord::Material(p.materials[0].clone()),
        ProjectRecord::Requirement(p.requirements[0].clone()),
        ProjectRecord::Task(p.tasks[0].clone()),
    ]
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
        Command::Connect {
            provider: "codex".into(),
        },
        Command::StartSession {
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
        Command::Answer {
            approval_id: id("approval-1"),
            decision: Decision::AllowForRun,
        },
        Command::Stop {
            project_id: project_id(),
            session_id: session_id(),
        },
    ]
    .into_iter()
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
            project_schema: 1,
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
                Notice::CopyCheckFailed {
                    why: "The list of projects could not be read.".into(),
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
            read_only(ReadOnlyReason::NewerVersion { found: 9, known: 1 }),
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
        },
        MassReport {
            total: TotalMass::Unknown {
                reason: "1 part has no known mass".into(),
            },
            known_kg: 0.027,
            unknown_parts: vec![UnknownMass {
                part_id: id("lid"),
                reason: "Printed".into(),
            }],
        },
    ]
}
