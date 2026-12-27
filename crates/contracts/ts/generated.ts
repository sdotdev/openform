// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.

export const EVENT_SCHEMA_VERSION = 1;
export const PROJECT_SCHEMA_VERSION = 1;
export const BATCH_EVERY_MS = 8;

/** The ids that each kind of event must carry. */
export const KIND_NEEDS = {
  "connection.opened": [],
  "connection.closed": [],
  "account.changed": [],
  "session.ready": ["project_id","session_id"],
  "turn.started": ["project_id","session_id","turn_id"],
  "turn.ended": ["project_id","session_id","turn_id"],
  "reply.text": ["project_id","session_id","turn_id"],
  "tool.started": ["project_id","session_id","turn_id"],
  "tool.renamed": ["project_id","session_id","turn_id"],
  "tool.output": ["project_id","session_id","turn_id"],
  "tool.ended": ["project_id","session_id","turn_id"],
  "approval.requested": [],
  "approval.closed": [],
  "project.changed": ["project_id"],
  "agent.joined": ["project_id","run_id","agent_id"],
  "task.assigned": ["project_id","run_id","agent_id","task_id"],
  "task.state": ["project_id","run_id","agent_id","task_id"],
  "message.public": ["project_id","run_id","agent_id"],
  "handoff.sent": ["project_id","run_id","agent_id"],
  "cursor.pointed": ["project_id","run_id","agent_id"],
  "cursor.left": ["project_id","run_id","agent_id"],
  "drawing.added": ["project_id","run_id","agent_id"],
  "drawing.removed": ["project_id","run_id","agent_id"],
  "artifact.published": ["project_id"],
  "test.recorded": ["project_id"],
  "problem.reported": [],
  "provider.ignored": [],
  "provider.unknown": [],
} as const;

/** How long to wait for the reply to each command. */
export const TIME_LIMITS_MS = {
  about: 5000,
  create_project: 15000,
  open_project: 60000,
  change_project: 15000,
  read_records: 15000,
  make_independent: 15000,
  close_project: 15000,
  read_events: 15000,
  connect: 60000,
  start_session: 60000,
  resume_session: 60000,
  prompt: 15000,
  answer: 15000,
  stop: 20000,
} as const satisfies Record<Command['command'], number>;

/** A kind from a newer openform. Show it as unknown. It still counts in the stream. */
export type UnknownEvent = Omit<Event, 'kind' | 'payload'> & { kind: string; payload: unknown; unreadable: true };

/** What a batch holds. Ask `isKnown` before using the payload. */
export type ReceivedEvent = Event | UnknownEvent;

export type About = { version: string, project_schema: number, event_schema: number, };

export type Access = { "mode": "read_write" } | { "mode": "read_only", why: ReadOnlyReason, };

export type AccountChanged = { provider: string, status: AccountStatus, };

export type AccountStatus = "signed_in" | "signed_out" | "not_needed" | "not_reported";

/**
 * Every action names exactly what it acts on. An empty list allows nothing.
 */
export type Action = { "action": "run_command", commands: Array<ExactCommand>, } | { "action": "write_files", folders: Array<string>, } | { "action": "use_network", hosts: Array<string>, } | { "action": "use_device", devices: Array<string>, } | { "action": "install", programs: Array<ExactProgram>, };

export type AgentId = string;

export type AgentJoined = { name: string, discipline: Discipline, tier: Tier, reports_to?: AgentId, provider: string, model?: string, };

export type Answer = { "answer": "done" } | { "answer": "about", "value": About } | { "answer": "project", "value": OpenedProject } | { "answer": "changed", "value": Changed } | { "answer": "records", "value": Read } | { "answer": "events", "value": Batch } | { "answer": "session", "value": SessionId } | { "answer": "turn", "value": TurnId };

export type ApprovalAsker = "openform" | "agent";

export type ApprovalClosed = { approval_id: ApprovalId, asked_by: ApprovalAsker, outcome: ApprovalOutcome, 
/**
 * The answer that was given. Absent when nobody answered.
 */
decision?: Decision, interrupted: boolean, };

