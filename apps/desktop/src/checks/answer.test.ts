import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Artifact, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { ScriptProblem } from "@openform/script";
import { checkWires, type WorkerLike } from "@openform/twin";
import { afterAll, describe, expect, test, vi } from "vitest";
import { thread } from "../../../../packages/cad/tests/thread";
import { serve } from "../../../../packages/twin/src/serve";
import { button, colours, esp, plan, uno } from "../../../../packages/twin/tests/build";
import { STARTER } from "../cad/starter";
import type { Circuits } from "../wiring/script";
import { Checks, type Context, type Reply } from "./answer";
import { readQuestion } from "./question";
import { typedOver } from "./run";

const folder = new URL("../../../../tests/fixtures/projects/v3-shapes/", import.meta.url);
const text = (path: string) => readFileSync(new URL(path, folder), "utf8");
const artifacts = readdirSync(new URL("artifacts/", folder))
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(text(`artifacts/${name}`)) as Artifact);
/** The desk arm with its shapes, as an agent's folder has it. */
const arm: Project = { ...example, artifacts: [...example.artifacts, ...artifacts] };

// The CAD engine loads in the first test that needs it.
vi.setConfig({ testTimeout: 60_000 });
const twinFile = (path: string) =>
  new Uint8Array(readFileSync(new URL(`../../../../packages/twin/${path}`, import.meta.url)));
/** The real twin behind the same messages, without a thread. */
function twin(): WorkerLike {
  let open = true;
  const worker: WorkerLike = { postMessage: (message) => take(message), onmessage: null, onerror: null, terminate };
  function terminate() {
    open = false;
  }
  const take = serve({
    now: () => performance.now(),
    soon: (work) => setTimeout(() => open && work(), 0),
    later: (work, ms) => setTimeout(() => open && work(), ms),
    esp32: async () => ({
      chip: twinFile("esp32-s3/dist/esp32-s3.wasm"),
      rom: twinFile("esp32-s3/dist/rom.elf"),
    }),
    pico: async () => twinFile("esp32-s3/dist/rp2040-rom.bin"),
    send: (data) => open && worker.onmessage?.({ data }),
  });
  return worker;
}
/** Stands in for Python, which needs a page. What it leaves was written by build123d. */
const brep = readFileSync(new URL("../../../../packages/cad/tests/files/plate.brep", import.meta.url), "utf8");
const asked: unknown[] = [];
let ended = 0;
const boxes = () => ({
  run: async (script: { code: string }) => {
    asked.push(script);
    if (script.code === "bad") throw new ScriptProblem("refused", "The script of this part has an error in line 2.");
    return { sizes: [], shapes: [{ brep, name: "Plate" }] };
  },
  end: () => void ended++,
});
const circuits = (): Circuits => ({
  // Joins two pins that no wire joins: those that both give power, or a new resistor and pin 13.
  run: async ({ code, pieces }) => {
    if (code === "bad") throw new ScriptProblem("refused", "The script of this circuit has an error in line 2.");
    const uno = pieces.findIndex((p) => p.name === "Uno");
    const pin = (label: string) => pieces[uno]?.pins.findIndex((p) => p.label === label) as number;
    const pins = [1, 2].map((n) => ({ num: `${n}`, label: `${n}`, role: "passive" as const }));
    const part = { name: "R", ref: "R9", named: true, value: "220", pins };
    const short = code === "short";
    const pinsOf: [number, number][] = short
      ? [
          [uno, pin("5V")],
          [uno, pin("GND")],
        ]
      : [
          [uno, pin("13")],
          [pieces.length, 0],
        ];
    return { nets: [{ name: "", pins: pinsOf }], parts: short ? [] : [part], used: [uno], notes: [] };
  },
  end: () => void ended++,
});
const checks = new Checks(() => thread(), twin, boxes, undefined, circuits);
afterAll(() => checks.close());
/** The shapes have a folder of their own. The rest of the desk arm is in the one beside it. */
const read: Context["read"] = async (_, path) => {
  const own = new URL(path, folder);
  return new Uint8Array(readFileSync(existsSync(own) ? own : new URL(`../v3/${path}`, folder)));
};
const context = (more: Partial<Context> = {}): Context => ({
  project: arm,
  read,
  versionOf: async ({ artifact_id, version }) =>
    arm.artifacts.map((a) => (a.id === artifact_id ? a.latest : undefined)).find((v) => v?.version === version),
  stop: new AbortController().signal,
  ...more,
});
const ask = (asked: unknown, more?: Partial<Context>) => checks.answer(asked, context(more));
/** Loose, because an agent reads it as JSON too. */
const good = (reply: Reply) => {
  if ("problem" in reply) throw new Error(reply.problem);
  expect(reply.not_checked.length).toBeGreaterThan(0);
  // biome-ignore lint/suspicious/noExplicitAny: read as JSON.
  return JSON.parse(JSON.stringify(reply.answer)) as any;
};
const box = (x: number, y: number, z: number) =>
  `const sizes = { high: { label: "Height", value: ${z}, min: 1, max: 500 } };
   function main(cad, { high }) { return cad.makeBaseBox(${x}, ${y}, high); }`;

