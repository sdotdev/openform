import type { Project, ProjectRecord } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import type { Fix, WorkerLike } from "@openform/twin";
import { withRecords } from "@openform/twin";
import { expect, it } from "vitest";
import type { Remedy } from "../guide/blocks";
import { TwinStore } from "../twin/store";
import type { Offer, Shaper } from "./sizes";
import { FixStore } from "./store";

const lid = example.instances.find((i) => i.id === "lid");
if (lid?.place.state !== "known") throw new Error("The example has no lid.");
const moved = { ...lid, place: { ...lid.place, at_mm: [0, 60, 44] as [number, number, number] } };
const fix: Fix = {
  kind: "move_piece",
  text: "Move Lid.",
  changes: [],
  records: [{ record: "instance", value: moved }],
  works: true,
  look_at: [],
  tried: { seconds: 3, clashes: [], new_problems: [], contact_unsure: [] },
};

const changeOf = (message: unknown) => (message as { change: Pick<Fix, "text" | "records"> }).change;
const asked: Remedy = { kind: "fix", pieces: ["arm", "lid"], summary: "Higher.", sizes: [], moves: [], stops: [] };

/** A project that keeps what is written, and workers that answer when they are told to. */
function make(shaper?: Shaper) {
  let project: Project = structuredClone(example);
  const [first] = project.simulations;
  if (first) project.simulations.push({ ...first, id: "other", name: "Another run" });
  const workers: (WorkerLike & { asked: number; ended: boolean; change?: unknown })[] = [];
  const twin = new TwinStore(
    {
      firmware: async () => ({}),
      shapes: async () => ({ solids: {}, closeness: {}, failed: {} }),
      sources: async () => ({ sources: [] }),
    },
    () => {
      const worker = {
        onmessage: null,
        onerror: null,
        asked: 0,
        ended: false,
        postMessage: (message) => {
          if (message.say === "fix") worker.asked = message.answer;
          if (message.say === "change") Object.assign(worker, { asked: message.answer, change: message });
        },
        terminate: () => {
          worker.ended = true;
        },
      } as (typeof workers)[number];
      workers.push(worker);
      return worker;
    },
  );
  twin.use(project);
  const written: ProjectRecord[][] = [];
  const records = {
    read: () => project,
    write: async (records: ProjectRecord[]) => {
      written.push(records);
      project = withRecords(project, records);
      return undefined;
    },
  };
  const store = new FixStore(twin, records, async () => shaper);
  const settle = () => new Promise((done) => setTimeout(done));
  return {
    twin,
    store,
    workers,
    written,
    settle,
    answer: async (n: number) => {
      const worker = workers[n];
      worker?.onmessage?.({ data: { say: "fixes", fixes: { fixes: [fix] }, answer: worker.asked } });
      await settle();
    },
    tried: async (n: number, fix: Partial<Fix>) => {
      const worker = workers[n];
      worker?.onmessage?.({
        data: { say: "tried", fix: { ...changeOf(worker.change), ...fix } as Fix, answer: worker.asked },
      });
      await settle();
    },
    change: (records: ProjectRecord[]) => {
      project = withRecords(project, records);
      store.changed(project);
    },
    reload: () => {
      project = structuredClone(project);
      store.changed(project);
    },
  };
}

it("ends its worker with the answer, and when it is stopped", async () => {
  const { store, workers, settle, answer } = make();
  void store.look(["arm", "lid"]);
  await settle();
  store.stop();
  expect(workers[0]?.ended).toBe(true);
  void store.look(["arm", "lid"]);
  await settle();
  // An answer that comes too late belongs to nobody.
  await answer(0);
  expect(store.getState()).toMatchObject({ looking: true, found: undefined, problem: undefined });
  await answer(1);
  expect(store.getState()).toMatchObject({ looking: false, found: { fixes: [fix] } });
  expect(workers[1]?.ended).toBe(true);
});

