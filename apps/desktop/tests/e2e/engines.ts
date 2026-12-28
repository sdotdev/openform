// Stands in for the engine manager, for a test that gives it engines.
import type { Engine, Engines, EnginesManager } from "../../src/engines/manager";

declare global {
  interface Window {
    openformEngines?: {
      list: Partial<Engine>[];
      cacheBytes?: number;
      /** The command that fails. */
      refuse?: string;
      /** What the core has to say after it removed everything. */
      note?: string;
      done: string[];
      change?: (id: string, change: Partial<Engine>) => void;
    };
  }
}

const listeners = new Set<() => void>();
let engines: Engines | undefined;

function get(): Engines {
  if (!engines) {
    const given = window.openformEngines;
    engines = { list: (given?.list ?? []) as Engine[], cacheBytes: given?.cacheBytes ?? 0 };
    if (given) given.change = set;
  }
  return engines;
}

function set(id: string, change: Partial<Engine>) {
  const now = get();
  engines = { ...now, list: now.list.map((e) => (e.id === id ? { ...e, ...change } : e)) };
  for (const each of listeners) each();
}

const command = (name: string, then: (id: string) => void) => async (id: string) => {
  const given = window.openformEngines;
  given?.done.push(`${name} ${id}`.trim());
  if (given?.refuse === name) throw new Error("The disk is full. Free some space.");
  then(id);
};

export const link: EnginesManager = {
  get runs() {
    return window.openformEngines !== undefined;
  },
  get,
  subscribe(changed) {
    listeners.add(changed);
    return () => listeners.delete(changed);
  },
  install: command("install", (id) => set(id, { state: "downloading" })),
  decline: command("decline", (id) => set(id, { state: "absent" })),
  cancel: command("cancel", (id) => set(id, { state: "absent" })),
  remove: command("remove", (id) => set(id, { state: "absent", receivedBytes: 0 })),
  removeLeftovers: command("leftovers", (id) => set(id, { leftoverBytes: 0 })),
  look() {
    for (const each of listeners) each();
  },
  removeEverything: async () => {
    await command("everything", () => {
      for (const e of get().list) set(e.id, { state: "absent", receivedBytes: 0 });
    })("");
    return window.openformEngines?.note;
  },
};
