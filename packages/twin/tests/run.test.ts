import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  Awake,
  type Frame,
  loadContact,
  MODELS,
  type Reading,
  type Setup,
  TwinClient,
  type WorkerLike,
} from "../src/index.ts";
import { type Host, serve } from "../src/serve.ts";
import type { FromTwin, ToTwin } from "../src/wire.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const shapes = { arm: b.box(80, 6, 12, [0, 3, 0]), lid: b.box(10, 10, 40, [0, 5, 0]) };

describe("the example project", () => {
  it("does what its saved run says", () => {
    const twin = b.fromExample({ shapes });
    twin.runTo(0.499);
    expect(twin.frame().readings.light).toMatchObject({ lit: "no" });
    twin.runTo(1.4);
    const held = twin.frame();
    expect(held.simulated).toBe(true);
    expect(held.readings.light).toMatchObject({ amps: expect.closeTo(3 / 220, 5) });
    expect(Math.abs((held.joints["shoulder-turn"]?.position ?? 0) - 135)).toBeLessThan(0.3);
    twin.runTo(3);
    expect(twin.frame().joints["shoulder-turn"]?.position).toBe(0);
    // The corner of the lid at (5, 26) from the shoulder meets the arm's top, 6 mm above it.
    const meets = (Math.acos(6 / Math.hypot(5, 26)) - Math.atan2(5, 26)) * (180 / Math.PI);
    const [touch] = twin.frame().touches;
    expect(Math.abs((touch?.first.joint?.position ?? 0) - meets)).toBeLessThan(0.1);
  });
});

describe("the same run gives the same result", () => {
  const whole = () => {
    const twin = b.fromExample({ shapes });
    twin.runTo(2);
    return JSON.stringify(twin.frame());
  };
  it("twice", () => {
    expect(whole()).toBe(whole());
  });
  it("cut into odd pieces, and looked at in between", () => {
    const twin = b.fromExample({ shapes });
    for (let at = 0; at < 2; at += 0.00037 + (at % 0.013)) {
      twin.runTo(at);
      twin.frame();
    }
    twin.runTo(2);
    expect(JSON.stringify(twin.frame())).toBe(whole());
  });
  it("live, saved, and run again from the file", () => {
    const setup = b.exampleSetup({ shapes });
    const empty = { ...setup.simulation, inputs: [] };
    const live = b.fromExample({ shapes, simulation: empty });
    live.runTo(0.2004);
    live.give({ input: "press", instance_id: "button" });
    live.runTo(0.31);
    live.give({ input: "let_go", instance_id: "button" });
    live.runTo(0.8);
    const saved = JSON.parse(JSON.stringify(live.save("mine", "Mine")));
    expect(saved).toMatchObject({ id: "mine", seconds: 0.8, inputs: [{ at_seconds: 0.2004 }, { at_seconds: 0.31 }] });
    const again = b.fromExample({ shapes, simulation: saved });
    again.runTo(saved.seconds);
    expect(JSON.stringify(again.frame())).toBe(JSON.stringify(live.frame()));
  });
});

it("memory for problems, touches and text does not grow with time", () => {
  const twin = b.twin({
    pieces: { uno: b.uno, dial: b.dial },
    wires: ["dial.wiper uno.a0", "uno.5v dial.end_2", "uno.gnd-1 dial.end_1", "uno.d6 uno.d9"],
    hex: b.firmware("dial"),
  });
  for (let n = 0; n < 2000; n++) {
    twin.runTo(twin.seconds + 0.001);
    twin.give({ input: "dial", instance_id: "dial", share: (n % 997) / 997 });
  }
  expect(twin.frame().problems.length).toBeLessThan(5);
});