describe("a question", () => {
  test.each([
    [undefined, "has to be an object"],
    [[], "has to be an object"],
    [{ check: "delete" }, "There are: wiring, shape, save_shape, brief, design, move, look, fit, verify, run, build."],
    [{ check: "wiring", code: "" }, "Give the code"],
    [{ check: "wiring", code: "x", language: "tscircuit" }, 'has to be "SKiDL"'],
    [{ check: "wiring", code: "bad" }, "The script of this circuit has an error in line 2."],
    [{ check: "shape" }, "Give the code"],
    [{ check: "shape", code: 5 }, "Give the code"],
    [{ check: "shape", code: "x", sizes: { a: "1" } }, "a number for each size"],
    [{ check: "shape", code: "x", sizes: [1] }, "a number for each size"],
    [{ check: "shape", code: "x", language: "openscad" }, "one of: part code, build123d"],
    [{ check: "shape", code: "x".repeat(200_001) }, "200000 letters at most"],
    [{ check: "run", simulation_id: 5 }, "has to be text"],
    [{ check: "run", simulation_id: "gone" }, 'no simulation with the id "gone"'],
    [{ check: "fit", shapes: "arm" }, "has to be a list"],
    [{ check: "fit", shapes: [{ code: "x" }] }, 'needs the "part_id"'],
    [{ check: "fit", shapes: Array(21).fill({ part_id: "arm", code: "x" }) }, "at most 20"],
    [{ check: "fit", shapes: Array(2).fill({ part_id: "arm", code: "x" }) }, "twice"],
    [{ check: "fit", shapes: [{ part_id: "gone", code: "x" }] }, 'no part with the id "gone"'],
  ])("%j is refused, with what to do", async (asked, why) => {
    const reply = await ask(asked);
    expect(reply).toEqual({ problem: expect.stringContaining(why), not_checked: [expect.any(String)] });
  });

  test("keeps only what it knows", () => {
    expect(readQuestion({ check: "wiring", project: "other" })).toEqual({ check: "wiring" });
  });
});

describe("a script for the wiring", () => {
  test("says what it would add, and what is joined then", async () => {
    const reply = await ask({ check: "wiring", code: "new" });
    const said = good(reply);
    expect(said.would_change).toMatchObject({
      new_pieces: [{ name: "R9", part: "Resistor 220" }],
      new_wires: ["Uno 13 to R9 1"],
      wires_that_the_script_does_not_have: [],
    });
    expect(JSON.stringify(said.with_the_script.joined)).toContain("R9 1");
    expect(reply.not_checked.at(-1)).toContain("Nothing was saved");
  });

  test("names the problems that it would bring", async () => {
    const said = good(await ask({ check: "wiring", code: "short" }));
    const now = good(await ask({ check: "wiring" }));
    expect(said.with_the_script.problems.length).toBeGreaterThan(now.problems.length);
  });
});

