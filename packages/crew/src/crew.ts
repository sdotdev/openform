/**
 * One run of a crew, as its recorded events tell it.
 *
 * Everything on screen is worked out by `applyEvent`. There is no other way to
 * make a character move, speak or draw, so the screen cannot show work that did
 * not happen.
 */
import {
  type AgentId,
  type ApprovalId,
  type ArtifactRef,
  type Asker,
  type AttemptId,
  type Discipline,
  type Drawing,
  type DrawingId,
  type Event,
  type EventId,
  isKnown,
  type PartId,
  type ReceivedEvent,
  type RunId,
  type Source,
  type TaskId,
  type TaskState,
  type Tier,
  type ToolOutcome,
} from "@openform/contracts";

/** A point in a part's own space, in millimetres. */
export type Vec3 = [number, number, number];

export type AgentStatus = "ready" | "queued" | "working" | "waiting" | "blocked" | "done" | "failed";

export interface AgentTask {
  id: TaskId;
  attemptId: AttemptId | undefined;
  title: string;
  from: Asker;
  state: TaskState;
  reason: string | undefined;
  waitsFor: readonly TaskId[];
}

/** An action that is running. */
export interface RunningTool {
  /** A call is unique only within its session and turn, so the key holds all three. */
  key: string;
  label: string;
}

export interface Agent {
  id: AgentId;
  name: string;
  discipline: Discipline;
  tier: Tier;
  reportsTo: AgentId | undefined;
  provider: string;
  model: string | undefined;
  status: AgentStatus;
  task: AgentTask | undefined;
  /** Every action running right now, oldest first. */
  tools: readonly RunningTool[];
  lastTool: { label: string; outcome: ToolOutcome; summary: string | undefined } | undefined;
  /** Questions the user has not answered, oldest first. */
  questions: readonly { id: ApprovalId; title: string; reason: string | undefined }[];
  /** What went wrong, until the agent gets going again. `stopped` means that nothing is running now. */
  trouble: { message: string; stopped: boolean } | undefined;
  pointingAt: PartId | undefined;
  /** Sequence of the event that made it point there. */
  pointedSequence: number;
  files: readonly string[];
  artifacts: readonly string[];
}

export interface Handoff {
  id: EventId;
  from: AgentId;
  to: AgentId;
  artifact: string;
  summary: string;
  sequence: number;
}
export interface PlacedDrawing {
  id: DrawingId;
  agentId: AgentId;
  drawing: Drawing;
  sequence: number;
}
export interface Message {
  agentId: AgentId;
  to: Asker | undefined;
  text: string;
  sequence: number;
  at: string;
}
/** One event in plain words. Words take far less memory than the event, which can hold whole diffs. */
export interface LogLine {
  id: EventId;
  sequence: number;
  at: string;
  agentId: AgentId | undefined;
  text: string;
}

export interface Crew {
  /** Undefined until a run is chosen. Events of other runs are left out. */
  runId: RunId | undefined;
  agents: ReadonlyMap<AgentId, Agent>;
  /** Who has each task, because agents wait for tasks and not for each other. */
  tasks: ReadonlyMap<TaskId, { title: string; agentId: AgentId }>;
  /** The newest handoff between each two agents, newest last. */
  handoffs: readonly Handoff[];
  drawings: readonly PlacedDrawing[];
  /** The latest public message, while it is still fresh. Older ones are in the log. */
  message: Message | undefined;
  log: readonly LogLine[];
  /** Sequence of the newest event that changed this crew. */
  sequence: number;
  /** Events up to this sequence were read as history, so they appear without motion. `CrewFeed` sets it. */
  history: number;
  /** The least real source of any event so far, because one sample event is enough to mislead. */
  source: Source | undefined;
  /** How many of its events this version of openform cannot read. */
  unreadable: number;
  /** How many events are about an agent of this run that nobody can name, so they are not shown. */
  unmatched: number;
}

/** How long a message stays beside its author, in event time. The log keeps it. */
export const MESSAGE_SECONDS = 8;
/** The screen keeps recent lines only. The core holds the full history. */
const LOG_LIMIT = 400;

export const emptyCrew = (runId?: RunId): Crew => ({
  runId,
  agents: new Map(),
  tasks: new Map(),
  handoffs: [],
  drawings: [],
  message: undefined,
  log: [],
  sequence: 0,
  history: 0,
  source: undefined,
  unreadable: 0,
  unmatched: 0,
});

/** From real to made up. Anything that is not on the list counts as "other". */
const sources: readonly Source[] = ["live", "replay", "other", "test", "sample"];
export const knownSource = (source: string): Source =>
  sources.includes(source as Source) ? (source as Source) : "other";
const lessReal = (a: Source | undefined, b: string): Source => {
  const source = knownSource(b);
  return a && sources.indexOf(a) > sources.indexOf(source) ? a : source;
};