it("starts no worker when it is stopped before the files were read", async () => {
  const { store, workers, settle } = make();
  void store.look(["arm", "lid"]);
  store.stop();
  await settle();
  expect(workers).toEqual([]);
});

it("throws away what it found once the product is another one, and not for a mere reload", async () => {
  const { store, settle, answer, reload, change, written } = make();
  void store.look(["arm", "lid"]);
  await settle();
  await answer(0);
  reload();
  expect(store.getState().found).toBeDefined();
  change([{ record: "instance", value: { ...lid, held: true } }]);
  expect(store.getState().found).toBeUndefined();
  expect(store.getState().problem).toContain("The project changed");
  expect(written).toEqual([]);
});

it("throws away what it found, or stops looking, once another run is chosen", async () => {
  const { twin, store, workers, settle, answer } = make();
  void store.look(["arm", "lid"]);
  await settle();
  await answer(0);
  twin.choose("other");
  expect(store.getState().found).toBeUndefined();
  expect(store.getState().problem).toContain("Another run was chosen");
  void store.look(["arm", "lid"]);
  await settle();
  twin.choose(example.simulations[0]?.id ?? "");
  expect(store.getState().looking).toBe(false);
  expect(workers[1]?.ended).toBe(true);
});

it("undoes a change, and never one that somebody made after it", async () => {
  const { store, settle, answer, written, change } = make();
  void store.look(["arm", "lid"]);
  await settle();
  await answer(0);
  await store.apply(fix);
  expect(store.getState().applied?.text).toBe("Move Lid.");
  // The same record with its fields in another order is the same.
  change([{ record: "instance", value: Object.fromEntries(Object.entries(moved).reverse()) as typeof moved }]);
  await store.undo();
  expect(written).toEqual([fix.records, [{ record: "instance", value: lid }]]);
  expect(store.getState().applied).toBeUndefined();

  void store.look(["arm", "lid"]);
  await settle();
  await answer(2);
  await store.apply(fix);
  change([{ record: "instance", value: { ...moved, name: "Top" } }]);
  await store.undo();
  expect(written).toHaveLength(3);
  expect(store.getState().problem).toContain("was changed again since");
});

/** A lid made by code whose sizes a test can change. It is never made: that waits until it is stopped. */
function lidByCode() {
  let now: Record<string, number> = {};
  const saved: Record<string, number>[] = [];
  const stops: AbortSignal[] = [];
  const height = { id: "height", label: "Height", value: 60, min: 40, max: 150, unit: "mm" as const };
  const shaper: Shaper = {
    sized: async (id) =>
      id === "lid"
        ? {
            sizes: [height],
            changed: now,
            make: (_, stop) => {
              stops.push(stop);
              return new Promise((_, failed) => stop.addEventListener("abort", () => failed(stop.reason)));
            },
          }
        : undefined,
    save: async (_, sizes) => {
      now = sizes;
      saved.push(sizes);
      return undefined;
    },
    saved: async () => now,
  };
  const change = (sizes: Record<string, number>) => {
    now = sizes;
  };
  const higher: Offer = {
    ...fix,
    kind: "resize_part",
    text: "A higher lid.",
    records: [],
    size: { part_id: "lid", before: {}, after: { height: 108 }, mesh: {} as never },
  };
  return { shaper, saved, stops, change, higher };
}

it("stops the CAD engine too when a search is stopped", async () => {
  const lid = lidByCode();
  const { store, settle, answer } = make(lid.shaper);
  void store.look(["arm", "lid"]);
  await settle();
  await answer(0);
  await settle();
  expect(store.getState().doing?.text).toBe('Looking at Lid with "Height" at 150 mm.');
  store.stop();
  expect(lid.stops.map((stop) => stop.aborted)).toEqual([true]);
  await settle();
  expect(store.getState()).toMatchObject({ looking: false, found: undefined, problem: undefined });
});

