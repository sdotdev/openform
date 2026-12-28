import { readdirSync, readFileSync } from "node:fs";
import type { Artifact, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { ScriptProblem } from "@openform/script";
import { checkWires } from "@openform/twin";
import { afterAll, describe, expect, test, vi } from "vitest";
import { thread } from "../../../../packages/cad/tests/thread";
import { STARTER } from "../cad/starter";
import { Checks, type Context, type Reply } from "./answer";
import { readQuestion } from "./question";

const folder = new URL("../../../../tests/fixtures/projects/v2-shapes/", import.meta.url);
const text = (path: string) => readFileSync(new URL(path, folder), "utf8");
const artifacts = readdirSync(new URL("artifacts/", folder))
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(text(`artifacts/${name}`)) as Artifact);
/** The desk arm with its shapes, as an agent's folder has it. */
const arm: Project = { ...example, artifacts: [...example.artifacts, ...artifacts] };

// The CAD engine loads in the first test that needs it.
vi.setConfig({ testTimeout: 60_000 });
/** Stands in for Python, which needs a page. What it leaves was written by build123d. */
const brep = readFileSync(new URL("../../../../packages/cad/tests/files/plate.brep", import.meta.url), "utf8");
const asked: unknown[] = [];
const checks = new Checks(
  () => thread(),
  {
    run: async (script) => {
      asked.push(script);
      if (script.code === "bad") throw new ScriptProblem("refused", "The script of this part has an error in line 2.");
      return { sizes: [], shapes: [{ brep, name: "Plate" }] };
    },
    end: () => {},
  },
  {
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
    end: () => {},
  },
);
afterAll(() => checks.close());
const context = (more: Partial<Context> = {}): Context => ({
  project: arm,
  read: async (_, path) => new Uint8Array(readFileSync(new URL(path, folder))),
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
    [{ check: "delete" }, "There are: wiring, shape, fit."],
    [{ check: "wiring", code: "" }, "Give the code"],
    [{ check: "wiring", code: "x", language: "tscircuit" }, 'has to be "SKiDL"'],
    [{ check: "wiring", code: "bad" }, "The script of this circuit has an error in line 2."],
    [{ check: "shape" }, "Give the code"],
    [{ check: "shape", code: 5 }, "Give the code"],
    [{ check: "shape", code: "x", sizes: { a: "1" } }, "a number for each size"],
    [{ check: "shape", code: "x", sizes: [1] }, "a number for each size"],
    [{ check: "shape", code: "x", language: "openscad" }, "one of: part code, build123d"],
    [{ check: "shape", code: "x".repeat(200_001) }, "200000 letters at most"],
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
    // The Uno has no shape, so nobody can say how it fits.
    expect(reply.not_checked.join(" ")).toContain("Uno");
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
