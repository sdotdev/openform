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
  type ApprovalOutcome,
  type ArtifactId,
  type ArtifactRef,
  type Asker,
  type AttemptId,
  type AttemptState,
  type ConflictAt,
  type Cost,
  type Discipline,
  type Drawing,
  type DrawingId,
  type Event,
  type EventId,
  isKnown,
  type PartId,
  type ReceivedEvent,
  type RecordRef,
  type RunEnded,
  type RunId,
  type SessionId,
  type Source,
  type TaskId,
  type TaskState,
  type Tier,
  type Tokens,
  type ToolOutcome,
  type TurnOutcome,
} from "@openform/contracts";
import { readable, stepName, unescaped } from "@openform/ui/readable";
import { addNames, Grow, type Names } from "./grow";
import { noTurns, type Turns, takeTurn } from "./turns";

/** A point in a part's own space, in millimetres. */
export type Vec3 = [number, number, number];

export type AgentStatus =
  | "ready"
  | "queued"
  | "working"
  | "between"
  | "waiting"
  | "blocked"
  | "interrupted"
  | "review"
  | "returned"
  | "done"
  | "failed";

/** What an agent is for. An agent that the user talks to in a chat has no discipline. */
export type Trade = Discipline | "chat";

/**
 * Stands for a run in the crew that holds the chats. No event has it: `applyChat`
 * puts it on what the user’s own chats did, so that everything else reads a chat
 * as it reads an agent of a run.
 */
export const CHATS: RunId = "chats";

/** What an agent is trying, or tried last. */
export interface AgentTask {
  id: TaskId;
  attemptId: AttemptId;
  title: string;
  from: Asker;
  /** The task's own state while the attempt runs, and how the attempt went after that. */
  state: TaskState | "rejected" | "stopped" | "answered";
  /** True once the attempt has ended, so the agent no longer holds the task. */
  over: boolean;
  reason: string | undefined;
  waitsFor: readonly TaskId[];
}

/** An action that is running. */
export interface RunningTool {
  /** A call is unique only within its session and turn, so the key holds all three. */
  key: string;
  label: string;
  /** What it was started for. An action can outlast its attempt. */
  attemptId: AttemptId | undefined;
}

export interface Agent {
  id: AgentId;
  name: string;
  discipline: Trade;
  tier: Tier;
  reportsTo: AgentId | undefined;
  provider: string;
  model: string | undefined;
  status: AgentStatus;
  task: AgentTask | undefined;
  /**
   * The end of what it last wrote in this attempt. It grows in place, so that no
   * piece of an answer redraws the screen: read it when something else does.
   */
  words: { block: string; text: string } | undefined;
  /** Every action running right now, oldest first. */
  tools: readonly RunningTool[];
  /** The last action to end that was part of this attempt. */
  lastTool: { label: string; outcome: ToolOutcome; summary: string | undefined } | undefined;
  /** Questions the user has not answered, oldest first. */
  questions: readonly { id: ApprovalId; title: string; reason: string | undefined; turn: string | undefined }[];
  /** Turns that are open now. Undefined until the first one is heard of. */
  turns: readonly string[] | undefined;
  /** The last questions that were closed, oldest first. */
  answered: readonly { id: ApprovalId; title: string; outcome: ApprovalOutcome; byYou: boolean }[];
  /**
   * What went wrong, until the agent gets going again. `stopped` means that
   * nothing is running now, and `limit` that the provider said its usage limit is reached.
   */
  trouble: { message: string; stopped: boolean; limit: boolean } | undefined;
  /** What it works on or points at. Undefined when no event names it, and then it stays at its task. */
  pointing: Pointing | undefined;
  files: Names;
  /** For each changed file, the sequence of the newest event that changed it. */
  changes: Grow<string, number>;
  artifacts: Grow<string, ArtifactRef>;
  /** What the last attempt used, once it has ended. */
  usage: { cost: Cost; tokens: Tokens } | undefined;
  /** All of its attempts that have ended in this run. */
  spent: Spent;
}

export interface Pointing {
  /** A file is as the agent named it. `partAt` finds its part. */
  at: { part: PartId } | { file: string };
  /** The action that named it. Undefined when the agent pointed there itself, and then only the agent ends it. */
  tool: string | undefined;
  /** Sequence of the event that made it point there. */
  sequence: number;
}

export interface Spent {
  /** Millionths of each currency. Never holds a guess. */
  known: Readonly<Record<string, number>>;
  /** Attempts that a plan covers. */
  included: number;
  /** Attempts whose cost nobody knows. */
  unknown: number;
}

export interface Handoff {
  id: EventId;
  from: AgentId;
  to: AgentId;
  artifact: ArtifactRef;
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
  /** One sentence. Read it with `lineText`, which puts in the name of the artifact. */
  text: string;
  /** What came of a step, what was said or what a test found, as it was sent: Markdown or JSON. */
  body: string | undefined;
  /** Set for an action of an agent, which has one line from its start to its end. */
  step: { call: string; who: string; name: string; outcome: ToolOutcome | "running" | "interrupted" } | undefined;
  artifact: ArtifactRef | undefined;
  /** True for the few that a person would want to be told of at once. */
  news: boolean;
}

export interface RunEnd {
  /** Interrupted when openform closed in the middle. */
  outcome: TurnOutcome | "interrupted";
  message: string | undefined;
}
export const runEnd = ({ outcome, interrupted, problem }: RunEnded): RunEnd => ({
  outcome: interrupted ? "interrupted" : outcome,
  message: problem?.message,
});

