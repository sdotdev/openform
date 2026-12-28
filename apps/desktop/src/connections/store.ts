// The AI connections as the core tells them, and the questions openform itself
// asks while it starts one. Both are kept current from openform's own stream.

import {
  type Batch,
  type Command,
  type CommandError,
  type ConnectionSetup,
  type Decision,
  isKnown,
  type ReceivedEvent,
  type Reply,
  StreamReader,
} from "@openform/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { OnBatch } from "../crew";
import { link as engines } from "../engines/manager";
import type { Ask } from "../session";
import type { Approval } from "../sessions/store";

export interface ConnectionsState {
  /** Undefined until the core has answered. */
  list: ConnectionSetup[] | undefined;
  /** openform's own questions that wait for an answer, oldest first. */
  questions: Approval[];
  answering: ReadonlySet<string>;
  /** Why the last reading failed, or the last answer to a question. */
  problem: CommandError | undefined;
}

const strange: CommandError = {
  code: "internal",
  message: "openform gave an answer that this screen does not understand.",
  next_step: "Restart openform. Saved work is safe.",
};

export class ConnectionsStore {
  #state: ConnectionsState = { list: undefined, questions: [], answering: new Set(), problem: undefined };
  #listeners = new Set<() => void>();
  #reader = new StreamReader({ stream: "app" });
  #reading = false;
  /** The reading of the list on its way. `true` in `#stale` asks it for one more. */
  #listing: Promise<void> | undefined;
  #stale = false;
  #closed = false;
  readonly #stop: () => void;

  constructor(
    readonly ask: Ask,
    batches: OnBatch,
  ) {
    this.#stop = batches((batch) => this.#take(batch));
    void this.#events(0);
    void this.read();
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

  /**
   * Reads every connection again. It starts no program. Done when the list is as
   * new as the call, also when a reading was on its way already.
   */
  read = (): Promise<void> => {
    this.#stale = true;
    this.#listing ??= this.#list();
    return this.#listing;
  };

  async #list() {
    while (this.#stale && !this.#closed) {
      this.#stale = false;
      const reply = await this.send({ command: "read_connections" });
      if (reply.result === "failed") this.#set({ problem: reply.error });
      else if (reply.answer.answer !== "connections") this.#set({ problem: strange });
      else this.#set({ list: reply.answer.value, problem: undefined });
    }
    this.#listing = undefined;
  }

  /** Sends one command of the user's, reads again, and gives why it failed. */
  async act(command: Command): Promise<CommandError | undefined> {
    const reply = await this.send(command);
    // What it failed for may be an engine that openform can now ask about.
    if (reply.result === "failed") engines.look();
    await this.read();
    return reply.result === "failed" ? reply.error : undefined;
  }

  /** Deny is always sent, at once. A second Allow waits for the first answer. */
  async answer(id: Approval["id"], decision: Decision) {
    if (decision !== "refuse" && this.#state.answering.has(id)) return;
    this.#set({ answering: new Set(this.#state.answering).add(id) });
    const reply = await this.send({ command: "answer", args: { approval_id: id, decision } });
    const answering = new Set(this.#state.answering);
    answering.delete(id);
    this.#set({ answering, ...(reply.result === "failed" && { problem: reply.error }) });
  }

  /** For an answer that is no part of the list. It never throws. */
  async send(command: Command): Promise<Reply> {
    try {
      return await this.ask(command);
    } catch {
      return { command_id: "", result: "failed", error: strange } as unknown as Reply;
    }
  }

  #take(batch: Batch) {
    if (this.#closed) return;
    const taken = this.#reader.take(batch);
    this.#apply(taken.events);
    if (taken.askAfter !== undefined && !this.#reading) void this.#events(taken.askAfter);
  }

  async #events(after: number) {
    this.#reading = true;
    const reply = await this.send({ command: "read_events", args: { stream: { stream: "app" }, after } });
    this.#reading = false;
    if (this.#closed) return;
    if (reply.result === "failed" || reply.answer.answer !== "events") {
      this.#reader.answer();
      return this.#set({ problem: reply.result === "failed" ? reply.error : strange });
    }
    const taken = this.#reader.answer(reply.answer.value);
    this.#apply(taken.events);
    if (taken.askAfter === undefined) return;
    // Stop if nothing new came, or it would go round for ever.
    if (this.#reader.last > after) await this.#events(taken.askAfter);
    else this.#reader.answer();
  }

  #apply(events: readonly ReceivedEvent[]) {
    let questions = this.#state.questions;
    let changed = false;
    for (const e of events) {
      if (!isKnown(e)) continue;
      if (e.kind === "connection.changed") changed = true;
      else if (e.kind === "approval.requested" && e.payload.asked_by === "openform") {
        const { approval_id: id, asked_by: askedBy, title, details, choices, for_run: forRun } = e.payload;
        const question = { id, askedBy, title, details, choices, forRun, sessionId: undefined, turnId: undefined };
        questions = [...questions.filter((q) => q.id !== id), question];
      } else if (e.kind === "approval.closed") {
        questions = questions.filter((q) => q.id !== e.payload.approval_id);
      }
    }
    if (questions !== this.#state.questions) this.#set({ questions });
    if (changed) void this.read();
  }

  #set(change: Partial<ConnectionsState>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }
}

const nothing: ConnectionsState = { list: undefined, questions: [], answering: new Set(), problem: undefined };
const never = () => () => {};

export function useConnections(ask: Ask, batches: OnBatch) {
  const [store, setStore] = useState<ConnectionsStore>();
  useEffect(() => {
    const made = new ConnectionsStore(ask, batches);
    setStore(made);
    return () => made.close();
  }, [ask, batches]);
  const state = useSyncExternalStore(store?.subscribe ?? never, store?.getState ?? (() => nothing));
  return { store, ...state };
}