/**
 * What is really being allowed.
 *
 * An absent field means the agent did not say, and is shown as "not stated".
 * An empty list means it said there are none.
 */
export type ApprovalDetails = { 
/**
 * The exact command, never shortened. A command too long to keep whole is
 * refused, because nobody could check it.
 */
command?: string, folder?: string, 
/**
 * The agent's own explanation. A claim, not a fact.
 */
reason?: string, hosts?: Array<string>, files?: Array<FileChange>, 
/**
 * Access beyond this one action, such as writing anywhere in a folder.
 */
extra_access?: Array<string>, 
/**
 * The whole request, for a "show everything" view, with secrets removed.
 * Null when it was too large, or when openform itself asks.
 */
raw: unknown, raw_left_out_bytes?: number, };

/**
 * One question put to the user, whoever asked it.
 */
export type ApprovalId = string;

export type ApprovalOutcome = "allowed" | "refused" | "withdrawn";

export type ApprovalRequested = { 
/**
 * Made by openform. The provider's own name for it stays in the adapter.
 */
approval_id: ApprovalId, asked_by: ApprovalAsker, call?: string, 
/**
 * A short label, built from `details` when they say enough.
 */
title: string, details: ApprovalDetails, 
/**
 * Only what can really be done. Any other answer is rejected.
 */
choices: Array<Decision>, 
/**
 * What `allow_for_run` would cover. Present exactly when it is a choice.
 */
for_run?: RunLimits, };

export type ArtifactPublished = { artifact: ArtifactRef, };

/**
 * Package 2.0 adds the artifact records this points to.
 */
export type ArtifactRef = { name: string, revision: number, };

export type Asker = { "who": "user" } | { "who": "agent", agent_id: AgentId, };

/**
 * One try at a task. A retry of the task is a new attempt.
 */
export type AttemptId = string;

/**
 * Part of one stream, in order.
 *
 * A whole stream is always sent, never one filtered by run. A reader first
 * checks for gaps, then picks out the run it shows.
 */
export type Batch = { stream: StreamId, 
/**
 * Saved events. Their `sequence` rises by one each time.
 */
events: Array<ReceivedEvent>, 
/**
 * Text that is not saved yet. Safe to lose.
 */
previews: Array<Preview>, 
/**
 * The newest saved `sequence` in the stream, zero when it is empty. It
 * lets a reader see that the last events went missing, not only middle ones.
 */
head: number, };

export type Body = { "kind": "connection.opened", "payload": ConnectionOpened } | { "kind": "connection.closed", "payload": ConnectionClosed } | { "kind": "account.changed", "payload": AccountChanged } | { "kind": "session.ready", "payload": SessionReady } | { "kind": "turn.started", "payload": TurnStarted } | { "kind": "turn.ended", "payload": TurnEnded } | { "kind": "reply.text", "payload": ReplyText } | { "kind": "tool.started", "payload": ToolStarted } | { "kind": "tool.renamed", "payload": ToolRenamed } | { "kind": "tool.output", "payload": ToolOutput } | { "kind": "tool.ended", "payload": ToolEnded } | { "kind": "approval.requested", "payload": ApprovalRequested } | { "kind": "approval.closed", "payload": ApprovalClosed } | { "kind": "project.changed", "payload": ProjectChanged } | { "kind": "agent.joined", "payload": AgentJoined } | { "kind": "task.assigned", "payload": TaskAssigned } | { "kind": "task.state", "payload": TaskChanged } | { "kind": "message.public", "payload": MessagePublic } | { "kind": "handoff.sent", "payload": HandoffSent } | { "kind": "cursor.pointed", "payload": CursorPointed } | { "kind": "cursor.left", "payload": CursorLeft } | { "kind": "drawing.added", "payload": DrawingAdded } | { "kind": "drawing.removed", "payload": DrawingRemoved } | { "kind": "artifact.published", "payload": ArtifactPublished } | { "kind": "test.recorded", "payload": TestRecorded } | { "kind": "problem.reported", "payload": ProblemReported } | { "kind": "provider.ignored", "payload": ProviderIgnored } | { "kind": "provider.unknown", "payload": ProviderUnknown };