export interface SessionOwner {
  runId: RunId | undefined;
  /** "several" when more than one agent has used it, so its name alone says nothing. */
  agentId: AgentId | "several" | undefined;
}

export interface Crew {
  /** Of the chats only: what each request did. */
  turns: Turns;
  /** Undefined until a run is chosen. Events of other runs are left out. */
  runId: RunId | undefined;
  runName: string | undefined;
  runEnded: RunEnd | undefined;
  agents: ReadonlyMap<AgentId, Agent>;
  /**
   * Who has each task, because agents wait for tasks and not for each other. No
   * agent has it after an attempt that came to nothing.
   */
  tasks: Grow<TaskId, { title: string; attemptId: AttemptId; agentId: AgentId | undefined }>;
  /**
   * Which run and agent each session works for, learned from every event that
   * says so. Tool, turn and approval events may name only their session.
   */
  sessions: Grow<SessionId, SessionOwner>;
  /** The newest handoff between each two agents, newest last. */
  handoffs: readonly Handoff[];
  drawings: Grow<DrawingId, PlacedDrawing>;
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
/** How much of an agent's last words the screen keeps. */
const SAID = 300;
/** Only the last few answers are kept for each agent. The log and the core hold the rest. */
const ANSWERS = 12;
/** The screen keeps recent lines only. The core holds the full history. */
export const LOG_LIMIT = 400;

export const emptyCrew = (runId?: RunId, sessions: Crew["sessions"] = new Grow()): Crew => ({
  runId,
  runName: undefined,
  runEnded: undefined,
  agents: new Map(),
  tasks: new Grow(),
  sessions,
  handoffs: [],
  drawings: new Grow(),
  turns: noTurns(),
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

/** The agent has no more to do for it. */
const isOver = (task: AgentTask) =>
  task.over || ["submitted", "accepted", "failed", "cancelled", "interrupted"].includes(task.state);

function statusOf(a: Agent): AgentStatus {
  if (a.questions.length) return "waiting";
  const state = a.task?.state;
  if (state === "awaiting_approval") return "waiting";
  if (state === "blocked") return "blocked";
  if (a.tools.length) return "working";
  if (state === "accepted") return "done";
  // Nobody has checked it yet.
  if (state === "submitted") return "review";
  if (state === "rejected") return "returned";
  if (state === "failed") return "failed";
  // Cut off, which is neither finished nor failed.
  if (state === "interrupted") return "interrupted";
  // The turn ended early, so whatever the task says, nobody is working on it.
  if (a.trouble?.stopped) return "blocked";
  if (state === "queued") return "queued";
  if (state !== "running") return "ready";
  // The task goes on, but nobody works on it until the next turn starts.
  return a.turns?.length === 0 ? "between" : "working";
}

export const nameOf = (crew: Crew, id: AgentId) => crew.agents.get(id)?.name ?? id;
const askerName = (crew: Crew, asker: Asker, you = "you") =>
  asker.who === "user" ? you : nameOf(crew, asker.agent_id);
/** Events name an artifact only by its id. The app knows its name, from the project's records. */
export type ArtifactName = (id: ArtifactId) => string | undefined;
export const artifactWords = (a: ArtifactRef, name?: ArtifactName) =>
  `${name?.(a.artifact_id) ?? "a result"} v${a.version}`;
/** Stands in a line of the log for the artifact, whose name can change later. */
const ARTIFACT = "\uFFFC";
export const lineText = (line: LogLine, name?: ArtifactName) =>
  line.artifact ? line.text.replace(ARTIFACT, () => artifactWords(line.artifact as ArtifactRef, name)) : line.text;
/** `task.state` is not here, because a task can wait without an agent. */
const byAgent = /^(session|turn|reply|tool|agent|attempt|merge|message|handoff|cursor|drawing)\./;
/** True for an event that should be about one agent. */
const needsAgent = (e: Event) =>
  byAgent.test(e.kind) ||
  ((e.kind === "approval.requested" || e.kind === "approval.closed") && e.payload.asked_by === "agent");
const turnKey = (e: ReceivedEvent) => `${e.session_id}/${e.turn_id}`;

/** Remembers whose session this is, when the event says so. */
function learn(crew: Crew, e: ReceivedEvent): Crew {
  if (e.session_id === undefined || (e.run_id === undefined && e.agent_id === undefined)) return crew;
  const old = crew.sessions.get(e.session_id);
  const runId = e.run_id ?? old?.runId;
  // In another run it may be another agent's.
  const before = old && old.runId !== undefined && old.runId !== runId ? undefined : old?.agentId;
  const agentId =
    before !== undefined && e.agent_id !== undefined && e.agent_id !== before ? "several" : (e.agent_id ?? before);
  if (old && old.runId === runId && old.agentId === agentId) return crew;
  return { ...crew, sessions: crew.sessions.with(e.session_id, { runId, agentId }) };
}

/** Fills in the run and the agent when the event leaves them out but something recorded earlier tells. */
function place(crew: Crew, e: ReceivedEvent): ReceivedEvent {
  if (e.run_id !== undefined && e.agent_id !== undefined) return e;
  if (e.run_id !== undefined && e.run_id !== crew.runId) return e;
  let owner: AgentId | undefined;
  if (isKnown(e)) {
    // An action or a question that is still open belongs to whoever opened it.
    const all = [...crew.agents.values()];
    if (e.kind === "task.state") {
      owner = crew.tasks.get(e.task_id as TaskId)?.agentId;
    } else if (e.kind === "approval.closed") {
      const id = e.payload.approval_id;
      owner = all.find((a) => a.questions.some((q) => q.id === id))?.id;
    } else if (e.kind === "turn.ended") {
      const open = all.filter((a) => a.turns?.includes(turnKey(e)));
      if (open.length === 1) owner = open[0]?.id;
    } else if (e.kind === "tool.ended" || e.kind === "tool.renamed" || e.kind === "tool.output") {
      const key = callKey(e, e.payload.call);
      owner = all.find((a) => a.tools.some((t) => t.key === key))?.id;
    }
  }
  const session = e.session_id === undefined ? undefined : crew.sessions.get(e.session_id);
  const fromSession = session?.agentId === "several" ? undefined : session?.agentId;
  const run_id = e.run_id ?? (owner === undefined ? session?.runId : crew.runId);
  const agent_id = e.agent_id ?? owner ?? fromSession;
  return {
    ...e,
    ...(run_id !== undefined && { run_id }),
    ...(agent_id !== undefined && { agent_id }),
  } as ReceivedEvent;
}

const callKey = (e: Event, call: string) => `${turnKey(e)}/${call}`;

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
export function applyEvent(before: Crew, received: ReceivedEvent): Crew {
  if (received.sequence <= before.sequence) return before;
  const crew = learn(before, received);
  if (crew.runId === undefined) return crew;
  const e = place(crew, received);
  const here = e.agent_id !== undefined && crew.agents.has(e.agent_id);
  if (e.run_id !== undefined && e.run_id !== crew.runId) return crew;
  // Without a run, it is this run's only if one of its agents did it. Otherwise it may be a chat outside any run.
  if (e.run_id === undefined && !here) return crew;
  const joins = e.kind === "agent.joined" || (e.kind === "session.ready" && crew.runId === CHATS);
  if (isKnown(e) && needsAgent(e) && !joins && !(here && e.run_id !== undefined))
    return { ...crew, unmatched: crew.unmatched + 1, sequence: e.sequence, source: lessReal(crew.source, e.source) };
  if (e.run_id === undefined) return crew;
  const source = lessReal(crew.source, e.source);
  const stale =
    crew.message && Date.parse(e.timestamp) - Date.parse(crew.message.at) > MESSAGE_SECONDS * 1000
      ? undefined
      : crew.message;
  const base = source === crew.source && stale === crew.message ? crew : { ...crew, source, message: stale };

  const changed = isKnown(e) ? change(base, e) : { ...base, unreadable: base.unreadable + 1 };
  const turns = isKnown(e) && crew.runId === CHATS && here ? takeTurn(base.turns, e) : base.turns;
  const after = turns === base.turns ? changed : { ...changed, turns };
  const step = isKnown(e) ? stepOf(crew, e) : undefined;
  const text = describe(after, e, () => ARTIFACT, step);
  if (after === crew && text === undefined) return crew;
  const line = text !== undefined && {
    body: isKnown(e) ? bodyOf(e) : undefined,
    step,
    id: e.event_id,
    sequence: e.sequence,
    at: e.timestamp,
    agentId: e.agent_id,
    text,
    news: isNews(e),
    artifact:
      isKnown(e) && (e.kind === "handoff.sent" || e.kind === "artifact.published") ? e.payload.artifact : undefined,
  };
  // The end of an action takes the place of its start.
  const log = step && step.outcome !== "running" ? crew.log.filter((l) => l.step?.call !== step.call) : crew.log;
  return { ...after, sequence: e.sequence, log: line ? [...log.slice(1 - LOG_LIMIT), line] : crew.log };
}

/**
 * Adds what one of the user’s own chats did to the crew of the chats, which is
 * `emptyCrew(CHATS)` at first. An event of a run, or one that is about no session,
 * changes nothing. `run` says which sessions belong to runs, also when an event leaves that out.
 */
export function applyChat(chats: Crew, e: ReceivedEvent, run: Crew, program = (provider: string) => provider): Crew {
  const id = e.session_id;
  if (id === undefined || e.run_id !== undefined || e.agent_id !== undefined || run.sessions.get(id)) return chats;
  const ready = isKnown(e) && e.kind === "session.ready";
  // Until its program has opened it, there is nobody who could do anything.
  if (!ready && !chats.agents.has(id)) return chats;
  const named = ready ? { ...e, payload: { ...e.payload, provider: program(e.payload.provider) } } : e;
  return applyEvent(chats, { ...named, run_id: CHATS, agent_id: id });
}

/** The crew and the chats together, for a view of what they work on. */
export const withChats = (crew: Crew, chats: Crew): Crew =>
  chats.agents.size === 0
    ? crew
    : {
        ...crew,
        agents: new Map([...crew.agents, ...chats.agents]),
        source: chats.source === undefined ? crew.source : lessReal(crew.source, chats.source),
        unreadable: crew.unreadable + chats.unreadable,
        unmatched: crew.unmatched + chats.unmatched,
      };

/**
 * The chats that were asked something last. They stand by when they were opened,
 * newest first, so that nobody changes places when a chat is asked something.
 */
export function lastChats(chats: Crew, count: number): Crew {
  const last = new Set([...chats.agents.keys()].slice(-count));
  const byOpening = chats.sessions.newest(chats.sessions.size).reverse();
  const agents = byOpening.flatMap((id) => {
    const a = last.has(id) ? chats.agents.get(id) : undefined;
    return a ? [[id, a] as const] : [];
  });
  return { ...chats, agents: new Map(agents) };
}

/** Work in a turn shows that it is open, even when its start was not heard of. */
const opened = (a: Agent, e: Event) => [...(a.turns ?? []).filter((t) => t !== turnKey(e)), turnKey(e)];

const fresh: Omit<Agent, "id" | "name" | "discipline" | "tier" | "reportsTo" | "provider" | "model"> = {
  status: "ready",
  task: undefined,
  words: undefined,
  tools: [],
  lastTool: undefined,
  questions: [],
  turns: undefined,
  answered: [],
  trouble: undefined,
  pointing: undefined,
  files: new Grow(),
  changes: new Grow(),
  artifacts: new Grow(),
  usage: undefined,
  spent: { known: {}, included: 0, unknown: 0 },
};

/** How much of a request stands for it as a title. The chat shows all of it. */
const TITLE = 120;
function titleOf(prompt: string): string {
  const line = prompt.trim().split("\n", 1)[0] ?? "";
  const letters = [...line];
  return letters.length > TITLE ? `${letters.slice(0, TITLE - 1).join("")}\u2026` : line;
}

/** How one request in a chat went. Nobody checks an answer, so it is never "done". */
const afterTurn: Record<TurnOutcome, AgentTask["state"]> = {
  completed: "answered",
  stopped: "stopped",
  model_refused: "failed",
  failed: "failed",
};

function change(crew: Crew, e: Event): Crew {
  const put = (a: Agent, more: Partial<Crew> = {}, agents = crew.agents): Crew => ({
    ...crew,
    ...more,
    agents: new Map(agents).set(a.id, { ...a, status: statusOf(a) }),
  });
  if (e.kind === "agent.joined" && e.agent_id) {
    const p = e.payload;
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
  if (e.kind === "run.started") return { ...crew, runName: e.payload.name };
  if (e.kind === "run.ended") return endRun(crew, runEnd(e.payload));
  const a = e.agent_id ? crew.agents.get(e.agent_id) : undefined;
  if (e.kind === "session.ready" && crew.runId === CHATS && e.agent_id) {
    const { provider, model } = e.payload;
    const name = a?.name ?? `Chat ${crew.agents.size + 1}`;
    const same = { id: e.agent_id, name, discipline: "chat", tier: "discipline", reportsTo: undefined } as const;
    return put({ ...(a ?? fresh), ...same, provider, model });
  }
  if (!a) return crew;

  switch (e.kind) {
    case "attempt.started": {
      const [id, attemptId] = [e.task_id as TaskId, e.attempt_id as AttemptId];
      const { title, from } = e.payload;
      const task: AgentTask = {
        id,
        attemptId,
        title,
        from,
        state: "running",
        over: false,
        reason: undefined,
        waitsFor: [],
      };
      // Work handed in earlier is no longer waiting for a review, now that the task is being done again.
      const agents = new Map(crew.agents);
      for (const b of agents.values())
        if (b.id !== a.id && b.task?.id === id && b.task.state === "submitted") {
          const next = { ...b, task: undefined, lastTool: undefined };
          agents.set(b.id, { ...next, status: statusOf(next) });
        }
      // The last result and the last trouble belong to the attempt before.
      return put(
        {
          ...a,
          task,
          words: { block: "", text: "" },
          lastTool: undefined,
          trouble: undefined,
          usage: undefined,
          pointing: byItself(a),
        },
        { tasks: crew.tasks.with(id, { title, attemptId, agentId: a.id }) },
        agents,
      );
    }
    case "attempt.ended": {
      const { state, reason, cost, tokens } = e.payload;
      const known = crew.tasks.get(e.task_id as TaskId);
      const handedIn = state === "submitted" || state === "merged";
      const more =
        known && known.attemptId === e.attempt_id && !handedIn
          ? { tasks: crew.tasks.with(e.task_id as TaskId, { ...known, agentId: undefined }) }
          : {};
      const spent = add(a.spent, cost);
      // An earlier attempt says nothing about this one, but it did cost something.
      if (!a.task || a.task.attemptId !== e.attempt_id) return put({ ...a, spent }, more);
      const task = { ...a.task, state: afterAttempt[state], over: true, reason, waitsFor: [] };
      // A limit goes on after the attempt that ran into it.
      const trouble = a.trouble?.limit && state === "interrupted" ? a.trouble : undefined;
      return put({ ...a, task, trouble, usage: { cost, tokens }, spent, pointing: byItself(a) }, more);
    }
    case "merge.finished":
      if (!a.task || a.task.attemptId !== e.attempt_id) return crew;
      return put({ ...a, task: { ...a.task, state: "accepted", reason: undefined } });
    case "merge.conflicted": {
      const { id, at, resolved } = e.payload;
      if (resolved) return crew;
      const question = { id: `conflict/${id}`, title: `Two changes to ${conflictPlace(at)}. Which one stays?` };
      const others = a.questions.filter((q) => q.id !== question.id);
      // It outlives the turn: only `merge.resolved` closes it.
      return put({ ...a, questions: [...others, { ...question, reason: undefined, turn: undefined }] });
    }
    case "merge.resolved": {
      const id = `conflict/${e.payload.conflict_id}`;
      return put({ ...a, questions: a.questions.filter((q) => q.id !== id) });
    }
    case "task.state": {
      // News about an earlier task, or an earlier try at this one, changes nothing now.
      if (!a.task || e.task_id !== a.task.id) return crew;
      if (e.attempt_id && a.task.attemptId && e.attempt_id !== a.task.attemptId) return crew;
      const { state, reason, waits_for } = e.payload;
      // After the attempt, the task goes on without this agent. Only the verdict on its work is still about it.
      if (a.task.over && !(a.task.state === "submitted" && ["accepted", "failed", "cancelled"].includes(state)))
        return crew;
      const task = { ...a.task, state, reason, waitsFor: waits_for };
      // Open actions and questions stay. Only their own closing events, or the end of the turn, close them.
      return put({ ...a, task, trouble: undefined });
    }
    case "turn.started": {
      const next = { ...a, trouble: undefined, turns: opened(a, e) };
      if (crew.runId !== CHATS || e.turn_id === undefined) return put(next);
      // A request is the task of a chat. The chat that was asked last stands last.
      const agents = new Map(crew.agents);
      agents.delete(a.id);
      const task: AgentTask = {
        id: e.turn_id,
        attemptId: e.turn_id,
        title: titleOf(e.payload.prompt),
        from: e.payload.asked_by,
        state: "running",
        over: false,
        reason: undefined,
        waitsFor: [],
      };
      return put({ ...next, task, lastTool: undefined, pointing: byItself(a) }, {}, agents);
    }
    case "turn.ended": {
      const turn = turnKey(e);
      const tools = a.tools.filter((t) => !t.key.startsWith(`${turn}/`));
      const questions = a.questions.filter((q) => q.turn !== turn);
      const turns = (a.turns ?? []).filter((t) => t !== turn);
      // Another turn is still going, so nothing has stopped.
      if (turns.length) return put({ ...a, tools, questions, turns });
      const { outcome, problem, interrupted } = e.payload;
      if (crew.runId === CHATS && a.task) {
        const limited = outcome === "failed" && (problem?.kind === "usage_limit" || (!problem && !!a.trouble?.limit));
        const reason = problem?.message ?? (interrupted ? cutOff : (a.trouble?.message ?? turnTrouble[outcome]));
        const task: AgentTask = {
          ...a.task,
          state: interrupted ? "interrupted" : afterTurn[outcome],
          over: true,
          reason: outcome === "completed" ? undefined : reason,
        };
        const trouble = limited && reason ? { message: reason, stopped: true, limit: true } : undefined;
        return put({ ...a, task, tools, questions, turns, trouble, pointing: byItself(a) });
      }
      const message =
        outcome === "failed"
          ? (problem?.message ?? a.trouble?.message ?? (interrupted ? cutOff : undefined))
          : undefined;
      // Pressing Stop on an agent that has no task leaves it ready for one.
      const idle = !a.task || isOver(a.task);
      const words = outcome === "stopped" && idle ? undefined : (message ?? turnTrouble[outcome]);
      const limit = outcome === "failed" && (problem?.kind === "usage_limit" || (!problem && !!a.trouble?.limit));
      const trouble = words ? { message: words, stopped: true, limit } : undefined;
      return put({ ...a, tools, questions, turns, trouble, pointing: byItself(a) });
    }
    case "problem.reported": {
      const { problem, retrying } = e.payload;
      const message = retrying ? `${problem.message} Trying again.` : problem.message;
      const limit = problem.kind === "usage_limit";
      return put({ ...a, trouble: { message, stopped: a.trouble?.stopped ?? false, limit } });
    }
    case "reply.text":
    case "tool.output":
      if (e.kind === "reply.text" && a.words) {
        const { block, text } = e.payload;
        // Only the end is kept, which is where an agent says what it did.
        a.words.text = ((a.words.block === block ? a.words.text : "") + text).slice(-SAID);
        a.words.block = block;
      }
      return a.trouble || !a.turns?.includes(turnKey(e))
        ? put({ ...a, trouble: undefined, turns: opened(a, e) })
        : crew;
    case "tool.started": {
      const key = callKey(e, e.payload.call);
      const at = e.payload.part_id;
      return put({
        ...a,
        trouble: undefined,
        turns: opened(a, e),
        tools: [
          ...a.tools.filter((t) => t.key !== key),
          { key, label: e.payload.label, attemptId: e.attempt_id ?? a.task?.attemptId },
        ],
        pointing: at === undefined ? stillThere(a) : { at: { part: at }, tool: key, sequence: e.sequence },
      });
    }
    case "tool.renamed": {
      const key = callKey(e, e.payload.call);
      if (!a.tools.some((t) => t.key === key)) return crew;
      return put({ ...a, tools: a.tools.map((t) => (t.key === key ? { ...t, label: e.payload.label } : t)) });
    }
    case "tool.ended": {
      const key = callKey(e, e.payload.call);
      const { outcome, summary, files = [] } = e.payload;
      const tool = a.tools.find((t) => t.key === key);
      const tools = a.tools.filter((t) => t !== tool);
      const last = files.at(-1)?.path;
      let pointing = a.pointing;
      // It never ran, so nothing was done there.
      if ((outcome === "refused" || outcome === "withdrawn") && pointing?.tool === key) pointing = undefined;
      // A part that the agent or a running action named goes before a file that was changed.
      else if (last !== undefined && pointing?.tool !== key && !stillThere({ ...a, tools }))
        pointing = { at: { file: last }, tool: key, sequence: e.sequence };
      return put({
        ...a,
        tools,
        pointing,
        // What was done for an earlier task is not a result of this one.
        lastTool: tool && tool.attemptId === a.task?.attemptId ? { label: tool.label, outcome, summary } : a.lastTool,
        files: addNames(
          a.files,
          files.map((f) => f.path),
        ),
        changes: files.reduce((all, f) => all.with(f.path, e.sequence), a.changes),
      });
    }
    case "cursor.pointed":
      return put({ ...a, pointing: { at: { part: e.payload.part_id }, tool: undefined, sequence: e.sequence } });
    case "cursor.left":
      return put({ ...a, pointing: undefined });
    case "message.public": {
      const { text, to } = e.payload;
      return { ...crew, message: { agentId: a.id, to, text, sequence: e.sequence, at: e.timestamp } };
    }
    case "handoff.sent": {
      const { to, artifact, summary } = e.payload;
      const others = crew.handoffs.filter((h) => h.from !== a.id || h.to !== to);
      const sent = { id: e.event_id, from: a.id, to, artifact, summary, sequence: e.sequence };
      return { ...crew, handoffs: [...others, sent] };
    }
    case "drawing.added": {
      const { drawing_id: id, drawing } = e.payload;
      return { ...crew, drawings: crew.drawings.with(id, { id, agentId: a.id, drawing, sequence: e.sequence }) };
    }
    case "drawing.removed":
      return { ...crew, drawings: e.payload.drawing_ids.reduce((all, id) => all.without(id), crew.drawings) };
    case "approval.requested": {
      const { approval_id: id, title, details } = e.payload;
      const others = a.questions.filter((q) => q.id !== id);
      return put({ ...a, questions: [...others, { id, title, reason: details.reason, turn: turnKey(e) }] });
    }
    case "approval.closed": {
      const { approval_id: id, outcome, decision } = e.payload;
      const asked = a.questions.find((q) => q.id === id);
      if (!asked) return crew;
      const answer = { id, title: asked.title, outcome, byYou: decision !== undefined };
      return put({
        ...a,
        questions: a.questions.filter((q) => q !== asked),
        answered: [...a.answered, answer].slice(-ANSWERS),
      });
    }
    case "artifact.published": {
      const { artifact } = e.payload;
      const key = `${artifact.version} ${artifact.artifact_id}`;
      return a.artifacts.get(key) ? crew : put({ ...a, artifacts: a.artifacts.with(key, artifact) });
    }
    default:
      return crew;
  }
}

/** Nothing goes on after its run, so whatever is still open was cut off. */
function endRun(crew: Crew, runEnded: RunEnd): Crew {
  const agents = new Map(crew.agents);
  for (const a of agents.values()) {
    // A conflict still waits for the user.
    const questions = a.questions.filter((q) => q.id.startsWith("conflict/"));
    const task: AgentTask | undefined =
      a.task && !isOver(a.task) ? { ...a.task, state: "interrupted", over: true, reason: undefined } : a.task;
    const next: Agent = { ...a, task, questions, tools: [], turns: a.turns && [], pointing: byItself(a) };
    agents.set(a.id, { ...next, status: statusOf(next) });
  }
  return { ...crew, agents, runEnded };
}

/** Where the agent pointed by itself. What an action named ends with the work it was for. */
const byItself = (a: Agent) => (a.pointing?.tool === undefined ? a.pointing : undefined);
/** The same, or the target of an action that still runs. */
const stillThere = (a: Agent) => (a.tools.some((t) => t.key === a.pointing?.tool) ? a.pointing : byItself(a));

function add(spent: Spent, cost: Cost): Spent {
  if (cost.state === "included") return { ...spent, included: spent.included + 1 };
  if (cost.state !== "known") return { ...spent, unknown: spent.unknown + 1 };
  const { currency, millionths } = cost.money;
  return { ...spent, known: { ...spent.known, [currency]: (spent.known[currency] ?? 0) + millionths } };
}

const isNews = (e: ReceivedEvent) =>
  isKnown(e) &&
  (["approval.requested", "handoff.sent", "test.recorded", "merge.conflicted", "run.ended"].includes(e.kind) ||
    (e.kind === "problem.reported" && !e.payload.retrying) ||
    (e.kind === "attempt.ended" && ["failed", "interrupted"].includes(e.payload.state)));

/** Which part a file belongs to. The project's records say so: see `partOfFileIn`. */
export type PartOfFile = (path: string) => PartId | undefined;
/** The part an agent is at, if an event named it or a file that belongs to it. */
export const partAt = (a: Agent, partOfFile?: PartOfFile): PartId | undefined =>
  !a.pointing ? undefined : "part" in a.pointing.at ? a.pointing.at.part : partOfFile?.(a.pointing.at.file);

/** The sessions in which it has a turn open, which is what Stop can stop. */
export const openSessions = (a: Agent): SessionId[] => [
  ...new Set((a.turns ?? []).map((t) => t.slice(0, t.lastIndexOf("/"))).filter((id) => id !== "undefined")),
];

const afterAttempt: Record<AttemptState, AgentTask["state"]> = {
  running: "running",
  submitted: "submitted",
  merged: "accepted",
  rejected: "rejected",
  interrupted: "interrupted",
  stopped: "stopped",
  failed: "failed",
};
const cutOff = "Cut off before it finished";

const recordWords: Record<RecordRef["record"], string> = {
  name: "the project\u2019s name",
  brief: "the brief",
  dossier: "the write-up in the brief",
  up: "which way is up",
  software: "whether it is software alone",
  part: "a part",
  material: "a material",
  requirement: "a requirement",
  task: "a task",
  instance: "a piece",
  joint: "a joint",
  wire: "a wire",
  friction: "a friction value",
  simulation: "a simulation",
  artifact: "a result",
};
const conflictPlace = (at: ConflictAt) =>
  at.at === "record" ? recordWords[at.target.record] : at.at === "text" ? `${at.path}, line ${at.first_line}` : at.path;

/** Works out one run from a whole stream that is already complete, such as a saved recording. */
export const replay = (events: Iterable<ReceivedEvent>, runId: RunId): Crew =>
  [...events].sort((x, y) => x.sequence - y.sequence).reduce(applyEvent, emptyCrew(runId));

export const statusLabel: Record<AgentStatus, string> = {
  ready: "Ready",
  queued: "Queued",
  working: "Working",
  between: "Between turns",
  waiting: "Needs you",
  blocked: "Blocked",
  interrupted: "Interrupted",
  review: "Waiting for review",
  returned: "Sent back",
  done: "Done",
  failed: "Failed",
};

/** Whose work an agent is waiting for. A task that nobody has yet has no agent. */
export const waitsFor = (crew: Crew, a: Agent) =>
  a.status === "blocked" || a.status === "queued" ? (a.task?.waitsFor ?? []).map((id) => crew.tasks.get(id)) : [];

export type Waiting =
  | { on: "you" }
  /** Whoever has the tasks it waits for. */
  | { on: "agent"; agents: readonly AgentId[] }
  /** A task that nobody has yet. */
  | { on: "task" }
  | { on: "limit" }
  | { on: "tool"; label: string };

/** What an agent waits for, from its events. Undefined when it waits for nothing that was recorded. */
export function waitingOn(crew: Crew, a: Agent): Waiting | undefined {
  if (a.status === "waiting") return { on: "you" };
  if (a.trouble?.limit) return { on: "limit" };
  const tasks = waitsFor(crew, a);
  const agents = [...new Set(tasks.flatMap((t) => (t?.agentId && t.agentId !== a.id ? [t.agentId] : [])))];
  if (agents.length) return { on: "agent", agents };
  if (tasks.some((t) => !t?.agentId)) return { on: "task" };
  const tool = a.tools.at(-1);
  return tool && { on: "tool", label: tool.label };
}
export const waitingWords = (crew: Crew, w: Waiting): string =>
  w.on === "you"
    ? "You"
    : w.on === "agent"
      ? list(w.agents.map((id) => nameOf(crew, id)))
      : w.on === "task"
        ? "A task that nobody has yet"
        : w.on === "limit"
          ? "A usage limit"
          : stepName(w.label).name;

/**
 * The first line of what a program or an agent wrote, without its Markdown
 * marks. Empty when it is data, which is never shown as it is.
 */
export function oneLine(text: string): string {
  if (readable(text)) return "";
  const first =
    unescaped(text)
      .split("\n")
      .find((l) => l.trim()) ?? "";
  return first
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+)/, "")
    .replace(/(\*\*|__|`)/g, "")
    .trim();
}

/** One plain line on what an agent is doing, from its own events. */
export const activityOf = (crew: Crew, a: Agent): string =>
  waitingOn(crew, a)?.on === "limit" ? `Usage limit. ${doing(crew, a)}` : doing(crew, a);

function doing(crew: Crew, a: Agent): string {
  const title = a.task?.title;
  const question = a.questions[0];
  if (question) return question.title;
  if (a.status === "working" && a.tools.length)
    return a.trouble?.message ?? stepName(a.tools.at(-1)?.label as string).name;
  const last = a.lastTool;
  // An answer that is data says nothing in one line, so the step is named instead.
  const result = last?.summary ? oneLine(last.summary) || stepName(last.label).name : undefined;
  if (a.status === "done" || a.status === "review") return (last?.outcome === "completed" && result) || (title ?? "");
  if (a.status === "interrupted") return a.task?.reason ?? cutOff;
  if (a.status === "returned") return a.task?.reason ?? title ?? "";
  if (a.status === "failed") return a.task?.reason ?? result ?? title ?? "";
  if (a.trouble) return a.trouble.message;
  if (a.status === "blocked" || a.status === "queued") {
    const tasks = waitsFor(crew, a);
    const who = tasks.map((t) =>
      !t?.agentId ? "a task nobody has yet" : t.agentId === a.id ? t.title : nameOf(crew, t.agentId),
    );
    return who.length ? `Waiting for ${list([...new Set(who)])}` : (a.task?.reason ?? title ?? "");
  }
  if (a.task?.state === "cancelled") return "Task cancelled";
  if (a.task?.state === "stopped") return a.task.reason ?? "Stopped by you";
  if (a.task?.state === "answered") return "Answered in the chat";
  return title ?? (a.discipline === "chat" ? "Nothing asked yet" : "No task yet");
}

/** In the time zone of this computer. */
export const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const list = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** Said about the task, because it can be in any state without an agent. */
const became: Record<TaskState, string> = {
  queued: "is queued",
  running: "is under way",
  blocked: "is blocked",
  awaiting_approval: "is waiting for you",
  interrupted: "was interrupted",
  submitted: "was handed in",
  accepted: "is accepted",
  failed: "failed",
  cancelled: "was cancelled",
};
const attemptWords: Record<AttemptState, string> = {
  running: "is working",
  submitted: "handed in the work",
  merged: "finished, and the work is in the project",
  rejected: "had the work sent back",
  interrupted: "was interrupted",
  stopped: "was stopped",
  failed: "failed",
};
const runWords: Record<RunEnd["outcome"], string> = {
  completed: "The run finished",
  stopped: "You stopped the run",
  model_refused: "The run ended",
  failed: "The run failed",
  interrupted: "The run was interrupted",
};
const toolWords: Record<ToolOutcome, string> = {
  completed: "",
  refused: "was refused",
  stopped: "was stopped",
  withdrawn: "did not start",
  failed: "failed",
};
const andThen = (text: string | undefined) => {
  const line = text && oneLine(text);
  return line ? `: ${line}` : "";
};

/** What a line can be opened to show. */
function bodyOf(e: Extract<ReceivedEvent, Event>): string | undefined {
  if (e.kind === "tool.ended") return e.payload.summary || undefined;
  if (e.kind === "message.public") return e.payload.text || undefined;
  if (e.kind === "test.recorded") return e.payload.evidence || undefined;
  // A reason can run over several lines, and the sentence holds only the first.
  if (e.kind === "attempt.ended" || e.kind === "task.state") return e.payload.reason || undefined;
  if (e.kind === "run.ended") return runEnd(e.payload).message || undefined;
  if (e.kind === "drawing.added") return e.payload.drawing.text || undefined;
  return undefined;
}

/** The action a line is about. `before` is the crew before the event, which still has an ended action. */
function stepOf(before: Crew, e: Extract<ReceivedEvent, Event>): LogLine["step"] {
  const who = () => (e.agent_id ? nameOf(before, e.agent_id) : "Unknown");
  if (e.kind === "tool.started")
    return { call: callKey(e, e.payload.call), who: who(), name: stepName(e.payload.label).name, outcome: "running" };
  if (e.kind !== "tool.ended") return undefined;
  const call = callKey(e, e.payload.call);
  const label = e.agent_id && before.agents.get(e.agent_id)?.tools.find((t) => t.key === call)?.label;
  return {
    call,
    who: who(),
    name: label ? stepName(label).name : "A step",
    outcome: e.payload.interrupted ? "interrupted" : e.payload.outcome,
  };
}

/** openform is named only when the event says so. */
const byOpenform = (e: ReceivedEvent) =>
  isKnown(e) && (e.kind === "approval.requested" || e.kind === "approval.closed") && e.payload.asked_by === "openform";

/**
 * One plain sentence for the log and for screen readers. Undefined for events
 * that would only be noise here, such as each piece of an answer.
 */
export const describeEvent = (crew: Crew, e: ReceivedEvent, artifactName?: ArtifactName) =>
  describe(crew, e, (a) => artifactWords(a, artifactName));

function describe(
  crew: Crew,
  e: ReceivedEvent,
  artifact: (a: ArtifactRef) => string,
  step = isKnown(e) ? stepOf(crew, e) : undefined,
): string | undefined {
  // openform can ask something inside an agent's session, and then it is still openform that asks.
  const who = byOpenform(e) ? "openform" : e.agent_id ? nameOf(crew, e.agent_id) : "Unknown";
  if (!isKnown(e)) return `${who}: something this version of openform cannot read (${e.kind})`;
  switch (e.kind) {
    case "agent.joined":
      return `${e.payload.name} joined`;
    case "run.started":
      return `${askerName(crew, e.payload.started_by, "You")} started the run: ${e.payload.name}`;
    case "run.ended": {
      const { outcome, message } = runEnd(e.payload);
      return `${runWords[outcome]}${andThen(message)}`;
    }
    case "attempt.started":
      return `${askerName(crew, e.payload.from, "You")} gave ${who} a task: ${e.payload.title}`;
    case "attempt.ended":
      return `${who} ${attemptWords[e.payload.state]}${andThen(e.payload.reason)}`;
    case "task.state": {
      const title = crew.tasks.get(e.task_id as TaskId)?.title;
      return `${title === undefined ? "A task" : `\u201C${title}\u201D`} ${became[e.payload.state]}${andThen(e.payload.reason)}`;
    }
    case "merge.finished":
      return `${who}\u2019s work was added to the project`;
    case "merge.conflicted":
      return `${who}\u2019s work clashes with another change to ${conflictPlace(e.payload.at)}`;
    case "merge.resolved": {
      const { kept, by } = e.payload.resolution;
      const one = by.who === "user" ? "You" : by.who === "agent" ? nameOf(crew, by.agent_id) : "openform";
      const what = {
        project: "kept what the project had",
        attempt: `kept ${who}\u2019s change`,
        neither: "wrote something new",
      };
      return `${one} settled a clash and ${what[kept]}`;
    }
    case "session.ready":
      return e.run_id === CHATS && !e.payload.resumed ? `${who} opened with ${e.payload.provider}` : undefined;
    case "turn.started":
      return e.run_id === CHATS
        ? `${askerName(crew, e.payload.asked_by, "You")} asked ${who}: ${titleOf(e.payload.prompt)}`
        : undefined;
    case "turn.ended": {
      if (e.run_id === CHATS && e.payload.outcome === "completed") return `${who} answered`;
      const words = e.payload.interrupted ? cutOff : turnTrouble[e.payload.outcome];
      return words && `${who}: ${e.payload.problem?.message ?? words}`;
    }
    case "tool.started":
      return `${who}: ${stepName(e.payload.label).name}`;
    case "tool.ended": {
      const how = e.payload.interrupted ? "was interrupted" : toolWords[e.payload.outcome];
      return `${who}: ${step?.name}${how && ` ${how}`}`;
    }
    case "cursor.pointed":
      return `${who} pointed at a part`;
    case "cursor.left":
      return `${who} stepped back`;
    case "message.public":
      return `${who}${e.payload.to ? ` to ${askerName(crew, e.payload.to)}` : ""}${andThen(e.payload.text)}`;
    case "handoff.sent":
      return `${who} handed ${artifact(e.payload.artifact)} to ${nameOf(crew, e.payload.to)}`;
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
      return `${who} published ${artifact(e.payload.artifact)}`;
    case "test.recorded":
      return `${e.payload.name} ${e.payload.passed ? "passed" : "failed"}${andThen(e.payload.evidence)}`;
    case "problem.reported":
      return `${who}: ${e.payload.problem.message}`;
    case "provider.unknown":
      return `${e.payload.provider} sent something openform does not know (${e.payload.name})`;
    default:
      return undefined;
  }
}
