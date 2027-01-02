// Written from crates/contracts by `pnpm contracts`. Do not edit by hand.

export const EVENT_SCHEMA_VERSION = 1;
export const PROJECT_SCHEMA_VERSION = 4;
export const BATCH_EVERY_MS = 8;

/** The ids that each kind of event must carry. */
export const KIND_NEEDS = {
  "connection.opened": [],
  "connection.closed": [],
  "account.changed": [],
  "usage.reported": [],
  "models.listed": [],
  "connection.changed": [],
  "session.ready": ["project_id","session_id"],
  "turn.started": ["project_id","session_id","turn_id"],
  "turn.ended": ["project_id","session_id","turn_id"],
  "turn.added": ["project_id","session_id","turn_id"],
  "model.picked": ["project_id","session_id","turn_id"],
  "reply.text": ["project_id","session_id","turn_id"],
  "tool.started": ["project_id","session_id","turn_id"],
  "tool.renamed": ["project_id","session_id","turn_id"],
  "tool.output": ["project_id","session_id","turn_id"],
  "tool.ended": ["project_id","session_id","turn_id"],
  "plan.updated": ["project_id","session_id","turn_id"],
  "approval.requested": [],
  "approval.closed": [],
  "project.changed": ["project_id"],
  "run.started": ["project_id","run_id"],
  "run.ended": ["project_id","run_id"],
  "agent.joined": ["project_id","run_id","agent_id"],
  "attempt.started": ["project_id","run_id","task_id","attempt_id","agent_id"],
  "attempt.ended": ["project_id","run_id","task_id","attempt_id","agent_id"],
  "task.state": ["project_id","run_id","task_id"],
  "message.public": ["project_id","run_id","agent_id"],
  "handoff.sent": ["project_id","run_id","agent_id"],
  "cursor.pointed": ["project_id","run_id","agent_id"],
  "cursor.left": ["project_id","run_id","agent_id"],
  "drawing.added": ["project_id","run_id","agent_id"],
  "drawing.removed": ["project_id","run_id","agent_id"],
  "merge.finished": ["project_id","run_id","task_id","attempt_id","agent_id"],
  "merge.conflicted": ["project_id","run_id","task_id","attempt_id","agent_id"],
  "merge.resolved": ["project_id","run_id","task_id","attempt_id","agent_id"],
  "changes.set_aside": ["project_id"],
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
  create_example: 15000,
  open_project: 60000,
  delete_project: 60000,
  change_project: 15000,
  read_records: 15000,
  make_independent: 15000,
  close_project: 15000,
  look_up_sources: 15000,
  save_result: 60000,
  restore_result: 60000,
  compare_results: 15000,
  read_links: 15000,
  list_out_of_date: 15000,
  weigh_project: 15000,
  convert: 5000,
  read_result: 60000,
  list_files: 15000,
  read_file: 15000,
  write_file: 15000,
  read_versions: 15000,
  read_shapes: 60000,
  read_git: 15000,
  keep_in_git: 60000,
  save_state: 60000,
  list_set_aside: 15000,
  take_set_aside: 15000,
  drop_set_aside: 15000,
  read_buying: 15000,
  read_brand: 15000,
  read_guide: 15000,
  mark_step: 15000,
  read_step_photo: 15000,
  save_brand: 15000,
  save_buying: 15000,
  find_offers: 15000,
  take_offers: 15000,
  explain: 60000,
  read_events: 15000,
  read_connections: 15000,
  read_asking: 15000,
  set_asking: 15000,
  check_connection: 15000,
  sign_in: 30000,
  sign_out: 30000,
  choose_connection: 30000,
  switch_model: 30000,
  keep_key: 120000,
  forget_key: 120000,
  read_agent_list: 40000,
  describe_agent: 30000,
  add_agent: 60000,
  remove_agent: 30000,
  read_skills: 15000,
  look_at_skill: 15000,
  read_skill: 15000,
  keep_skill: 15000,
  choose_skill: 15000,
  remove_skill: 15000,
  read_engines: 15000,
  install_engine: 15000,
  cancel_engine: 15000,
  stop_build: 5000,
  list_board_ports: 15000,
  write_board: 90000,
  listen_board: 15000,
  read_board: 5000,
  leave_board: 5000,
  say_board: 5000,
  read_build: 5000,
  remove_engine: 60000,
  remove_leftovers: 60000,
  build_firmware: 180000,
  remove_everything: 180000,
  start_session: 60000,
  resume_session: 60000,
  start_run: 15000,
  pause_run: 15000,
  resume_run: 15000,
  stop_run: 15000,
  read_run: 15000,
  start_preview: 15000,
  stop_preview: 20000,
  read_preview: 15000,
  pick_in_preview: 15000,
  share_preview: 15000,
  preview_serial: 5000,
  read_work: 60000,
  decide_work: 60000,
  decide_task: 15000,
  prompt: 15000,
  attach: 60000,
  add_to_turn: 15000,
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
export type Action = { "action": "run_command", commands: Array<ExactCommand>, } | { "action": "write_files", folders: Array<string>, } | { "action": "use_network", hosts: Array<string>, } | { "action": "use_device", devices: Array<string>, } | { "action": "install", programs: Array<ExactProgram>, } | { "action": "start_agents", program: string, 
/**
 * The agent's own folder is written as `<its own folder>`.
 */
arguments: Array<string>, 
/**
 * The folder that holds the copies.
 */
inside: string, at_once: number, 
/**
 * What each of them may use, for the user to read, such as "your plan".
 */
pays: string, };

/**
 * What a motor or servo can do.
 */
export type Actuator = { moves: ActuatorMotion, control: Control, 
/**
 * One for each voltage the maker gives figures for.
 */
ratings: Array<Rating>, 
/**
 * What its own moving parts add, as felt at its output: in kg·mm² when it
 * turns, and in kg when it slides. Gears make this large.
 */
inertia: Quantity, };

export type ActuatorMotion = "turns" | "slides";

/**
 * Which one to describe or add.
 */
export type AgentFrom = { "from": "list", id: string, way: AgentWay, } | { "from": "program", name: string, 
/**
 * The whole path.
 */
path: string, args: Array<string>, };

export type AgentId = string;

export type AgentJoined = { name: string, discipline: Discipline, tier: Tier, reports_to?: AgentId, provider: string, model?: string, };

export type AgentList = { 
/**
 * The address that it comes from.
 */
source: string, 
/**
 * When it was fetched. Absent when it never was: then the list is empty.
 */
fetched?: string, agents: Array<ListedAgent>, 
/**
 * Entries that openform cannot use, each with the reason.
 */
left_out: Array<string>, };

export type AgentWay = "archive" | "npx" | "uvx";

export type Answer = { "answer": "done" } | { "answer": "about", "value": About } | { "answer": "project", "value": OpenedProject } | { "answer": "changed", "value": Changed } | { "answer": "records", "value": Read } | { "answer": "sources", "value": Array<SourceAt> } | { "answer": "saved", "value": SavedResult } | { "answer": "comparison", "value": Comparison } | { "answer": "links", "value": Links } | { "answer": "versions", "value": Array<ArtifactVersion> } | { "answer": "git", "value": GitNow } | { "answer": "out_of_date", "value": Array<OutOfDate> } | { "answer": "weight", "value": MassReport } | { "answer": "number", "value": number } | { "answer": "file", "value": Content } | { "answer": "folder", "value": FolderList } | { "answer": "project_file", "value": ProjectFile } | { "answer": "shapes", "value": Array<PartShape> } | { "answer": "events", "value": Batch } | { "answer": "connections", "value": Array<ConnectionSetup> } | { "answer": "asking", "value": boolean } | { "answer": "agent_list", "value": AgentList } | { "answer": "agent", "value": DescribedAgent } | { "answer": "buying", "value": Buying } | { "answer": "brand", "value": Brand } | { "answer": "guide", "value": Guide } | { "answer": "step_photo", "value": string | null } | { "answer": "offers", "value": OffersTaken } | { "answer": "explained", "value": string } | { "answer": "engines", "value": Engines } | { "answer": "built", "value": FirmwareBuild } | { "answer": "board_ports", "value": Array<BoardPort> } | { "answer": "written", "value": BoardWritten } | { "answer": "said", "value": BoardSaid } | { "answer": "building", "value": BuildStep | null } | { "answer": "removed", "value": string | null } | { "answer": "set_aside", "value": Array<SetAside> } | { "answer": "session", "value": SessionId } | { "answer": "turn", "value": TurnId } | { "answer": "attached", "value": ProjectPath } | { "answer": "run", "value": RunNow | null } | { "answer": "preview", "value": PreviewNow } | { "answer": "app_serial", "value": AppSerial } | { "answer": "work", "value": Work } | { "answer": "skills", "value": Skills } | { "answer": "skill", "value": SkillReview };

/**
 * The serial port that the preview's page has, which openform joins to a board.
 */
export type AppSerial = { 
/**
 * The speed at which the page opened the port, or nothing while it is closed.
 */
baud?: number, 
/**
 * What the page sent since the last call. The page is the project's, so it
 * can send anything.
 */
text: string, };

export type ApprovalAsker = "openform" | "agent";

export type ApprovalClosed = { approval_id: ApprovalId, asked_by: ApprovalAsker, outcome: ApprovalOutcome, 
/**
 * The answer that was given. Absent when nobody answered.
 */
decision?: Decision, interrupted: boolean, 
/**
 * openform gave the yes by itself, because what was asked is ordinary work in
 * the project and the user's setting allows that. Nobody pressed anything.
 */
by_rule?: boolean, };

/**
 * What is really being allowed.
 *
 * An absent field means the agent did not say, and is shown as "not stated".
 * An empty list means it said there are none.
 */
export type ApprovalDetails = { 
/**
 * What would happen, as one plain sentence without commands or whole paths.
 */
summary?: string, 
/**
 * Why openform's check did not let it through by itself, as one sentence.
 */
why_asked?: string, 
/**
 * It could not be undone, or it leaves this computer.
 */
danger?: boolean, 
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

/**
 * One area of the product, such as its base or its electronics.
 */
export type Area = { name: string, what: string, 
/**
 * The names of the parts that make it up. How far it is, is worked out from these.
 */
parts: Array<string>, 
/**
 * What still has to be decided about it, or nothing.
 */
open: string, };

/**
 * A result, such as a drawing, as it is now.
 *
 * Versions are only ever added, and the core refuses a change to an older one.
 * Restoring one adds a copy of it. The older ones are in files of their own, one for
 * each at `artifacts/older/<id>/<number>.json`, and are read when asked for.
 */
export type Artifact = { id: ArtifactId, name: string, kind: ArtifactKind, 
/**
 * The one record it describes, as a shape does a part. The record does not
 * point back, because each would then make the other out of date.
 */
about?: RecordRef, 
/**
 * The current version. They are numbered 1, 2, 3, so this also says how many
 * there are.
 */
latest: ArtifactVersion, };

export type ArtifactId = string;

export type ArtifactKind = "shape" | "sketch" | "firmware" | "parts_list" | "mass" | "motion" | "test_report" | "image" | "cost" | "packaging" | "document" | "other";

export type ArtifactPublished = { artifact: ArtifactRef, };

/**
 * One version of a result, by name. For events and handoffs.
 */
export type ArtifactRef = { artifact_id: ArtifactId, version: number, };

export type ArtifactVersion = { version: number, made_at: string, 
/**
 * Filled in by the core, like `made_at`.
 */
made_by: ChangedBy, 
/**
 * Absent when a person made it by hand. A name that begins with "openform" is
 * one of openform's own. From an agent the core refuses any that has it in it, or
 * that has other than plain letters, digits and signs.
 */
tool?: Tool, 
/**
 * Everything that would change it. Two versions made from the same sources
 * with the same tool are expected to be the same.
 */
sources: Array<SourceAt>, files: Array<StoredFile>, 
/**
 * The version that this one is a copy of, with the same files, sources and tool.
 */
restored_from?: number, 
/**
 * The revision of the version before this one, so that a change to an older one
 * shows. Only the first has none. The core fills it in.
 */
follows?: Revision, };

export type Asker = { "who": "user" } | { "who": "agent", agent_id: AgentId, };

/**
 * One try at a task by one agent. A restart is a new attempt.
 */
export type Attempt = { id: AttemptId, run_id: RunId, task_id: TaskId, agent_id: AgentId, 
/**
 * The agent whose helper this is. Its cost counts against that agent too.
 */
helps?: AttemptId, 
/**
 * The interrupted attempt it carries on from, when the user chose that.
 */
continues?: AttemptId, state: AttemptState, 
/**
 * Saved before the first prompt leaves. After a crash, a task returns to the
 * queue by itself only when this is false. Otherwise work may have been done
 * and paid for, and the user decides.
 */
prompt_sent: boolean, started_at: string, ended_at?: string, };

export type AttemptEnded = { 
/**
 * Never `running`.
 */
state: AttemptState, reason?: string, cost: Cost, tokens: Tokens, };

/**
 * One try at a task. A retry of the task is a new attempt.
 */
export type AttemptId = string;

export type AttemptStarted = { 
/**
 * As it was then, because the task can be renamed later.
 */
title: string, from: Asker, 
/**
 * The attempt whose agent asked for this helper.
 */
helps?: AttemptId, 
/**
 * The interrupted attempt it carries on from.
 */
continues?: AttemptId, };

export type AttemptState = "running" | "submitted" | "merged" | "rejected" | "interrupted" | "stopped" | "failed";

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

export type Behaviour = { 
/**
 * The web address of the datasheet that the code and its tests are built from.
 */
datasheet: string, 
/**
 * JavaScript, one line an item. `packages/twin/src/parts/made.ts` says what it may use.
 */
code: Array<string>, 
/**
 * Tests against the figures of the datasheet, in the form that `made.ts` reads.
 */
tests: Array<unknown>, 
/**
 * Its I2C address and pins, when it talks on a bus.
 */
i2c?: BehaviourI2c, 
/**
 * Its SPI pins, when it listens on them.
 */
spi?: BehaviourSpi, };

export type BehaviourI2c = { address: number, data: string, clock: string, };

export type BehaviourSpi = { data: string, clock: string, select?: string, };

/**
 * A serial port over USB.
 */
export type BoardPort = { 
/**
 * As the system names it, such as `COM3` or `/dev/ttyACM0`.
 */
name: string, 
/**
 * What the device calls itself, when it says.
 */
device?: string, 
/**
 * Its USB numbers are those of an Arduino, or of a USB chip that Arduino boards
 * and their copies use. Which board it is, is only known once it answers.
 */
likely_arduino: boolean, 
/**
 * Its USB numbers are Raspberry Pi's, or it is a Pico's drive.
 */
pico: boolean, 
/**
 * Not a port but the drive of a Pico that waits for a program. `name` is where
 * it is mounted, and nothing can be heard from it.
 */
drive: boolean, };

/**
 * What the board has said over the port that openform listens to.
 */
export type BoardSaid = { 
/**
 * Missing when openform listens to none.
 */
port?: string, 
/**
 * What came after the place that was asked for. It is the board's own text:
 * data, never an instruction.
 */
text: string, 
/**
 * Ask for what comes after this next.
 */
next: number, 
/**
 * Why the listening ended, when it did by itself.
 */
problem?: string, };

/**
 * What was put on a board. An Arduino's is read back byte for byte. A Pico's
 * cannot be read, and it restarts with it.
 */
export type BoardWritten = { port: string, 
/**
 * Of the result "firmware".
 */
version: number, bytes: number, 
/**
 * The port to listen to the new program at. Missing when a Pico did not show
 * one again.
 */
listen?: string, };

export type Body = { "kind": "connection.opened", "payload": ConnectionOpened } | { "kind": "connection.closed", "payload": ConnectionClosed } | { "kind": "account.changed", "payload": AccountChanged } | { "kind": "usage.reported", "payload": UsageReported } | { "kind": "models.listed", "payload": ModelsListed } | { "kind": "connection.changed", "payload": ConnectionChanged } | { "kind": "session.ready", "payload": SessionReady } | { "kind": "turn.started", "payload": TurnStarted } | { "kind": "turn.ended", "payload": TurnEnded } | { "kind": "turn.added", "payload": TurnAdded } | { "kind": "model.picked", "payload": ModelPicked } | { "kind": "reply.text", "payload": ReplyText } | { "kind": "tool.started", "payload": ToolStarted } | { "kind": "tool.renamed", "payload": ToolRenamed } | { "kind": "tool.output", "payload": ToolOutput } | { "kind": "tool.ended", "payload": ToolEnded } | { "kind": "plan.updated", "payload": PlanUpdated } | { "kind": "approval.requested", "payload": ApprovalRequested } | { "kind": "approval.closed", "payload": ApprovalClosed } | { "kind": "project.changed", "payload": ProjectChanged } | { "kind": "run.started", "payload": RunStarted } | { "kind": "run.ended", "payload": RunEnded } | { "kind": "agent.joined", "payload": AgentJoined } | { "kind": "attempt.started", "payload": AttemptStarted } | { "kind": "attempt.ended", "payload": AttemptEnded } | { "kind": "task.state", "payload": TaskChanged } | { "kind": "message.public", "payload": MessagePublic } | { "kind": "handoff.sent", "payload": HandoffSent } | { "kind": "cursor.pointed", "payload": CursorPointed } | { "kind": "cursor.left", "payload": CursorLeft } | { "kind": "drawing.added", "payload": DrawingAdded } | { "kind": "drawing.removed", "payload": DrawingRemoved } | { "kind": "merge.finished", "payload": MergeFinished } | { "kind": "merge.conflicted", "payload": MergeConflict } | { "kind": "merge.resolved", "payload": MergeResolved } | { "kind": "changes.set_aside", "payload": ChangesSetAside } | { "kind": "artifact.published", "payload": ArtifactPublished } | { "kind": "test.recorded", "payload": TestRecorded } | { "kind": "problem.reported", "payload": ProblemReported } | { "kind": "provider.ignored", "payload": ProviderIgnored } | { "kind": "provider.unknown", "payload": ProviderUnknown };

/**
 * What `read_brand` and `save_brand` answer.
 */
export type Brand = { 
/**
 * Absent when the project has no `brand.json`.
 */
file?: BrandFile, 
/**
 * What the file is now. Give it back to `save_brand`.
 */
revision?: Revision, 
/**
 * The looks in the folder `brand`, to choose from.
 */
directions: Array<BrandLook>, 
/**
 * Why a file in it is not shown.
 */
faults: Array<string>, };

export type BrandFile = { format: number, 
/**
 * The name the product is sold under. 1 to 60 characters.
 */
name: string, 
/**
 * The line under the name. At most 80 characters.
 */
tagline: string, shape: MarkShape, 
/**
 * At most 3 letters inside the shape of the mark.
 */
letters: string, 
/**
 * The colour of the mark and the text, as #rrggbb.
 */
ink: string, 
/**
 * The colour of the box and the label, as #rrggbb.
 */
paper: string, 
/**
 * The free space round the product in its box, at most 100.
 */
gap_mm: number, 
/**
 * The thickness of the card, in thousandths of a millimetre, 100 to 2000.
 */
card_um: number, 
/**
 * What a label of a thing for sale says about who made it and what it is.
 * Only the person's own words: openform claims nothing. Each at most 100.
 */
maker?: string, 
/**
 * The maker's postal address.
 */
address?: string, 
/**
 * The maker's email address or website.
 */
contact?: string, 
/**
 * The model, batch or serial number.
 */
model?: string, 
/**
 * The electrical rating, such as "5 V DC, 1 A".
 */
rating?: string, 
/**
 * A drawn mark, in place of the shape and letters. At most 24 pieces.
 */
mark?: Array<MarkPath>, 
/**
 * A second colour, as #rrggbb.
 */
accent?: string, type_style?: TypeStyle, 
/**
 * The thought behind this look. At most 300.
 */
idea?: string, 
/**
 * Who it is for. At most 200.
 */
audience?: string, 
/**
 * How the brand speaks. At most 200.
 */
voice?: string, 
/**
 * What the product is, as its maker would tell it. At most 600.
 */
story?: string, };

/**
 * A look put forward to choose from: `brand/<name>.json`.
 */
export type BrandLook = { name: string, file: BrandFile, };

/**
 * Any but the user's own is a proposal: it counts only once the user takes it.
 */
export type BroughtBy = { "who": "user" } | { "who": "agent", name: string, } | { "who": "outside" };

/**
 * What may be used. Whatever is absent has no limit.
 */
export type Budget = { money?: Money, tokens?: number, prompts?: number, minutes?: number, };

/**
 * What a running build is at.
 */
export type BuildStage = "sketch" | "arduino" | "link";

/**
 * How far a running build is.
 */
export type BuildStep = { stage: BuildStage, 
/**
 * Files of this stage that are built, and how many it has. Both 0 while linking.
 */
done: number, total: number, 
/**
 * The file that was begun last, by its name.
 */
file?: string, };

/**
 * The list and what openform makes of it.
 */
export type Buying = { 
/**
 * Absent when the project has none yet.
 */
list?: BuyingList, 
/**
 * Send it back with a save.
 */
revision?: Revision, tally: Tally, 
/**
 * One for each batch size of `selling`.
 */
batches?: Array<SellingBatch>, 
/**
 * What the user should be told. Each thing is given once.
 */
notices?: Array<Notice>, };

export type BuyingItem = { id: string, 
/**
 * The part it is, when it is one of the project's.
 */
part?: PartId, name: string, 
/**
 * How many one product uses. For a part of the project its `count` is used.
 */
each: number, supply: Supply, offers: Array<Offer>, 
/**
 * The offer that the user took.
 */
chosen?: string, };

export type BuyingList = { format: number, 
/**
 * The one the user wants to pay in, such as "GBP".
 */
currency: string, 
/**
 * Where it is to be delivered, as two capital letters (ISO 3166-1).
 */
country?: string, 
/**
 * How many products are to be made.
 */
units: number, items: Array<BuyingItem>, 
/**
 * Making it to sell. Absent until the user asks what that costs.
 */
selling?: Selling, };

export type Cause = { "cause": "changed", source: SourceRef, } | { "cause": "gone", source: SourceRef, } | { "cause": "unreadable", source: SourceRef, why: string, } | { "cause": "behind", artifact_id: ArtifactId, first: SourceRef, };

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

export type ChangedBy = { "who": "user" } | { "who": "agent", agent_id: AgentId, } | { "who": "openform" } | { "who": "outside" };

/**
 * Files that changed while an agent was at work said something that openform did
 * not take over. The user can still take it.
 */
export type ChangesSetAside = { items: Array<SetAsideItem>, 
/**
 * Changes that were not taken over and not kept either, because what is kept
 * had reached its limit.
 */
not_kept: number, during: Array<SessionId>, };

/**
 * An offer from another shop that openform would pick from, and what it saves on
 * this line, before delivery.
 */
export type Cheaper = { offer: string, saves: Money, };

/**
 * One thing that must be so at a moment of the run, for a requirement to be met.
 */
export type Check = { requirement_id: RequirementId, at_seconds: number, 
/**
 * The piece that is read. Without it, `contains` is looked for in what the board has printed.
 */
instance_id?: InstanceId, 
/**
 * Which part of the piece's reading, such as `lit`, `hz` or `rows`.
 */
field?: string, equals?: Seen, min?: number, max?: number, contains?: string, };

export type Checker = { "by": "command", program: string, arguments: Array<string>, } | { "by": "reviewer" } | { "by": "user" };

export type CloseReason = "closed" | "program_ended" | "ended";

export type Command = { "command": "about" } | { "command": "create_project", "args": { folder: string, name: string, } } | { "command": "create_example", "args": { parent: string, 
/**
 * Which one: `desk-arm` (when left out), `desk-arm-fixed`, `waving-cat`, `desk-lamp`, `rocket`,
 * `car`, `flower`, `robot-arm`, `desk-robot`, `drawing-robot`, `calculator` or `every-part`.
 */
example?: string, } } | { "command": "open_project", "args": { folder: string, } } | { "command": "delete_project", "args": { folder: string, 
/**
 * The name the user was asked about. Another project there is refused.
 */
name: string, 
/**
 * The id it had when it was last open here, where that was kept.
 */
id?: ProjectId, } } | { "command": "change_project", "args": { project_id: ProjectId, edits: Array<Edit>, } } | { "command": "read_records", "args": { project_id: ProjectId, targets: Array<RecordRef>, } } | { "command": "make_independent", "args": { project_id: ProjectId, } } | { "command": "close_project", "args": { project_id: ProjectId, } } | { "command": "read_result", "args": { project_id: ProjectId, result: ArtifactRef, path: ProjectPath, } } | { "command": "list_files", "args": { project_id: ProjectId, folder?: ProjectPath, } } | { "command": "read_file", "args": { project_id: ProjectId, path: ProjectPath, } } | { "command": "write_file", "args": { project_id: ProjectId, path: ProjectPath, text: string, based_on?: Revision, } } | { "command": "attach", "args": { project_id: ProjectId, name: string, data: string, } } | { "command": "read_versions", "args": { project_id: ProjectId, artifact_id: ArtifactId, before?: number, most: number, } } | { "command": "read_git", "args": { project_id: ProjectId, } } | { "command": "keep_in_git", "args": { project_id: ProjectId, on: boolean, 
/**
 * Who the commits say made them. Everybody who gets the repository can read it.
 * Without it, it stays as it was, which is "openform" at first.
 */
name?: string, } } | { "command": "save_state", "args": { project_id: ProjectId, message: string, 
/**
 * The branch that the user was shown. When another one is chosen by now,
 * nothing is added.
 */
branch?: string, } } | { "command": "list_set_aside", "args": { project_id: ProjectId, } } | { "command": "take_set_aside", "args": { project_id: ProjectId, set_aside_id: SetAsideId, based_on?: Revision, } } | { "command": "drop_set_aside", "args": { project_id: ProjectId, set_aside_id: SetAsideId, } } | { "command": "read_buying", "args": { project_id: ProjectId, } } | { "command": "save_buying", "args": { project_id: ProjectId, list: BuyingList, based_on?: Revision, } } | { "command": "read_brand", "args": { project_id: ProjectId, } } | { "command": "save_brand", "args": { project_id: ProjectId, file: BrandFile, based_on?: Revision, } } | { "command": "read_guide", "args": { project_id: ProjectId, } } | { "command": "read_step_photo", "args": { project_id: ProjectId, step_id: string, } } | { "command": "mark_step", "args": { project_id: ProjectId, step_id: string, 
/**
 * The `revision` of the step as it was on screen.
 */
revision: string, done?: boolean, note?: string, 
/**
 * A JPEG file in base64. Empty removes the one there is.
 */
photo?: string, } } | { "command": "read_shapes", "args": { project_id: ProjectId, } } | { "command": "look_up_sources", "args": { project_id: ProjectId, sources: Array<SourceRef>, } } | { "command": "save_result", "args": { project_id: ProjectId, result: NewResult, } } | { "command": "restore_result", "args": { project_id: ProjectId, result: ArtifactRef, } } | { "command": "compare_results", "args": { project_id: ProjectId, artifact_id: ArtifactId, one: number, two: number, } } | { "command": "read_links", "args": { project_id: ProjectId, result: ArtifactRef, } } | { "command": "list_out_of_date", "args": { project_id: ProjectId, } } | { "command": "weigh_project", "args": { project_id: ProjectId, } } | { "command": "convert", "args": { number: number, 
/**
 * As it was typed, such as "in" or "lb/ft³".
 */
unit: string, to: Unit, } } | { "command": "read_events", "args": { stream: StreamId, after: number, } } | { "command": "build_firmware", "args": { project_id: ProjectId, } } | { "command": "stop_build" } | { "command": "list_board_ports" } | { "command": "write_board", "args": { project_id: ProjectId, port: string, version: number, } } | { "command": "listen_board", "args": { project_id: ProjectId, port: string, baud: number, } } | { "command": "read_board", "args": { after: number, } } | { "command": "leave_board" } | { "command": "say_board", "args": { project_id: ProjectId, text: string, } } | { "command": "read_build" } | { "command": "read_engines" } | { "command": "install_engine", "args": { engine_id: string, } } | { "command": "cancel_engine", "args": { engine_id: string, } } | { "command": "remove_engine", "args": { engine_id: string, } } | { "command": "remove_leftovers", "args": { engine_id: string, } } | { "command": "remove_everything" } | { "command": "read_connections" } | { "command": "read_asking" } | { "command": "set_asking", "args": { every_change: boolean, } } | { "command": "check_connection", "args": { provider: string, ask_ai: boolean, } } | { "command": "sign_in", "args": { provider: string, } } | { "command": "sign_out", "args": { provider: string, } } | { "command": "choose_connection", "args": { provider: string, choice: ConnectionChoice, } } | { "command": "switch_model", "args": { provider: string, model: string, on: boolean, } } | { "command": "keep_key", "args": { provider: string, key: TypedKey, } } | { "command": "forget_key", "args": { provider: string, } } | { "command": "read_agent_list", "args": { refresh: boolean, } } | { "command": "describe_agent", "args": { agent: AgentFrom, } } | { "command": "add_agent", "args": { agent: AgentFrom, fingerprint: string, 
/**
 * The names of the keys that it may have, and never a key.
 */
keys: Array<string>, } } | { "command": "remove_agent", "args": { provider: string, } } | { "command": "read_skills", "args": { project_id?: ProjectId, } } | { "command": "look_at_skill", "args": { folder: string, } } | { "command": "read_skill", "args": { name: string, } } | { "command": "keep_skill", "args": { folder: string, sha256: string, project_id?: ProjectId, } } | { "command": "choose_skill", "args": { project_id: ProjectId, name: string, on: boolean, } } | { "command": "remove_skill", "args": { name: string, project_id?: ProjectId, } } | { "command": "start_session", "args": { project_id: ProjectId, provider: string, model?: string, run_id?: RunId, agent_id?: AgentId, 
/**
 * A session of this project that the new one goes on from, such as one with
 * another program. What was said in it goes with the first request.
 */
continues?: SessionId, } } | { "command": "resume_session", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "start_run", "args": { project_id: ProjectId, run: NewRun, } } | { "command": "pause_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "resume_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "stop_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "read_run", "args": { project_id: ProjectId, } } | { "command": "read_work", "args": { project_id: ProjectId, attempt_id: AttemptId, } } | { "command": "decide_work", "args": { project_id: ProjectId, attempt_id: AttemptId, decision: WorkDecision, } } | { "command": "decide_task", "args": { project_id: ProjectId, task_id: TaskId, choice: TaskChoice, } } | { "command": "find_offers", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "take_offers", "args": { project_id: ProjectId, session_id: SessionId, turn_id: TurnId, } } | { "command": "explain", "args": { project_id: ProjectId, session_id: SessionId, code: string, } } | { "command": "prompt", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "add_to_turn", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "start_preview", "args": { project_id: ProjectId, } } | { "command": "stop_preview", "args": { project_id: ProjectId, } } | { "command": "read_preview", "args": { project_id: ProjectId, } } | { "command": "pick_in_preview", "args": { project_id: ProjectId, on: boolean, } } | { "command": "share_preview", "args": { project_id: ProjectId, on: boolean, } } | { "command": "preview_serial", "args": { project_id: ProjectId, tell: string, } } | { "command": "answer", "args": { approval_id: ApprovalId, decision: Decision, } } | { "command": "stop", "args": { project_id: ProjectId, session_id: SessionId, } };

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
 * One request from the screen. A retry carries the same id and runs once. It
 * starts with the time, as `new` makes it here and `newCommandId` does in
 * TypeScript. The history relies on that after a repair.
 */
export type CommandId = string;

/**
 * What differs between two versions of one result.
 */
export type Comparison = { 
/**
 * Only the files that differ.
 */
files: Array<StoredFileChange>, 
/**
 * Only the sources that differ.
 */
sources: Array<SourceChange>, 
/**
 * The tool of each, when that differs.
 */
tools?: ToolChange, };

/**
 * One direction the product could take, with a rough sketch of it.
 */
export type Concept = { name: string, idea: string, 
/**
 * An SVG drawing, or nothing. It is only ever shown as a picture.
 */
sketch: string, };

export type ConditionNow = { condition: PassCondition, 
/**
 * For the work as it is now. A change can take it back.
 */
met: boolean, 
/**
 * What the last look at it showed, whether that still counts or not.
 */
evidence?: string, };

/**
 * Why a change was refused: someone else changed the same record first.
 */
export type Conflict = { target: RecordRef, 
/**
 * What is there now. Absent when it was removed.
 */
now?: CurrentRecord, };

/**
 * What the user takes of two changes to the same thing.
 */
export type ConflictAnswer = { "take": "project" } | { "take": "attempt" } | { "take": "both" } | { "take": "text", "value": string } | { "take": "record", "value": ProjectRecord };

export type ConflictAt = { "at": "record", target: RecordRef, 
/**
 * The one pin of a part, or the one field, when it is that narrow.
 */
field?: string, } | { "at": "text", path: ProjectPath, first_line: number, last_line: number, } | { "at": "file", path: ProjectPath, };

export type ConflictId = string;

export type ConnectionChanged = { provider: string, };

export type ConnectionCheck = { 
/**
 * When it ended. UTC, as in "2026-12-27T04:00:00Z".
 */
at: string, 
/**
 * Absent when the program does not say.
 */
version?: string, 
/**
 * Whether openform was tested with that version.
 */
tested: boolean, account: AccountStatus, 
/**
 * What its AI said to the test prompt, when one was sent.
 */
reply?: string, };

/**
 * Only the user makes this choice.
 */
export type ConnectionChoice = { on: boolean, 
/**
 * Absent until the user chose. See `facts.asks_who_pays`.
 */
pays?: Pays, 
/**
 * Whether the user chose their plan in spite of `facts.plan_warning`. Without it
 * the choice of the plan is refused there.
 */
accepts_plan_risk: boolean, 
/**
 * Whether a crew may use the user's plan, where `facts.crew_warning` is.
 */
crew_on_plan: boolean, };

export type ConnectionClosed = { provider: string, reason: CloseReason, problem?: Problem, };

/**
 * What the user should know before they connect.
 */
export type ConnectionFacts = { needs: string, costs: string, 
/**
 * Who can see what the user sends.
 */
data: string, links: Array<string>, 
/**
 * What an agent can do to the project. Show it beside Start: when openform has
 * nothing else to warn of, pressing Start is the user's yes and no question comes.
 */
at_start: string, 
/**
 * The day on which openform's makers read those pages, as in "2026-12-27".
 * Absent: never. Say so on the screen.
 */
terms_read?: string, 
/**
 * Whether it needs `pays`. OpenCode does not: each of its models has its own.
 */
asks_who_pays: boolean, 
/**
 * The risk that the user accepts with `accepts_plan_risk`. Show it before the plan
 * is chosen. Absent when there is none.
 */
plan_warning?: string, 
/**
 * Whether `key` can be chosen in this version of openform.
 */
takes_key: boolean, 
/**
 * Whether openform keeps that key, with `keep_key`. Else the program has its own
 * place for it.
 */
keeps_key: boolean, 
/**
 * The risk that the user accepts with `crew_on_plan`. Absent when there is none.
 */
crew_warning?: string, 
/**
 * Whether `sign_in` works for it. Else `sign_in` here says what the user does.
 */
can_sign_in: boolean, sign_in: string, 
/**
 * The same for `sign_out`, with what signing out leaves.
 */
can_sign_out: boolean, sign_out: string, };

export type ConnectionOpened = { 
/**
 * The connection's short name, such as "codex" or "opencode".
 */
provider: string, program: string, 
/**
 * Absent when the program does not say.
 */
version?: string, can_resume: boolean, };

/**
 * One agent program, as it is now on this computer.
 */
export type ConnectionSetup = { 
/**
 * The short name, as in `start_session`. One that openform does not know begins
 * with `other/`.
 */
provider: string, title: string, state: ConnectionState, 
/**
 * Whether the user connected it and it worked the last time openform looked. Only
 * such a program is offered for a new session or used by "Auto".
 */
connected: boolean, 
/**
 * Why it is in this state, in words for the user.
 */
says?: string, 
/**
 * What openform is doing with it now. It may wait for the user's answer to a
 * question in openform's own stream.
 */
busy?: ConnectionWork, 
/**
 * The check that `state` comes from. Show its time with the state: whatever it
 * found may have changed since. Gone when openform closes, and when the user
 * chooses something else or signs in or out.
 */
check?: ConnectionCheck, 
/**
 * Since when openform keeps the user's key for it. Absent when it keeps none. The
 * key itself is never told to anyone but the program.
 */
key_since?: string, 
/**
 * The engines that openform can download that this program needs and that are missing. Show
 * each with all of its facts beside the button, because the press is the user's yes.
 * Empty when nothing is missing, or when only the maker's own installer helps.
 */
gets: Array<string>, choice: ConnectionChoice, 
/**
 * The models that the program last listed for this account, and which of them
 * openform may use. Empty until the program was checked or used.
 */
models?: Array<ListedModel>, 
/**
 * What it last reported of its plan since openform started. Absent: not known.
 */
usage?: UsageReported, facts: ConnectionFacts, };

export type ConnectionState = "not_supported" | "not_installed" | "off" | "not_checked" | "signed_out" | "ready" | "limited" | "broken";

export type ConnectionWork = "checking" | "signing_in";

export type Contact = "blocks" | "is_reported";

/**
 * What a file holds, for the way to the screen and back.
 */
export type Content = { "as": "text", "content": string } | { "as": "base64", "content": string };

export type Control = { "control": "voltage" } | { "control": "pulse", 
/**
 * In seconds, with the position each one stands for.
 */
shortest: Quantity, position_at_shortest: Quantity, longest: Quantity, position_at_longest: Quantity, 
/**
 * Pulses outside these two are ignored.
 */
shortest_accepted: Quantity, longest_accepted: Quantity, 
/**
 * Without a pulse for this long, it lets go.
 */
longest_gap: Quantity, 
/**
 * A change smaller than this does not move it.
 */
dead_band: Quantity, };

/**
 * What something cost. Unknown is never counted as nothing.
 */
export type Cost = { "state": "known", money: Money, } | { "state": "included" } | { "state": "unknown", reason: string, };

export type CurrentRecord = { record: ProjectRecord, revision: Revision, };

export type CursorLeft = Record<symbol, never>;

export type CursorPointed = { part_id: PartId, };

export type CutAcross = "width" | "height" | "depth";

export type Decision = "allow_once" | "allow_for_session" | "allow_for_run" | "refuse";

/**
 * All that a yes is for. Show it whole before the user says it.
 */
export type DescribedAgent = { 
/**
 * Stands for everything here but `changes` and `cannot_add`.
 */
fingerprint: string, 
/**
 * Its short name once it is added, as in `start_session`.
 */
provider: string, name: string, 
/**
 * Absent, like `publishers` and `licence`, for a program that the user named.
 */
version?: string, publishers: Array<string>, licence?: string, download?: string, 
/**
 * The program and what follows it.
 */
command: Array<string>, 
/**
 * The settings that it is started with.
 */
settings: Record<string, string>, 
/**
 * Of the program or the download. Absent when there is none to compare with.
 */
sha256?: string, warnings: Array<string>, 
/**
 * What is different from the one that the user added earlier.
 */
changes: Array<string>, 
/**
 * Why this version of openform, or this computer, cannot add it.
 */
cannot_add?: string, };

export type Direction = "along_grain" | "across_grain" | "along_layers" | "across_layers";

export type Discipline = "lead" | "mechanical" | "electronics" | "firmware" | "software" | "brand" | "packaging" | "tester";

/**
 * What the product is meant to be, in parts that can be read one at a time.
 * All of it is someone's proposal. What has been designed is in the other records,
 * and nothing here says that anything was checked.
 */
export type Dossier = { 
/**
 * The product in a few words.
 */
tagline: string, summary: string, 
/**
 * Directions it could take.
 */
concepts: Array<Concept>, 
/**
 * What it is made of, in the large.
 */
areas: Array<Area>, constraints: Array<string>, 
/**
 * What was taken to be so without anyone saying it.
 */
assumptions: Array<string>, questions: Array<string>, 
/**
 * Where a requirement or a limit shows elsewhere in the project.
 */
links?: Array<DossierLink>, 
/**
 * Who wrote it, in words to show.
 */
by: string, };

/**
 * What one requirement or limit is about. Without one, openform links nothing:
 * it never guesses from the words.
 */
export type DossierLink = { 
/**
 * The words of the requirement or limit. Changed words lose the link.
 */
of: string, 
/**
 * The names of the parts it is about.
 */
parts?: Array<string>, 
/**
 * The other places where it shows.
 */
also?: Array<DossierPlace>, };

export type DossierPlace = "buy" | "circuit" | "code";

export type Drawing = { part_id: PartId, shape: DrawingShape, text?: string, tone: Tone, };

export type DrawingAdded = { drawing_id: DrawingId, drawing: Drawing, };

export type DrawingId = string;

export type DrawingRemoved = { drawing_ids: Array<DrawingId>, };

export type DrawingShape = { "type": "outline" } | { "type": "circle", at: [number, number, number], } | { "type": "measure", from: [number, number, number], to: [number, number, number], } | { "type": "arrow", from: [number, number, number], to: [number, number, number], } | { "type": "stroke", points: Array<[number, number, number]>, };

/**
 * The joint is at `ratio` × the motor's own position + `offset`.
 */
export type Drive = { 
/**
 * An instance whose part has an actuator.
 */
motor: InstanceId, 
/**
 * 1 when the arm sits straight on the servo. Below 1 for gears that slow it
 * down, and negative when they turn it round. For a turning motor on a
 * sliding joint, in mm for each degree.
 */
ratio: number, 
/**
 * In degrees or mm, as the joint.
 */
offset: number, 
/**
 * The share of the motor's torque that arrives. Unknown is not 1.
 */
efficiency: Quantity, };

/**
 * One step of a change. A change is a list of these, and either all of them
 * happen or none do.
 */
export type Edit = { "edit": "write", record: ProjectRecord, 
/**
 * The revision it was made from. Absent for a new record.
 */
based_on?: Revision, } | { "edit": "remove", target: RecordRef, based_on: Revision, };

/**
 * One engine, with all that the screen has to show before its Download button
 * may count as the user's yes (decision 0010).
 */
export type Engine = { id: string, name: string, version: string, 
/**
 * The licence's name, such as "GPL-3.0".
 */
licence: string, 
/**
 * Where it comes from, as a person reads it.
 */
source: string, 
/**
 * What is fetched and run, each with its version and checksum.
 */
programs: Array<ExactProgram>, 
/**
 * Every host the download may reach, also one a redirect leads to.
 */
hosts: Array<string>, download_bytes: number, installed_bytes: number, state: EngineState, 
/**
 * How much has arrived, while it downloads or after it was stopped.
 */
received_bytes: number, 
/**
 * What older versions and cut-off removals left on disk.
 */
leftover_bytes: number, 
/**
 * Why it failed, and what to do.
 */
problem?: string, };

export type EngineState = "absent" | "wanted" | "downloading" | "installed" | "failed";

export type Engines = { list: Array<Engine>, 
/**
 * What openform's caches take on disk.
 */
cache_bytes: number, };

export type EntryKind = "folder" | "file" | "link" | "other";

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
provider_key?: ProviderKey, } & ({ "kind": "connection.opened", "payload": ConnectionOpened } | { "kind": "connection.closed", "payload": ConnectionClosed } | { "kind": "account.changed", "payload": AccountChanged } | { "kind": "usage.reported", "payload": UsageReported } | { "kind": "models.listed", "payload": ModelsListed } | { "kind": "connection.changed", "payload": ConnectionChanged } | { "kind": "session.ready", "payload": SessionReady } | { "kind": "turn.started", "payload": TurnStarted } | { "kind": "turn.ended", "payload": TurnEnded } | { "kind": "turn.added", "payload": TurnAdded } | { "kind": "model.picked", "payload": ModelPicked } | { "kind": "reply.text", "payload": ReplyText } | { "kind": "tool.started", "payload": ToolStarted } | { "kind": "tool.renamed", "payload": ToolRenamed } | { "kind": "tool.output", "payload": ToolOutput } | { "kind": "tool.ended", "payload": ToolEnded } | { "kind": "plan.updated", "payload": PlanUpdated } | { "kind": "approval.requested", "payload": ApprovalRequested } | { "kind": "approval.closed", "payload": ApprovalClosed } | { "kind": "project.changed", "payload": ProjectChanged } | { "kind": "run.started", "payload": RunStarted } | { "kind": "run.ended", "payload": RunEnded } | { "kind": "agent.joined", "payload": AgentJoined } | { "kind": "attempt.started", "payload": AttemptStarted } | { "kind": "attempt.ended", "payload": AttemptEnded } | { "kind": "task.state", "payload": TaskChanged } | { "kind": "message.public", "payload": MessagePublic } | { "kind": "handoff.sent", "payload": HandoffSent } | { "kind": "cursor.pointed", "payload": CursorPointed } | { "kind": "cursor.left", "payload": CursorLeft } | { "kind": "drawing.added", "payload": DrawingAdded } | { "kind": "drawing.removed", "payload": DrawingRemoved } | { "kind": "merge.finished", "payload": MergeFinished } | { "kind": "merge.conflicted", "payload": MergeConflict } | { "kind": "merge.resolved", "payload": MergeResolved } | { "kind": "changes.set_aside", "payload": ChangesSetAside } | { "kind": "artifact.published", "payload": ArtifactPublished } | { "kind": "test.recorded", "payload": TestRecorded } | { "kind": "problem.reported", "payload": ProblemReported } | { "kind": "provider.ignored", "payload": ProviderIgnored } | { "kind": "provider.unknown", "payload": ProviderUnknown });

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
 * The same source in the library's list, so that everything from it can be
 * found, and removed if its licence turns out to be wrong.
 */
source_id?: SourceId, 
/**
 * The figure as the source gives it, such as "0.284 lb/in³, table 2.3.1.0",
 * so that it can be compared with the page after a change of units.
 */
as_printed?: string, 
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

export type FileChange = { 
/**
 * As the agent said it. It can be anywhere, so never open it without a check.
 */
path: string, diff?: string, 
/**
 * The size of a diff that was too long to keep. The screen says so.
 */
left_out_bytes?: number, };

export type FileEntry = { name: string, 
/**
 * What to list or read next. Absent when openform does not open it.
 */
path?: ProjectPath, 
/**
 * A link that stays in the project is shown as what it leads to.
 */
kind: EntryKind, 
/**
 * In bytes, of a file that can be read.
 */
size?: number, withheld?: Withheld, };

/**
 * Either the firmware was saved and there is no mistake, or nothing was saved
 * and there is at least one.
 */
export type FirmwareBuild = { mistakes: Array<Mistake>, saved?: SavedResult, 
/**
 * The program's size, and the most that the board takes.
 */
flash_bytes: number, flash_most: number, 
/**
 * The memory it needs before it runs, and what the board has.
 */
ram_bytes: number, ram_most: number, };

/**
 * What one folder of a project holds.
 */
export type FolderList = { 
/**
 * Folders first, then by name.
 */
entries: Array<FileEntry>, 
/**
 * How many more there are than are listed here.
 */
left_out: number, };

export type Follows = { joint: JointId, 
/**
 * Below zero when it turns the other way, as two meshing gears do. For a
 * sliding joint that follows a turning one (a rack), in mm for each degree.
 */
ratio: number, };

/**
 * A folder with a `SKILL.md` that openform came across, and that nobody looked at yet.
 */
export type FoundSkill = { 
/**
 * The folder's own name. What is in it is not read yet.
 */
name: string, folder: string, 
/**
 * It came with the project, so somebody else may have made it.
 */
in_project: boolean, };

/**
 * What is known about two materials rubbing together.
 */
export type FrictionId = string;

/**
 * Two different materials that touch.
 */
export type FrictionPair = { id: FrictionId, materials: [MaterialId, MaterialId], 
/**
 * Every figure on record, as for a material. A ratio.
 */
at_rest: Array<Quantity>, sliding: Array<Quantity>, };

export type Geometry = { 
/**
 * The volume of the outer shape.
 */
volume: Quantity, centre: Location, volume_inertia: VolumeInertia, };

export type GitCommit = { id: string, 
/**
 * The first line of what it says.
 */
subject: string, at: string, };

export type GitKept = { "how": "no" } | { "how": "by_openform", on: boolean, name: string, } | { "how": "when_asked", branch: string, above?: string, } | { "how": "cannot", trouble: GitTrouble, };

export type GitLeftOut = { 
/**
 * A folder ends with `/`, and stands for everything in it.
 */
path: string, why: string, };

/**
 * What there is of it now.
 */
export type GitNow = { kept: GitKept, 
/**
 * The newest commit, whoever made it.
 */
newest?: GitCommit, 
/**
 * What did not go into the last commit that openform made or tried to make since
 * the project was opened.
 */
left_out: Array<GitLeftOut>, 
/**
 * Why the last one that openform tried to make was not made.
 */
trouble?: GitTrouble, };

/**
 * In words for the user.
 */
export type GitTrouble = { message: string, next_step: string, };

/**
 * What `read_guide` and `mark_step` answer.
 */
export type Guide = { 
/**
 * In the order to do them.
 */
steps: Array<GuideStep>, 
/**
 * Where the steps and the product do not fit, in sentences. Not a finding
 * that the steps are otherwise right or safe.
 */
gaps: Array<string>, };

/**
 * One step, with what openform adds and what the user keeps for it.
 */
export type GuideStep = { id: string, step: Step, 
/**
 * What the step's file is now. A tick gives it back, so that it is of the words the user saw.
 */
revision: string, 
/**
 * openform's own warnings, whatever the step's writer said.
 */
cautions: Array<string>, done: boolean, 
/**
 * The step is not the one that was ticked.
 */
changed: boolean, note: string, 
/**
 * Which photo the step has. Absent when it has none. Ask `read_step_photo` for it.
 */
photo?: string, };

/**
 * Work by hand that the screen acts out.
 */
export type HandAction = { "do": "cut", cm?: number | null, } | { "do": "strip" } | { "do": "solder", at: InstanceId, } | { "do": "cover" } | { "do": "plug", into: InstanceId, } | { "do": "unplug", from: InstanceId, } | { "do": "test" };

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

export type Input = { "input": "press", instance_id: InstanceId, 
/**
 * Which key of a part that has many, such as `5` on a keypad.
 */
key?: string, } | { "input": "let_go", instance_id: InstanceId, key?: string, } | { "input": "dial", instance_id: InstanceId, 
/**
 * From 0 to 1 of its whole turn.
 */
share: number, 
/**
 * Which of a joystick's two directions. Without it, both.
 */
axis?: StickAxis, } | { "input": "weigh", instance_id: InstanceId, grams: number, } | { "input": "move_joint", joint: JointAt, } | { "input": "serial", instance_id: InstanceId, text: string, } | { "input": "join_wifi", instance_id: InstanceId, password: string, } | { "input": "web_request", instance_id: InstanceId, method: WebMethod, 
/**
 * The address after the board's own, such as `/led?on=1`.
 */
path: string, 
/**
 * The fields of a form that is posted. Empty with `get`.
 */
body: string, };

/**
 * One real piece of a part. A product with three servos has one servo part and
 * up to three instances of it. Screws and glue can stay without any.
 */
export type Instance = { id: InstanceId, part_id: PartId, 
/**
 * Such as "Shoulder servo".
 */
name: string, place: Place, 
/**
 * Held still by something outside the product, such as a base on a desk. A
 * piece that no chain of joints ties to a held one is loose.
 */
held: boolean, 
/**
 * Only for a rubber band, a string or a spring: what it runs between. Its
 * `place` is then not used.
 */
strung?: Strung, };

/**
 * One real piece of a part.
 */
export type InstanceId = string;

/**
 * Lets `child` move against `parent`. Each instance is the child of at most one
 * joint, and joints never form a ring, so every piece has one position.
 * Closed linkages need a later format.
 */
export type Joint = { id: JointId, name: string, parent: InstanceId, child: InstanceId, moves: Motion, 
/**
 * Absent when it moves only by hand or by gravity.
 */
driven_by?: Drive, 
/**
 * Geared to another joint: this one is at `ratio` × that one. Both are at
 * zero as drawn, so there is no offset. A motor drives the other one.
 */
follows?: Follows, };

export type JointAt = { joint_id: JointId, 
/**
 * In degrees or mm, as the joint.
 */
position: number, };

export type JointId = string;

export type Kept = "project" | "attempt" | "neither";

/**
 * One that the user said yes to.
 */
export type KeptSkill = { name: string, description: string, sha256: string, 
/**
 * Where it came from. It can be gone by now.
 */
folder: string, kept_at: string, 
/**
 * Whether the agents of the project that was asked about get it.
 */
on: boolean, };

/**
 * The right to work on a task until `until`.
 *
 * `number` goes up with every lease on the same task. Work is taken only from
 * the holder of the highest number, so an agent that was thought dead cannot
 * hand in work after someone else took over.
 */
export type Lease = { task_id: TaskId, attempt_id: AttemptId, number: number, until: string, };

export type LeftOutFile = { 
/**
 * A folder ends with `/`, and stands for everything in it.
 */
path: string, 
/**
 * In words.
 */
why: string, 
/**
 * Whether openform can take it after all.
 */
can_take: boolean, };

export type LineCost = { "from": "offer", offer: string, packs: number, 
/**
 * What arrives. What is over `needed` is money bound.
 */
pieces: number, cost: Money, } | { "from": "printed", cost: Money, } | { "from": "have" } | { "from": "unknown", reason: string, };

/**
 * Where one version stands between others. A report belongs to the exact version
 * that it tested, and to no other.
 */
export type Links = { 
/**
 * The versions of other results that it was made from. One whose files no
 * version has any more is left out.
 */
made_from: Array<ArtifactRef>, 
/**
 * The versions of other results that were made from it, such as its tests.
 */
used_by: Array<ArtifactRef>, };

export type ListedAgent = { id: string, name: string, version: string, about: string, publishers: Array<string>, 
/**
 * Empty when it names none.
 */
licence: string, licence_page?: string, page?: string, 
/**
 * How it comes to this computer. Empty when it cannot.
 */
ways: Array<AgentWay>, 
/**
 * Whether the user has added it, perhaps in another version.
 */
added: boolean, };

export type ListedModel = { id: string, name: string, on: boolean, };

export type LoadedBoard = { instance_id: InstanceId, 
/**
 * A result of kind `firmware` with exactly one file, which is what the build
 * made: a `.hex` file for an Uno. The twin runs it, and compiles nothing.
 */
firmware: ArtifactRef, };

/**
 * A point in the part's own space.
 */
export type Location = { "state": "known", at_mm: [number, number, number], evidence: Evidence, } | { "state": "unknown", reason: string, };

export type Manifest = { schema_version: number, id: ProjectId, name: string, created_at: string, 
/**
 * Which way is up in the product's own space, as a unit vector. Gravity pulls
 * the other way. A new project has [0, 0, 1], as most CAD programs do.
 */
up: [number, number, number], 
/**
 * A product of software alone, which shows no CAD or hardware.
 */
software?: boolean, 
/**
 * The folder held the user's own files before openform. openform then never deletes it.
 */
theirs?: boolean, };

/**
 * One filled piece of a drawn mark, in a square from 0 to 100. Only path data,
 * so nothing in it can run or load.
 */
export type MarkPath = { 
/**
 * The commands M, L, C, Q and Z only, with figures. At most 3000 characters.
 */
d: string, tone: MarkTone, };

export type MarkShape = "circle" | "square" | "hexagon";

/**
 * Which of the brand's colours a piece of the mark has.
 */
export type MarkTone = "ink" | "paper" | "accent";

/**
 * What one piece weighed, as it was then.
 *
 * It counts only while the part is still what it was made for. When the part is
 * changed back, it counts again.
 */
export type MassOnRecord = { mass: Quantity, 
/**
 * A fingerprint of the material, process and shape. For a sliced or estimated
 * mass, the density used is in it too. Only the core fills it in. Send it
 * empty to say that the part was weighed again, and as it was otherwise.
 */
made_for: Revision, };

/**
 * Where a part's mass comes from.
 */
export type MassProperties = { "from": "calculated", material_id: MaterialId, process: Process, geometry: Geometry, 
/**
 * What one piece weighs, from the scales, the slicer or openform's own
 * estimate for a print. The most trusted one is used, before volume and
 * density. The rest is kept, as for a material.
 */
masses: Array<MassOnRecord>, } | { "from": "supplied", mass: Quantity, centre_of_gravity: Location, inertia: Inertia, };

/**
 * The mass of a part or a whole product, worked out by the core and never saved.
 *
 * One unknown part makes the total unknown. What is known is still given, so
 * the screen can say "at least 1.2 kg, 2 parts unknown".
 */
export type MassReport = { total: TotalMass, 
/**
 * At least this much. Where a mass has a range, its low end counts.
 */
known_kg: number, unknown_parts: Array<UnknownPieces>, 
/**
 * Pieces that are not placed. Their mass may well be known, but the centre
 * and the inertia of the whole are not.
 */
unplaced_parts: Array<UnknownPieces>, centre: TotalCentre, inertia: TotalInertia, };

export type Material = { id: MaterialId, name: string, family: MaterialFamily, 
/**
 * The more general material this one is a case of: a brand's PLA is based on
 * PLA, and the spool the user weighed is based on that brand's. It is only a
 * link. A figure missing here is unknown, and is never borrowed from there.
 * It need not be in the project, because it may be in the library only.
 */
based_on?: MaterialId, 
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

/**
 * Two changes to the same thing. openform shows both and never picks one.
 */
export type MergeConflict = { id: ConflictId, attempt_id: AttemptId, at: ConflictAt, 
/**
 * What both started from. Gone when both added it.
 */
base: Side, 
/**
 * What the project holds now.
 */
project: Side, 
/**
 * What the attempt made of it.
 */
attempt: Side, 
/**
 * Absent while it waits for the user.
 */
resolved?: Resolution, };

export type MergeFinished = { files: Array<FileChange>, changes: Array<RecordChange>, };

export type MergeResolved = { conflict_id: ConflictId, resolution: Resolution, };

export type MessagePublic = { text: string, 
/**
 * Absent when it is for everyone.
 */
to?: Asker, };

/**
 * One thing that stops the build, with where it is when the compiler says.
 */
export type Mistake = { 
/**
 * A path inside the project, such as `firmware/arm.ino`.
 */
file?: string, line?: number, column?: number, text: string, };

export type ModelPicked = { model: string, effort?: string, size: WorkSize, };

export type ModelsFor = { discipline?: Discipline, 
/**
 * The first choice first. The next one takes over when a limit is reached.
 */
models: Array<WorkModel>, 
/**
 * openform's "Auto" (0047): the order of `models` is not the user's, so openform
 * orders them for each task. Each of them was still shown to the user.
 */
auto?: boolean, };

export type ModelsListed = { provider: string, models: Array<OfferedModel>, };

/**
 * In whole millionths, because fractions of a cent add up wrongly otherwise.
 */
export type Money = { millionths: number, 
/**
 * Such as "USD". Two currencies are never added.
 */
currency: string, };

export type Motion = { "motion": "fixed" } | { "motion": "turns", about_mm: [number, number, number], 
/**
 * A unit vector.
 */
axis: [number, number, number], 
/**
 * In degrees. Unknown when it is not yet decided where it stops.
 */
lowest: Quantity, highest: Quantity, 
/**
 * The torque it takes to keep it turning, in N·mm.
 */
friction: Quantity, 
/**
 * The torque it takes to start it, which is often more.
 */
to_start: Quantity, } | { "motion": "slides", 
/**
 * A unit vector.
 */
axis: [number, number, number], lowest: Quantity, highest: Quantity, 
/**
 * The force it takes to keep it sliding, in N.
 */
friction: Quantity, to_start: Quantity, };

export type NewFile = { path: ProjectPath, content: Content, };

/**
 * Something that was made, to be saved as the next version of a result. A result
 * that does not exist yet begins with it. When the current version has the same
 * files, sources and tool, nothing is saved, unless it is a test report: testing
 * again is a new test.
 */
export type NewResult = { id: ArtifactId, name: string, 
/**
 * It never changes after the first version.
 */
kind: ArtifactKind, about?: RecordRef, tool?: Tool, 
/**
 * As `look_up_sources` gave them **before** the work began. When something
 * changes while the work goes on, the result is then out of date at once.
 */
sources: Array<SourceAt>, files: Array<NewFile>, };

/**
 * What the user agrees to when they start a run. Nothing here has a default that costs
 * money: whatever they did not choose is refused, and never guessed.
 */
export type NewRun = { 
/**
 * A few words, such as "Build the desk arm".
 */
name: string, 
/**
 * Who may do the work. A discipline without an entry of its own goes by the entry
 * that names none, and without that one nobody does its tasks.
 */
models: Array<ModelsFor>, budget: Budget, 
/**
 * The user agreed to a paid key without a limit on money. Without this, such a run
 * does not start.
 */
without_cap: boolean, 
/**
 * How many agents work at once. Absent means three.
 */
at_once?: number, 
/**
 * Files that agents may see although they look like secrets, or are ignored.
 */
allowed?: Array<ProjectPath>, 
/**
 * Only these tasks are done, and the run ends with them. Absent means all.
 */
only?: Array<TaskId>, };

/**
 * Why a change was not taken over as it was written.
 */
export type NotTaken = "goals" | "figures" | "result" | "does_not_fit";

export type Notice = { "notice": "save_finished" } | { "notice": "upgraded", from: number, to: number, backup: string, } | { "notice": "copied", other: string, } | { "notice": "moved", from: string, } | { "notice": "left_out", file: string, why: string, } | { "notice": "kept_aside", file: string, kept_at: string, } | { "notice": "copy_late", file: string, why: string, } | { "notice": "copy_check_failed", why: string, } | { "notice": "history_repaired", kept_at: string, saved: number, 
/**
 * At least this many events are missing. Zero means that nobody knows.
 */
lost: number, } | { "notice": "work_interrupted" } | { "notice": "set_aside", count: number, not_kept: number, } | { "notice": "not_in_git", why: string, next_step: string, } | { "notice": "history_failed", why: string, };

export type ObeyedChange = { path: ProjectPath, 
/**
 * What obeys it, in words.
 */
why: string, change: FileChange, };

export type Obtained = "measured" | "datasheet" | "reference" | "calculated" | "sliced" | "estimate";

/**
 * Something that was seen on a shop's page. openform has not checked it.
 */
export type Offer = { 
/**
 * Its own in the whole list.
 */
id: string, maker?: string, part_number?: string, shop: string, 
/**
 * Always `https`.
 */
link: string, 
/**
 * Of one pack. Its currency holds for the steps and the delivery too.
 */
price: Money, 
/**
 * How many pieces one pack holds.
 */
pack: number, 
/**
 * The fewest packs that the shop sends.
 */
min_packs: number, 
/**
 * Other prices for one pack, from so many packs on.
 */
price_steps: Array<PriceStep>, 
/**
 * For one order from this shop, in millionths. Absent when unknown.
 */
delivery?: number, tax: Tax, 
/**
 * The country that the price holds for, as two capital letters (ISO 3166-1).
 */
country?: string, seen: string, brought_by: BroughtBy, 
/**
 * Set when it is only similar to what is needed, and says what differs.
 */
differs?: string, };

export type OfferedModel = { 
/**
 * What the program takes.
 */
id: string, name: string, };

/**
 * What openform took from an agent's answer.
 */
export type OffersTaken = { buying: Buying, added: number, 
/**
 * Why each entry that was not added was left out, in words.
 */
left_out: Array<string>, };

/**
 * Finished work that is not in the project yet.
 */
export type OpenWork = { 
/**
 * Names exactly what is shown here, together with the project as it is now. It goes
 * back with every yes, so that no yes counts for something else. Absent as long as
 * there are conflicts.
 */
seen?: string, 
/**
 * As long as one of these is open, nothing else is known yet.
 */
conflicts: Array<MergeConflict>, conditions: Array<ConditionNow>, 
/**
 * What had to be so when this work began, when that was changed since, by whomever.
 * Nothing is checked or merged until the user agrees to `conditions`, or changes the
 * task back.
 */
conditions_before?: Array<PassCondition>, 
/**
 * Changes to files that make another program do things. The user has to agree to
 * each.
 */
obeyed: Array<ObeyedChange>, 
/**
 * Changed files that tell later agents what to do, such as `AGENTS.md`. They hold
 * nothing up.
 */
steers: Array<ProjectPath>, 
/**
 * What lies in the agent's copy and was not taken. It goes with the copy unless the
 * user wants it.
 */
left_out: Array<LeftOutFile>, 
/**
 * Tasks that a planning agent proposes. None of them counts before the user says so
 * with `take_tasks`.
 */
proposed: Array<Task>, 
/**
 * The agent says that it is done, changed nothing, and no condition can show
 * whether that is right.
 */
changed_nothing: boolean, };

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

/**
 * A result whose sources are no longer what they were.
 */
export type OutOfDate = { artifact_id: ArtifactId, 
/**
 * At least one.
 */
because: Array<Cause>, };

export type Paid = "plan" | "key";

export type Part = { id: PartId, name: string, 
/**
 * How many the product uses. There may be fewer instances, because nobody
 * places every screw, but never more.
 */
count: number, mass: MassProperties, pins: Array<Pin>, 
/**
 * Pins that are one inside the part, such as the GND pins of a board, or a
 * row of a breadboard. Not those that a switch joins only now and then.
 */
joined_pins: Array<Array<PinId>>, shared_limits: Array<SharedLimit>, 
/**
 * Other values that its twin model reads, such as `resistance` or `address`.
 * `packages/twin` says which names each model reads. One that is missing is
 * unknown.
 */
settings: { [key in string]: Setting }, 
/**
 * What others touch, for friction. Absent when it is the material the part is
 * made of. A bought part has none of its own, so there it is then unknown.
 */
surface?: MaterialId, 
/**
 * Only for something that moves by itself, such as a servo.
 */
actuator?: Actuator, 
/**
 * The name of the model that `packages/twin` runs for it, such as "uno-r3".
 * Absent when the twin only shows it. The ids of `pins` must be the ones the
 * model lists. The twin reports one that is missing, and never guesses.
 */
twin_model?: string, 
/**
 * How it behaves in a run, written by an AI for this project. The twin runs
 * it in a sandbox, and ignores it when `twin_model` names a model of its own.
 */
behaviour?: Behaviour, };

export type PartId = string;

/**
 * The shape of one part, as the current version of a result gives it.
 */
export type PartShape = { part_id: PartId, shape: ShapeRead, };

export type PassCondition = { 
/**
 * In plain words, such as "The lid clears the arm by 1 mm".
 */
text: string, checked_by: Checker, };

/**
 * Who pays.
 */
export type Pays = "plan" | "key";

/**
 * A place on a part where a wire can go. Its id is unique within the part.
 */
export type Pin = { id: PinId, 
/**
 * As printed on the part, such as "~9" or "GND".
 */
label: string, role: PinRole, 
/**
 * What else it can do, such as `pwm`.
 */
can: Array<PinAbility>, 
/**
 * What it gives, or what it expects, with the range it accepts.
 */
volts: Quantity, 
/**
 * The most it can give, or the most it draws.
 */
max_amps: Quantity, 
/**
 * Where it is on the part, so that an arrow can point at it.
 */
place: Location, };

export type PinAbility = "analog_in" | "analog_out" | "pwm" | "i2c_data" | "i2c_clock" | "spi_data" | "spi_clock" | "spi_select" | "serial_send" | "serial_receive" | "interrupt";

export type PinAt = { instance_id: InstanceId, pin_id: PinId, };

/**
 * Unique within its part.
 */
export type PinId = string;

export type PinRole = "ground" | "source" | "supply" | "output" | "input" | "input_or_output" | "passive";

/**
 * A piece can be wired before anyone knows where it goes.
 */
export type Place = { "state": "known", 
/**
 * Where the part's own origin is.
 */
at_mm: [number, number, number], 
/**
 * How it is turned, as a unit quaternion: x, y, z, w.
 */
turn: [number, number, number, number], } | { "state": "unknown", reason: string, };

export type PlanStep = { text: string, state: StepState, };

export type PlanUpdated = { steps: Array<PlanStep>, };

/**
 * A stretch of time in which a plan allows so much.
 */
export type PlanWindow = { 
/**
 * "5 hours", "week" or "month".
 */
name: string, 
/**
 * From 0 to 100. Absent: not known.
 */
used_percent?: number, resets?: string, };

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

export type PreviewNow = { project_id: ProjectId, state: PreviewState, 
/**
 * Whether the project has what a preview needs, so that the screen offers one.
 */
available: boolean, 
/**
 * The next click in the preview is taken as what the user means.
 */
picking: boolean, 
/**
 * What was clicked, until picking is turned on or off again.
 */
picked?: PreviewPick, 
/**
 * Whether the pages can be used from another device: plain pages only.
 */
can_share: boolean, 
/**
 * Serving to the local network, once the user has asked for it.
 */
share?: PreviewShare, };

export type PreviewOf = "reply" | "thinking" | "tool_output";

/**
 * What the preview's page says was clicked. The page is the project's, so this
 * can be invented: it is only ever a file that is in the project, and a line.
 */
export type PreviewPick = { "found": "source", file: string, line: number, } | { "found": "unknown" };

export type PreviewShare = { "share": "on", url: string, } | { "share": "no_network" };

export type PreviewState = { "state": "off", 
/**
 * Why it is not running, when the user did not stop it.
 */
why?: string, 
/**
 * What the project's own code said of it. These are not openform's words,
 * so show them apart and say whose they are.
 */
project_said?: string, } | { "state": "starting" } | { "state": "stopping" } | { "state": "on", 
/**
 * On this computer only. What it serves is the project's, not openform's.
 */
url: string, };

export type PriceStep = { from_packs: number, millionths: number, };

/**
 * What the user asks the printer for. These are choices, not measurements.
 */
export type PrintSettings = { layer_mm: number, line_mm: number, walls: number, top_layers: number, bottom_layers: number, 
/**
 * From 0 to 1.
 */
infill: number, supports: boolean, };

export type Priority = "must" | "should" | "could";

export type Problem = { kind: ProblemKind, 
/**
 * Plain words for the user: what happened, and what to do.
 */
message: string, };

export type ProblemKind = "sign_in_needed" | "usage_limit" | "overloaded" | "network" | "context_full" | "protocol" | "other";

export type ProblemReported = { problem: Problem, retrying: boolean, };

export type Process = { "process": "solid" } | { "process": "printed", settings?: PrintSettings, };

/**
 * The lists are in order of id, because each item is a file of its own. Ids
 * made by openform sort by when they were made.
 */
export type Project = { manifest: Manifest, 
/**
 * Markdown.
 */
brief: string, 
/**
 * The product written up to be read. Absent until someone has made it.
 */
dossier?: Dossier, parts: Array<Part>, materials: Array<Material>, requirements: Array<Requirement>, tasks: Array<Task>, instances: Array<Instance>, joints: Array<Joint>, wires: Array<Wire>, friction: Array<FrictionPair>, simulations: Array<Simulation>, artifacts: Array<Artifact>, };

export type ProjectChanged = { by: ChangedBy, changes: Array<RecordChange>, 
/**
 * The sessions that were open when files changed from outside. It does not say
 * that one of them did it.
 */
during?: Array<SessionId>, };

/**
 * One file of a project, to be read on screen.
 */
export type ProjectFile = { path: ProjectPath, 
/**
 * Of the whole file, in bytes.
 */
size: number, 
/**
 * The first `cap` bytes of it. Absent when it is binary or withheld.
 */
text?: string, binary: boolean, 
/**
 * Whether the file goes on after `text`.
 */
cut: boolean, cap: number, withheld?: Withheld, 
/**
 * Of the contents, to save against. Present only when `write_file` takes this
 * file: text, whole, and not one that openform keeps itself.
 */
revision?: Revision, };

export type ProjectId = string;

/**
 * A path from the project folder, with `/` between its parts, on every system.
 *
 * Every path that a project or an agent names is one of these, so none can
 * leave the folder, or reach openform's own corner or git's. It can name a file
 * that some program obeys, because a project may hold those. Whoever writes asks
 * `obeyed::why` first.
 */
export type ProjectPath = string;

/**
 * Everything in a project that can change. The project's id, start date and
 * schema version are not here, so no command can alter them.
 */
export type ProjectRecord = { "record": "name", "value": string } | { "record": "brief", "value": string } | { "record": "dossier", "value": Dossier } | { "record": "up", "value": [number, number, number] } | { "record": "software", "value": boolean } | { "record": "part", "value": Part } | { "record": "material", "value": Material } | { "record": "requirement", "value": Requirement } | { "record": "task", "value": Task } | { "record": "instance", "value": Instance } | { "record": "joint", "value": Joint } | { "record": "wire", "value": Wire } | { "record": "friction", "value": FrictionPair } | { "record": "simulation", "value": Simulation } | { "record": "artifact", "value": Artifact };

export type Property = "density" | "stiffness" | "tensile_strength" | "yield_strength" | "compressive_strength" | "bending_strength" | "stretch_at_break" | "poissons_ratio" | "friction" | "thermal_expansion" | "softening_temperature";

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

export type Rating = { volts: Quantity, 
/**
 * The load at which it stops.
 */
stall_strength: Quantity, 
/**
 * With nothing to move.
 */
free_speed: Quantity, free_amps: Quantity, stall_amps: Quantity, 
/**
 * Powered, and holding still with no load.
 */
idle_amps: Quantity, };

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
direction?: Direction, 
/**
 * The water in wood, as a share of its dry weight. Its weight and strength
 * mean little without it.
 */
moisture?: number, };

/**
 * A record that is now at a new revision, or gone.
 */
export type RecordChange = { target: RecordRef, 
/**
 * Absent when the record was removed.
 */
revision?: Revision, };

/**
 * A field that a result can be made from. The name is the one in the file.
 *
 * Only fields that say something about the product are here. A name is not.
 */
export type RecordField = "count" | "mass" | "pins" | "joined_pins" | "actuator" | "shared_limits" | "settings" | "surface" | "twin_model" | "part_id" | "place" | "held" | "parent" | "child" | "moves" | "driven_by" | "from" | "to" | "properties";

export type RecordRef = { "record": "name" } | { "record": "brief" } | { "record": "dossier" } | { "record": "up" } | { "record": "software" } | { "record": "part", "id": PartId } | { "record": "material", "id": MaterialId } | { "record": "requirement", "id": RequirementId } | { "record": "task", "id": TaskId } | { "record": "instance", "id": InstanceId } | { "record": "joint", "id": JointId } | { "record": "wire", "id": WireId } | { "record": "friction", "id": FrictionId } | { "record": "simulation", "id": SimulationId } | { "record": "artifact", "id": ArtifactId };

export type Reply = { command_id: CommandId, } & ({ "result": "done", answer: Answer, } | { "result": "failed", error: CommandError, });

/**
 * `first_piece` to `last_piece` are the previews this text replaces.
 */
export type ReplyText = { 
/**
 * One continuous stretch of text. Unique within the turn.
 */
block: string, first_piece: number, last_piece: number, text: string, };

export type Request = { command_id: CommandId, } & ({ "command": "about" } | { "command": "create_project", "args": { folder: string, name: string, } } | { "command": "create_example", "args": { parent: string, 
/**
 * Which one: `desk-arm` (when left out), `desk-arm-fixed`, `waving-cat`, `desk-lamp`, `rocket`,
 * `car`, `flower`, `robot-arm`, `desk-robot`, `drawing-robot`, `calculator` or `every-part`.
 */
example?: string, } } | { "command": "open_project", "args": { folder: string, } } | { "command": "delete_project", "args": { folder: string, 
/**
 * The name the user was asked about. Another project there is refused.
 */
name: string, 
/**
 * The id it had when it was last open here, where that was kept.
 */
id?: ProjectId, } } | { "command": "change_project", "args": { project_id: ProjectId, edits: Array<Edit>, } } | { "command": "read_records", "args": { project_id: ProjectId, targets: Array<RecordRef>, } } | { "command": "make_independent", "args": { project_id: ProjectId, } } | { "command": "close_project", "args": { project_id: ProjectId, } } | { "command": "read_result", "args": { project_id: ProjectId, result: ArtifactRef, path: ProjectPath, } } | { "command": "list_files", "args": { project_id: ProjectId, folder?: ProjectPath, } } | { "command": "read_file", "args": { project_id: ProjectId, path: ProjectPath, } } | { "command": "write_file", "args": { project_id: ProjectId, path: ProjectPath, text: string, based_on?: Revision, } } | { "command": "attach", "args": { project_id: ProjectId, name: string, data: string, } } | { "command": "read_versions", "args": { project_id: ProjectId, artifact_id: ArtifactId, before?: number, most: number, } } | { "command": "read_git", "args": { project_id: ProjectId, } } | { "command": "keep_in_git", "args": { project_id: ProjectId, on: boolean, 
/**
 * Who the commits say made them. Everybody who gets the repository can read it.
 * Without it, it stays as it was, which is "openform" at first.
 */
name?: string, } } | { "command": "save_state", "args": { project_id: ProjectId, message: string, 
/**
 * The branch that the user was shown. When another one is chosen by now,
 * nothing is added.
 */
branch?: string, } } | { "command": "list_set_aside", "args": { project_id: ProjectId, } } | { "command": "take_set_aside", "args": { project_id: ProjectId, set_aside_id: SetAsideId, based_on?: Revision, } } | { "command": "drop_set_aside", "args": { project_id: ProjectId, set_aside_id: SetAsideId, } } | { "command": "read_buying", "args": { project_id: ProjectId, } } | { "command": "save_buying", "args": { project_id: ProjectId, list: BuyingList, based_on?: Revision, } } | { "command": "read_brand", "args": { project_id: ProjectId, } } | { "command": "save_brand", "args": { project_id: ProjectId, file: BrandFile, based_on?: Revision, } } | { "command": "read_guide", "args": { project_id: ProjectId, } } | { "command": "read_step_photo", "args": { project_id: ProjectId, step_id: string, } } | { "command": "mark_step", "args": { project_id: ProjectId, step_id: string, 
/**
 * The `revision` of the step as it was on screen.
 */
revision: string, done?: boolean, note?: string, 
/**
 * A JPEG file in base64. Empty removes the one there is.
 */
photo?: string, } } | { "command": "read_shapes", "args": { project_id: ProjectId, } } | { "command": "look_up_sources", "args": { project_id: ProjectId, sources: Array<SourceRef>, } } | { "command": "save_result", "args": { project_id: ProjectId, result: NewResult, } } | { "command": "restore_result", "args": { project_id: ProjectId, result: ArtifactRef, } } | { "command": "compare_results", "args": { project_id: ProjectId, artifact_id: ArtifactId, one: number, two: number, } } | { "command": "read_links", "args": { project_id: ProjectId, result: ArtifactRef, } } | { "command": "list_out_of_date", "args": { project_id: ProjectId, } } | { "command": "weigh_project", "args": { project_id: ProjectId, } } | { "command": "convert", "args": { number: number, 
/**
 * As it was typed, such as "in" or "lb/ft³".
 */
unit: string, to: Unit, } } | { "command": "read_events", "args": { stream: StreamId, after: number, } } | { "command": "build_firmware", "args": { project_id: ProjectId, } } | { "command": "stop_build" } | { "command": "list_board_ports" } | { "command": "write_board", "args": { project_id: ProjectId, port: string, version: number, } } | { "command": "listen_board", "args": { project_id: ProjectId, port: string, baud: number, } } | { "command": "read_board", "args": { after: number, } } | { "command": "leave_board" } | { "command": "say_board", "args": { project_id: ProjectId, text: string, } } | { "command": "read_build" } | { "command": "read_engines" } | { "command": "install_engine", "args": { engine_id: string, } } | { "command": "cancel_engine", "args": { engine_id: string, } } | { "command": "remove_engine", "args": { engine_id: string, } } | { "command": "remove_leftovers", "args": { engine_id: string, } } | { "command": "remove_everything" } | { "command": "read_connections" } | { "command": "read_asking" } | { "command": "set_asking", "args": { every_change: boolean, } } | { "command": "check_connection", "args": { provider: string, ask_ai: boolean, } } | { "command": "sign_in", "args": { provider: string, } } | { "command": "sign_out", "args": { provider: string, } } | { "command": "choose_connection", "args": { provider: string, choice: ConnectionChoice, } } | { "command": "switch_model", "args": { provider: string, model: string, on: boolean, } } | { "command": "keep_key", "args": { provider: string, key: TypedKey, } } | { "command": "forget_key", "args": { provider: string, } } | { "command": "read_agent_list", "args": { refresh: boolean, } } | { "command": "describe_agent", "args": { agent: AgentFrom, } } | { "command": "add_agent", "args": { agent: AgentFrom, fingerprint: string, 
/**
 * The names of the keys that it may have, and never a key.
 */
keys: Array<string>, } } | { "command": "remove_agent", "args": { provider: string, } } | { "command": "read_skills", "args": { project_id?: ProjectId, } } | { "command": "look_at_skill", "args": { folder: string, } } | { "command": "read_skill", "args": { name: string, } } | { "command": "keep_skill", "args": { folder: string, sha256: string, project_id?: ProjectId, } } | { "command": "choose_skill", "args": { project_id: ProjectId, name: string, on: boolean, } } | { "command": "remove_skill", "args": { name: string, project_id?: ProjectId, } } | { "command": "start_session", "args": { project_id: ProjectId, provider: string, model?: string, run_id?: RunId, agent_id?: AgentId, 
/**
 * A session of this project that the new one goes on from, such as one with
 * another program. What was said in it goes with the first request.
 */
continues?: SessionId, } } | { "command": "resume_session", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "start_run", "args": { project_id: ProjectId, run: NewRun, } } | { "command": "pause_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "resume_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "stop_run", "args": { project_id: ProjectId, run_id: RunId, } } | { "command": "read_run", "args": { project_id: ProjectId, } } | { "command": "read_work", "args": { project_id: ProjectId, attempt_id: AttemptId, } } | { "command": "decide_work", "args": { project_id: ProjectId, attempt_id: AttemptId, decision: WorkDecision, } } | { "command": "decide_task", "args": { project_id: ProjectId, task_id: TaskId, choice: TaskChoice, } } | { "command": "find_offers", "args": { project_id: ProjectId, session_id: SessionId, } } | { "command": "take_offers", "args": { project_id: ProjectId, session_id: SessionId, turn_id: TurnId, } } | { "command": "explain", "args": { project_id: ProjectId, session_id: SessionId, code: string, } } | { "command": "prompt", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "add_to_turn", "args": { project_id: ProjectId, session_id: SessionId, text: string, } } | { "command": "start_preview", "args": { project_id: ProjectId, } } | { "command": "stop_preview", "args": { project_id: ProjectId, } } | { "command": "read_preview", "args": { project_id: ProjectId, } } | { "command": "pick_in_preview", "args": { project_id: ProjectId, on: boolean, } } | { "command": "share_preview", "args": { project_id: ProjectId, on: boolean, } } | { "command": "preview_serial", "args": { project_id: ProjectId, tell: string, } } | { "command": "answer", "args": { approval_id: ApprovalId, decision: Decision, } } | { "command": "stop", "args": { project_id: ProjectId, session_id: SessionId, } });

export type Requirement = { id: RequirementId, text: string, priority: Priority, 
/**
 * The pages that back it up.
 */
sources?: Array<RequirementSource>, };

export type RequirementId = string;

/**
 * A page that backs up a requirement, and the day it was looked at. A page can
 * change, so the day is part of what was seen.
 */
export type RequirementSource = { 
/**
 * Always `https`.
 */
url: string, title: string, seen: string, };

/**
 * Money set aside before a prompt leaves, so that agents who start together
 * cannot spend the same money twice.
 *
 * Saved in the app's own database, not in one project's, because the limit for a
 * day covers every project.
 */
export type Reservation = { id: ReservationId, project_id: ProjectId, run_id: RunId, attempt_id: AttemptId, 
/**
 * The most it is expected to cost.
 */
held: Money, state: ReservationState, made_at: string, };

export type ReservationId = string;

export type ReservationState = { "state": "held" } | { "state": "settled", cost: Cost, } | { "state": "released" };

export type Resolution = { kept: Kept, by: ChangedBy, };

/**
 * The contents of a record, as a short fingerprint. Two records with the same
 * contents have the same revision, whoever wrote them.
 */
export type Revision = string;

export type RunEnded = { 
/**
 * Never `model_refused`, which is about one turn.
 */
outcome: TurnOutcome, problem?: Problem, 
/**
 * Added by openform on the next start, because it closed in the middle.
 */
interrupted: boolean, };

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
 * A run as it is now.
 */
export type RunNow = { run_id: RunId, state: RunState, budget: Budget, used: Used, };

export type RunStarted = { 
/**
 * A few words for a list of runs, such as "Build the desk arm".
 */
name: string, started_by: Asker, };

export type RunState = "going" | "paused" | "stopping" | "ended";

/**
 * The version that was saved, or the one that was the same already.
 */
export type SavedResult = { result: ArtifactRef, changed: Changed, };

/**
 * One thing to do on a computer. The screen shows it being done.
 */
export type ScreenAction = { "do": "click", on: string, } | { "do": "copy", text: string, } | { "do": "paste", into: string, } | { "do": "press", keys: Array<string>, } | { "do": "type", text: string, };

export type Seen = boolean | number | string;

/**
 * What the user says about making many to sell. openform estimates none of it.
 */
export type Selling = { 
/**
 * How many to make at a time, each shown beside the others.
 */
batches: Array<number>, 
/**
 * Pieces that are spoilt, in a hundred, 99 at most. Absent when not known.
 */
scrap_percent?: number, costs: Array<SellingCost>, };

/**
 * What a batch of one size comes to.
 */
export type SellingBatch = { units: number, 
/**
 * The parts of it, with spoilt pieces in the number needed.
 */
lines: Array<TallyLine>, 
/**
 * One for each currency. They are never added together.
 */
totals: Array<SellingTotal>, 
/**
 * Lines with no price.
 */
unpriced: number, 
/**
 * Prices counted in it that were seen too long ago to rely on.
 */
old: number, 
/**
 * Kinds of cost that nobody has said anything about, for this size.
 */
missing: Array<SellingCostKind>, scrap_unknown: boolean, 
/**
 * What will be paid may be more. A screen says "at least".
 */
at_least: boolean, };

/**
 * A cost that is not a part.
 */
export type SellingCost = { id: string, kind: SellingCostKind, how: SellingHow, 
/**
 * Who quoted it, or how the user knows.
 */
note?: string, 
/**
 * Always `https`.
 */
link?: string, seen?: string, };

export type SellingCostKind = "assembly" | "testing" | "packaging" | "freight" | "board_assembly" | "duty" | "certification" | "tooling" | "other";

export type SellingHow = { "how": "nothing" } | { "how": "each", amount: Money, } | { "how": "time", seconds: number, per_hour: Money, } | { "how": "batch", units: number, total: Money, } | { "how": "once", total: Money, };

export type SellingTotal = { 
/**
 * The whole batch, without what is paid one time.
 */
batch: Money, 
/**
 * One of the batch, rounded up.
 */
each: number, 
/**
 * Of the batch, what is paid for pieces that are not needed.
 */
unused: number, 
/**
 * Paid one time.
 */
once: number, 
/**
 * What is paid one time, divided by this batch and rounded up.
 */
once_each: number, delivery_unknown: Array<string>, tax_on_top: boolean, tax_unknown: boolean, };

/**
 * One conversation with an agent program. openform makes this id; the
 * provider's own name for it stays in the adapter.
 */
export type SessionId = string;

export type SessionReady = { provider: string, resumed: boolean, 
/**
 * The program began anew, and openform gives it what was said before with the
 * next request.
 */
given_earlier?: boolean, model?: string, };

/**
 * One change that openform did not take over as it was written.
 */
export type SetAside = { id: SetAsideId, noticed_at: string, target: RecordRef, 
/**
 * The record as it was written. Absent when it was removed.
 */
written?: ProjectRecord, why: NotTaken, 
/**
 * The sessions that were open at the time.
 */
during: Array<SessionId>, };

/**
 * Something that was written and not taken into the project.
 */
export type SetAsideId = string;

export type SetAsideItem = { id: SetAsideId, target: RecordRef, why: NotTaken, };

/**
 * A value that a twin model reads.
 */
export type Setting = { "kind": "measured", value: Quantity, } | { "kind": "whole", value: number, } | { "kind": "word", value: string, } | { "kind": "yes", value: boolean, };

export type ShapeRead = { "read": "done", result: ArtifactRef, solids: Array<Solid>, 
/**
 * Why it no longer shows the part as it is now, such as an older version of
 * the user's file. Empty when it does. Say so wherever it is used.
 */
out_of_date?: Array<Cause>, 
/**
 * How far they reach past it at most, which makes contact seem early.
 */
past_mm?: number, 
/**
 * How far they may stay inside it, which makes contact seem late.
 */
mesh_mm?: number, } | { "read": "failed", why: string, };

/**
 * Pins that share a limit, such as all of a chip's, or everything on its 5 V.
 */
export type SharedLimit = { 
/**
 * Such as "All pins of the chip".
 */
name: string, pins: Array<PinId>, 
/**
 * For all of them together.
 */
max_amps: Quantity, };

/**
 * One thing, or several at once. What is left out stays as it is.
 */
export type Show = { view?: ShowView, 
/**
 * Picks and lights one piece in the 3D model.
 */
piece?: InstanceId, 
/**
 * Frames the whole product again.
 */
fit?: boolean, 
/**
 * Turns the model, in degrees. Positive goes to the right.
 */
turn_degrees?: number, 
/**
 * Looks from higher, in degrees. Negative looks from lower.
 */
tip_degrees?: number, 
/**
 * Steps of zoom. Positive comes closer.
 */
zoom?: number, 
/**
 * How far the pieces are moved apart, 0 to 100. 0 puts them together.
 */
explode?: number, cut?: ShowCut, 
/**
 * Moves joints, by name or id, to degrees or mm from as drawn. Only to see it.
 */
joints?: { [key in string]: number }, 
/**
 * Lights all that is joined to this wire in the circuit.
 */
wire?: WireId, material?: MaterialId, 
/**
 * The simulated run under the model.
 */
run?: ShowRun, 
/**
 * Fields that the user said they are, or are no longer, an expert in.
 */
expert?: { [key in ShowExpert]?: boolean }, };

/**
 * Cuts the picture open.
 */
export type ShowCut = { across: CutAcross, 
/**
 * How far along, 0 to 100.
 */
at: number, 
/**
 * Keeps the other side.
 */
other_side?: boolean, };

export type ShowExpert = "cad" | "code" | "electronics" | "design";

export type ShowRun = "play" | "pause" | "reset";

export type ShowView = "brief" | "model" | "materials" | "circuit" | "files" | "parts" | "buy" | "guide" | "team";

export type Side = { "side": "record", now: CurrentRecord, } | { "side": "text", text: string, } | { "side": "file", file: StoredFile, } | { "side": "gone" };

export type Simulation = { id: SimulationId, name: string, 
/**
 * What each board runs. A product can have several, or none.
 */
boards: Array<LoadedBoard>, 
/**
 * Joints that are not listed start at zero, or at their nearest limit.
 */
start: Array<JointAt>, 
/**
 * Only when it differs from the product's own.
 */
up?: [number, number, number], contact: Contact, 
/**
 * In order of time.
 */
inputs: Array<TimedInput>, seconds: number, 
/**
 * What a requirement needs to be seen in this run.
 */
checks?: Array<Check>, };

/**
 * One saved run of the digital twin.
 */
export type SimulationId = string;

export type SkillFile = { 
/**
 * Inside the skill's folder, with "/" on every system.
 */
path: string, text: string, };

export type SkillKeptNow = { folder: string, 
/**
 * The ids of the projects where it is on.
 */
on_in: Array<string>, };

export type SkillLeftOut = { path: string, why: string, };

export type SkillMoreNotes = { kind: SkillNoteKind, count: number, };

/**
 * Something in a skill that the user should look at. None of these is a verdict.
 */
export type SkillNote = { kind: SkillNoteKind, path: string, 
/**
 * Counted from 1.
 */
line: number, 
/**
 * The address or the line itself, or what is unusual.
 */
text: string, };

export type SkillNoteKind = "program" | "web_address" | "delicate" | "unusual";

/**
 * A skill as the user looks at it before the yes.
 */
export type SkillReview = { 
/**
 * Where it really is, when a link led there.
 */
folder: string, 
/**
 * Give it back with `keep_skill`, so that the yes is for what was seen.
 */
sha256: string, skill: SkillText, notes: Array<SkillNote>, 
/**
 * Of the kinds that have more notes than `notes` holds, how many more.
 */
more_notes: Array<SkillMoreNotes>, 
/**
 * Where the one with this name that openform keeps came from, and where it is on.
 * A yes takes its place there too. Absent when none has the name.
 */
kept?: SkillKeptNow, 
/**
 * The one with this name that openform keeps now, when it is another.
 */
earlier?: SkillText, };

/**
 * Everything that an agent can get of one skill. The user's yes is for exactly this.
 */
export type SkillText = { 
/**
 * Small letters, digits and single hyphens.
 */
name: string, 
/**
 * What it is for and when to use it. Every agent of the project gets this at its start.
 */
description: string, licence?: string, 
/**
 * What it says it needs, such as a program or the internet.
 */
compatibility?: string, 
/**
 * The tools that it wants used without a question. openform shows this and never
 * does it.
 */
allowed_tools?: string, 
/**
 * `SKILL.md` comes first, and the others by their paths.
 */
files: Array<SkillFile>, 
/**
 * What is in the folder and no agent gets.
 */
left_out: Array<SkillLeftOut>, };

export type Skills = { kept: Array<KeptSkill>, found: Array<FoundSkill>, };

/**
 * A solid without dents, in its part's own space. A part with dents is several.
 */
export type Solid = { "solid": "box", 
/**
 * From the middle to each side.
 */
half_mm: [number, number, number], at_mm: [number, number, number], 
/**
 * A unit quaternion: x, y, z, w.
 */
turn?: [number, number, number, number], } | { "solid": "hull", points_mm: Array<[number, number, number]>, };

/**
 * The shape of a part, made of solids without dents, for the 3D view and for
 * finding out what touches. One result of kind `shape`, about its part, holds it in
 * one file whose name ends in [`SOLIDS`]. The user's own CAD file is in another
 * result about the same part, without such a file.
 */
export type Solids = { solids: Array<Solid>, 
/**
 * Why there are none, for the user. Only when `solids` is empty.
 */
why_none?: string, 
/**
 * How far they reach past it at most, which makes contact seem early.
 */
past_mm?: number, 
/**
 * How far they may stay inside it, which makes contact seem late.
 */
mesh_mm?: number, };

/**
 * Where an event came from, so that no view can mistake a sample for real work.
 */
export type Source = "live" | "replay" | "sample" | "test" | "other";

/**
 * A source, as it was when it was used.
 *
 * The revision of a record comes from the fields named, or from all of it. That
 * of a file is its SHA-256. That of an artifact is the SHA-256 of a line for each
 * of its files, in order: its SHA-256, a space, its path, and a new line. So two
 * files that change places count as a change.
 */
export type SourceAt = { source: SourceRef, revision: Revision, };

export type SourceChange = { source: SourceRef, one?: Revision, two?: Revision, };

/**
 * An entry in the library's list of sources, with its title, link and licence.
 */
export type SourceId = string;

export type SourceRef = { "from": "record", target: RecordRef, 
/**
 * Only what was used, so that renaming a part does not make its weight
 * out of date. All of it when empty.
 */
fields: Array<RecordField>, } | { "from": "artifact", artifact_id: ArtifactId, } | { "from": "file", path: ProjectPath, };

/**
 * What `steps/<id>.json` holds.
 */
export type Step = { 
/**
 * At most 80 characters.
 */
title: string, 
/**
 * What to do, in one sentence. At most 240 characters.
 */
instruction: string, 
/**
 * More words, as Markdown, shown folded. At most 4000 characters.
 */
more?: string, 
/**
 * The ids of the steps that must be done first.
 */
after: Array<string>, 
/**
 * The pieces that this step puts in.
 */
pieces: Array<InstanceId>, 
/**
 * The wires that this step connects.
 */
wires: Array<WireId>, parts: Array<StepPart>, 
/**
 * Done on a breadboard, to try it before soldering. openform lays the breadboard out.
 */
breadboard?: boolean, action?: HandAction, 
/**
 * What this step does on a computer, in order.
 */
computer: Array<ScreenAction>, tools: Array<string>, caution?: string, 
/**
 * What you should see before going on.
 */
check?: string, };

/**
 * Parts that are no piece of their own, such as screws, and how many.
 */
export type StepPart = { part_id: PartId, count: number, };

export type StepState = "later" | "now" | "done";

export type StickAxis = "x" | "y";

export type StoredFile = { 
/**
 * Where the current version can be found under a readable name.
 */
path: ProjectPath, bytes: number, sha256: string, };

export type StoredFileChange = { path: ProjectPath, 
/**
 * Absent when the first of the two versions does not have it.
 */
one?: StoredFile, two?: StoredFile, };

/**
 * There are two streams: one for the app, and one for each project. Each
 * counts its own `sequence`, with no gaps.
 */
export type StreamId = { "stream": "app" } | { "stream": "project", project_id: ProjectId, };

/**
 * A line that runs from piece to piece and pulls its ends together.
 */
export type Strung = { 
/**
 * At least two. The first and last are its ends, and those between are what
 * it runs over, such as a pulley, or what rests in it, such as a ball.
 */
path: Array<Tie>, 
/**
 * A motor's joint that winds it up, as a spool does.
 */
winds?: Winds, 
/**
 * The last end lets go when this joint gets to this position, as a trigger does.
 */
lets_go?: JointAt, };

export type Supplier = "user" | "manufacturer" | "published_reference" | "agent" | "openform" | "outside";

/**
 * How the user gets it.
 */
export type Supply = { "by": "bought" } | { "by": "have" } | { "by": "printed", per_kg?: Money, };

export type Tally = { lines: Array<TallyLine>, 
/**
 * One for each currency. They are never added together.
 */
totals: Array<Total>, 
/**
 * Lines with no price. Above nought, every total is only "at least".
 */
unpriced: number, 
/**
 * Items of parts that the project no longer has. They are not counted.
 */
gone: Array<string>, 
/**
 * Offers seen so long ago that the price may well have changed.
 */
old: Array<string>, 
/**
 * Taken offers that are known to hold for another country.
 */
elsewhere: Array<string>, };

export type TallyLine = { 
/**
 * Absent for a part that the list does not name yet.
 */
item?: string, part?: PartId, name: string, needed: number, cost: LineCost, 
/**
 * Set when keeping to few shops costs more here than it has to.
 */
cheaper?: Cheaper, };

/**
 * Something to be done. Together, `waits_for` makes the tasks a graph with no
 * rings. Who does it is not here: see [`Attempt`](crate::run::Attempt).
 *
 * This file and the events can differ after a crash. This file is right, and
 * the core then adds a `task.changed` event that says what it repaired.
 */
export type Task = { id: TaskId, title: string, detail: string, state: TaskState, waits_for: Array<TaskId>, requirements: Array<RequirementId>, 
/**
 * Who it is for, when that is known before anyone takes it.
 */
discipline?: Discipline, 
/**
 * All of these must hold before its work is merged.
 *
 * Only the user and the lead agent may change what a task asks for: this
 * list, the budget, the requirements and the state. An agent could otherwise
 * make its own test easier and pass. The core refuses it.
 */
done_when: Array<PassCondition>, budget?: Budget, };

export type TaskChanged = { state: TaskState, reason?: string, waits_for: Array<TaskId>, };

/**
 * What becomes of a task that was cut short, failed or was dropped.
 */
export type TaskChoice = "continue" | "restart" | "drop";

export type TaskId = string;

export type TaskState = "queued" | "running" | "blocked" | "awaiting_approval" | "interrupted" | "submitted" | "accepted" | "failed" | "cancelled";

export type Tax = "included" | "not_included" | "unknown";

export type TestRecorded = { name: string, passed: boolean, 
/**
 * What was seen, with the command or file that shows it.
 */
evidence: string, 
/**
 * Exactly what was tested. The result says nothing about any other version.
 */
tested: Array<SourceAt>, 
/**
 * The command that openform ran. Absent when a person or an agent judged it.
 */
command?: string | null, 
/**
 * The fingerprint of the project that the command ran on.
 */
version?: string | null, };

/**
 * A spot on a piece, in that piece's part's own space.
 */
export type Tie = { instance_id: InstanceId, at_mm: [number, number, number], };

export type Tier = "lead" | "discipline" | "helper";

export type TimedInput = { at_seconds: number, input: Input, };

/**
 * What the provider counted. A count it does not give is absent, never zero.
 */
export type Tokens = { input?: number, output?: number, };

export type Tone = "agent" | "problem" | "good";

export type Tool = { name: string, version: string, };

export type ToolChange = { one?: Tool, two?: Tool, };

export type ToolEnded = { call: string, outcome: ToolOutcome, summary?: string, 
/**
 * Files it changed. Absent when the agent did not say.
 */
files?: Array<FileChange>, interrupted: boolean, 
/**
 * What openform's tool `show` was asked to bring on screen, when it went well.
 */
show?: Show, };

export type ToolKind = "command" | "edit" | "read" | "search" | "web" | "other";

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
part_id?: PartId, 
/**
 * The helper that took this step, when the lead sent one.
 */
agent?: string, };

export type Total = { 
/**
 * The lines in this currency, with delivery once for each shop.
 */
money: Money, 
/**
 * Shops with no delivery price, so it is not in the sum.
 */
delivery_unknown: Array<string>, 
/**
 * Tax comes on top of some price in it.
 */
tax_on_top: boolean, 
/**
 * Nobody knows whether some price in it has its tax in it.
 */
tax_unknown: boolean, 
/**
 * What will be paid may be more: something has no price, or delivery or tax
 * is missing from this sum. A screen says "at least".
 */
at_least: boolean, };

/**
 * Where the whole product balances, with every joint at zero.
 */
export type TotalCentre = { "state": "known", at_mm: [number, number, number], trust: Trust, } | { "state": "unknown", reason: string, };

/**
 * About the centre of the whole, along the product's axes, in kg·mm².
 */
export type TotalInertia = { "state": "known", moments: [number, number, number], 
/**
 * The positive integrals of xy, xz and yz.
 */
products: [number, number, number], trust: Trust, } | { "state": "unknown", reason: string, };

export type TotalMass = { "state": "known", kg: number, range?: Range, 
/**
 * The least trusted figure that went into it.
 */
trust: Trust, } | { "state": "unknown", reason: string, };

/**
 * How far to trust a number. The first is the best.
 */
export type Trust = "user_measured" | "calculated" | "maker_datasheet" | "published_reference" | "sliced" | "estimate";

export type TurnAdded = { text: string, };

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

export type TypeStyle = "sans" | "serif" | "rounded" | "mono";

/**
 * A key that the user typed. Only [`crate::command::Command::KeepKey`] carries one,
 * from the screen to the core. It is never in an answer, an event or an error, and
 * shows nothing when it is printed.
 */
export type TypedKey = string;

/**
 * The only units that are stored. Others are converted on the way in, by the
 * units module in `openform-core`.
 */
export type Unit = "mm" | "mm2" | "mm3" | "kg" | "kg/mm3" | "kg*mm2" | "s" | "N" | "N*mm" | "N/mm2" | "mm/s" | "deg" | "deg/s" | "V" | "A" | "ohm" | "degC" | "1/degC" | "1";

export type UnknownPieces = { part_id: PartId, 
/**
 * How many of its pieces. A part can be used eight times and placed twice.
 */
count: number, reason: string, };

export type UsageReported = { provider: string, 
/**
 * The plan's name, as the program gives it, such as "plus".
 */
plan?: string, 
/**
 * Only the windows in this report. One that is not named has not changed.
 */
windows: Array<PlanWindow>, };

/**
 * What a run has used so far.
 */
export type Used = { 
/**
 * In each currency by itself. A cost that nobody reported counts with all that was
 * set aside for it.
 */
money: Array<Money>, tokens: number, prompts: number, 
/**
 * Prompts whose cost nobody reported. Say so beside the sum.
 */
cost_unknown: number, };

/**
 * The moments of a shape's volume about its own centre, along the part's axes, in
 * mm⁵. Times the density in kg/mm³, they are moments of inertia in kg·mm².
 */
export type VolumeInertia = { "state": "known", 
/**
 * About x, y and z.
 */
moments: [number, number, number], 
/**
 * The positive integrals of xy, xz and yz.
 */
products: [number, number, number], evidence: Evidence, } | { "state": "unknown", reason: string, };

export type WebMethod = "GET" | "POST";

export type Winds = { joint_id: JointId, 
/**
 * Of the spool. The line gets this much times the angle in radians shorter.
 */
radius_mm: number, };

/**
 * Pins joined by wires are one net, however many wires it takes.
 */
export type Wire = { id: WireId, from: PinAt, to: PinAt, 
/**
 * Such as "red". For the drawing only.
 */
colour?: string, 
/**
 * Points the wire goes through on its way, in mm and in the same coordinates as where the
 * pieces are. For the drawing only.
 */
via?: Array<[number, number, number]>, 
/**
 * For each point of `via` in turn, the piece it is tied to and moves with, or null where it
 * stays put. A wire along a moving part needs this. `via` then says where the points are as built.
 */
via_on?: Array<InstanceId | null>, };

export type WireId = string;

/**
 * Why something that is there is not opened.
 */
export type Withheld = "private" | "outside" | "name" | "other";

/**
 * The work of one attempt as it stands now, and what still has to come before it is a
 * part of the project.
 */
export type Work = { attempt: Attempt, 
/**
 * What it changed. Long diffs are left out, and say so.
 */
changes: Array<FileChange>, 
/**
 * Absent when the work is over, or was never finished. Then nothing below waits.
 */
open?: OpenWork, };

/**
 * One decision of the user about finished work.
 */
export type WorkDecision = { "decide": "settle", conflict_id: ConflictId, answer: ConflictAnswer, } | { "decide": "new_conditions", seen: string, } | { "decide": "confirm", condition: PassCondition, seen: string, note: string, } | { "decide": "agree", path: ProjectPath, seen: string, } | { "decide": "left_out", path: string, take: boolean, } | { "decide": "accept", seen: string, } | { "decide": "take_tasks", seen: string, tasks: Array<Task>, } | { "decide": "check_again" } | { "decide": "send_back", why: string, again: boolean, } | { "decide": "put_back" };

/**
 * One way to have work done. The same model on a plan and with a paid key are two of
 * them, because a yes to one is no yes to the other.
 */
export type WorkModel = { 
/**
 * The connection's short name, such as "codex".
 */
provider: string, 
/**
 * Absent for whatever the provider picks.
 */
model?: string, paid: Paid, 
/**
 * With a key: the most that one prompt may cost, as the user says. Without it, a
 * limit on money lets no prompt leave, because nobody knows what to set aside.
 */
most_per_prompt?: Money, };

/**
 * How much thought a request seems to ask for.
 */
export type WorkSize = "quick" | "normal" | "hard";