const over: readonly TaskState[] = ["submitted", "accepted", "failed", "cancelled"];

function statusOf(a: Agent): AgentStatus {
  if (a.questions.length) return "waiting";
  const state = a.task?.state;
  if (state === "awaiting_approval") return "waiting";
  if (state === "blocked") return "blocked";
  if (a.tools.length) return "working";
  if (state === "submitted" || state === "accepted") return "done";
  if (state === "failed") return "failed";
  // The turn ended early, so whatever the task says, nobody is working on it.
  if (a.trouble?.stopped) return "blocked";
  if (state === "queued") return "queued";
  return state === "running" ? "working" : "ready";
}

export const nameOf = (crew: Crew, id: AgentId) => crew.agents.get(id)?.name ?? id;
const askerName = (crew: Crew, asker: Asker, you = "you") =>
  asker.who === "user" ? you : nameOf(crew, asker.agent_id);
export const artifactName = (a: ArtifactRef) => `${a.name} r${a.revision}`;
/** What an agent does. Such an event is lost to the crew when it does not say which agent, or which run. */
const byAgent = /^(session|turn|reply|tool|agent|task|message|handoff|cursor|drawing)\./;
/** True for an event that belongs to this run as far as can be told, but fits no agent in it. */
const isUnmatched = (crew: Crew, e: ReceivedEvent) => {
  const agent = e.agent_id !== undefined && crew.agents.has(e.agent_id);
  return byAgent.test(e.kind) && isKnown(e) && e.kind !== "agent.joined" && agent !== (e.run_id === crew.runId);
};
const callKey = (e: Event, call: string) => `${e.session_id}/${e.turn_id}/${call}`;
const union = (list: readonly string[], add: readonly string[]) => [...new Set([...list, ...add])];

const turnTrouble = {
  completed: undefined,
  stopped: "Stopped by you",
  model_refused: "The model declined to go on",
  failed: "The agent stopped because of a problem",
};

/**
 * Adds one event. Give it every event of the project's stream, in order, as
 * `CrewFeed` does. It picks out its own run, and returns the same object when
 * the event changes nothing.
 */
export function applyEvent(crew: Crew, e: ReceivedEvent): Crew {
  if (crew.runId === undefined || e.sequence <= crew.sequence) return crew;
  if (e.run_id !== undefined && e.run_id !== crew.runId) return crew;
  if (isUnmatched(crew, e))
    return { ...crew, unmatched: crew.unmatched + 1, sequence: e.sequence, source: lessReal(crew.source, e.source) };
  if (e.run_id === undefined) return crew;
  const source = lessReal(crew.source, e.source);
  const stale =
    crew.message && Date.parse(e.timestamp) - Date.parse(crew.message.at) > MESSAGE_SECONDS * 1000
      ? undefined
      : crew.message;
  const base = source === crew.source && stale === crew.message ? crew : { ...crew, source, message: stale };

  const after = isKnown(e) ? change(base, e) : { ...base, unreadable: base.unreadable + 1 };
  const text = describeEvent(after, e);
  if (after === crew && text === undefined) return crew;
  const line = text !== undefined && {
    id: e.event_id,
    sequence: e.sequence,
    at: e.timestamp,
    agentId: e.agent_id,
    text,
  };
  return { ...after, sequence: e.sequence, log: line ? [...crew.log.slice(1 - LOG_LIMIT), line] : crew.log };
}