describe("a run that cannot start says why", () => {
  const setup = () => b.exampleSetup();
  it.each<[string, (s: Setup) => Partial<Setup>, RegExp]>([
    ["no firmware", () => ({ firmware: {} }), /no built firmware for Uno/],
    [
      "two boards",
      (s) => ({ simulation: { ...s.simulation, boards: [...s.simulation.boards, ...s.simulation.boards] } }),
      /only one at a time/,
    ],
    [
      "a board that is not an Uno",
      (s) => ({
        simulation: { ...s.simulation, boards: s.simulation.boards.map((x) => ({ ...x, instance_id: "lid" })) },
      }),
      /only run an Arduino Uno/,
    ],
  ])("%s", (_, change, message) => {
    const start = setup();
    expect(() => b.fromExample({ ...start, ...change(start) })).toThrow(message);
  });
  it("wrong inputs are refused", () => {
    const twin = b.fromExample();
    expect(() => twin.give({ input: "dial", instance_id: "button", share: 2 })).toThrow(/0 to 1/);
    expect(() => twin.give({ input: "press", instance_id: "nobody" })).toThrow(/no piece "nobody"/);
    expect(() => twin.save("a", "a")).toThrow(/Nothing has run/);
  });
  it("a refused input does not end up in the saved run", () => {
    const twin = b.fromExample();
    twin.runTo(0.01);
    const before = twin.save("a", "a").inputs;
    expect(() => twin.give({ input: "serial", instance_id: "button", text: "x" })).toThrow(/Only a board/);
    expect(twin.save("a", "a").inputs).toEqual(before);
  });
});

it("keeps the end of a long serial text, and says how much it dropped", () => {
  const twin = b.twin({ pieces: { uno: b.uno }, wires: [], hex: b.chatter() });
  twin.runTo(1.5);
  const { text, dropped } = twin.frame().serial;
  expect(text.length).toBeLessThanOrEqual(128 * 1024);
  expect(text).toMatch(/^a+$/);
  expect(dropped).toBeGreaterThan(0);
  // Ten bits for each letter, and a few instructions between two letters.
  expect(text.length + dropped).toBeGreaterThan(140_000);
  expect(text.length + dropped).toBeLessThanOrEqual(150_000);
});

/** A worker with a clock that the test moves. `cost` is real milliseconds for each simulated one. */
function pretend(cost: number) {
  const sent: FromTwin[] = [];
  let now = 0;
  let next: (() => void) | undefined;
  const host: Host = {
    // The loop looks at the clock once for each simulated millisecond.
    now: () => {
      now += cost;
      return now;
    },
    soon: (work) => {
      next = work;
    },
    later: (work, ms) => {
      next = () => {
        now += ms;
        work();
      };
    },
    send: (message) => sent.push(message),
    esp32: () => Promise.reject(new Error("Nobody needs it here.")),
    pico: () => Promise.reject(new Error("Nobody needs it here.")),
  };
  const take = serve(host);
  const settle = async () => {
    for (let n = 0; n < 20; n++) await Promise.resolve();
  };
  return {
    sent,
    /** The computer does nothing at all for so many milliseconds. */
    sleep: (ms: number) => {
      now += ms;
    },
    async say(message: Parameters<typeof take>[0]) {
      take(message);
      await loadContact();
      await settle();
    },
    /** Lets the loop run for so many real milliseconds. */
    async run(ms: number) {
      const end = now + ms;
      while (next && now < end) {
        const work = next;
        next = undefined;
        work();
      }
      await settle();
    },
    frame: () => {
      const last = sent.findLast((m) => m.say === "frame");
      if (last?.say !== "frame") throw new Error("Nothing was shown.");
      return last;
    },
  };
}

