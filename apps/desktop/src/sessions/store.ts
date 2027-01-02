// The agent sessions of one open project, built from its events. The core holds
// the truth: this holds what the events said, and the text not sent yet.

import {
  type ApprovalAsker,
  type ApprovalDetails,
  type ApprovalId,
  type Batch,
  type Command,
  type CommandError,
  type Decision,
  type Event,
  isKnown,
  type PlanStep,
  type Preview,
  type Project,
  type ProjectId,
  type ReceivedEvent,
  type Reply,
  type RunLimits,
  type SessionId,
  type Show,
  StreamReader,
  type ToolKind,
  type ToolOutcome,
  type TurnEnded,
  type TurnId,
} from "@openform/contracts";
import { fits, partsOf } from "../connections/local";
import { link as engines } from "../engines/manager";
import { asked, briefed, carries, expanded, holding, noted } from "../guide/briefing";
import { answered, questionsDue } from "../guide/questions";
import { keep, read } from "../own";
import { type Role, setRole } from "../roles";
import type { Ask } from "../session";

/** How much of a tool's output is kept for the screen. The history holds all of it. */ import { withView } from "../twin/looking";

export const OUTPUT_KEPT = 4000;
/** Older than this, a request to show something is history. */
const SHOW_MS = 15_000;

/** Words sent while the agent worked, which it has not had yet. */
export interface Queued {
  id: number;
  text: string;
  /** On their way to the agent, so too late to take back. */
  sending: boolean;
}

export type Item =
  | { kind: "added"; key: string; text: string }
  | { kind: "reply"; block: string; text: string; lastPiece: number }
  | {
      kind: "tool";
      /** The helper that took this step. */
      agent?: string;
      call: string;
      label: string;
      /** What sort of tool it is. */
      tool: ToolKind;
      /** Undefined while it runs. */
      outcome: ToolOutcome | undefined;
      interrupted: boolean;
      output: string;
      summary: string | undefined;
      files: string[];
      /** What changed in them, where the program said. */
      diffs?: { path: string; diff: string }[];
      /** How long it ran, from the events' own times. */
      took?: number;
    };

export interface Turn {
  id: TurnId;
  prompt: string;
  items: Item[];
  /** Undefined while it runs. */
  ended: TurnEnded | undefined;
  /** When it started, and how long it ran, from the events' own times. */
  started?: number;
  took?: number;
  /** The agent's own list of steps, as it last gave it. */
  plan?: PlanStep[];
  /** The program had nothing kept of the session after this, and began it anew. */
  forgotten?: boolean;
  /** openform gives the new one what was said, with the next request. */
  given?: boolean;
}

export interface AgentSession {
  id: SessionId;
  provider: string;
  model: string | undefined;
  turns: Turn[];
  /** The last trouble told of, until the next turn starts. */
  trouble: string | undefined;
  /** When it last said that a usage limit is reached, in ms since 1970. 0 when it never did. */
  limitedAt: number;
  /** When a turn of it last completed, in the same way. */
  answeredAt: number;
  /** When anything was last heard from it, in ms since 1970. */
  heard: number;
  /** When each running tool started, by its call. */
  since: Record<string, number>;
  /** How many times it opened or could not be opened. */
  openings: number;
  /** Whether openform's words went with a request since the program last opened the session. */
  told: boolean;
}

export interface Approval {
  id: ApprovalId;
  sessionId: SessionId | undefined;
  turnId: TurnId | undefined;
  askedBy: ApprovalAsker;
  title: string;
  details: ApprovalDetails;
  choices: Decision[];
  forRun: RunLimits | undefined;
}

export interface SessionsState {
  sessions: AgentSession[];
  /** Questions that wait for an answer, oldest first. */
  approvals: Approval[];
  /** What happened before this screen was there has been read. */
  loaded: boolean;
  /** The session on screen. */
  chosen: SessionId | undefined;
  /** Text typed and not yet sent, for each session. */
  drafts: Record<string, string>;
  /** Text typed before there is a session. Undefined until something was typed. */
  unsent: string | undefined;
  /** Questions whose answer is on its way. */
  answering: ReadonlySet<ApprovalId>;
  /** Sessions that were asked to stop, and have not ended their turn. */
  stopping: ReadonlySet<SessionId>;
  /** Sessions whose agent program has yet to open them. */
  starting: ReadonlySet<SessionId>;
  /** Sessions that opened since this screen reads along. The others may have ended. */
  open: ReadonlySet<SessionId>;
  /** Sessions whose text the user sent, and that have yet to open for it. */
  waiting: ReadonlySet<SessionId>;
  /** For each session, what waits for the agent. Oldest first. */
  queued: Record<string, Queued[]>;
  /** A session is being started, resumed or given a request. */
  busy: boolean;
  /** Why the last command or reading failed. */
  problem: CommandError | undefined;
}

