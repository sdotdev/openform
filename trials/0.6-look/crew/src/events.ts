/**
 * The crew's view of the event stream.
 *
 * Everything on screen is worked out from recorded events by `applyEvent`.
 * There is no other way to make a character move, speak or draw, so the screen
 * cannot show work that did not happen.
 *
 * The envelope follows "Event envelope" in docs/beginning.md. `source` is a
 * proposed addition: it lets every view label sample data and replays by itself.
 */

export type EventSource = "live" | "replay" | "sample";
export type Discipline =
  | "lead"
  | "mechanical"
  | "electronics"
  | "firmware"
  | "software"
  | "brand"
  | "packaging"
  | "tester";
/** Lead, then discipline leads, then their helpers. */
export type Tier = "lead" | "discipline" | "helper";
export type Vec3 = readonly [number, number, number];

export type TaskState =
  | "queued"
  | "running"
  | "blocked"
  | "awaiting_approval"
  | "submitted"
  | "accepted"
  | "failed"
  | "cancelled";

/** Something drawn on a part. Points are in the part's own space, so a drawing stays put when the view turns. */
export type Drawing =
  | { type: "outline"; partId: string; text?: string; tone?: Tone }
  | { type: "circle"; partId: string; at: Vec3; text?: string; tone?: Tone }
  | { type: "measure"; partId: string; from: Vec3; to: Vec3; text: string; tone?: Tone }
  | { type: "arrow"; partId: string; from: Vec3; to: Vec3; text?: string; tone?: Tone }
  | { type: "stroke"; partId: string; points: readonly Vec3[]; text?: string; tone?: Tone };
/** "agent" uses the author's own colour. The others are status colours. */
export type Tone = "agent" | "problem" | "good";

interface Payloads {
  "agent.joined": {
    name: string;
    discipline: Discipline;
    tier: Tier;
    reports_to?: string;
    provider: string;
    model?: string;
  };
  "task.assigned": { title: string; from: string; waits_for?: readonly string[] };
  "task.state": { state: TaskState; reason?: string; waits_for?: readonly string[] };
  "tool.started": { call_id: string; label: string; target?: { part_id: string } };
  "tool.ended": { call_id: string; ok: boolean; summary?: string; files?: readonly string[] };
  "cursor.pointed": { part_id: string };
  "cursor.left": Record<string, never>;
  "message.public": { text: string; to?: string };
  "handoff.sent": { to: string; artifact: string; summary: string };
  "drawing.added": { drawing_id: string; drawing: Drawing };
  "drawing.removed": { drawing_ids: readonly string[] };
  "approval.requested": { approval_id: string; action: string; reason: string };
  "approval.resolved": { approval_id: string; allowed: boolean };
  "artifact.published": { artifact: string; revision: number };
  "test.recorded": { name: string; passed: boolean; evidence: string };
}
export type EventKind = keyof Payloads;

export type CrewEvent = {
  [K in EventKind]: {
    /** One per event, for good. A repeat is ignored. */
    event_id: string;
    /** Counts 0, 1, 2 with no gaps, across every agent in the run. The core must supply this. */
    sequence: number;
    /** ISO 8601, UTC. */
    timestamp: string;
    run_id: string;
    agent_id: string;
    task_id?: string;
    kind: K;
    payload: Payloads[K];
    source: EventSource;
    schema_version: 1;
  };
}[EventKind];

export type AgentStatus = "ready" | "queued" | "working" | "waiting" | "blocked" | "done" | "failed";

export interface Agent {
  id: string;
  name: string;
  discipline: Discipline;
  tier: Tier;
  reportsTo?: string;
  provider: string;
  model?: string;
  status: AgentStatus;
  task?: { id: string; title: string; from: string; state: TaskState; startedAt: string; reason?: string; waitsFor: readonly string[] };
  /** Every action running right now, oldest first. */
  tools: readonly { callId: string; label: string }[];
  /** The newest of them. */
  tool?: { callId: string; label: string };
  lastTool?: { label: string; ok: boolean; summary?: string };
  pointingAt?: string;
  /** Sequence of the event that made it point there. */
  pointedSequence?: number;
  approval?: { id: string; action: string; reason: string };
  files: readonly string[];
  artifacts: readonly string[];
  /** Sequence of this agent's latest event. */
  lastSequence: number;
  lastEventAt: string;
}

export interface Handoff { id: string; from: string; to: string; artifact: string; summary: string; sequence: number }
export interface PlacedDrawing { id: string; agentId: string; drawing: Drawing; sequence: number }
export interface Message { agentId: string; to?: string; text: string; sequence: number; at: string }
/** How long a message stays beside its author, in event time. The log keeps it for good. */
export const MESSAGE_SECONDS = 8;

export interface Crew {
  agents: ReadonlyMap<string, Agent>;
  handoffs: readonly Handoff[];
  drawings: readonly PlacedDrawing[];
  /** The latest public message, while it is still fresh. Older ones are in the log. */
  message?: Message;
  log: readonly CrewEvent[];
  sequence: number;
  /** ISO time of the latest event. */
  now?: string;
  /** "sample" or "replay" as soon as any event is, because one sample event is enough to mislead. */
  source: EventSource;
  runId?: string;
  /** Set when the crew on screen cannot be trusted to be complete. The app should fetch the run again and use `replay`. */
  resync?: Resync;
}