describe("behind messages", () => {
  const open = async (cost: number) => {
    const worker = pretend(cost);
    await worker.say({ say: "open", setup: b.exampleSetup() });
    return worker;
  };

  it("keeps real time when the computer is fast enough", async () => {
    const worker = await open(0.2);
    await worker.say({ say: "run", speed: 1, until: "its_end" });
    await worker.run(1500);
    const { pace, frame } = worker.frame();
    expect(pace).toMatchObject({ behind: false, text: "Runs in real time." });
    expect(Math.abs(frame.seconds - 1.5)).toBeLessThan(0.06);
  });

  it("says so when it is not, and gives the real speed", async () => {
    const worker = await open(2);
    await worker.say({ say: "run", speed: 1, until: "its_end" });
    await worker.run(3000);
    const { pace, frame } = worker.frame();
    expect(pace.behind).toBe(true);
    expect(pace.real).toBeLessThan(0.6);
    expect(pace.text).toMatch(/^Runs at 0\.\d+ of real time, because this computer cannot run it faster\.$/);
    expect(Math.abs((pace.real ?? 0) - frame.seconds / 3)).toBeLessThan(0.05);
  });

  it("does not race to make up for time that the computer slept", async () => {
    const worker = await open(0.05);
    await worker.say({ say: "run", speed: 1, until: "its_end" });
    await worker.run(500);
    worker.sleep(1000);
    await worker.run(300);
    // 0.8 s, and at most one short piece of work more.
    expect(worker.frame().frame.seconds).toBeLessThan(1);
  });

  it("runs at another speed, pauses, steps and resets", async () => {
    const worker = await open(0.1);
    await worker.say({ say: "run", speed: 0.25, until: "its_end" });
    await worker.run(1000);
    expect(Math.abs(worker.frame().frame.seconds - 0.25)).toBeLessThan(0.03);
    expect(worker.frame().pace.text).toBe("Runs at 0.25 of real time, as you asked.");
    await worker.say({ say: "pause" });
    const { seconds } = worker.frame().frame;
    await worker.run(1000);
    expect(worker.frame()).toMatchObject({ frame: { seconds }, pace: { running: false, text: "Paused." } });
    await worker.say({ say: "step", seconds: 0.001 });
    expect(worker.frame().frame.seconds).toBeCloseTo(seconds + 0.001, 9);
    await worker.say({ say: "reset" });
    expect(worker.frame().frame.seconds).toBe(0);
  });

  it("looks for a fix, and answers the one who asked, also when it cannot", async () => {
    const worker = pretend(0.1);
    const shapes = { arm: b.box(120, 12, 16, [60, 0, 0]), lid: b.box(100, 4, 70, [0, 20, 0]) };
    const { simulation } = b.exampleSetup();
    await worker.say({ say: "open", setup: b.exampleSetup({ shapes, simulation: { ...simulation, seconds: 0.7 } }) });
    await worker.say({ say: "fix", pieces: ["arm", "lid"], today: "2026-12-27", answer: 4 });
    expect(worker.sent.at(-1)).toMatchObject({ say: "fixes", answer: 4, fixes: { fixes: [{ works: true }, {}] } });
    // Before each run it says what it does.
    expect(worker.sent.flatMap((m) => (m.say === "trying" && m.answer === 4 ? [m.text] : []))).toEqual([
      "Looking at how the two move past each other.",
      "Trying in a run: Move Lid 44 mm in the +z direction.",
      expect.stringMatching(/^Trying in a run: Stop Shoulder at /),
    ]);
    // Another size of the lid, by the geometry alone and then in a run.
    const { project } = b.exampleSetup();
    const part = project.parts.find((p) => p.id === "lid") ?? b.plain("lid");
    const solids = b.box(100, 4, 70, [0, 140, 0]);
    const closeness = { past_mm: 0, mesh_mm: 0 };
    const resized = { part, solids, closeness, size: "Height", before: "20 mm", after: "140 mm" };
    const pieces = ["arm", "lid"] as [string, string];
    await worker.say({ say: "size", pieces, resized, in_a_run: false, answer: 6 });
    expect(worker.sent.at(-1)).toEqual({ say: "fits", fit: { enough: true, inside: false }, answer: 6 });
    await worker.say({ say: "size", pieces, resized, in_a_run: true, answer: 7 });
    expect(worker.sent.at(-1)).toMatchObject({ say: "tried", fix: { kind: "resize_part", works: true }, answer: 7 });
    // The two are the ones that were asked for, and not those of the question before.
    await worker.say({ say: "size", pieces: ["arm", "base"], resized, in_a_run: false, answer: 8 });
    expect(worker.sent.at(-1)).toMatchObject({ say: "fits", answer: 8 });
    // @ts-expect-error The question is broken on purpose.
    await worker.say({ say: "fix", today: "2026-12-27", answer: 5 });
    expect(worker.sent.at(-1)).toMatchObject({ say: "failed", answer: 5 });
  });

  it("stops at the end of a saved run, and goes on past it when it is live", async () => {
    const ends = await open(0.1);
    await ends.say({ say: "run", speed: 10, until: "its_end" });
    await ends.run(2000);
    expect(ends.frame()).toMatchObject({ frame: { seconds: 3 }, pace: { running: false } });
    const live = await open(0.05);
    await live.say({ say: "run", speed: 10, until: "stopped" });
    await live.run(500);
    expect(live.frame().frame.seconds).toBeGreaterThan(3);
  });

  it("answers with an error in words, and goes on", async () => {
    const worker = pretend(1);
    await worker.say({ say: "run", speed: 1, until: "its_end" });
    expect(worker.sent).toEqual([{ say: "failed", message: "Open a run first." }]);
    await worker.say({ say: "open", setup: b.exampleSetup({ firmware: { board: "nonsense" } }) });
    expect(worker.sent.at(-1)).toMatchObject({ say: "failed", message: expect.stringContaining("line 1") });
    await worker.say({ say: "open", setup: b.exampleSetup() });
    await worker.say({ say: "save", id: "a", name: "a", answer: 7 });
    expect(worker.sent.at(-1)).toMatchObject({ say: "failed", answer: 7 });
  });
});