/** How long openform gives a program to open its session. */
const OPENING_MS = 120_000;

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

const empty: SessionsState = {
  sessions: [],
  approvals: [],
  loaded: false,
  chosen: undefined,
  drafts: {},
  unsent: undefined,
  answering: new Set(),
  stopping: new Set(),
  starting: new Set(),
  open: new Set(),
  waiting: new Set(),
  queued: {},
  busy: false,
  problem: undefined,
};

const TYPED = "openform.typed.";

/** Words that wait in line, before what was typed since. */
const joined = (items: Queued[], typed = "") =>
  [...items.map((q) => q.text), typed].filter((t) => t.trim()).join("\n\n");

function kept(project: ProjectId): Partial<SessionsState> {
  try {
    return JSON.parse(read(TYPED + project) || "{}");
  } catch {
    return {};
  }
}

export class SessionStore {
  #state: SessionsState = empty;
  #listeners = new Set<() => void>();
  #reader: StreamReader;
  /** Text streamed and not saved yet, by turn and block, then by piece. */
  #previews = new Map<string, Map<number, string>>();
  /** Sessions of a run's agents. Their words are not the chat's, not even while they stream. */
  readonly #ofRuns = new Set<SessionId>();
  /** The turn whose previews go next. The one that ended last keeps its own for a while. */
  #endedLast = new Map<SessionId, TurnId>();
  #closed = false;
  #queuedSoFar = 0;
  /** Above zero while many changes are made at once, so that listeners hear once. */
  #holding = 0;
  #changed = false;
  /** A `read_events` is on its way. Its reply tells what is still missing. */
  #reading = false;
  /** What happened before this screen was there has been read. */
  #loaded = false;
  readonly #stop: () => void;
  /** Told what the agent on screen asks to show, as it happens. Never of what is read back. */
  onShow: ((show: Show) => void) | undefined;
  /** Told when another chat is chosen or a new request starts. */
  onNewRequest: (() => void) | undefined;

  /** The project on screen, which openform's words to the agent are about. */
  project: () => Project | undefined = () => undefined;