describe("wiring", () => {
  test("says the same as the tab, with what is joined", async () => {
    const reply = await ask({ check: "wiring" });
    const said = good(reply);
    const { problems, limits } = checkWires(arm);
    expect(said.problems).toEqual(problems);
    expect(said.summary).toBe("1 problem found.");
    expect(said.joined).toContainEqual({ name: "Uno 5V", pins: ["Uno 5V", "Shoulder servo 5V"] });
    expect(limits).toEqual([]);
    expect(JSON.stringify(reply)).not.toMatch(/correct|\bsafe\b/i);
  });

  test("what could not be checked goes with the answer", async () => {
    const parts = arm.parts.map((p) => (p.id === "light" ? { ...p, twin_model: undefined } : p)) as Project["parts"];
    const { limits } = checkWires({ ...arm, parts });
    expect(limits.join()).toContain("Light");
    const reply = await ask({ check: "wiring" }, { project: { ...arm, parts } });
    expect(reply.not_checked).toEqual(expect.arrayContaining(limits));
  });

  test("without wires it finds nothing to check, and does not call that good", async () => {
    expect(good(await ask({ check: "wiring" }, { project: { ...arm, wires: [] } })).summary).toContain("no wires yet");
  });

  test("a wire to a pin or a piece that is not there is a problem", async () => {
    const wire = (id: string, instance_id: string, pin_id: string) => ({
      id,
      from: { instance_id: "board", pin_id: "d2" },
      to: { instance_id, pin_id },
    });
    const wires = [...arm.wires, wire("one", "gone", "a1"), wire("two", "button", "z9")];
    const said = good(await ask({ check: "wiring" }, { project: { ...arm, wires } }));
    expect(said.problems.map((p: { text: string }) => p.text)).toEqual(
      expect.arrayContaining([
        'The wire "one" goes to the piece "gone", and there is none.',
        'The wire "two" goes to the pin "z9" of "button", and there is none.',
      ]),
    );
  });

  test("records that are broken give a problem and no crash", async () => {
    const reply = await ask({ check: "wiring" }, { project: { ...arm, parts: null } as never });
    expect(reply).toHaveProperty("problem", expect.stringMatching(/^openform could not finish this check: /));
  });
});

describe("shape", () => {
  test("gives an agent's scripts a box of their own, which ends with the question", async () => {
    const before = ended;
    await ask({ check: "shape", code: box(20, 10, 5) });
    expect(ended).toBe(before + 1);
  });

  test("says so when no picture could be made, and gives the rest", async () => {
    const drawing = new Checks(
      () => thread(),
      twin,
      boxes,
      async () => {
        throw new Error("drawing took too long.");
      },
    );
    const reply = await drawing.answer({ check: "shape", code: box(20, 10, 5) }, context());
    drawing.close();
    expect(reply).toHaveProperty("answer");
    expect(reply.not_checked[0]).toBe("What it looks like, as no picture was made: drawing took too long.");
  });

  test("says how big code makes a part, and where it stands", async () => {
    const said = good(await ask({ check: "shape", code: box(20, 10, 5) }));
    expect(said).toMatchObject({
      makes_a_shape: true,
      size_mm: [20, 10, 5],
      box_mm: { min: [-10, -5, 0], max: [10, 5, 5] },
      volume_mm3: 1000,
      centre_mm: [0, 0, 2.5],
      sizes: [{ id: "high", value: 5, min: 1, max: 500 }],
    });
    expect(said.bodies).toHaveLength(1);
  });

  test("takes other sizes, and refuses one that the code does not allow", async () => {
    expect(good(await ask({ check: "shape", code: STARTER, sizes: { width: 100 } })).size_mm).toEqual([100, 40, 5]);
    expect(await ask({ check: "shape", code: STARTER, sizes: { width: 5000 } })).toHaveProperty("problem");
  });

  test("code that is wrong is explained, and the next question still works", async () => {
    const reply = await ask({ check: "shape", code: "function main(cad) { return cad.nothing(); }" });
    expect("problem" in reply && reply.problem).toContain("error in line 1");
    good(await ask({ check: "shape", code: box(1, 1, 1) }));
  });

  test("ends when it is stopped", async () => {
    const stop = new AbortController();
    const reply = ask({ check: "shape", code: "function main() { for (;;); }" }, { stop: stop.signal });
    setTimeout(() => stop.abort(), 200);
    expect(await reply).toHaveProperty("problem", "The CAD work was stopped.");
  });
});