export type Changed = { 
/**
 * The records this change touched, at their new revisions.
 */
changes: Array<RecordChange>, 
/**
 * Records that another program had changed in the folder, noticed and taken
 * in at the same time.
 */
outside: Array<RecordChange>, 
/**
 * Things the user should be told, as when a project opens.
 */
notices: Array<Notice>, };

export type ChangedBy = { "who": "user" } | { "who": "agent", agent_id: AgentId, } | { "who": "outside" };

export type CloseReason = "closed" | "program_ended" | "ended";

export type Command = { "command": "about" } | { "command": "create_project", "args": { folder: string, name: string, } } | { "command": "open_project", "args": { folder: string, } } | { "command": "change_project", "args": { project_id: ProjectId, edits: Array<Edit>, } } | { "command": "read_records", "args": { project_id: ProjectId, targets: Array<RecordRef>, } } | { "command": "make_independent", "args": { project_id: ProjectId, } } | { "command": "close_project", "args": { project_id: ProjectId, } } | { "command": "read_events", "args": { stream: StreamId, after: number, } } | { "command": "connect", "args": { provider: string, } } | { "command": "start_session", "args": { project_id: ProjectId, provider: string, model?: string, run_id?: RunId, agent_id?: AgentId, } } | { "command": "resume_session", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "prompt", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "answer", "args": { approval_id: ApprovalId, decision: Decision, } } | { "command": "stop", "args": { project_id: ProjectId, session_id: SessionId, } };

export type CommandError = { code: ErrorCode, 
/**
 * What happened, in plain words.
 */
message: string, 
/**
 * What the user can do about it.
 */
next_step: string, 
/**
 * Only with `conflict`: the records that moved on.
 */
conflicts?: Array<Conflict>, };

/**
 * One request from the screen. A retry carries the same id and runs once.
 */
export type CommandId = string;

/**
 * Why a change was refused: someone else changed the same record first.
 */
export type Conflict = { target: RecordRef, 
/**
 * What is there now. Absent when it was removed.
 */
now?: CurrentRecord, };

export type ConnectionClosed = { provider: string, reason: CloseReason, problem?: Problem, };

export type ConnectionOpened = { 
/**
 * The connection's short name, such as "codex" or "opencode".
 */
provider: string, program: string, 
/**
 * Absent when the program does not say.
 */
version?: string, can_resume: boolean, };

export type CurrentRecord = { record: ProjectRecord, revision: Revision, };

export type CursorLeft = Record<symbol, never>;

export type CursorPointed = { part_id: PartId, };

export type Decision = "allow_once" | "allow_for_session" | "allow_for_run" | "refuse";

export type Direction = "along_grain" | "across_grain" | "along_layers" | "across_layers";

export type Discipline = "lead" | "mechanical" | "electronics" | "firmware" | "software" | "brand" | "packaging" | "tester";

export type Drawing = { part_id: PartId, shape: DrawingShape, text?: string, tone: Tone, };

export type DrawingAdded = { drawing_id: DrawingId, drawing: Drawing, };

export type DrawingId = string;

export type DrawingRemoved = { drawing_ids: Array<DrawingId>, };

export type DrawingShape = { "type": "outline" } | { "type": "circle", at: [number, number, number], } | { "type": "measure", from: [number, number, number], to: [number, number, number], } | { "type": "arrow", from: [number, number, number], to: [number, number, number], } | { "type": "stroke", points: Array<[number, number, number]>, };

/**
 * One step of a change. A change is a list of these, and either all of them
 * happen or none do.
 */
export type Edit = { "edit": "write", record: ProjectRecord, 
/**
 * The revision it was made from. Absent for a new record.
 */
based_on?: Revision, } | { "edit": "remove", target: RecordRef, based_on: Revision, };

export type ErrorCode = "no_reply" | "not_supported" | "not_found" | "already_exists" | "not_a_project" | "damaged" | "read_only" | "conflict" | "disk_full" | "not_allowed" | "invalid" | "internal";