export interface Resync {
  /** missing: a sequence was skipped. conflict: two events share a sequence. other_run: an event from another run arrived and was left out. */
  reason: "missing" | "conflict" | "other_run";
  expected: number;
  got: number;
  eventId: string;
}

/** The screen keeps recent events only. The core holds the full history. */
const LOG_LIMIT = 400;

export const emptyCrew: Crew = { agents: new Map(), handoffs: [], drawings: [], log: [], sequence: -1, source: "live" };

function statusOf(a: Agent): AgentStatus {
  if (a.approval) return "waiting";
  switch (a.task?.state) {
    case undefined:
      return a.tool ? "working" : "ready";
    case "cancelled":
      return "ready";
    case "queued":
      return a.tool ? "working" : "queued";
    case "running":
      return "working";
    case "blocked":
      return "blocked";
    case "awaiting_approval":
      return "waiting";
    case "submitted":
    case "accepted":
      return "done";
    case "failed":
      return "failed";
  }
}

const union = (list: readonly string[], add: readonly string[]) => [...new Set([...list, ...add])];

const ended: readonly TaskState[] = ["submitted", "accepted", "failed", "cancelled"];

/**
 * Adds one event. Events must arrive in order. A repeat changes nothing. When
 * one is missing, `resync` is set and stays set, so nothing is lost quietly:
 * a late event is never slotted in, the app rebuilds the crew with `replay`.
 * A repeat that comes back under a new sequence is caught among recent events.
 */
export function applyEvent(crew: Crew, e: CrewEvent): Crew {
  const flag = (reason: Resync["reason"]): Resync => crew.resync ?? { reason, expected: crew.sequence + 1, got: e.sequence, eventId: e.event_id };
  if (crew.runId !== undefined && e.run_id !== crew.runId) return crew.resync ? crew : { ...crew, resync: flag("other_run") };
  if (e.sequence <= crew.sequence) {
    const known = crew.log.find((k) => k.sequence === e.sequence);
    // Without an earlier gap, everything up to here has been seen, so this is a repeat.
    return !crew.resync && known && known.event_id !== e.event_id ? { ...crew, resync: flag("conflict") } : crew;
  }
  const resync = e.sequence === crew.sequence + 1 ? crew.resync : flag("missing");
  if (crew.log.some((k) => k.event_id === e.event_id)) return { ...crew, sequence: e.sequence, resync };
  const base: Crew = {
    ...crew,
    runId: e.run_id,
    resync,
    log: [...crew.log.slice(1 - LOG_LIMIT), e],
    sequence: e.sequence,
    now: e.timestamp,
    source: e.source === "sample" || crew.source === "sample" ? "sample" : e.source === "replay" ? "replay" : crew.source,
  };

  if (base.message && Date.parse(e.timestamp) - Date.parse(base.message.at) > MESSAGE_SECONDS * 1000) base.message = undefined;

  const old = crew.agents.get(e.agent_id);
  if (e.kind === "agent.joined") {
    const p = e.payload;
    return withAgent(base, {
      ...old,
      id: e.agent_id,
      name: p.name,
      discipline: p.discipline,
      tier: p.tier,
      reportsTo: p.reports_to,
      provider: p.provider,
      model: p.model,
      status: old?.status ?? "ready",
      tools: old?.tools ?? [],
      files: old?.files ?? [],
      artifacts: old?.artifacts ?? [],
      lastSequence: e.sequence,
      lastEventAt: e.timestamp,
    });
  }
  if (!old) return base;

  const a: Agent = { ...old, lastSequence: e.sequence, lastEventAt: e.timestamp };
  const next = { ...base };
  switch (e.kind) {
    case "task.assigned":
      // The last result belongs to the task before.
      a.lastTool = undefined;
      a.task = {
        id: e.task_id ?? e.event_id,
        title: e.payload.title,
        from: e.payload.from,
        state: "queued",
        startedAt: e.timestamp,
        waitsFor: e.payload.waits_for ?? [],
      };
      break;
    case "task.state":
      if (a.task && (!e.task_id || e.task_id === a.task.id))
        a.task = { ...a.task, state: e.payload.state, reason: e.payload.reason, waitsFor: e.payload.waits_for ?? [] };
      else break;
      // Nothing can still be running, or waiting for an answer, on work that has ended.
      if (ended.includes(e.payload.state)) { a.tools = []; a.approval = undefined; }
      break;
    case "tool.started":
      a.tools = [...a.tools.filter((t) => t.callId !== e.payload.call_id), { callId: e.payload.call_id, label: e.payload.label }];
      if (e.payload.target) { a.pointingAt = e.payload.target.part_id; a.pointedSequence = e.sequence; }
      break;
    case "tool.ended": {
      const tool = a.tools.find((t) => t.callId === e.payload.call_id);
      if (tool) {
        a.lastTool = { label: tool.label, ok: e.payload.ok, summary: e.payload.summary };
        a.tools = a.tools.filter((t) => t !== tool);
      }
      a.files = union(a.files, e.payload.files ?? []);
      break;
    }
    case "cursor.pointed":
      a.pointingAt = e.payload.part_id;
      a.pointedSequence = e.sequence;
      break;
    case "cursor.left":
      a.pointingAt = undefined;
      break;
    case "message.public":
      next.message = { agentId: a.id, to: e.payload.to, text: e.payload.text, sequence: e.sequence, at: e.timestamp };
      break;
    case "handoff.sent":
      next.handoffs = [...base.handoffs, { id: e.event_id, from: a.id, ...e.payload, sequence: e.sequence }];
      break;
    case "drawing.added":
      next.drawings = [
        ...base.drawings.filter((d) => d.id !== e.payload.drawing_id),
        { id: e.payload.drawing_id, agentId: a.id, drawing: e.payload.drawing, sequence: e.sequence },
      ];
      break;
    case "drawing.removed":
      next.drawings = base.drawings.filter((d) => !e.payload.drawing_ids.includes(d.id));
      break;
    case "approval.requested":
      a.approval = { id: e.payload.approval_id, action: e.payload.action, reason: e.payload.reason };
      break;
    case "approval.resolved":
      if (a.approval?.id === e.payload.approval_id) a.approval = undefined;
      break;
    case "artifact.published":
      a.artifacts = union(a.artifacts, [`${e.payload.artifact} r${e.payload.revision}`]);
      break;
  }
  a.tool = a.tools.at(-1);
  a.status = statusOf(a);
  return withAgent(next, a);
}

