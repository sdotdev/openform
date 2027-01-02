import { example } from "@openform/contracts/example";
import type { Frame, Pace, WorkerLike } from "@openform/twin";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IDLE_MS, TwinStore } from "./store";
import type { TwinSupply } from "./supply";

type Said = { say: string; seconds?: number; setup?: { simulation: { inputs: unknown[] } } };

/** Stands in for the worker: keeps what it was told, and says what a test wants. */
class Worker {
  told: Said[] = [];
  ended = false;
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  postMessage(message: Said) {
    this.told.push(message);
  }
  terminate() {
    this.ended = true;
  }
  frame(seconds: number, running = false) {
    const frame = { seconds, limits: [], problems: [] } as unknown as Frame;
    this.onmessage?.({ data: { say: "frame", frame, pace: { running } as Pace } });
  }
}

const supply: TwinSupply = {
  firmware: async () => ({ board: "" }),
  shapes: async () => ({ solids: {}, closeness: {}, failed: {} }),
  sources: async () => ({ sources: [] }),
};
let workers: Worker[] = [];
const latest = () => workers.at(-1) as Worker;

function store() {
  const made = new TwinStore(supply, () => {
    const worker = new Worker();
    workers.push(worker);
    return worker;
  });
  made.use(example);
  made.watch();
  return made;
}

