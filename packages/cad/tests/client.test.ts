import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CadClient, type CadOptions, type CadProblem, type CadWorker, type Opened } from "../src/index.ts";
import type { FromCad, ToCad } from "../src/wire.ts";

/** A worker that says only what the test makes it say. */
class Puppet implements CadWorker {
  onmessage: CadWorker["onmessage"] = null;
  onerror: CadWorker["onerror"] = null;
  stopped = false;
  readonly got: ToCad[] = [];
  postMessage(message: ToCad) {
    this.got.push(message);
  }
  terminate() {
    this.stopped = true;
  }
  say(data: FromCad) {
    this.onmessage?.({ data });
  }
  get id() {
    return this.got.at(-1)?.id ?? 0;
  }
  finish(volume_mm3 = 1, engine_mb = 100) {
    this.say({ say: "started", id: this.id });
    this.say({ say: "done", id: this.id, answer: opened(volume_mm3), engine_mb });
  }
}

const opened = (volume_mm3: number): Opened => ({
  format: "STEP",
  unit: { name: "mm", mm: 1 },
  size: [1, 1, 1],
  bodies: [{ part: null, name: null, colours: [], size_mm: [1, 1, 1], volume_mm3, closed: true, faults: [] }],
  not_read: [],
});
const job = { job: "open", bytes: new Uint8Array(1) } as const;
const set = (options?: CadOptions) => {
  const workers: Puppet[] = [];
  const client = new CadClient(() => {
    const worker = new Puppet();
    workers.push(worker);
    return worker;
  }, options);
  return { client, workers, last: () => workers.at(-1) as Puppet };
};
const problem = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.fail("It worked."),
    (error: CadProblem) => error,
  );

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("nothing starts before the first job, and the worker stops after two idle minutes", async () => {
  const { client, workers, last } = set();
  expect(workers).toHaveLength(0);
  expect(client.engine_mb).toBe(0);
  const first = client.run(job);
  last().finish(7);
  expect((await first).bodies[0]?.volume_mm3).toBe(7);
  expect(client.engine_mb).toBe(100);
  vi.advanceTimersByTime(119_000);
  expect(last().stopped).toBe(false);
  // Work starts the two minutes again.
  const second = client.run(job);
  last().finish();
  await second;
  vi.advanceTimersByTime(119_000);
  expect(last().stopped).toBe(false);
  vi.advanceTimersByTime(1_001);
  expect(last().stopped).toBe(true);
  expect(client.engine_mb).toBe(0);
  expect(workers).toHaveLength(1);
  const third = client.run(job);
  last().finish();
  await third;
  expect(workers).toHaveLength(2);
});

test("a long job is not taken for an idle worker", async () => {
  const { client, last } = set();
  const slow = client.run(job, 600);
  last().say({ say: "started", id: last().id });
  vi.advanceTimersByTime(500_000);
  expect(last().stopped).toBe(false);
  last().finish();
  await slow;
});

test("jobs run one after another", async () => {
  const { client, last } = set();
  const [a, b] = [client.run(job), client.run(job)];
  expect(last().got).toHaveLength(1);
  last().finish(1);
  await a;
  expect(last().got).toHaveLength(2);
  last().finish(2);
  expect((await b).bodies[0]?.volume_mm3).toBe(2);
});

test("a hang ends the worker, and the next job gets a new one", async () => {
  const { client, workers, last } = set();
  const [hangs, waits] = [problem(client.run(job, 5)), client.run(job)];
  // Loading does not count towards the job.
  vi.advanceTimersByTime(20_000);
  last().say({ say: "started", id: last().id });
  vi.advanceTimersByTime(5_001);
  const error = await hangs;
  expect(error.kind).toBe("too_slow");
  expect(error.message).toContain("longer than 5 seconds");
  expect(workers[0]?.stopped).toBe(true);
  expect(workers).toHaveLength(2);
  // What the old worker still says is not taken for an answer.
  const old = workers[0] as Puppet;
  old.say({ say: "done", id: last().id, answer: opened(1), engine_mb: 1 });
  old.onerror?.({ message: "late" });
  last().finish(3);
  expect((await waits).bodies[0]?.volume_mm3).toBe(3);
});

test("loading the engine is not counted as part of the job", async () => {
  const { client, last } = set({ load_s: 30 });
  const promise = client.run(job, 5);
  last().say({ say: "started", id: last().id });
  vi.advanceTimersByTime(1_000);
  last().say({ say: "loading", id: last().id });
  vi.advanceTimersByTime(20_000);
  last().finish(2);
  expect((await promise).bodies[0]?.volume_mm3).toBe(2);
});