/**
 * A committed event.
 *
 * In TypeScript this is an event of a known kind. A batch holds
 * `ReceivedEvent`, which may also be an `UnknownEvent`.
 */
export type Event = { event_id: EventId, 
/**
 * Counts 1, 2, 3 within its stream. JavaScript holds it exactly up to 2^53.
 */
sequence: number, 
/**
 * UTC, as in "2026-12-27T04:00:00Z".
 */
timestamp: string, source: Source, schema_version: number, 
/**
 * Present on every event in a project's stream, and on no other.
 */
project_id?: ProjectId, run_id?: RunId, task_id?: TaskId, attempt_id?: AttemptId, agent_id?: AgentId, session_id?: SessionId, turn_id?: TurnId, 
/**
 * See [`ProviderKey`]. Absent when the provider gives no stable identity.
 */
provider_key?: ProviderKey, } & ({ "kind": "connection.opened", "payload": ConnectionOpened } | { "kind": "connection.closed", "payload": ConnectionClosed } | { "kind": "account.changed", "payload": AccountChanged } | { "kind": "session.ready", "payload": SessionReady } | { "kind": "turn.started", "payload": TurnStarted } | { "kind": "turn.ended", "payload": TurnEnded } | { "kind": "reply.text", "payload": ReplyText } | { "kind": "tool.started", "payload": ToolStarted } | { "kind": "tool.renamed", "payload": ToolRenamed } | { "kind": "tool.output", "payload": ToolOutput } | { "kind": "tool.ended", "payload": ToolEnded } | { "kind": "approval.requested", "payload": ApprovalRequested } | { "kind": "approval.closed", "payload": ApprovalClosed } | { "kind": "project.changed", "payload": ProjectChanged } | { "kind": "agent.joined", "payload": AgentJoined } | { "kind": "task.assigned", "payload": TaskAssigned } | { "kind": "task.state", "payload": TaskChanged } | { "kind": "message.public", "payload": MessagePublic } | { "kind": "handoff.sent", "payload": HandoffSent } | { "kind": "cursor.pointed", "payload": CursorPointed } | { "kind": "cursor.left", "payload": CursorLeft } | { "kind": "drawing.added", "payload": DrawingAdded } | { "kind": "drawing.removed", "payload": DrawingRemoved } | { "kind": "artifact.published", "payload": ArtifactPublished } | { "kind": "test.recorded", "payload": TestRecorded } | { "kind": "problem.reported", "payload": ProblemReported } | { "kind": "provider.ignored", "payload": ProviderIgnored } | { "kind": "provider.unknown", "payload": ProviderUnknown });

/**
 * One event, for good. A repeat is ignored.
 */
export type EventId = string;

/**
 * Who gave the number is kept apart from how they got it. An agent that read a
 * datasheet is `agent` and `datasheet`.
 *
 * An agent never fills in `supplied_by` or `confirmed_by_user`, nor who made a
 * `project.changed` event. The core does, from who made the call. Otherwise an
 * agent could write "user".
 */
export type Evidence = { supplied_by: Supplier, obtained: Obtained, 
/**
 * The document, web address or tool. Absent only for a user's own figure.
 */
source?: string, 
/**
 * When it was measured or read, as in "2026-12-27".
 */
date: string, licence?: string, 
/**
 * Such as "23 °C, dry, printed flat".
 */
conditions?: string, 
/**
 * The day the user compared the figure with its source and agreed.
 */
confirmed_by_user?: string, };

export type ExactCommand = { 
/**
 * The full path of the program, so that a changed PATH cannot swap it.
 */
program: string, arguments: Array<string>, folder: string, };

export type ExactProgram = { name: string, version: string, sha256: string, };

export type FileChange = { path: string, diff?: string, 
/**
 * The size of a diff that was too long to keep. The screen says so.
 */
left_out_bytes?: number, };

export type Geometry = { 
/**
 * The volume of the outer shape.
 */
volume: Quantity, centre: Location, };

export type HandoffSent = { to: AgentId, artifact: ArtifactRef, summary: string, };

export type IgnoredReason = "other_session" | "other_turn" | "already_finished";