describe("fit", () => {
  test("compares the saved shapes where the pieces stand", async () => {
    const reply = await ask({ check: "fit" });
    const said = good(reply);
    const pair = said.pairs.find((p: { pieces: string[] }) => p.pieces.includes("lid") && p.pieces.includes("base"));
    expect(pair).toMatchObject({ names: ["Base", "Lid"], text: "They touch." });
    // The button has no shape, so nobody can say how it fits.
    expect(reply.not_checked.join(" ")).toContain("Button");
    expect(JSON.stringify(reply)).not.toMatch(/\bfits\b(?! the other)/);
  });

  test.each([
    ["with saved shapes", arm.artifacts],
    ["before any shape was saved", []],
  ])("tries new code in the place of a part, by the agent's own records, %s", async (_, artifacts) => {
    // Two boxes of 10 mm, side by side with 1 mm between them, and then with one 2 mm thicker.
    const at = (id: string, x: number) => ({
      ...(arm.instances.find((i) => i.id === id) as Project["instances"][number]),
      place: { state: "known" as const, at_mm: [x, 0, 0] as [number, number, number], turn: [0, 0, 0, 1] as never },
    });
    const project = { ...arm, artifacts, instances: [at("arm", 0), at("lid", 11)] };
    const code = (part_id: string, x: number) => ({ part_id, code: box(x, 10, 10) });
    const apart = await ask({ check: "fit", shapes: [code("arm", 10), code("lid", 10)] }, { project });
    expect(good(apart).pairs).toMatchObject([{ fit: "apart", text: "1 mm apart." }]);
    expect(apart.not_checked.join(" ")).toContain("only tried");
    const thick = await ask({ check: "fit", shapes: [code("arm", 14), code("lid", 10)] }, { project });
    expect(good(thick).pairs).toMatchObject([{ fit: "overlap", text: expect.stringContaining("100 mm³") }]);
  });

  test("a part that no piece is made from, and code that is wrong, are named", async () => {
    const lonely = { ...arm, instances: arm.instances.filter((i) => i.part_id !== "lid") };
    const code = box(1, 1, 1);
    const reply = await ask({ check: "fit", shapes: [{ part_id: "lid", code }] }, { project: lonely });
    expect(reply).toHaveProperty("problem", expect.stringContaining("No piece"));
    const bad = await ask({ check: "fit", shapes: [{ part_id: "lid", code: "function main() {}" }] });
    expect(bad).toHaveProperty("problem", expect.stringContaining('The code for the part "lid": '));
  });

  test("a shape that cannot be read is named", async () => {
    const read = () => Promise.reject(new Error("It is gone."));
    expect(await ask({ check: "fit" }, { read })).toHaveProperty(
      "problem",
      expect.stringMatching(/the shape of the part ".+" could not be read. It is gone\./),
    );
  });
});