it("saves another size and takes it back, and never over sizes that somebody changed", async () => {
  const lid = lidByCode();
  const { store, written } = make(lid.shaper);
  lid.change({ height: 70 });
  await store.apply(lid.higher);
  expect(store.getState().problem).toContain("were changed since");
  expect(lid.saved).toEqual([]);
  lid.change({});
  await store.apply(lid.higher);
  expect(store.getState().applied?.text).toBe("A higher lid.");
  await store.undo();
  expect(lid.saved).toEqual([{ height: 108 }, {}]);
  expect(store.getState().applied).toBeUndefined();
  expect(written).toEqual([]);
});

it("still offers the other changes when sizes cannot be tried", async () => {
  const lid = lidByCode();
  const broken = async () => {
    throw new Error("The file is damaged.");
  };
  const { store, settle, answer } = make({ ...lid.shaper, sized: broken });
  void store.look(["arm", "lid"]);
  await settle();
  await answer(0);
  await settle();
  expect(store.getState().found).toMatchObject({
    fixes: [fix],
    sizes: "openform could not try other sizes. The file is damaged.",
  });
});

it("offers a change of an AI only after a run of it, and writes nothing before the yes", async () => {
  const { store, workers, settle, tried, written } = make();
  void store.propose({ ...asked, moves: [{ piece: "lid", to: [0, 60, 44] }] });
  await settle();
  expect(workers[0]?.change).toMatchObject({
    pieces: ["arm", "lid"],
    change: { text: "Move Lid to x 0, y 60, z 44 mm." },
  });
  expect(store.getState()).toMatchObject({ looking: true, found: undefined });
  await tried(0, { works: true, tried: fix.tried });
  const [offer] = store.getState().found?.fixes ?? [];
  expect(store.getState()).toMatchObject({ failed: undefined, found: { fixes: [{ works: true }], sizes: "" } });
  expect(written).toEqual([]);
  if (offer) await store.apply(offer);
  expect(written).toEqual([[{ record: "instance", value: moved }]]);
});

it("keeps why a change of an AI is no use, for the AI to read", async () => {
  const { store, workers, settle, tried } = make();
  void store.propose({ ...asked, stops: [{ joint: "shoulder-turn", highest: 40 }] });
  await settle();
  await tried(0, { works: false, why_not: "Arm hits Lid.", tried: fix.tried });
  expect(store.getState().failed).toBe("Stop Shoulder at 40 degrees. In a run of 3 s with it: Arm hits Lid.");
  // What was never tried has no run to speak of.
  void store.propose({ ...asked, moves: [{ piece: "roof", to: [0, 0, 0] }] });
  await settle();
  expect(store.getState()).toMatchObject({
    looking: false,
    failed: 'There is no piece "roof".',
    problem: 'This change cannot be tried. There is no piece "roof".',
  });
  expect(workers[1]?.change).toBeUndefined();
  expect(workers[1]?.ended).toBe(true);
  // A new search has nothing to do with it.
  void store.look(["arm", "lid"]);
  expect(store.getState().failed).toBeUndefined();
  store.stop();
});

it("tries sizes that an AI asks for with the part that they make, and saves just those", async () => {
  const lid = lidByCode();
  const made = { contact: { solids: ["higher"], past_mm: 0, mesh_mm: 0 }, geometry: {}, view: { of: "higher" } };
  const { store, workers, settle, tried } = make({
    ...lid.shaper,
    sized: async (id) => {
      const sized = await lid.shaper.sized(id);
      return sized && { ...sized, make: async () => made as never };
    },
  });
  void store.propose({ ...asked, sizes: [{ part: "lid", size: "height", to: 108 }] });
  await settle();
  expect(workers[0]?.change).toMatchObject({ resized: { solids: ["higher"], before: "60 mm", after: "108 mm" } });
  await tried(0, { works: true, tried: fix.tried });
  const [offer] = store.getState().found?.fixes ?? [];
  expect(offer).toMatchObject({
    text: 'Change "Height" of Lid from 60 mm to 108 mm.',
    size: { mesh: { of: "higher" } },
  });
  if (offer) await store.apply(offer);
  expect(lid.saved).toEqual([{ height: 108 }]);
});
