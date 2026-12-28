// What the engine screens need from the app, and how they get it from the core.
// The browser tests put a stand-in here.
//
// Every place with a Download button shows `Details`, because that press is the
// user's yes (decision 0010).

import type { Command, Engine as Listed } from "@openform/contracts";
import { send } from "../transport";

/**
 * `wanted` means that something the user started needs it, and they were not asked yet.
 * `installed` engines may be running; the manager stops them by itself.
 */
export type Engine = Omit<
  Listed,
  "state" | "problem" | "download_bytes" | "installed_bytes" | "received_bytes" | "leftover_bytes"
> & {
  downloadBytes: number;
  installedBytes: number;
  state: Listed["state"];
  /** What older versions and cut-off removals left on disk. */
  leftoverBytes: number;
  /** How much has arrived, while it downloads or after it was stopped. */
  receivedBytes: number;
  /** Why it failed, and what to do. */
  problem: string | undefined;
};

export interface Engines {
  list: readonly Engine[];
  /** What openform's caches take on disk. */
  cacheBytes: number;
}

export interface EnginesManager {
  /** There is an engine manager. */
  runs: boolean;
  get(): Engines;
  subscribe(changed: () => void): () => void;
  /** Downloads it, or carries on with a download that was stopped. */
  install(id: string): Promise<void>;
  /** The user said "not now". Ask again when a project needs it again. */
  decline(id: string): Promise<void>;
  /** Stops a download and keeps what has arrived. */
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Older versions, and what a removal that was cut off left behind. */
  removeLeftovers(id: string): Promise<void>;
  /** Reads again, because something may have become wanted. */
  look(): void;
  /**
   * Engines, keys, caches and screen settings. Projects and AI choices stay. Gives
   * what the user should know when openform could not look everywhere.
   */
  removeEverything(): Promise<string | undefined>;
}

let engines: Engines = { list: [], cacheBytes: 0 };
const listeners = new Set<() => void>();
let again: ReturnType<typeof setTimeout> | undefined;

async function ask(command: Command) {
  const reply = await send(command);
  if (reply.result === "failed") throw new Error(`${reply.error.message} ${reply.error.next_step}`);
  return reply.answer;
}

let asked = 0;

/**
 * Reads the engines, and goes on reading while one downloads, or while the last
 * read failed and what is shown may be old.
 */
async function refresh() {
  clearTimeout(again);
  const mine = ++asked;
  let read = false;
  try {
    const answer = await ask({ command: "read_engines" });
    read = true;
    // An answer that comes after a later question is out of date.
    if (mine !== asked || answer.answer !== "engines") return;
    engines = {
      cacheBytes: answer.value.cache_bytes,
      list: answer.value.list.map(
        ({ download_bytes, installed_bytes, received_bytes, leftover_bytes, problem, ...engine }) => ({
          ...engine,
          downloadBytes: download_bytes,
          installedBytes: installed_bytes,
          receivedBytes: received_bytes,
          leftoverBytes: leftover_bytes,
          problem,
        }),
      ),
    };
    for (const changed of listeners) changed();
  } finally {
    if (mine === asked && (!read || engines.list.some((e) => e.state === "downloading"))) {
      clearTimeout(again);
      // A failure of these is not reported again every time.
      again = setTimeout(() => void refresh().catch(() => {}), read ? 500 : 2000);
    }
  }
}

/** Does one thing, and then shows what became of it, also when it failed. */
async function change(command: Command) {
  await answered(command);
}

async function answered(command: Command) {
  try {
    return await ask(command);
  } finally {
    await refresh();
  }
}

export const link: EnginesManager = {
  runs: true,
  get: () => engines,
  subscribe(changed) {
    listeners.add(changed);
    void refresh().catch(reportError);
    return () => void listeners.delete(changed);
  },
  install: (engine_id) => change({ command: "install_engine", args: { engine_id } }),
  // For one that is only wanted, stopping it is the "not now".
  decline: (engine_id) => change({ command: "cancel_engine", args: { engine_id } }),
  cancel: (engine_id) => change({ command: "cancel_engine", args: { engine_id } }),
  remove: (engine_id) => change({ command: "remove_engine", args: { engine_id } }),
  removeLeftovers: (engine_id) => change({ command: "remove_leftovers", args: { engine_id } }),
  look: () => void refresh().catch(reportError),
  removeEverything: async () => {
    const answer = await answered({ command: "remove_everything" });
    return (answer.answer === "removed" && answer.value) || undefined;
  },
};
