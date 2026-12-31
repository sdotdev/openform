import { CadClient } from "@openform/cad";
import { afterAll, expect, test } from "vitest";
import { thread } from "../../../../packages/cad/tests/thread";
import { addStep, type Step, stepsOf } from "./steps";

const PLATE = `function main(cad) {\n  return cad.makeBaseBox(40, 20, 10);\n}\n`;
const ROUND: Step = { do: "round", by: 2, edges: "upright", bottom: 0, top: 10 };
const CUT: Step = { do: "solid", mode: "cut", solid: { form: "cylinder", size: [4, 4, 12], at: [0, 0, -1] } };

test("steps are added to the code and the last one is taken out again", () => {
  const one = addStep(PLATE, ROUND, "part code");
  const two = addStep(one, CUT, "part code");
  expect(stepsOf(two).words).toEqual(["Round the upright edges by 2 mm", "Cut out a cylinder"]);
  expect(stepsOf(two).undone).toBe(one);
  expect(stepsOf(one).undone).toBe(PLATE);
  expect(stepsOf(PLATE).undone).toBeUndefined();
});

test("the steps of a combined part are not taken for this one's", () => {
  const other = addStep(PLATE, ROUND, "part code");
  const step: Step = {
    do: "combine",
    mode: "cut",
    name: "Lid",
    code: other,
    sizes: {},
    spin: { axis: [0, 0, 1], degrees: 0 },
    angles: [0, 0, 0],
    at: [1, 2, 3],
  };
  const both = addStep(PLATE, step, "part code");
  expect(stepsOf(both).words).toEqual(["Cut out Lid"]);
  expect(stepsOf(both).undone).toBe(PLATE);
});

const client = new CadClient(() => thread());
afterAll(() => client.close());

const volume = async (code: string) => {
  const built = await client.run({ job: "build", code, sizes: {}, date: "2026-12-30" });
  return built.opened.bodies.reduce((sum, body) => sum + (body.volume_mm3 ?? 0), 0);
};

test("every step of part code is built by the CAD engine", { timeout: 120_000 }, async () => {
  const plate = 40 * 20 * 10;
  const after = (step: Step) => volume(addStep(PLATE, step, "part code"));
  const hole: Step = { do: "solid", mode: "cut", solid: { form: "box", size: [10, 10, 20], at: [0, 0, -5] } };
  expect(await after(hole)).toBeCloseTo(plate - 1000, 0);
  expect(await after({ ...hole, mode: "keep" })).toBeCloseTo(1000, 0);
  expect(await after(ROUND)).toBeLessThan(plate);
  expect(await after({ do: "bevel", by: 1, edges: "top", bottom: 0, top: 10 })).toBeLessThan(plate);
  expect(await after({ do: "round", by: 1, edges: "all", bottom: 0, top: 10 })).toBeLessThan(plate);
  const hollow = await after({ do: "hollow", wall: 2, top: 10 });
  expect(hollow).toBeCloseTo(plate - 36 * 16 * 8, 0);
  expect(await after({ do: "scale", by: 2 })).toBeCloseTo(plate * 8, 0);
  expect(await after({ do: "mirror", plane: "XY", keep: true })).toBeCloseTo(plate * 2, 0);
  expect(await after({ do: "mirror", plane: "YZ", keep: false })).toBeCloseTo(plate, 0);
  expect(await after({ do: "repeat", count: 3, apart: [50, 0, 0] })).toBeCloseTo(plate * 3, 0);
  const lid: Step = {
    do: "combine",
    mode: "cut",
    name: "Lid",
    code: addStep(PLATE, ROUND, "part code"),
    sizes: {},
    spin: { axis: [0, 0, 1], degrees: 90 },
    angles: [0, 0, 90],
    at: [0, 0, 5],
  };
  expect(await after(lid)).toBeLessThan(plate);
  // A part of two bodies is taken whole.
  const two = `function main(cad) {\n  return [cad.makeBaseBox(5, 5, 5).translate([-10, 0, 0]), cad.makeBaseBox(5, 5, 5).translate([10, 0, 0])];\n}\n`;
  const both = await after({ ...lid, code: two, spin: { axis: [0, 0, 1], degrees: 0 }, at: [0, 0, 0] } as Step);
  expect(both).toBeCloseTo(plate - 250, 0);
  // One step after another.
  expect(await volume(addStep(addStep(PLATE, hole, "part code"), lid, "part code"))).toBeLessThan(plate - 1000);
});