/**
 * A moment of inertia means nothing without its point and axes, so it carries both.
 */
export type Inertia = { "state": "known", 
/**
 * Ixx, Iyy, Izz, in kg·mm².
 */
moments: [number, number, number], 
/**
 * Ixy, Ixz, Iyz, in kg·mm², as the positive integrals of xy, xz and yz.
 */
products: [number, number, number], 
/**
 * The point it is taken about, in the part's own space.
 */
about_mm: [number, number, number], 
/**
 * The x, y and z axes it is given in, as unit vectors in the part's own space.
 */
axes: [[number, number, number], [number, number, number], [number, number, number]], evidence: Evidence, } | { "state": "unknown", reason: string, };

/**
 * A point in the part's own space.
 */
export type Location = { "state": "known", at_mm: [number, number, number], evidence: Evidence, } | { "state": "unknown", reason: string, };

export type Manifest = { schema_version: number, id: ProjectId, name: string, created_at: string, };

/**
 * Where a part's mass comes from.
 */
export type MassProperties = { "from": "calculated", material_id: MaterialId, process: Process, geometry: Geometry, } | { "from": "supplied", mass: Quantity, centre_of_gravity: Location, inertia: Inertia, };

/**
 * The mass of a part or a whole product, worked out by the core and never saved.
 *
 * One unknown part makes the total unknown. What is known is still given, so
 * the screen can say "at least 1.2 kg, 2 parts unknown".
 */
export type MassReport = { total: TotalMass, known_kg: number, unknown_parts: Array<UnknownMass>, };

export type Material = { id: MaterialId, name: string, family: MaterialFamily, 
/**
 * The brand, when the numbers are for one product.
 */
maker?: string, 
/**
 * Every figure on record. [`Material::value`] picks the one to use, so a
 * measurement never erases the datasheet it replaces.
 */
properties: { [K in Property]?: Array<Reading> }, };

export type MaterialFamily = "metal" | "wood" | "masonry" | "glass" | "plastic" | "rubber" | "filament" | "resin" | "other";

export type MaterialId = string;

export type MessagePublic = { text: string, 
/**
 * Absent when it is for everyone.
 */
to?: Asker, };

export type Notice = { "notice": "save_finished" } | { "notice": "upgraded", from: number, to: number, backup: string, } | { "notice": "copied", other: string, } | { "notice": "moved", from: string, } | { "notice": "left_out", file: string, why: string, } | { "notice": "kept_aside", file: string, kept_at: string, } | { "notice": "copy_check_failed", why: string, };

export type Obtained = "measured" | "datasheet" | "reference" | "estimate";

/**
 * A project as the screen gets it.
 */
export type OpenedProject = { project: Project, 
/**
 * The revision of every record, to send back with a change.
 */
revisions: Array<RecordChange>, folder: string, access: Access, 
/**
 * Things the user should be told, in order.
 */
notices: Array<Notice>, };

export type Part = { id: PartId, name: string, 
/**
 * How many the product uses.
 */
count: number, mass: MassProperties, };

export type PartId = string;

/**
 * A piece of text on its way, shown at once and never saved.
 *
 * The saved `reply.text` or `tool.output` names the pieces it holds, and the
 * screen then drops those previews. Thinking has no saved form.
 */
export type Preview = { session_id: SessionId, turn_id: TurnId, agent_id?: AgentId, of: PreviewOf, 
/**
 * The block of text, or the tool call, that it adds to.
 */
block: string, 
/**
 * Counts 0, 1, 2 within the block.
 */
piece: number, text: string, };

export type PreviewOf = "reply" | "thinking" | "tool_output";

export type Priority = "must" | "should" | "could";

export type Problem = { kind: ProblemKind, 
/**
 * Plain words for the user: what happened, and what to do.
 */
message: string, };

export type ProblemKind = "sign_in_needed" | "usage_limit" | "overloaded" | "network" | "context_full" | "protocol" | "other";

export type ProblemReported = { problem: Problem, retrying: boolean, };

export type Process = { "process": "solid" } | { "process": "printed" };