test("a build123d script is measured and compared like part code, and its mistake is passed on", async () => {
  const script = { code: "part = Box(40, 20, 5)", language: "build123d" };
  expect(good(await ask({ check: "shape", ...script }))).toMatchObject({ makes_a_shape: true, size_mm: [40, 20, 5] });
  expect(asked).toEqual([{ code: script.code }]);
  const id = arm.instances[0]?.part_id;
  expect(good(await ask({ check: "fit", shapes: [{ part_id: id, ...script }] })).summary).toEqual(expect.any(String));
  expect(await ask({ check: "shape", ...script, code: "bad" })).toMatchObject({
    problem: "The script of this part has an error in line 2.",
  });
});

test("many pieces that were not compared are shortened, and still said with their reason", async () => {
  const [first] = arm.instances as [Project["instances"][number]];
  const many = Array.from({ length: 400 }, (_, i) => ({
    ...first,
    id: `more-${i}`,
    name: `A piece with a long name ${i}`,
    place: { state: "unknown" as const, reason: "Nobody placed it." },
  }));
  const { not_checked } = await ask({ check: "fit" }, { project: { ...arm, instances: [...arm.instances, ...many] } });
  const said = not_checked.find((text) => text.includes("letters left out"));
  expect(said).toContain("A piece with a long name 0");
  expect(said).toMatch(/No place in the product yet\.|No 3D shape yet\.|Only a simpler shape/);
  expect(said?.length).toBeLessThan(1500);
});

