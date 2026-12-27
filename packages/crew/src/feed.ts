import {
  type Batch,
  type Command,
  type CommandError,
  type EventId,
  isKnown,
  type ProjectId,
  type ReceivedEvent,
  type Reply,
  type RunId,
  type StreamId,
  StreamReader,
} from "@openform/contracts";
import { useSyncExternalStore } from "react";
import { applyEvent, type Crew, emptyCrew, type RunEnd, runEnd } from "./crew";

export interface CrewRun {
  id: RunId;
  /** ISO time of its first event. */
  startedAt: string;
  /** Undefined for a run whose start was not recorded. */
  name: string | undefined;
  /** Undefined while it goes on. */
  ended: RunEnd | undefined;
}

export interface CrewFeedState {
  crew: Crew;
  /** Every run in the project, oldest first. */
  runs: readonly CrewRun[];
  /** Set while events are missing, so the crew on screen may be out of date. */
  catchingUp: { have: number; of: number } | undefined;
  /** Why catching up failed. Stays set until it works, so offer `retry`. */
  problem: CommandError | undefined;
}

/** How many recent events are remembered, to notice a repeat or a clash. */
const RECENT = 400;

const noProgress: CommandError = {
  code: "internal",
  message: "openform could not find the missing events.",
  next_step: "Try again. If it keeps happening, restart openform. Saved work is safe.",
};

/**
 * Keeps one crew up to date from a project's stream.
 *
 * Pass it every batch of the project's stream. Gaps are looked for in the whole
 * stream, and only then is the run picked out. When something is missing it asks
 * the core, and says so in `catchingUp`. When the core's events differ from the
 * ones already shown, it starts again from the first event.
 */
export class CrewFeed {
  readonly #stream: StreamId;
  readonly #send: (command: Command) => Promise<Reply>;
  readonly #listeners = new Set<() => void>();
  /** The run the user chose. Without one, the feed follows the newest. */
  #chosen: RunId | undefined;
  #reader: StreamReader;
  #crew: Crew;
  #runs: readonly CrewRun[] = [];
  /** The ids of recent events by their sequence, and the same ids to look up. */
  #ids = new Map<number, EventId>();
  #seen = new Set<EventId>();
  #head = 0;
  /** The newest event that a batch told of since the last question to the core. */
  #told = 0;
  #asking = false;
  /** Set when the core may hold less than is on screen, until an answer settles it. */
  #doubt = false;
  /** False until everything so far has been read once. */
  #whole = false;
  #closed = false;
  #state: CrewFeedState;

  /** `send` is the app's own way to reach the core. The feed asks for the events so far at once. */
  constructor(projectId: ProjectId, send: (command: Command) => Promise<Reply>, runId?: RunId) {
    this.#stream = { stream: "project", project_id: projectId };
    this.#send = send;
    this.#chosen = runId;
    this.#reader = new StreamReader(this.#stream);
    this.#crew = emptyCrew(runId);
    this.#state = { crew: this.#crew, runs: [], catchingUp: { have: 0, of: 0 }, problem: undefined };
    void this.#ask();
  }