function withAgent(crew: Crew, a: Agent): Crew {
  const agents = new Map(crew.agents);
  agents.set(a.id, a);
  return { ...crew, agents };
}

/** Rebuilds the crew from a list in any order, for example after reconnecting. */
export function replay(events: Iterable<CrewEvent>): Crew {
  return [...events].sort((x, y) => x.sequence - y.sequence).reduce(applyEvent, emptyCrew);
}

export const statusLabel: Record<AgentStatus, string> = {
  ready: "Ready",
  queued: "Queued",
  working: "Working",
  waiting: "Needs you",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
};

/** The newest thing handed over between each two agents. The map and the list both show exactly these. */
export const latestHandoffs = (crew: Crew): Handoff[] => [...new Map(crew.handoffs.map((h) => [`${h.from}>${h.to}`, h])).values()];

/** One plain line on what an agent is doing, from its own events. */
export function activityOf(a: Agent, nameOf: (id: string) => string): string {
  if (a.approval) return a.approval.action;
  if (a.task?.state === "cancelled") return "Task cancelled";
  if (a.tool && a.status === "working") return a.tool.label;
  if (a.status === "blocked" || a.status === "queued") {
    const who = a.task?.waitsFor.map(nameOf) ?? [];
    return who.length ? `Waiting for ${list(who)}` : (a.task?.reason ?? a.task?.title ?? "");
  }
  if (a.status === "done" || a.status === "failed") return a.lastTool?.summary ?? a.task?.title ?? "";
  return a.task?.title ?? "No task yet";
}

export const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** One plain sentence per event, for the log, the player and screen readers. */
export function describe(e: CrewEvent, nameOf: (id: string) => string): string {
  const who = nameOf(e.agent_id);
  switch (e.kind) {
    case "agent.joined": return `${e.payload.name} joined`;
    case "task.assigned": return `${nameOf(e.payload.from)} gave ${who} a task: ${e.payload.title}`.replace(/^you/, "You");
    case "task.state": {
      const s = { queued: "is queued", running: "started", blocked: "is blocked", awaiting_approval: "is waiting for you", submitted: "submitted the work", accepted: "finished", failed: "failed", cancelled: "was cancelled" }[e.payload.state];
      return `${who} ${s}${e.payload.reason ? `: ${e.payload.reason}` : ""}`;
    }
    case "tool.started": return `${who}: ${e.payload.label}`;
    case "tool.ended": return `${who} ${e.payload.ok ? "finished" : "stopped"}${e.payload.summary ? `: ${e.payload.summary}` : ""}`;
    case "cursor.pointed": return `${who} pointed at a part`;
    case "cursor.left": return `${who} stepped back`;
    case "message.public": return `${who}${e.payload.to ? ` to ${nameOf(e.payload.to)}` : ""}: ${e.payload.text}`;
    case "handoff.sent": return `${who} handed ${e.payload.artifact} to ${nameOf(e.payload.to)}`;
    case "drawing.added": return `${who} drew on a part${e.payload.drawing.text ? `: ${e.payload.drawing.text}` : ""}`;
    case "drawing.removed": return `${who} cleared a drawing`;
    case "approval.requested": return `${who} asks you: ${e.payload.action}`;
    case "approval.resolved": return `${who} was ${e.payload.allowed ? "allowed" : "refused"}`;
    case "artifact.published": return `${who} published ${e.payload.artifact} revision ${e.payload.revision}`;
    case "test.recorded": return `${e.payload.name} ${e.payload.passed ? "passed" : "failed"}: ${e.payload.evidence}`;
  }
}