describe("run", () => {
  test("runs the project's own simulation and says what clashes, as the Run panel does", async () => {
    const reply = await ask({ check: "run" });
    const said = good(reply);
    expect(said).toMatchObject({ simulated: true, can_run: true, run: { id: "press" } });
    expect(said.record).toBeUndefined();
    expect(said.clashes).toEqual([expect.objectContaining({ pieces: ["arm", "lid"] })]);
    expect(said.clashes[0].text).toMatch(/^Arm hits Lid after .* s, when Shoulder is at .* degrees\.$/);
    expect(said.summary).toMatch(/^In the simulation: 1 clash and /);
    expect(said.parts_at_the_end).toContainEqual(expect.objectContaining({ kind: "servo", signal: "present" }));
    expect(reply.not_checked).toEqual(expect.arrayContaining([expect.stringContaining("This is a simulation")]));
    expect(reply.not_checked.join(" ")).toContain("only a line can break");
    // The Uno has no shape in this project.
    expect(reply.not_checked.join(" ")).toContain("Button");
  });

  test("sets up a first run for a design without one, and gives its record", async () => {
    const said = good(await ask({ check: "run" }, { project: { ...arm, simulations: [] } }));
    expect(said.record).toMatchObject({ id: "first-run", boards: [{ instance_id: "board" }] });
    expect(said.what_it_does.join(" ")).toContain("Button");
    expect(said.run.id).toBe("first-run");
  });

  test("lists all that is missing when it cannot run, each with what to do", async () => {
    const artifacts = arm.artifacts.filter((a) => a.kind !== "firmware");
    const reply = await ask({ check: "run" }, { project: { ...arm, artifacts, simulations: [] } });
    expect(good(reply)).toMatchObject({
      can_run: false,
      missing: [{ text: expect.any(String), what_to_do: expect.any(String) }],
    });
    expect(reply.not_checked).toEqual(["How the product behaves, because nothing ran."]);
  });

  test("runs a macropad with an ESP32-S3 and says what it types", async () => {
    const pieces = { esp, k1: button, k2: button };
    const { project } = plan({
      pieces,
      wires: ["esp.io10 k1.a1", "k1.b1 esp.io12", "esp.io10 k2.a1", "k2.b1 esp.io13"],
    });
    const firmware = {
      ...(arm.artifacts.find((a) => a.kind === "firmware") as Artifact),
      about: undefined,
    } as unknown as Artifact;
    const files = [{ path: "firmware/macropad.bin", bytes: 1, sha256: "0".repeat(64) }];
    const latest = { ...firmware.latest, files };
    const design = { ...project, artifacts: [{ ...firmware, latest }], simulations: [] };
    const read = async () => new Uint8Array(gunzipSync(twinFile("tests/firmware/macropad.bin.gz")));
    const reply = await ask({ check: "run" }, { project: design, read, versionOf: async () => latest });
    const said = good(reply);
    expect(said.what_it_does.join(" ")).toContain("k1 and k2");
    expect(said.typed_over_usb.sent.length).toBeGreaterThan(1);
    expect(said.typed_over_usb.warning).toContain("not compared with a real board");
    expect(reply.not_checked.join(" ")).toContain("model of USB");
  });

  test("runs a colour screen and says which colours it shows, without its thousands of dots", async () => {
    const joined = {
      clock: "d13",
      data: "d11",
      select: "d10",
      command: "d9",
      reset: "d8",
      power: "5v",
      ground: "gnd-1",
    };
    const wires = Object.entries(joined).map(([pin, to]) => `uno.${to} screen.${pin}`);
    const { project } = plan({ pieces: { uno, screen: colours }, wires });
    const program = arm.artifacts.find((a) => a.kind === "firmware") as Artifact;
    const design = { ...project, artifacts: [program], simulations: [] };
    const read = async () => twinFile("tests/firmware/colour.hex");
    const reply = await ask({ check: "run" }, { project: design, read, versionOf: async () => program.latest });
    const [screen] = good(reply).parts_at_the_end;
    expect(screen).toEqual({
      piece: "screen",
      kind: "colours",
      on: true,
      width: 240,
      height: 240,
      mostly: [
        { colour: "#0000ff", percent: 99.743 },
        { colour: "#00ff00", percent: 0.174 },
        { colour: "#ff0000", percent: 0.083 },
      ],
    });
  });

  test("shows what a USB device hides in its name", () => {
    const usb = { connected: true, name: "Key\u202Eboard", sent: [], dropped: 0 };
    expect(typedOver(usb)).toMatchObject({ ...usb, name: "Key[U+202E]board" });
  });

  test("a firmware that cannot be read is a problem, and a shape that cannot be read is said", async () => {
    const fails = (ending: string) => async (ref: Parameters<typeof read>[0], path: string) => {
      if (path.endsWith(ending)) throw new Error("It is gone.");
      return read(ref, path);
    };
    expect(await ask({ check: "run" }, { read: fails(".hex") })).toHaveProperty(
      "problem",
      expect.stringContaining("could not be read. It is gone."),
    );
    const reply = await ask({ check: "run" }, { read: fails(".solids.json") });
    expect(good(reply).clashes).toEqual([]);
    expect(reply.not_checked.join(" ")).toContain("What Lid touches, because its shape could not be read.");
  });

  test("runs the version of the firmware that the simulation names, and not the newest", async () => {
    const used = arm.artifacts.find((a) => a.id === "firmware")?.latest;
    if (!used) throw new Error("no firmware");
    const newer = { ...used, version: 2, files: [{ path: "firmware/gone.hex", bytes: 1, sha256: "0".repeat(64) }] };
    const artifacts = arm.artifacts.map((a) => (a.id === "firmware" ? { ...a, latest: newer } : a));
    const project = { ...arm, artifacts };
    const asked: unknown[] = [];
    const versionOf: Context["versionOf"] = async (ref) => {
      asked.push(ref);
      return used;
    };
    expect(good(await ask({ check: "run" }, { project, versionOf }))).toMatchObject({ can_run: true });
    expect(asked).toEqual([{ artifact_id: "firmware", version: 1 }]);
    const fails = async () => Promise.reject(new Error("Version 1 is missing."));
    expect(await ask({ check: "run" }, { project, versionOf: fails })).toHaveProperty(
      "problem",
      'The firmware "firmware", version 1, could not be read. Version 1 is missing.',
    );
  });

  test("ends when it is stopped", async () => {
    const stop = new AbortController();
    const [press] = arm.simulations;
    const long = { ...arm, simulations: [{ ...press, seconds: 3600 }] } as Project;
    const reply = ask({ check: "run" }, { project: long, stop: stop.signal });
    setTimeout(() => stop.abort(), 200);
    expect(await reply).toHaveProperty("problem", "The run was stopped.");
  });
});