it("refuses what is not a message and a step that is too long, and goes on", async () => {
  const worker = pretend(0.1);
  await worker.say({ say: "open", setup: b.exampleSetup() });
  for (const odd of [null, undefined, 7, {}, { say: "dance" }]) {
    await worker.say(odd as never);
    expect(worker.sent.at(-1)).toEqual({ say: "failed", message: "The twin got a message that it does not know." });
  }
  await worker.say({ say: "step", seconds: 11 });
  expect(worker.sent.at(-1)).toMatchObject({ message: expect.stringContaining("10 simulated seconds at most") });
  await worker.say({ say: "step", seconds: 0.01 });
  expect(worker.frame().frame.seconds).toBeCloseTo(0.01, 9);
});

it("the picture of a colour screen is sent only when it changed, and the page's side has it all the same", {
  timeout: 60_000,
}, async () => {
  const pins = { data: "d11", clock: "d13", select: "d10", command: "d9", reset: "d8", power: "5v", ground: "gnd-1" };
  const setup = b.plan({
    pieces: { uno: b.uno, screen: b.colours },
    wires: Object.entries(pins).map(([pin, to]) => `uno.${to} screen.${pin}`),
    hex: b.firmware("colour"),
  });
  const shown: Extract<Reading, { kind: "colours" }>[] = [];
  const bytes: number[] = [];
  const hears: WorkerLike = { postMessage: () => {}, onmessage: null, onerror: null, terminate: () => {} };
  const listener = {
    frame: ({ readings: { screen } }: Frame) => {
      if (screen?.kind === "colours") shown.push(screen);
    },
    failed: (why: string) => {
      throw new Error(why);
    },
  };
  new TwinClient(hears, listener, undefined);
  const worker = pretend(0);
  const say = async (message: ToTwin) => {
    const before = worker.sent.length;
    await worker.say(message);
    for (const data of worker.sent.slice(before)) {
      if (data.say === "frame" && data.frame.readings.screen?.kind === "colours") {
        bytes.push(data.frame.readings.screen.rgba.length);
      }
      hears.onmessage?.({ data });
    }
  };
  const step = { say: "step", seconds: 0.1 } as const;
  await say({ say: "open", setup });
  await say({ say: "step", seconds: 1.5 });
  await say(step);
  await say(step);
  const whole = 4 * 240 * 240;
  expect(bytes).toEqual([0, whole, 0, 0]);
  expect(shown.map((one) => one.rgba.length)).toEqual([0, whole, whole, whole]);
  // The page draws again only when it gets another one.
  expect(shown[3]).toBe(shown[1]);
  await say({ say: "give", input: { input: "serial", instance_id: "uno", text: "o" } });
  await say(step);
  expect(shown.at(-1)).toMatchObject({ on: false, rgba: new Uint8ClampedArray() });
  await say({ say: "reset" });
  await say({ say: "step", seconds: 1.5 });
  expect(bytes.at(-1)).toBe(whole);
  expect(shown.at(-1)).toMatchObject({ on: true });
});