beforeEach(() => {
  workers = [];
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("gives a run that reached its end once, with what it was made from", async () => {
  const twin = store();
  const ends = new Set<unknown>();
  twin.subscribe(() => ends.add(twin.getState().ended));
  await twin.start();
  latest().frame(1);
  latest().frame(3, true);
  expect(twin.getState().ended).toBeUndefined();
  latest().frame(3);
  expect(twin.getState().ended).toMatchObject({ project: example, frame: { seconds: 3 }, tested: { sources: [] } });
  // The result is saved in the project, which must not end the run that it is about.
  const [first] = example.artifacts;
  if (!first) throw new Error("The example has no results.");
  twin.use({ ...example, artifacts: [...example.artifacts, { ...first, id: "run", kind: "motion" }] });
  expect(twin.getState().frame?.seconds).toBe(3);
  await twin.start();
  latest().frame(1);
  expect(ends.size).toBe(2);
});

it("ends the worker when the run reaches its end, and keeps the last frame", async () => {
  const twin = store();
  await twin.start();
  latest().frame(3);
  expect(latest().ended).toBe(true);
  expect(twin.getState().frame?.seconds).toBe(3);
  await twin.step(1);
  expect(workers).toHaveLength(1);
});

it("ends the worker two minutes after a pause, and takes the run up where it was", async () => {
  const twin = store();
  await twin.start();
  latest().frame(1.2, true);
  vi.advanceTimersByTime(IDLE_MS * 2);
  expect(latest().ended).toBe(false);
  latest().frame(1.5);
  vi.advanceTimersByTime(IDLE_MS - 1);
  expect(latest().ended).toBe(false);
  vi.advanceTimersByTime(1);
  expect(latest().ended).toBe(true);
  expect(twin.getState().frame?.seconds).toBe(1.5);

  await twin.start();
  expect(workers).toHaveLength(2);
  expect(latest().told.map((m) => m.say)).toEqual(["open", "step", "run"]);
  expect(latest().told[1]?.seconds).toBe(1.5);
  // The frame from before the run is caught up is not shown.
  latest().frame(0);
  expect(twin.getState().frame?.seconds).toBe(1.5);
  latest().frame(1.5);
  latest().frame(1.6, true);
  expect(twin.getState().frame?.seconds).toBe(1.6);
});

it("steps no further than the end, however fast it is asked", async () => {
  const twin = store();
  await twin.step(1);
  latest().frame(0);
  for (let n = 0; n < 5; n++) await twin.step(1);
  const steps = latest().told.filter((m) => m.say === "step");
  expect(steps.map((m) => m.seconds)).toEqual([1, 1, 1]);
});

it("ends a run when a record it could be made from changes, and not for words", async () => {
  const twin = store();
  await twin.start();
  latest().frame(1, true);
  twin.use({ ...example, brief: "Other words" });
  expect(latest().ended).toBe(false);
  twin.use({ ...example, manifest: { ...example.manifest, up: [0, 0, 1] } });
  expect(latest().ended).toBe(true);
  expect(twin.getState().frame).toBeUndefined();
});

it("begins a run that was asked for just before the records changed, with the new ones", async () => {
  const turned = (n: number) => ({
    ...example,
    manifest: { ...example.manifest, up: [0, n, 1] as [number, number, number] },
  });
  const said = () => latest().told.map((m) => m.say);
  const twin = store();
  // While its files are still being read.
  void twin.start();
  twin.use(turned(1));
  await vi.waitFor(() => expect(said()).toEqual(["open", "run"]));
  expect(workers).toHaveLength(1);
  expect(latest().told[0]).toMatchObject({ setup: { project: turned(1) } });
  // Once it is open, and before it has run.
  latest().frame(0);
  twin.use(turned(2));
  await vi.waitFor(() => expect(workers).toHaveLength(2));
  await vi.waitFor(() => expect(said()).toEqual(["open", "run"]));
  expect(latest().told[0]).toMatchObject({ setup: { project: turned(2) } });
  // One that was paused, or that has run, does not begin by itself.
  twin.pause();
  twin.use(turned(3));
  await vi.advanceTimersByTimeAsync(100);
  expect(workers).toHaveLength(2);
  await twin.start();
  latest().frame(1, true);
  twin.use(turned(4));
  await vi.advanceTimersByTimeAsync(100);
  expect(workers).toHaveLength(3);
  // Nor one that was at its end at once, or that could not begin.
  await twin.start();
  latest().frame(3);
  twin.use(turned(5));
  await vi.advanceTimersByTimeAsync(100);
  expect(workers).toHaveLength(4);
  const read = vi.spyOn(supply, "firmware").mockRejectedValueOnce(new Error("No such file."));
  await twin.start();
  expect(twin.getState().error).toBe("No such file.");
  read.mockRestore();
  twin.use(turned(6));
  await vi.advanceTimersByTimeAsync(100);
  expect(workers).toHaveLength(4);
});

it("pauses a run that nobody sees, even before its first running frame", async () => {
  const twin = new TwinStore(supply, () => {
    const worker = new Worker();
    workers.push(worker);
    return worker;
  });
  twin.use(example);
  const leave = twin.watch();
  await twin.start();
  leave();
  vi.advanceTimersByTime(100);
  expect(latest().told.map((m) => m.say)).toEqual(["open", "run", "pause"]);
});

it("lets the agent play where there is no run, and saves nothing of it", async () => {
  const twin = store();
  expect(twin.forAgent("play", false)).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  latest().frame(3);
  expect(twin.getState().frame?.seconds).toBe(3);
  expect(twin.getState().ended).toBeUndefined();
  expect(twin.unsaved).toBe(true);
  expect(twin.forAgent("reset", false)).toBe(true);
  expect(twin.unsaved).toBe(false);
});

it("calls off the agent's start at a reset, and keeps its mark for a frame on the way", async () => {
  const twin = store();
  twin.forAgent("play", false);
  twin.forAgent("reset", false);
  await vi.advanceTimersByTimeAsync(0);
  expect(latest().told.map((t) => t.say)).not.toContain("run");
  latest().frame(3);
  expect(twin.getState().ended).toBeUndefined();
});

it("waits for the user's yes before the agent touches a run of theirs", async () => {
  const twin = store();
  await twin.start();
  latest().frame(1.5);
  const told = latest().told.length;
  for (const run of ["play", "pause", "reset"] as const) expect(twin.forAgent(run, false)).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(latest().told).toHaveLength(told);
  expect(twin.forAgent("play", true)).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  latest().frame(3);
  expect(twin.getState().ended).toBeDefined();
});

it("keeps in mind what a run found when a change ends it, until the next run or a reset", async () => {
  const twin = store();
  await twin.start();
  latest().frame(1);
  const [first, ...others] = example.instances;
  twin.use({ ...example, instances: [{ ...first, name: "Renamed" }, ...others] } as typeof example);
  expect(twin.getState().frame).toBeUndefined();
  expect(twin.getState().earlier).toEqual({ seconds: 1, problems: [] });
  twin.reset();
  expect(twin.getState().earlier).toBeUndefined();
});

it("does a person's work again in a new worker, and saves no result of such a run", async () => {
  const twin = store();
  await twin.start();
  latest().frame(1.2, true);
  await twin.act({ input: "press", instance_id: "button" });
  twin.pause();
  latest().frame(1.5);
  vi.advanceTimersByTime(IDLE_MS);
  await twin.start();
  expect(latest().told.map((t) => t.say)).toContain("give");
  latest().frame(3);
  expect(twin.getState().ended).toBeUndefined();
  expect(twin.unsaved).toBe(true);
});

it("leaves the programmed presses out of a run that the user drives, and does not save it", async () => {
  const twin = store();
  const inputs = () => latest().told.find((said) => said.say === "open")?.setup?.simulation.inputs;
  await twin.takeOver();
  expect(inputs()).toEqual([]);
  latest().frame(4);
  expect(twin.getState().ended).toBeUndefined();
  expect(latest().ended).toBe(false);
  twin.reset();
  expect(twin.getState().manual).toBe(true);
  // The demo begins again with its presses, and is saved at its end.
  twin.setManual(false);
  await twin.start();
  expect(inputs()).not.toEqual([]);
  latest().frame(3);
  expect(twin.getState().ended).toBeDefined();
});

it("keeps the shapes that are still being read when the user takes over", async () => {
  const twin = store();
  const read = twin.getState().unread;
  twin.setManual(true);
  await Promise.resolve();
  expect(twin.getState().unread).not.toBe(read);
});