describe("the whole product", () => {
  test("names each piece that is drawn with the box around it, and each that is not", async () => {
    const reply = await checks.answer({ check: "look" }, context());
    const answer = (reply as { answer: { pieces: { name: string; box_mm: { min: number[] } }[]; size_mm: number[] } })
      .answer;
    expect(answer.pieces.map((p) => p.name)).toContain(arm.instances[0]?.name);
    expect(answer.size_mm.every((n) => n > 0)).toBe(true);
    expect(reply.not_checked.join(" ")).toContain("fit");
  });

  test("says when there is nothing to see", async () => {
    const reply = await checks.answer({ check: "look" }, context({ project: example }));
    expect(JSON.stringify(reply)).toContain("nothing to see");
  });
});

describe("saving a shape", () => {
  const code = "function main(cad) { return cad.makeCylinder(5, 20, [0, 0, 0]); }";
  const ask = { check: "save_shape", name: "Peg", code, at: [[10, 20, 30]] };

  test("builds the code and gives it to openform to keep", async () => {
    const keep = vi.fn(async () => ({ part_id: "peg", part: "Peg", pieces: ["Peg"] }));
    const reply = await checks.answer(ask, context({ keep }));
    expect(keep).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Peg", at: [[10, 20, 30]], stop: expect.any(AbortSignal) }),
    );
    expect((reply as { answer: { saved: unknown } }).answer.saved).toEqual({
      part_id: "peg",
      part: "Peg",
      pieces: ["Peg"],
    });
    expect(reply.not_checked.join(" ")).not.toContain("Nothing was saved");
  });

  test("keeps nothing when the code makes no shape, or where nothing can be saved", async () => {
    const keep = vi.fn(async () => ({ part_id: "peg", part: "Peg", pieces: ["Peg"] }));
    const broken = await checks.answer({ ...ask, code: "function main() {}" }, context({ keep }));
    expect(keep).not.toHaveBeenCalled();
    expect(broken).toHaveProperty("problem");
    const copy = await checks.answer(ask, context({ why_not: "You work in a copy." }));
    expect(copy).toMatchObject({ problem: "You work in a copy." });
  });

  test.each([
    [{ check: "save_shape", code }, "part_id"],
    [{ ...ask, at: [[1, 2]] }, '"at"'],
    [{ ...ask, cut: { across: "up", at: 5 } }, '"cut"'],
  ])("refuses %j", (question, words) => expect(() => readQuestion(question)).toThrow(words));
});