test("an engine that never loads is given up", async () => {
  const { client, last } = set({ load_s: 10 });
  const never = problem(client.run(job));
  vi.advanceTimersByTime(10_001);
  expect((await never).message).toContain("did not start within 10 seconds");
  expect(last().stopped).toBe(true);
});

test("a crash ends only that job", async () => {
  const { client, workers, last } = set();
  const [crashes, waits] = [problem(client.run(job)), client.run(job)];
  last().onerror?.({ message: "out of bounds." });
  const error = await crashes;
  expect(error.kind).toBe("crashed");
  expect(error.message).toBe("The CAD engine stopped by itself: out of bounds. Nothing in the project has changed.");
  expect(workers).toHaveLength(2);
  last().finish();
  await waits;
});

test("a refused job keeps the worker, and a broken engine does not", async () => {
  const { client, workers, last } = set();
  const refused = problem(client.run(job));
  last().say({ say: "failed", id: last().id, message: "Not a STEP file.", broken: false, engine_mb: 100 });
  expect((await refused).kind).toBe("refused");
  expect(last().stopped).toBe(false);
  const broken = problem(client.run(job));
  expect(workers).toHaveLength(1);
  last().say({ say: "failed", id: last().id, message: "A fault.", broken: true, engine_mb: 100 });
  expect((await broken).kind).toBe("crashed");
  expect(last().stopped).toBe(true);
});

test("a worker that holds a lot is stopped as soon as it is idle", async () => {
  const { client, workers, last } = set();
  const [a, b] = [client.run(job), client.run(job)];
  last().finish(1, 900);
  await a;
  expect(last().stopped).toBe(false);
  last().finish(1, 900);
  await b;
  expect(last().stopped).toBe(true);
  expect(workers).toHaveLength(1);
});

test("a job can be stopped while it runs, while it waits, and before it begins", async () => {
  const { client, workers, last } = set();
  const [runs, waits, never] = [new AbortController(), new AbortController(), new AbortController()];
  const [a, b, c] = [
    problem(client.run(job, 60, runs.signal)),
    problem(client.run(job, 60, waits.signal)),
    client.run(job),
  ];
  waits.abort();
  expect((await b).kind).toBe("stopped");
  expect(last().stopped).toBe(false);
  runs.abort();
  expect((await a).kind).toBe("stopped");
  expect(workers[0]?.stopped).toBe(true);
  last().finish();
  await c;
  // Too late to matter.
  never.abort();
  expect((await problem(client.run(job, 60, never.signal))).kind).toBe("stopped");
  expect(workers).toHaveLength(2);
});

test("a worker that cannot be made is an answer, not a hang", async () => {
  const client = new CadClient(() => {
    throw new Error("blocked by the policy");
  });
  expect((await problem(client.run(job))).message).toBe(
    "The CAD engine could not start: blocked by the policy. Try again.",
  );
});

test("closing answers everyone, and nothing starts again", async () => {
  const { client, workers, last } = set();
  const all = [problem(client.run(job)), problem(client.run(job))];
  client.close();
  for (const error of await Promise.all(all)) expect(error.message).toBe("The CAD engine was closed.");
  expect(last().stopped).toBe(true);
  expect((await problem(client.run(job))).kind).toBe("stopped");
  expect(workers).toHaveLength(1);
});

test("the page's side never brings in the engine", () => {
  const seen = new Set<string>();
  const follow = (file: URL) => {
    if (seen.has(file.href)) return;
    seen.add(file.href);
    // What is only a type is gone once the code is built.
    const code = readFileSync(file, "utf8").replace(/^(?:import|export) type [^;]*;/gm, "");
    for (const [, from] of code.matchAll(/(?:from|import\(?) ?"([^"]+)"/g)) {
      expect(from).toMatch(/^\./);
      follow(new URL(from as string, file));
    }
  };
  follow(new URL("../src/index.ts", import.meta.url));
  expect([...seen].map((href) => href.split("/").at(-1))).toEqual(["index.ts", "client.ts"]);
});

test("a signal that lives on does not hold on to jobs that are over", async () => {
  const { client, last } = set();
  const stop = new AbortController();
  const [add, remove] = [vi.spyOn(stop.signal, "addEventListener"), vi.spyOn(stop.signal, "removeEventListener")];
  const good = client.run(job, 5, stop.signal);
  last().finish();
  await good;
  const bad = client.run(job, 5, stop.signal).catch(() => {});
  last().onerror?.({ message: "broken" });
  await bad;
  const closed = client.run(job, 5, stop.signal).catch(() => {});
  client.close();
  await closed;
  expect(add).toHaveBeenCalledTimes(3);
  expect(remove.mock.calls.map((c) => c[1])).toEqual(add.mock.calls.map((c) => c[1]));
});