function change(crew: Crew, e: Event): Crew {
  const put = (a: Agent, more: Partial<Crew> = {}): Crew => ({
    ...crew,
    ...more,
    agents: new Map(crew.agents).set(a.id, { ...a, status: statusOf(a) }),
  });
  if (e.kind === "agent.joined" && e.agent_id) {
    const p = e.payload;
    const fresh = {
      status: "ready",
      task: undefined,
      tools: [],
      lastTool: undefined,
      questions: [],
      trouble: undefined,
      pointingAt: undefined,
      pointedSequence: 0,
      files: [],
      artifacts: [],
    } as const;
    return put({
      ...(crew.agents.get(e.agent_id) ?? fresh),
      id: e.agent_id,
      name: p.name,
      discipline: p.discipline,
      tier: p.tier,
      reportsTo: p.reports_to,
      provider: p.provider,
      model: p.model,
    });
  }
  if (e.kind === "approval.closed") {
    // The answer comes from the user, so it need not name the agent.
    const id = e.payload.approval_id;
    const asker = [...crew.agents.values()].find((a) => a.questions.some((q) => q.id === id));
    return asker ? put({ ...asker, questions: asker.questions.filter((q) => q.id !== id) }) : crew;
  }
  const a = e.agent_id ? crew.agents.get(e.agent_id) : undefined;
  if (!a) return crew;

  switch (e.kind) {
    case "task.assigned": {
      const id = e.task_id ?? e.event_id;
      const task: AgentTask = {
        id,
        attemptId: e.attempt_id,
        title: e.payload.title,
        from: e.payload.from,
        state: "queued",
        reason: undefined,
        waitsFor: e.payload.waits_for,
      };
      // The last result and the last trouble belong to the task before.
      return put(
        { ...a, task, lastTool: undefined, trouble: undefined },
        { tasks: new Map(crew.tasks).set(id, { title: task.title, agentId: a.id }) },
      );
    }
    case "task.state": {
      // News about an earlier task, or an earlier try at this one, changes nothing now.
      if (!a.task || e.task_id !== a.task.id) return crew;
      if (e.attempt_id && a.task.attemptId && e.attempt_id !== a.task.attemptId) return crew;
      const { state, reason, waits_for } = e.payload;
      const task = { ...a.task, state, reason, waitsFor: waits_for };
      // Nothing can still be running, or waiting for an answer, on work that has ended.
      const rest = over.includes(state) ? { tools: [], questions: [] } : {};
      return put({ ...a, task, trouble: undefined, ...rest });
    }
    case "turn.started":
      return a.trouble ? put({ ...a, trouble: undefined }) : crew;
    case "turn.ended": {
      const mine = `${e.session_id}/${e.turn_id}/`;
      const tools = a.tools.filter((t) => !t.key.startsWith(mine));
      const { outcome, problem } = e.payload;
      const message = outcome === "failed" ? (problem?.message ?? a.trouble?.message) : undefined;
      // Pressing Stop on an agent that has no task leaves it ready for one.
      const idle = !a.task || over.includes(a.task.state);
      const words = outcome === "stopped" && idle ? undefined : (message ?? turnTrouble[outcome]);
      return put({ ...a, tools, trouble: words ? { message: words, stopped: true } : undefined });
    }
    case "problem.reported": {
      const { problem, retrying } = e.payload;
      const message = retrying ? `${problem.message} Trying again.` : problem.message;
      return put({ ...a, trouble: { message, stopped: a.trouble?.stopped ?? false } });
    }
    case "reply.text":
    case "tool.output":
      return a.trouble ? put({ ...a, trouble: undefined }) : crew;
    case "tool.started": {
      const key = callKey(e, e.payload.call);
      const at = e.payload.part_id;
      return put({
        ...a,
        trouble: undefined,
        tools: [...a.tools.filter((t) => t.key !== key), { key, label: e.payload.label }],
        ...(at !== undefined && { pointingAt: at, pointedSequence: e.sequence }),
      });
    }
    case "tool.renamed": {
      const key = callKey(e, e.payload.call);
      if (!a.tools.some((t) => t.key === key)) return crew;
      return put({ ...a, tools: a.tools.map((t) => (t.key === key ? { key, label: e.payload.label } : t)) });
    }
    case "tool.ended": {
      const key = callKey(e, e.payload.call);
      const { outcome, summary, files = [] } = e.payload;
      const tool = a.tools.find((t) => t.key === key);
      return put({
        ...a,
        tools: a.tools.filter((t) => t !== tool),
        lastTool: tool ? { label: tool.label, outcome, summary } : a.lastTool,
        files: union(
          a.files,
          files.map((f) => f.path),
        ),
      });
    }
    case "cursor.pointed":
      return put({ ...a, pointingAt: e.payload.part_id, pointedSequence: e.sequence });
    case "cursor.left":
      return put({ ...a, pointingAt: undefined });
    case "message.public": {
      const { text, to } = e.payload;
      return { ...crew, message: { agentId: a.id, to, text, sequence: e.sequence, at: e.timestamp } };
    }
    case "handoff.sent": {
      const { to, artifact, summary } = e.payload;
      const others = crew.handoffs.filter((h) => h.from !== a.id || h.to !== to);
      const sent = { id: e.event_id, from: a.id, to, artifact: artifactName(artifact), summary, sequence: e.sequence };
      return { ...crew, handoffs: [...others, sent] };
    }
    case "drawing.added": {
      const { drawing_id: id, drawing } = e.payload;
      const others = crew.drawings.filter((d) => d.id !== id);
      return { ...crew, drawings: [...others, { id, agentId: a.id, drawing, sequence: e.sequence }] };
    }
    case "drawing.removed": {
      const gone = e.payload.drawing_ids;
      return { ...crew, drawings: crew.drawings.filter((d) => !gone.includes(d.id)) };
    }
    case "approval.requested": {
      const { approval_id: id, title, details } = e.payload;
      const others = a.questions.filter((q) => q.id !== id);
      return put({ ...a, questions: [...others, { id, title, reason: details.reason }] });
    }
    case "artifact.published":
      return put({ ...a, artifacts: union(a.artifacts, [artifactName(e.payload.artifact)]) });
    default:
      return crew;
  }
}