/**
 * The lists are in order of id, because each item is a file of its own. Ids
 * made by openform sort by when they were made.
 */
export type Project = { manifest: Manifest, 
/**
 * Markdown.
 */
brief: string, parts: Array<Part>, materials: Array<Material>, requirements: Array<Requirement>, tasks: Array<Task>, };

export type ProjectChanged = { by: ChangedBy, changes: Array<RecordChange>, };

export type ProjectId = string;

/**
 * Everything in a project that can change. The project's id, start date and
 * schema version are not here, so no command can alter them.
 */
export type ProjectRecord = { "record": "name", "value": string } | { "record": "brief", "value": string } | { "record": "part", "value": Part } | { "record": "material", "value": Material } | { "record": "requirement", "value": Requirement } | { "record": "task", "value": Task };

export type Property = "density" | "stiffness" | "tensile_strength" | "stretch_at_break" | "friction" | "thermal_expansion" | "softening_temperature";

export type ProviderIgnored = { provider: string, name: string, reason: IgnoredReason, };

/**
 * Recognises a message the provider sends twice.
 *
 * Build it only from names the provider guarantees. Where there are none,
 * leave the key out: a repeat shown twice is better than real work hidden.
 */
export type ProviderKey = string;

export type ProviderUnknown = { provider: string, name: string, 
/**
 * What came with it, after secrets are removed.
 */
details: unknown, };

/**
 * A number, or an honest "not known". Zero and null never mean unknown.
 */
export type Quantity = { "state": "known", number: number, unit: Unit, range?: Range, evidence: Evidence, } | { "state": "unknown", 
/**
 * Plain words, such as "the datasheet does not give it".
 */
reason: string, };

export type Range = { low: number, high: number, };

export type Read = { 
/**
 * Those asked for that still exist.
 */
records: Array<CurrentRecord>, 
/**
 * Things the user should be told, as when a project opens.
 */
notices: Array<Notice>, };

export type ReadOnlyReason = { "reason": "open_elsewhere" } | { "reason": "newer_version", found: number, known: number, } | { "reason": "unknown_field", file: string, field: string, } | { "reason": "unfinished", file: string, why: string, } | { "reason": "not_allowed" };

export type Reading = { value: Quantity, 
/**
 * Absent when the figure is the same in every direction.
 */
direction?: Direction, };

/**
 * A record that is now at a new revision, or gone.
 */
export type RecordChange = { target: RecordRef, 
/**
 * Absent when the record was removed.
 */
revision?: Revision, };

export type RecordRef = { "record": "name" } | { "record": "brief" } | { "record": "part", "id": PartId } | { "record": "material", "id": MaterialId } | { "record": "requirement", "id": RequirementId } | { "record": "task", "id": TaskId };

export type Reply = { command_id: CommandId, } & ({ "result": "done", answer: Answer, } | { "result": "failed", error: CommandError, });

/**
 * `first_piece` to `last_piece` are the previews this text replaces.
 */
export type ReplyText = { 
/**
 * One continuous stretch of text. Unique within the turn.
 */
block: string, first_piece: number, last_piece: number, text: string, };

export type Request = { command_id: CommandId, } & ({ "command": "about" } | { "command": "create_project", "args": { folder: string, name: string, } } | { "command": "open_project", "args": { folder: string, } } | { "command": "change_project", "args": { project_id: ProjectId, edits: Array<Edit>, } } | { "command": "read_records", "args": { project_id: ProjectId, targets: Array<RecordRef>, } } | { "command": "make_independent", "args": { project_id: ProjectId, } } | { "command": "close_project", "args": { project_id: ProjectId, } } | { "command": "read_events", "args": { stream: StreamId, after: number, } } | { "command": "connect", "args": { provider: string, } } | { "command": "start_session", "args": { project_id: ProjectId, provider: string, model?: string, run_id?: RunId, agent_id?: AgentId, } } | { "command": "resume_session", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "prompt", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "answer", "args": { approval_id: ApprovalId, decision: Decision, } } | { "command": "stop", "args": { project_id: ProjectId, session_id: SessionId, } });

export type Requirement = { id: RequirementId, text: string, priority: Priority, };

