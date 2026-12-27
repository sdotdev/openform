// Two runs around a stall load, which tests/app also runs inside the real app's
// web view on each system. This file writes them down and runs them in Node.
//
//   OPENFORM_WRITE_RUNS=1 pnpm --filter @openform/twin exec vitest run real-view
//   pnpm exec biome format --write packages/twin/tests/files
import { readFileSync, writeFileSync } from "node:fs";
import { weighParts } from "@openform/materials";
import { geometryOf } from "@openform/materials/solid";
import { expect, it } from "vitest";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import * as b from "./build.ts";

const file = new URL("./files/stall.json", import.meta.url);

/** An arm of 120 × 12 × 16 mm as a CAD engine gives it, with its end at the joint. */
const SIZE = [120, 12, 16] as const;
/** Made up, in kg/mm³. */
const DENSITY = 1.25e-6;
/** By hand: its weight pulls at half its length, in N·mm. */
const PULLS = SIZE[0] * SIZE[1] * SIZE[2] * DENSITY * 9.80665 * (SIZE[0] / 2);

function setup(strength: number): Setup {
  const [x, y, z] = SIZE;
  const positions = [-y / 2, y / 2].flatMap((v) => [-z / 2, z / 2].flatMap((w) => [0, v, w, x, v, w]));
  const triangles = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ].flatMap(([p, q, r, s]) => [p, q, r, p, r, s] as number[]);
  const arm = {
    ...b.plain("arm"),
    mass: {
      from: "calculated" as const,
      material_id: "test",
      process: { process: "solid" as const },
      geometry: geometryOf({ positions, triangles }, 0, "2026-12-27"),
      masses: [],
    },
  };
  const servo = { ...b.servo, actuator: b.servoActuator({ stall_strength: b.is(strength, "N*mm") }) };
  const shoulder = b.turns("shoulder", "base", "arm", [0, 60, 0], {
    driven_by: { motor: "servo", ratio: 1, offset: 0, efficiency: b.is(1, "1") },
  });
  if (shoulder.moves.motion !== "turns") throw new Error("It must turn.");
  shoulder.moves.friction = b.is(0, "N*mm");
  shoulder.moves.to_start = b.is(0, "N*mm");
  const made = b.plan({
    pieces: { uno: b.uno, button: b.button, servo, base: b.plain("base"), arm },
    wires: [
      "uno.d9 servo.signal",
      "uno.5v servo.power",
      "uno.gnd-1 servo.ground",
      "uno.d2 button.a1",
      "button.b1 uno.gnd-1",
    ],
    joints: [shoulder],
    at: { base: [0, 0, 0], arm: [0, 60, 0] },
    hex: b.armHex,
    run: {
      up: [0, 1, 0],
      seconds: 6,
      inputs: [{ at_seconds: 0.5, input: { input: "press", instance_id: "button" } }],
    },
  });
  made.project.materials = [
    { id: "test", name: "Made up", family: "metal", properties: { density: [{ value: b.is(DENSITY, "kg/mm3") }] } },
  ];
  return { ...made, weights: weighParts(made.project) };
}

/** The servo is 1% stronger than the arm needs, and 1% weaker. */
const runs = () => ({ lifts: setup(PULLS * 1.01), stalls: setup(PULLS * 0.99) });

it("the runs for the real app are what the packages give now", () => {
  const now = JSON.parse(JSON.stringify(runs()));
  if (process.env.OPENFORM_WRITE_RUNS) writeFileSync(file, `${JSON.stringify(now)}\n`);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(now);
});

it("an arm weighed from its CAD shape is lifted 1% below the calculated stall load, and not 1% above", async () => {
  await loadContact();
  const end = (setup: Setup) => {
    const twin = new Twin(setup);
    twin.runTo(6);
    const { joints, problems } = twin.frame();
    return { at: joints.shoulder?.position ?? Number.NaN, problems };
  };
  const { lifts, stalls } = runs();
  expect(end(lifts)).toEqual({ at: expect.closeTo(135, 0), problems: [] });
  const stuck = end(stalls);
  expect(stuck.at).toBeCloseTo(0, 6);
  expect(stuck.problems).toMatchObject([{ kind: "stalled", now: true }]);
  // By hand: 0.0288 kg pull 16.9 N·mm at 60 mm.
  expect(stuck.problems[0]?.text).toContain("It needs 16.9 N·mm");
  expect(stuck.problems[0]?.text).toContain("the weight of arm, 0.0288 kg");
});
