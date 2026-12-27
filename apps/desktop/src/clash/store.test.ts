import type { Project, ProjectRecord } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import type { Fix, WorkerLike } from "@openform/twin";
import { withRecords } from "@openform/twin";
import { expect, it } from "vitest";
import { TwinStore } from "../twin/store";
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

/** A project that keeps what is written, and workers that answer when they are told to. */
function make() {
  let project: Project = structuredClone(example);
  const [first] = project.simulations;
  if (first) project.simulations.push({ ...first, id: "other", name: "Another run" });
  const workers: (WorkerLike & { asked: number; ended: boolean })[] = [];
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
  const store = new FixStore(twin, {
    read: () => project,
    write: async (records) => {
      written.push(records);
      project = withRecords(project, records);
      return undefined;
    },
  });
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