  /** The request with what openform adds ahead of it: how to help, and a batch of questions when one is due. */
  #framed(id: SessionId, text: string): string {
    const told = this.#state.sessions.find((s) => s.id === id)?.told;
    // A command for the CLI has to begin the request.
    if (told && text.startsWith("/")) return text;
    const turns = this.#state.sessions.flatMap((s) => s.turns).sort((a, b) => (a.started ?? 0) - (b.started ?? 0));
    const due = questionsDue(turns, this.project());
    if (told) return due ? noted(text, due) : text;
    return briefed(text, [holding(this.project()), answered(turns), due].filter(Boolean).join("\n\n"));
  }

  constructor(
    readonly projectId: ProjectId,
    readonly ask: Ask,
    readonly batches: (take: (batch: Batch) => void) => () => void,
  ) {
    // What was typed and not sent is still there after a restart, such as an update's.
    this.#state = { ...empty, ...kept(projectId) };
    this.#reader = new StreamReader({ stream: "project", project_id: projectId });
    this.#stop = batches((batch) => this.take(batch));
    void this.#read(0).then(() => {
      this.#loaded = true;
      // The newest, and it stays while others come.
      const chosen = this.#state.chosen ?? this.#state.sessions.at(-1)?.id;
      if (!this.#closed) this.#set({ chosen, loaded: true });
    });
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  close() {
    this.#closed = true;
    this.#stop();
  }

  take(batch: Batch) {
    if (this.#closed) return;
    const taken = this.#reader.take(batch);
    this.#together(() => {
      this.#apply(taken.events);
      this.#preview(taken.previews);
    });
    if (taken.askAfter !== undefined && !this.#reading) void this.#read(taken.askAfter);
  }

  async #read(after: number) {
    const stream = { stream: "project", project_id: this.projectId } as const;
    this.#reading = true;
    const reply = await this.#send({ command: "read_events", args: { stream, after } });
    this.#reading = false;
    if (this.#closed) return;
    if (reply.result === "failed") {
      this.#reader.answer();
      return this.#set({ problem: reply.error });
    }
    if (reply.answer.answer !== "events") {
      this.#reader.answer();
      return this.#set({ problem: strange });
    }
    const taken = this.#reader.answer(reply.answer.value);
    this.#together(() => this.#apply(taken.events));
    // Still behind, perhaps of a newer event that a batch told of meanwhile.
    if (taken.askAfter === undefined) return;
    // Stop if nothing new came, or it would go round for ever. The next batch asks again.
    if (this.#reader.last > after) await this.#read(taken.askAfter);
    else this.#reader.answer();
  }

  async #send(command: Command): Promise<Reply> {
    try {
      return await this.ask(command);
    } catch {
      return { command_id: "", result: "failed", error: strange } as unknown as Reply;
    }
  }

  async #command(command: Command) {
    this.#set({ busy: true, problem: undefined });
    const reply = await this.#send(command);
    this.#set({ busy: false, problem: reply.result === "failed" ? reply.error : undefined });
    this.#next();
    return reply.result === "done" ? reply.answer : undefined;
  }

  choose = (chosen: SessionId) => {
    this.onNewRequest?.();
    this.#set({ chosen, problem: undefined });
  };

  /** What a small model of the session's AI says about `code`. Nothing goes into the session. */
  explain = async (sessionId: SessionId, code: string): Promise<{ text?: string; problem?: string }> => {
    const args = { project_id: this.projectId, session_id: sessionId, code };
    const reply = await this.#send({ command: "explain", args });
    if (reply.result === "failed") return { problem: `${reply.error.message} ${reply.error.next_step}` };
    return reply.answer.answer === "explained" ? { text: reply.answer.value } : { problem: strange.message };
  };

  /** The session on screen: the chosen one, or the newest. */
  current() {
    const { sessions, chosen } = this.#state;
    return sessions.find((s) => s.id === chosen) ?? sessions.at(-1);
  }

  /** Shows why something that was done for a request did not work. */
  tell(problem: CommandError) {
    this.#set({ problem });
  }

  /** `id` is the chat that the words are for, when something took a while since they were written. */
  type(draft: string, id = this.current()?.id) {
    if (!id) return this.#set({ unsent: draft });
    this.#set({ drafts: { ...this.#state.drafts, [id]: draft } });
    // Only what the user pressed Send for goes out by itself.
    this.#waits(id, false);
  }

  /** What was typed and not sent goes along. `first` is for a project where nothing was asked yet. */
  async start(choice: string, first = "") {
    const [provider, model] = partsOf(choice);
    const from = this.current()?.id;
    const answer = await this.#command({
      command: "start_session",
      args: { project_id: this.projectId, provider, ...(model && { model }) },
    });
    // What it failed for may be an engine that openform can now ask about.
    if (!answer) engines.look();
    if (answer?.answer !== "session") return;
    const id = answer.value;
    this.onNewRequest?.();
    this.#set({ sessions: this.#with(id, (s) => ({ ...s, provider: s.provider || provider })), chosen: id });
    this.#begun(id, 0);
    const { drafts, sessions } = this.#state;
    const typed = from ? (from !== id ? (drafts[from] ?? "") : "") : (this.#state.unsent ?? "");
    const text = drafts[id] || typed || (sessions.some((s) => s.turns.length) ? "" : first);
    this.#set({ unsent: undefined, drafts: { ...drafts, ...(typed && from && { [from]: "" }), [id]: text } });
    if (from) this.#waits(from, false);
  }

  #warming: Promise<void> | undefined;
  /** What was already tried ahead of a Send. A failure is told when Send is pressed, not here. */
  readonly #warmed = new Set<string>();

  /**
   * Starts the agent while the request is being written, so that Send does not wait for
   * it. `choice` is for a project with no chat yet.
   */
  warm(choice: string | undefined) {
    const { loaded, busy, open, starting } = this.#state;
    const id = this.current()?.id;
    const key = id ?? choice;
    if (!loaded || busy || !key || this.#warming || this.#warmed.has(key)) return;
    if (id && (open.has(id) || starting.has(id) || this.#running(id))) return;
    this.#warmed.add(key);
    this.#warming = this.#warm(id, key).finally(() => {
      this.#warming = undefined;
    });
  }

  /** Done when no start ahead of a Send is on its way. */
  warmed = () => this.#warming ?? Promise.resolve();

  async #warm(had: SessionId | undefined, key: string) {
    const project = { project_id: this.projectId };
    if (had) {
      const openings = this.#openings(had);
      const reply = await this.#send({ command: "resume_session", args: { ...project, session_id: had } });
      if (reply.result === "done") this.#resumed(had, openings, reply.answer);
      return;
    }
    const [provider, model] = partsOf(key);
    const reply = await this.#send({
      command: "start_session",
      args: { ...project, provider, ...(model && { model }) },
    });
    if (reply.result !== "done" || reply.answer.answer !== "session") return;
    const id = reply.answer.value;
    // What was typed meanwhile moves to the chat's own box.
    const { unsent, drafts } = this.#state;
    this.#set({
      // The model too, until it is told: Send looks whether this chat is for the one picked.
      sessions: this.#with(id, (s) => (s.provider ? s : { ...s, provider, model })),
      chosen: id,
      unsent: undefined,
      drafts: { ...drafts, [id]: drafts[id] || unsent || "" },
    });
    this.#begun(id, 0);
  }

  /** An empty chat: one that is there already, or a new one. */
  async newChat(choice: string) {
    await this.warmed();
    const empty = this.#state.sessions.findLast((s) => !s.turns.length);
    if (empty && fits(empty, choice)) return this.choose(empty.id);
    await this.start(choice);
  }

  /** Sends the text of the session on screen. One that is not open is opened for it first. */
  async prompt(id = this.current()?.id) {
    // Which chat it is was settled at the press. Another may be on screen after the wait.
    if (this.#warming) await this.#warming;
    id ??= this.current()?.id;
    const text = id ? this.#state.drafts[id] : undefined;
    if (!id || !text?.trim()) return;
    if (this.#running(id)) {
      this.#line(id, [...this.#lined(id), { id: ++this.#queuedSoFar, text, sending: false }]);
      return this.#set({ drafts: { ...this.#state.drafts, [id]: "" } });
    }
    if (this.#state.busy) return;
    if (this.#state.starting.has(id)) this.#waits(id, true);
    else await this.#deliver(id);
  }

  /**
   * Sends words spoken on a call, and leaves what is typed in the box. They wait here,
   * not in the box, while the session opens. Gives their place in line when the agent is at work.
   */
  async say(words: string): Promise<number | undefined> {
    if (this.#warming) await this.#warming;
    const id = this.current()?.id;
    if (!id) return;
    const { open, starting } = this.#state;
    if (!open.has(id) && !starting.has(id) && !this.#running(id)) await this.resume();
    await this.#until(() => this.#running(id) || (!this.#state.busy && !this.#state.starting.has(id)));
    if (this.#running(id)) {
      this.#line(id, [...this.#lined(id), { id: ++this.#queuedSoFar, text: words, sending: false }]);
      return this.#queuedSoFar;
    }
    // One that could not be opened, or is no longer on screen, has them in its box instead.
    const both = () => [this.#state.drafts[id], words].filter((t) => t?.trim()).join("\n\n");
    if (!this.#state.open.has(id) || this.current()?.id !== id)
      return void this.#set({ drafts: { ...this.#state.drafts, [id]: both() } });
    if (!(await this.#deliver(id, false, words))) this.#set({ drafts: { ...this.#state.drafts, [id]: both() } });
  }

  #until(ready: () => boolean) {
    return new Promise<void>((done) => {
      if (ready()) return done();
      const stop = this.subscribe(() => {
        if (!ready()) return;
        stop();
        done();
      });
    });
  }

  #running(id: SessionId) {
    const turn = this.#state.sessions.find((s) => s.id === id)?.turns.at(-1);
    return turn !== undefined && turn.ended === undefined;
  }

  #lined(id: SessionId) {
    return this.#state.queued[id] ?? [];
  }

  #line(id: SessionId, queued: Queued[]) {
    this.#set({ queued: { ...this.#state.queued, [id]: queued } });
  }

  /** Puts words that waited back into the box, before what was typed since. */
  #back(id: SessionId, items: Queued[]) {
    if (!items.length) return;
    const gone = new Set(items.map((q) => q.id));
    this.#line(
      id,
      this.#lined(id).filter((q) => !gone.has(q.id)),
    );
    this.#set({ drafts: { ...this.#state.drafts, [id]: joined(items, this.#state.drafts[id]) } });
  }

  takeBack(id: SessionId, queued: number) {
    this.#back(
      id,
      this.#lined(id).filter((q) => q.id === queued && !q.sending),
    );
  }

  /** Hands one to the agent while it works. It waits on when the agent cannot take it now. */
  async add(id: SessionId, queued: number): Promise<void> {
    const item = this.#lined(id).find((q) => q.id === queued);
    // One at a time, so that they arrive in the order they were written.
    if (!item || !this.#running(id) || this.#state.stopping.has(id) || this.#lined(id).some((q) => q.sending)) return;
    const sending = (now: boolean) =>
      this.#line(
        id,
        this.#lined(id).map((q) => (q.id === queued ? { ...q, sending: now } : q)),
      );
    sending(true);
    const args = { project_id: this.projectId, session_id: id, text: withView(this.projectId, item.text) };
    const reply = await this.#send({ command: "add_to_turn", args });
    if (reply.result !== "failed") {
      this.#line(
        id,
        this.#lined(id).filter((q) => q.id !== queued),
      );
      const next = this.#lined(id)[0];
      if (next) return this.add(id, next.id);
    } else {
      sending(false);
      // Only "not supported" says for certain that they did not arrive.
      if (reply.error.code !== "not_supported") {
        this.#back(id, [{ ...item, sending: false }]);
        this.#set({ problem: reply.error });
      }
    }
    // The request may have ended meanwhile.
    void this.#flush(id);
  }

  /** What still waits when a request ends is the next request, after one that went well. */
  async #flush(id: SessionId) {
    const items = this.#lined(id);
    if (!items.length || this.#running(id) || items.some((q) => q.sending)) return;
    const turn = this.#state.sessions.find((s) => s.id === id)?.turns.at(-1);
    if (turn?.ended?.outcome !== "completed") return this.#back(id, items);
    // `#next` comes back to it.
    if (this.#state.busy) return;
    this.#line(
      id,
      items.map((q) => ({ ...q, sending: true })),
    );
    this.#set({ busy: true, problem: undefined });
    const text = items.map((q) => expanded(q.text)).join("\n\n");
    const args = { project_id: this.projectId, session_id: id, text: this.#framed(id, text) };
    const sent = await this.#send({ command: "prompt", args });
    this.#set({ busy: false });
    // More may have been put in line for the new request while this was on its way.
    if (sent.result !== "failed")
      this.#line(
        id,
        this.#lined(id).filter((q) => !items.some((sent) => sent.id === q.id)),
      );
    else {
      this.#back(id, items);
      // A session that has ended is opened again by pressing Send.
      if (sent.error.code !== "not_found") this.#set({ problem: sent.error });
    }
    this.#next();
  }

  /** Sends what is in the box, or `spoken` past it. False when it did not go out. */
  async #deliver(id: SessionId, again = false, spoken?: string): Promise<boolean> {
    if (spoken === undefined) this.#waits(id, false);
    const draft = spoken ?? this.#state.drafts[id];
    if (!draft?.trim()) return false;
    const text = expanded(draft);
    const args = { project_id: this.projectId, session_id: id };
    this.#set({ busy: true, problem: undefined });
    // openform's words go with the first request after an opening, unless a session that goes on has these already.
    const sent = await this.#send({
      command: "prompt",
      args: { ...args, text: withView(this.projectId, this.#framed(id, text)) },
    });
    if (sent.result !== "failed") {
      // Text typed while it was being sent stays.
      const { drafts } = this.#state;
      const typed = spoken === undefined && drafts[id] === draft;
      this.#set({ busy: false, ...(typed && { drafts: { ...drafts, [id]: "" } }) });
      this.#next();
      return true;
    }
    // The core says this of a session that has ended, and only then.
    if (sent.error.code !== "not_found" || again) {
      this.#set({ busy: false, problem: sent.error });
      this.#next();
      return false;
    }
    const openings = this.#openings(id);
    this.#opens(id, false);
    if (spoken === undefined) this.#waits(id, true);
    const opening = await this.#send({ command: "resume_session", args });
    this.#set({ busy: false });
    if (opening.result === "failed") {
      this.#waits(id, false);
      this.#set({ problem: opening.error });
    } else this.#begun(id, openings);
    this.#next();
    if (spoken === undefined || opening.result === "failed") return false;
    // Nothing else holds spoken words, so they wait here for the opening.
    await this.#until(() => !this.#state.busy && !this.#state.starting.has(id));
    return this.#deliver(id, true, spoken);
  }

  /** Sends what waits for a session that opened while something else was being sent. */
  #next() {
    const { busy, open, waiting } = this.#state;
    const id = [...waiting].find((id) => open.has(id));
    if (id && !busy) void this.#deliver(id, true);
    else if (!busy) {
      const ended = Object.keys(this.#state.queued).find(
        (id) => this.#lined(id as SessionId).length && !this.#running(id as SessionId),
      );
      if (ended) void this.#flush(ended as SessionId);
    }
  }

  #openings(id: SessionId) {
    return this.#state.sessions.find((s) => s.id === id)?.openings ?? 0;
  }

  #waits(id: SessionId, now: boolean) {
    if (this.#state.waiting.has(id) === now) return;
    const waiting = new Set(this.#state.waiting);
    if (now) waiting.add(id);
    else waiting.delete(id);
    this.#set({ waiting });
  }

  #opens(id: SessionId, now: boolean) {
    const open = new Set(this.#state.open);
    if (now) open.add(id);
    else open.delete(id);
    this.#set({ open });
  }

  async resume() {
    const session = this.current();
    if (!session) return;
    const { id, openings } = session;
    const answer = await this.#command({
      command: "resume_session",
      args: { project_id: this.projectId, session_id: id },
    });
    if (answer) this.#resumed(id, openings, answer);
    else engines.look();
  }

  /** A session that was open already says nothing more of it. */
  #resumed(id: SessionId, openings: number, answer: { answer: string }) {
    if (answer.answer === "done") this.#opens(id, true);
    else this.#begun(id, openings);
  }

  /** Its opening may have been told before the command was answered. */
  #begun(id: SessionId, openings: number) {
    if (this.#openings(id) !== openings) return;
    this.#starts(id, true);
  }

  #starts(id: SessionId, now: boolean) {
    const starting = new Set(this.#state.starting);
    if (now) starting.add(id);
    else starting.delete(id);
    this.#set({ starting });
  }

  #opened(id: SessionId) {
    this.#starts(id, false);
    this.#set({ sessions: this.#with(id, (s) => ({ ...s, openings: s.openings + 1 })) });
  }

  async stop(sessionId: SessionId) {
    // Nothing that waited may start anything after this.
    this.#back(
      sessionId,
      this.#lined(sessionId).filter((q) => !q.sending),
    );
    // At once, so that nothing can be allowed after Stop was pressed.
    this.#set({ stopping: new Set(this.#state.stopping).add(sessionId), problem: undefined });
    const reply = await this.#send({ command: "stop", args: { project_id: this.projectId, session_id: sessionId } });
    if (reply.result !== "failed") return;
    this.#set({ problem: reply.error });
    this.#stopped(sessionId);
  }

  /** Deny is always sent, at once. A second Allow waits for the first answer. */
  async answer(approvalId: ApprovalId, decision: Decision) {
    if (decision !== "refuse" && this.#state.answering.has(approvalId)) return;
    this.#set({ answering: new Set(this.#state.answering).add(approvalId), problem: undefined });
    const reply = await this.#send({ command: "answer", args: { approval_id: approvalId, decision } });
    const answering = new Set(this.#state.answering);
    answering.delete(approvalId);
    this.#set({ answering, ...(reply.result === "failed" && { problem: reply.error }) });
  }

  #stopped(sessionId: SessionId) {
    const stopping = new Set(this.#state.stopping);
    if (stopping.delete(sessionId)) this.#set({ stopping });
  }

  /** The sessions, with one changed, or added when it is new. */
  #with(id: SessionId, change: (session: AgentSession) => AgentSession) {
    const have = this.#state.sessions;
    const found = have.find((s) => s.id === id);
    const next = change(
      found ?? {
        id,
        provider: "",
        model: undefined,
        turns: [],
        trouble: undefined,
        limitedAt: 0,
        answeredAt: 0,
        heard: 0,
        since: {},
        openings: 0,
        told: false,
      },
    );
    return found ? have.map((s) => (s === found ? next : s)) : [...have, next];
  }

  #turn(sessionId: SessionId, turnId: TurnId, change: (turn: Turn) => Turn) {
    return this.#with(sessionId, (s) => {
      const found = s.turns.find((t) => t.id === turnId);
      const next = change(found ?? { id: turnId, prompt: "", items: [], ended: undefined });
      return { ...s, turns: found ? s.turns.map((t) => (t === found ? next : t)) : [...s.turns, next] };
    });
  }

  #preview(previews: readonly Preview[]) {
    for (const p of previews) {
      if (this.#ofRuns.has(p.session_id)) continue;
      const key = `${p.turn_id}/${p.of}/${p.block}`;
      const pieces = this.#previews.get(key) ?? new Map<number, string>();
      this.#previews.set(key, pieces);
      pieces.set(p.piece, p.text);
      this.#set({ sessions: this.#with(p.session_id, (s) => ({ ...s, heard: Date.now() })) });
      // A block seen first as a preview still needs its place in the turn.
      this.#set({
        sessions: this.#turn(p.session_id, p.turn_id, (t) =>
          p.of !== "reply" || t.ended || t.items.some((i) => i.kind === "reply" && i.block === p.block)
            ? { ...t }
            : { ...t, items: [...t.items, { kind: "reply", block: p.block, text: "", lastPiece: -1 }] },
        ),
      });
    }
  }

  /** What to show for a block: what is saved, then the pieces streamed after it. */
  shown(turnId: TurnId, of: "reply" | "tool_output", block: string, saved: string, lastPiece: number) {
    const pieces = this.#previews.get(`${turnId}/${of}/${block}`);
    let text = saved;
    for (let at = lastPiece + 1; pieces?.has(at); at++) text += pieces.get(at);
    return text;
  }

  #apply(events: readonly ReceivedEvent[]) {
    for (const e of events) {
      if (isKnown(e)) this.#event(e);
    }
  }

  #event(e: Event) {
    // An agent of a run is no chat of the user's. Only its questions are asked here.
    if (e.run_id && e.session_id) this.#ofRuns.add(e.session_id);
    if (e.run_id && e.kind !== "approval.requested" && e.kind !== "approval.closed") return;
    const { session_id: sid, turn_id: tid } = e;
    // The time it happened, so that history read later is not taken for news.
    const at = Date.parse(e.timestamp);
    if (sid && e.kind !== "connection.closed")
      this.#set({ sessions: this.#with(sid, (s) => ({ ...s, heard: Math.max(s.heard, at) })) });
    const item = (call: string, change: (tool: Extract<Item, { kind: "tool" }>) => Item) => {
      if (!sid || !tid) return;
      this.#set({
        sessions: this.#turn(sid, tid, (t) => ({
          ...t,
          items: t.items.map((i) => (i.kind === "tool" && i.call === call ? change(i) : i)),
        })),
      });
    };
    switch (e.kind) {
      case "session.ready":
        if (!sid) return;
        this.#set({
          sessions: this.#with(sid, (s) => ({
            ...s,
            provider: e.payload.provider,
            model: e.payload.model,
            trouble: undefined,
            // A session that goes on still holds the words it was given, so the same ones are not paid for twice.
            // Only turns since it last began anew count.
            told:
              e.payload.resumed &&
              s.turns
                .slice(s.turns.findLastIndex((t) => t.forgotten) + 1)
                // A request is recorded before the agent takes it, so only one it answered counts.
                .some(
                  (t) =>
                    carries(t.prompt) &&
                    (t.ended?.outcome === "completed" || t.items.some((i) => i.kind === "reply" || i.kind === "tool")),
                ),
            turns: e.payload.resumed
              ? s.turns
              : s.turns.map((t, at) =>
                  at === s.turns.length - 1
                    ? { ...t, forgotten: true, ...(e.payload.given_earlier && { given: true }) }
                    : t,
                ),
          })),
        });
        this.#opened(sid);
        if (this.#loaded) this.#opens(sid, true);
        this.#next();
        return;
      case "turn.started":
        if (!sid || !tid) return;
        if (this.#loaded && sid === this.current()?.id) this.onNewRequest?.();
        this.#set({ sessions: this.#turn(sid, tid, (t) => ({ ...t, prompt: e.payload.prompt, started: at })) });
        this.#set({
          sessions: this.#with(sid, (s) => ({
            ...s,
            trouble: undefined,
            told: s.told || asked(e.payload.prompt).told,
          })),
        });
        return;
      case "turn.added":
        if (!sid || !tid) return;
        this.#set({
          sessions: this.#turn(sid, tid, (t) => ({
            ...t,
            items: [...t.items, { kind: "added", key: e.event_id, text: e.payload.text }],
          })),
        });
        return;
      case "reply.text": {
        if (!sid || !tid) return;
        const { block, text, last_piece: lastPiece } = e.payload;
        this.#set({
          sessions: this.#turn(sid, tid, (t) => {
            const old = t.items.find((i) => i.kind === "reply" && i.block === block);
            if (!old) return { ...t, items: [...t.items, { kind: "reply", block, text, lastPiece }] };
            return {
              ...t,
              items: t.items.map((i) =>
                i === old && i.kind === "reply" ? { ...i, text: i.text + text, lastPiece } : i,
              ),
            };
          }),
        });
        return;
      }
      case "tool.started": {
        if (!sid || !tid) return;
        const { call, label, tool, agent } = e.payload;
        this.#set({ sessions: this.#with(sid, (s) => ({ ...s, since: { ...s.since, [call]: at } })) });
        this.#set({
          sessions: this.#turn(sid, tid, (t) => ({
            ...t,
            items: [
              ...t.items.filter((i) => i.kind !== "tool" || i.call !== call),
              {
                kind: "tool",
                call,
                label,
                tool,
                ...(agent && { agent }),
                outcome: undefined,
                interrupted: false,
                output: "",
                summary: undefined,
                files: [],
              },
            ],
          })),
        });
        return;
      }
      case "tool.renamed":
        return item(e.payload.call, (tool) => ({ ...tool, label: e.payload.label }));
      case "tool.output":
        return item(e.payload.call, (tool) => ({
          ...tool,
          output: (tool.output + e.payload.text).slice(-OUTPUT_KEPT),
        }));
      case "tool.ended": {
        const { outcome, summary, interrupted, files, show } = e.payload;
        const news = this.#loaded && Date.now() - at < SHOW_MS;
        if (show && outcome === "completed" && news && sid === this.current()?.id) {
          const { expert, ...inView } = show;
          // The user said so in words; it is not held back like a change of view.
          for (const [role, on] of Object.entries(expert ?? {})) setRole(role as Role, on === true);
          if (Object.keys(inView).length) this.onShow?.(inView);
        }
        const from = sid ? this.#state.sessions.find((s) => s.id === sid)?.since[e.payload.call] : undefined;
        // Its start is not needed again, and the list is copied at every step.
        if (sid && from !== undefined)
          this.#set({
            sessions: this.#with(sid, (s) => {
              const { [e.payload.call]: _, ...since } = s.since;
              return { ...s, since };
            }),
          });
        item(e.payload.call, (tool) => ({
          ...tool,
          ...(from !== undefined && { took: at - from }),
          outcome,
          summary,
          interrupted,
          files: files?.map((f) => f.path) ?? [],
          diffs: files?.flatMap((f) => (f.diff ? [{ path: f.path, diff: f.diff }] : [])) ?? [],
        }));
        // The end of a step is when the next words reach it soonest.
        const next = sid && this.#lined(sid)[0];
        if (sid && next && this.#loaded && !this.#state.approvals.some((a) => a.sessionId === sid))
          void this.add(sid, next.id);
        return;
      }
      case "plan.updated":
        if (!sid || !tid) return;
        this.#set({ sessions: this.#turn(sid, tid, (t) => ({ ...t, plan: e.payload.steps })) });
        return;
      case "model.picked":
        if (!sid) return;
        this.#set({ sessions: this.#with(sid, (s) => ({ ...s, model: e.payload.model })) });
        return;
      case "turn.ended":
        if (!sid || !tid) return;
        // Not this turn's own yet: the screen can still draw it once more as it was before it ended.
        for (const key of this.#previews.keys())
          if (key.startsWith(`${this.#endedLast.get(sid)}/`)) this.#previews.delete(key);
        this.#endedLast.set(sid, tid);
        this.#set({
          sessions: this.#with(sid, (s) => ({
            ...s,
            ...(e.payload.problem?.kind === "usage_limit" && { limitedAt: at }),
            ...(e.payload.outcome === "completed" && { answeredAt: at }),
          })),
        });
        this.#set({
          sessions: this.#turn(sid, tid, (t) => ({
            ...t,
            ended: e.payload,
            ...(t.started !== undefined && { took: at - t.started }),
          })),
          approvals: this.#state.approvals.filter((a) => a.sessionId !== sid || a.turnId !== tid),
        });
        this.#stopped(sid);
        // After the whole batch is in, so that nothing is sent in the middle of it.
        queueMicrotask(() => void this.#flush(sid));
        return;
      case "approval.requested": {
        const { approval_id: id, asked_by: askedBy, title, details, choices, for_run: forRun } = e.payload;
        const approval = { id, askedBy, title, details, choices, forRun, sessionId: sid, turnId: tid };
        this.#set({ approvals: [...this.#state.approvals.filter((a) => a.id !== id), approval] });
        // openform asks about a session only to start its program.
        if (sid && askedBy === "openform") this.#starts(sid, true);
        return;
      }
      case "approval.closed":
        this.#set({ approvals: this.#state.approvals.filter((a) => a.id !== e.payload.approval_id) });
        // After a yes the program has two minutes. Read later, it is over in any case.
        if (sid && e.payload.asked_by === "openform")
          this.#starts(sid, e.payload.outcome === "allowed" && Date.now() - at < OPENING_MS);
        return;
      case "problem.reported":
        if (!sid) return;
        this.#set({
          sessions: this.#with(sid, (s) => ({
            ...s,
            trouble: e.payload.problem.message,
            ...(e.payload.problem.kind === "usage_limit" && { limitedAt: at }),
          })),
        });
        // The program goes on trying, so the session may still open.
        if (e.payload.retrying) return;
        this.#opened(sid);
        // What was typed stays in the box.
        this.#waits(sid, false);
        return;
      case "connection.closed": {
        const { provider, problem } = e.payload;
        if (!problem) return;
        this.#set({
          sessions: this.#state.sessions.map((s) => (s.provider === provider ? { ...s, trouble: problem.message } : s)),
        });
      }
    }
  }

  #together(change: () => void) {
    this.#holding++;
    try {
      change();
    } finally {
      this.#holding--;
      if (!this.#holding && this.#changed) this.#tell();
    }
  }

  #set(change: Partial<SessionsState>) {
    // The first chat can be told of while its first words are still being typed. The box turns to
    // that chat then, so the words go along.
    const { loaded, sessions, unsent } = this.#state;
    const first = loaded && !sessions.length ? change.sessions?.at(-1)?.id : undefined;
    if (first && unsent) change = { ...change, unsent: undefined, drafts: { ...this.#state.drafts, [first]: unsent } };
    this.#state = { ...this.#state, ...change };
    if ("drafts" in change || "unsent" in change || "queued" in change) {
      const { unsent, queued } = this.#state;
      const drafts = { ...this.#state.drafts };
      // What waits in line is kept as typed words: a restart loses none and sends none.
      for (const [id, items] of Object.entries(queued))
        if (items.length) drafts[id as SessionId] = joined(items, drafts[id as SessionId]);
      const typed = unsent || Object.values(drafts).some(Boolean);
      keep(TYPED + this.projectId, typed ? JSON.stringify({ drafts, unsent }) : "");
    }
    if (this.#holding) this.#changed = true;
    else this.#tell();
  }

  #tell() {
    this.#changed = false;
    for (const listener of this.#listeners) listener();
  }
}