  getState = () => this.#state;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Takes a batch as it comes in. Batches of other streams are left alone. */
  take(batch: Batch) {
    const { stream } = batch;
    if (this.#closed || stream.stream !== "project" || this.#stream.stream !== "project") return;
    if (stream.project_id !== this.#stream.project_id) return;
    // The same number under another id: what is on screen is not what the core holds.
    if (batch.events.some((e) => (this.#ids.get(e.sequence) ?? e.event_id) !== e.event_id)) return this.#restart();
    this.#head = Math.max(this.#head, batch.head);
    this.#told = Math.max(this.#told, batch.head);
    const taken = this.#reader.take(batch);
    this.#add(taken.events);
    // Perhaps only a late batch. The answer to a question asked now cannot be late, so it settles this.
    if (batch.head < this.#reader.last) this.#doubt = true;
    if (taken.askAfter !== undefined || this.#doubt) void this.#ask();
    this.#publish();
  }

  /** Shows one run, or the newest one when `runId` is left out. */
  show(runId?: RunId) {
    this.#chosen = runId;
    const want = runId ?? this.#runs.at(-1)?.id;
    if (want !== this.#crew.runId) this.#restart();
  }

  /** Asks again after a problem. */
  retry() {
    if (this.#state.problem) void this.#ask();
  }

  close() {
    this.#closed = true;
    this.#listeners.clear();
  }

  #restart() {
    this.#reader = new StreamReader(this.#stream);
    this.#crew = emptyCrew(this.#chosen);
    this.#runs = [];
    this.#ids = new Map();
    this.#seen = new Set();
    this.#head = 0;
    this.#whole = false;
    this.#asking = false;
    this.#doubt = false;
    void this.#ask();
  }

  async #ask() {
    if (this.#asking || this.#closed) return;
    this.#asking = true;
    this.#doubt = false;
    this.#told = 0;
    this.#publish();
    const reader = this.#reader;
    const after = reader.last;
    let reply: Batch | CommandError;
    try {
      const got = await this.#send({ command: "read_events", args: { stream: this.#stream, after } });
      if (got.result === "failed") reply = got.error;
      else reply = got.answer.answer === "events" ? got.answer.value : noProgress;
    } catch {
      reply = noProgress;
    }
    // It started again in the meantime, so this answer is about something else.
    if (this.#closed || reader !== this.#reader) return;
    this.#asking = false;
    if ("code" in reply) {
      reader.answer();
      return this.#publish(reply);
    }
    // The core held less than had been read when it was asked: its history was rolled back.
    if (reply.head < after) return this.#restart();
    const taken = reader.answer(reply);
    this.#add(taken.events);
    const head = Math.max(reply.head, this.#told, reader.last);
    // A batch from before a rollback told of events that the core no longer holds. The answer is newer.
    if (head < this.#head) this.#reader = new StreamReader(this.#stream, reader.last);
    this.#head = head;
    if (reader.last < this.#head) {
      // Asking the same thing again at once would go round for ever.
      if (reader.last > after || this.#told > reply.head) return void this.#ask();
      this.#reader.answer();
      return this.#publish(noProgress);
    }
    if (this.#doubt) return void this.#ask();
    this.#whole = true;
    if (this.#crew.history < this.#crew.sequence) this.#crew = { ...this.#crew, history: this.#crew.sequence };
    this.#publish();
  }

  #add(events: readonly ReceivedEvent[]) {
    for (const e of events) {
      const repeat = this.#seen.has(e.event_id);
      const old = this.#ids.get(e.sequence - RECENT);
      if (old !== undefined) this.#seen.delete(old);
      this.#ids.delete(e.sequence - RECENT);
      this.#ids.set(e.sequence, e.event_id);
      this.#seen.add(e.event_id);
      if (repeat) continue;
      const run = e.run_id;
      if (run !== undefined && !this.#runs.some((r) => r.id === run)) {
        this.#runs = [...this.#runs, { id: run, startedAt: e.timestamp, name: undefined, ended: undefined }];
        if (this.#chosen === undefined) this.#crew = emptyCrew(run, this.#crew.sessions);
      }
      if (isKnown(e) && e.kind === "run.started") this.#mark(run, { name: e.payload.name });
      if (isKnown(e) && e.kind === "run.ended") this.#mark(run, { ended: runEnd(e.payload) });
      this.#crew = applyEvent(this.#crew, e);
    }
  }

  #mark(id: RunId | undefined, news: Partial<CrewRun>) {
    this.#runs = this.#runs.map((r) => (r.id === id ? { ...r, ...news } : r));
  }

  #publish(problem?: CommandError) {
    const old = this.#state;
    const last = this.#reader.last;
    const behind = !this.#whole || this.#asking || problem || last < this.#head;
    // While something is missing, the last whole crew stays. Otherwise it would seem to live through the past.
    const same = this.#chosen === undefined || old.crew.runId === this.#chosen;
    const next: CrewFeedState = {
      crew: !behind ? this.#crew : same ? old.crew : emptyCrew(this.#chosen),
      runs: !behind ? this.#runs : old.runs,
      catchingUp: behind ? { have: last, of: Math.max(last, this.#head) } : undefined,
      problem: problem ?? (behind && !this.#asking ? old.problem : undefined),
    };
    if (
      next.crew === old.crew &&
      next.runs === old.runs &&
      next.problem === old.problem &&
      next.catchingUp?.have === old.catchingUp?.have &&
      next.catchingUp?.of === old.catchingUp?.of
    )
      return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }
}

export const useCrewFeed = (feed: CrewFeed) => useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