describe("handing over a design", () => {
  const peg = { id: "peg", name: "Peg", shape: "function main(cad) { return cad.makeCylinder(5, 20, [0, 0, 0]); }" };
  const design = { summary: "A peg.", parts: [{ ...peg, at: [[10, 20, 30]] }] };
  const saving = () => ({
    write: vi.fn(async () => {}),
    keep: vi.fn(async () => ({ part_id: "peg", part: "Peg", pieces: ["Peg"] })),
  });

  test("is added at once, with its shapes", async () => {
    const to = saving();
    const reply = await ask({ check: "design", design }, to);
    expect(good(reply).added).toMatchObject({ parts: 1, pieces: 1 });
    expect(to.write).toHaveBeenCalledOnce();
    expect(to.keep).toHaveBeenCalledOnce();
  });

  test.each([
    [{ ...design, parts: [{ ...peg, shape: "function main() {}" }] }, "could not be made"],
    [{ ...design, joints: [{ piece: { part: "peg" }, on: { part: "nothing" }, how: "fixed" }] }, "no part"],
  ])("says what is wrong and adds nothing of %#", async (broken, words) => {
    const to = saving();
    const reply = await ask({ check: "design", design: broken }, to);
    expect((reply as { problem: string }).problem).toContain(words);
    expect(to.write).not.toHaveBeenCalled();
    expect(to.keep).not.toHaveBeenCalled();
  });

  test("wants a new bought part looked up first, and keeps where it was read", async () => {
    const to = saving();
    const shape = `function main(cad) {
  return [
    { shape: cad.makeBox([0, 0, 0], [20, 12, 2]), name: "Board", colour: "#1f6b3a" },
    { shape: cad.makeBox([4, 3, 2], [10, 9, 4]), name: "Lens", colour: "#222222" },
  ];
}`;
    const sensor = { id: "tof", name: "Range sensor", bought: true, shape, at: [[0, 0, 0]] };
    const refused = await ask({ check: "design", design: { ...design, parts: [sensor] } }, to);
    expect((refused as { problem: string }).problem).toContain("Look these parts up first: Range sensor");
    expect(to.write).not.toHaveBeenCalled();
    const source = "https://example.com/datasheet.pdf";
    const block = { ...sensor, source, shape: peg.shape };
    const plain = await ask({ check: "design", design: { ...design, parts: [block] } }, to);
    expect((plain as { problem: string }).problem).toContain("one plain block: Range sensor");
    expect(to.write).not.toHaveBeenCalled();
    good(await ask({ check: "design", design: { ...design, parts: [{ ...sensor, source }] } }, to));
    expect(JSON.stringify(to.write.mock.calls[0])).toContain(source);
  });
});

describe("joints", () => {
  test("fit says how far each joint gets before something is in the way", async () => {
    const { joints } = good(await ask({ check: "fit" }));
    expect(joints).toMatchObject([{ name: "Shoulder", free: [0, 40], in_the_way: expect.any(Array) }]);
    expect(joints[0].in_the_way[0]).toContain("Arm hits Lid at 42°");
  }, 60_000);

  test("look takes joints to turn", async () => {
    await expect(ask({ check: "look", joints: { Elbow: 10 } })).resolves.toMatchObject({
      problem: expect.stringContaining('no joint "Elbow"'),
    });
  });
});

describe("verify", () => {
  test("lists what keeps the desk arm from being ready, each in words", async () => {
    const reply = await ask({ check: "verify" }, { project: arm });
    if (!("answer" in reply)) throw new Error(reply.problem);
    const answer = good(reply);
    expect(answer.ready).toBe(false);
    expect(answer.failures).toContain("Arm hits Lid at 42°, with the other joints as they are.");
    expect(answer.failures).toContainEqual(expect.stringContaining("Button could not be checked."));
    expect(answer.failures).toContain("Nothing holds Button: no chain of joints ties it to a piece that stays put.");
  });

  test("asks what fastens a fixed joint, until a piece of hardware reaches both", async () => {
    const asked = async (project: Project) => {
      const reply = await ask({ check: "verify" }, { project });
      if (!("answer" in reply)) throw new Error(reply.problem);
      return reply.not_checked.join(" ");
    };
    const note = "What fastens Lid and Base";
    expect(await asked(arm)).toContain(note);
    // The arm's part stands in for a screw: it is moved to where it reaches the base and the lid.
    const lid = arm.instances.find((i) => i.id === "lid")?.place;
    const met = lid?.state === "known" ? { ...lid, at_mm: [0, 10, 0] as [number, number, number] } : lid;
    const screwed: Project = {
      ...arm,
      parts: arm.parts.map((p) =>
        p.id === "arm" ? { ...p, settings: { hardware: { kind: "word", value: "screw-m3x8" } } } : p,
      ),
      instances: arm.instances.map((i) => (i.id === "arm" && met ? { ...i, place: met } : i)),
    };
    expect(await asked(screwed)).not.toContain(note);
  });
});