/** Works out one run from a whole stream that is already complete, such as a saved recording. */
export const replay = (events: Iterable<ReceivedEvent>, runId: RunId): Crew =>
  [...events].sort((x, y) => x.sequence - y.sequence).reduce(applyEvent, emptyCrew(runId));

export const statusLabel: Record<AgentStatus, string> = {
  ready: "Ready",
  queued: "Queued",
  working: "Working",
  waiting: "Needs you",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
};

/** Whose work an agent is waiting for. A task that nobody has yet has no agent. */
export const waitsFor = (crew: Crew, a: Agent) =>
  a.status === "blocked" || a.status === "queued" ? (a.task?.waitsFor ?? []).map((id) => crew.tasks.get(id)) : [];

/** One plain line on what an agent is doing, from its own events. */
export function activityOf(crew: Crew, a: Agent): string {
  const title = a.task?.title;
  const question = a.questions[0];
  if (question) return question.title;
  if (a.status === "working" && a.tools.length) return a.trouble?.message ?? (a.tools.at(-1)?.label as string);
  if (a.status === "done") return (a.lastTool?.outcome === "completed" && a.lastTool.summary) || (title ?? "");
  if (a.status === "failed") return a.task?.reason ?? a.lastTool?.summary ?? title ?? "";
  if (a.trouble) return a.trouble.message;
  if (a.status === "blocked" || a.status === "queued") {
    const tasks = waitsFor(crew, a);
    const who = tasks.map((t) =>
      !t ? "a task nobody has yet" : t.agentId === a.id ? t.title : nameOf(crew, t.agentId),
    );
    return who.length ? `Waiting for ${list([...new Set(who)])}` : (a.task?.reason ?? title ?? "");
  }
  if (a.task?.state === "cancelled") return "Task cancelled";
  return title ?? "No task yet";
}

export const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

const became: Record<TaskState, string> = {
  queued: "is queued",
  running: "started",
  blocked: "is blocked",
  awaiting_approval: "is waiting for you",
  submitted: "submitted the work",
  accepted: "finished",
  failed: "failed",
  cancelled: "was cancelled",
};
const toolWords: Record<ToolOutcome, string> = {
  completed: "finished",
  refused: "was refused",
  stopped: "was stopped",
  withdrawn: "did not start",
  failed: "failed",
};
const andThen = (text: string | undefined) => (text ? `: ${text}` : "");

/**
 * One plain sentence for the log and for screen readers. Undefined for events
 * that would only be noise here, such as each piece of an answer.
 */
export function describeEvent(crew: Crew, e: ReceivedEvent): string | undefined {
  const who = e.agent_id ? nameOf(crew, e.agent_id) : "openform";
  if (!isKnown(e)) return `${who}: something this version of openform cannot read (${e.kind})`;
  switch (e.kind) {
    case "agent.joined":
      return `${e.payload.name} joined`;
    case "task.assigned":
      return `${askerName(crew, e.payload.from, "You")} gave ${who} a task: ${e.payload.title}`;
    case "task.state":
      return `${who} ${became[e.payload.state]}${andThen(e.payload.reason)}`;
    case "turn.ended": {
      const words = turnTrouble[e.payload.outcome];
      return words && `${who}: ${e.payload.problem?.message ?? words}`;
    }
    case "tool.started":
      return `${who}: ${e.payload.label}`;
    case "tool.ended":
      return `${who} ${toolWords[e.payload.outcome]}${andThen(e.payload.summary)}`;
    case "cursor.pointed":
      return `${who} pointed at a part`;
    case "cursor.left":
      return `${who} stepped back`;
    case "message.public":
      return `${who}${e.payload.to ? ` to ${askerName(crew, e.payload.to)}` : ""}: ${e.payload.text}`;
    case "handoff.sent":
      return `${who} handed ${artifactName(e.payload.artifact)} to ${nameOf(crew, e.payload.to)}`;
    case "drawing.added":
      return `${who} drew on a part${andThen(e.payload.drawing.text)}`;
    case "drawing.removed":
      return `${who} cleared a drawing`;
    case "approval.requested":
      return `${who} asks you: ${e.payload.title}`;
    case "approval.closed":
      if (e.payload.outcome === "withdrawn") return `${who} no longer needs an answer`;
      return `${e.payload.decision ? "You" : "openform"} ${e.payload.outcome} it`;
    case "artifact.published":
      return `${who} published ${artifactName(e.payload.artifact)}`;
    case "test.recorded":
      return `${e.payload.name} ${e.payload.passed ? "passed" : "failed"}: ${e.payload.evidence}`;
    case "problem.reported":
      return `${who}: ${e.payload.problem.message}`;
    case "provider.unknown":
      return `${e.payload.provider} sent something openform does not know (${e.payload.name})`;
    default:
      return undefined;
  }
}