it("the page's side waits while the page is hidden, and then goes on", () => {
  // A real worker fits too, which only the type check can tell.
  ((real: Worker): WorkerLike => real) satisfies object;
  const told: unknown[] = [];
  const worker: WorkerLike = { postMessage: (m) => told.push(m), onmessage: null, onerror: null, terminate: () => {} };
  let seen = () => {};
  const page = {
    hidden: false,
    addEventListener: (_: string, listener: () => void) => {
      seen = listener;
    },
    removeEventListener: () => {
      seen = () => {};
    },
  };
  const client = new TwinClient(worker, { frame: () => {}, failed: () => {} }, page);
  const turn = (hidden: boolean) => {
    page.hidden = hidden;
    seen();
    return told.splice(0);
  };
  expect(turn(true)).toEqual([]);
  client.run(1, "stopped");
  expect(turn(false)).toEqual([{ say: "run", speed: 1, until: "stopped" }]);
  expect(turn(true)).toEqual([{ say: "pause" }]);
  client.setSpeed(2);
  told.length = 0;
  expect(turn(false)).toEqual([{ say: "run", speed: 2, until: "stopped" }]);
  client.pause();
  turn(true);
  expect(turn(false)).toEqual([]);
  client.run();
  client.close();
  told.length = 0;
  expect(turn(true)).toEqual([]);
});

it("the page's side settles every save, also when the worker dies", async () => {
  const worker: WorkerLike = { postMessage: () => {}, onmessage: null, onerror: null, terminate: () => {} };
  const told: string[] = [];
  const client = new TwinClient(worker, { frame: () => {}, failed: (text) => told.push(text) });
  const { simulation } = b.exampleSetup();
  const [one, two, three] = [client.save("a", "a"), client.save("b", "b"), client.save("c", "c")];
  const tried: string[] = [];
  const fixes = client.findFixes(["a", "b"], "2026-12-27", (text) => tried.push(text));
  worker.onmessage?.({ data: { say: "trying", text: "Moving it.", answer: 4 } });
  expect(tried).toEqual(["Moving it."]);
  worker.onmessage?.({ data: { say: "fixes", fixes: { fixes: [], none: "None." }, answer: 4 } });
  await expect(fixes).resolves.toEqual({ fixes: [], none: "None." });
  const resized = { part: b.plain("a"), solids: [], size: "Height", before: "1 mm", after: "2 mm" };
  const fits = client.lookAtSize(["a", "b"], resized);
  worker.onmessage?.({ data: { say: "fits", fit: { enough: true, inside: false }, answer: 5 } });
  await expect(fits).resolves.toEqual({ enough: true, inside: false });
  const sized = client.trySize(["a", "b"], resized);
  worker.onmessage?.({ data: { say: "failed", message: "Not that.", answer: 6 } });
  await expect(sized).rejects.toThrow("Not that.");
  worker.onmessage?.({ data: { say: "saved", simulation, answer: 1 } });
  worker.onmessage?.({ data: { say: "failed", message: "No.", answer: 2 } });
  worker.onerror?.({ message: "out of memory" });
  await expect(one).resolves.toBe(simulation);
  await expect(two).rejects.toThrow("No.");
  await expect(three).rejects.toThrow("out of memory");
  expect(told).toHaveLength(1);
});

it("one pixel changes every ten seconds, only while something moves", () => {
  const seen: string[] = [];
  const style = {
    set background(colour: string) {
      seen.push(colour);
    },
  };
  const awake = new Awake({ style });
  const draw = (from: number, to: number, moving: boolean) => {
    for (let at = from; at < to; at += 16) awake.drawn(at, moving);
  };
  draw(0, 30_000, false);
  expect(seen).toEqual([]);
  draw(30_000, 61_000, true);
  expect(seen).toHaveLength(4);
  expect(new Set(seen).size).toBe(2);
  expect(seen[0]).not.toBe(seen[1]);
});

describe("the package itself", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  it.each([
    ["avr8js", "avr8js"],
    ["@dimforge/rapier3d-compat", "rapier3d"],
  ])("holds the licence of %s, for the version in use", (name, file) => {
    const version = JSON.parse(read("../package.json")).dependencies[name];
    expect(read(`../licences/${file}-${version}.txt`)).toBe(read(`../node_modules/${name}/LICENSE`));
  });
  it("its README lists every model, with its pins and settings", () => {
    const text = read("../README.md");
    for (const model of MODELS.values()) {
      const row = text.split("\n").find((line) => line.startsWith(`| \`${model.name}\``));
      for (const word of [...model.pins, ...Object.keys(model.settings)])
        expect(row, model.name).toContain(`\`${word}\``);
    }
  });
});