export type RequirementId = string;

/**
 * The contents of a record, as a short fingerprint. Two records with the same
 * contents have the same revision, whoever wrote them.
 */
export type Revision = string;

/**
 * One go at a goal by a crew.
 */
export type RunId = string;

/**
 * A standing yes, for one run only. openform allows an action by itself only
 * when [`RunLimits::cover`] says so, and asks for everything else.
 */
export type RunLimits = { allows: Action, 
/**
 * How many times. Absent means until the run ends.
 */
times?: number, };

/**
 * One conversation with an agent program. openform makes this id; the
 * provider's own name for it stays in the adapter.
 */
export type SessionId = string;

export type SessionReady = { provider: string, resumed: boolean, model?: string, };

/**
 * Where an event came from, so that no view can mistake a sample for real work.
 */
export type Source = "live" | "replay" | "sample" | "test" | "other";

/**
 * There are two streams: one for the app, and one for each project. Each
 * counts its own `sequence`, with no gaps.
 */
export type StreamId = { "stream": "app" } | { "stream": "project", project_id: ProjectId, };

export type Supplier = "user" | "manufacturer" | "published_reference" | "agent";

/**
 * Package 2.0 adds the task graph, attempts and budgets.
 */
export type Task = { id: TaskId, title: string, detail: string, state: TaskState, waits_for: Array<TaskId>, requirements: Array<RequirementId>, };

export type TaskAssigned = { title: string, from: Asker, 
/**
 * Tasks that must finish first.
 */
waits_for: Array<TaskId>, };

export type TaskChanged = { state: TaskState, reason?: string, waits_for: Array<TaskId>, };

export type TaskId = string;

export type TaskState = "queued" | "running" | "blocked" | "awaiting_approval" | "submitted" | "accepted" | "failed" | "cancelled";

export type TestRecorded = { name: string, passed: boolean, 
/**
 * What was seen, with the command or file that shows it.
 */
evidence: string, };

export type Tier = "lead" | "discipline" | "helper";

export type Tone = "agent" | "problem" | "good";

export type ToolEnded = { call: string, outcome: ToolOutcome, summary?: string, 
/**
 * Files it changed. Absent when the agent did not say.
 */
files?: Array<FileChange>, interrupted: boolean, };

export type ToolKind = "command" | "edit" | "read" | "search" | "other";

export type ToolOutcome = "completed" | "refused" | "stopped" | "withdrawn" | "failed";

/**
 * Pieces are counted as in [`ReplyText`].
 */
export type ToolOutput = { call: string, first_piece: number, last_piece: number, text: string, };

export type ToolRenamed = { call: string, label: string, };

/**
 * `call` is unique only within its session and turn, so keep all three.
 */
export type ToolStarted = { call: string, tool: ToolKind, label: string, 
/**
 * The part it is working on, when it is known.
 */
part_id?: PartId, };

export type TotalMass = { "state": "known", kg: number, range?: Range, 
/**
 * The least trusted figure that went into it.
 */
trust: Trust, } | { "state": "unknown", reason: string, };

/**
 * How far to trust a number. The first is the best.
 */
export type Trust = "user_measured" | "maker_datasheet" | "published_reference" | "estimate";

export type TurnEnded = { outcome: TurnOutcome, problem?: Problem, 
/**
 * Added by openform on the next start, because it closed in the middle.
 */
interrupted: boolean, };

/**
 * One prompt and everything until its end.
 */
export type TurnId = string;

export type TurnOutcome = "completed" | "stopped" | "model_refused" | "failed";

export type TurnStarted = { 
/**
 * What was asked, so that history reads as a conversation.
 */
prompt: string, asked_by: Asker, };

/**
 * The only units that are stored. Others are converted on the way in, by the
 * units module in `openform-core`.
 */
export type Unit = "mm" | "mm2" | "mm3" | "kg" | "kg/mm3" | "kg*mm2" | "s" | "N" | "N*mm" | "N/mm2" | "degC" | "1/degC" | "1";

export type UnknownMass = { part_id: PartId, reason: string, };
