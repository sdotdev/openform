import initManifold from "manifold-3d";
import { describe, expect, test } from "vitest";
import { materials } from "../src";
import { PRINT_ACCURACY, printMass } from "../src/print";
import { meshOf, today } from "./helpers";
import { compared } from "./slicer-rows";

const wasm = await initManifold();
wasm.setup();
const pla = materials.find((m) => m.id === "pla") ?? expect.fail("no PLA");
const cube = meshOf(wasm.Manifold.cube([20, 20, 20]));
const everyday = {
  layer_mm: 0.2,
  line_mm: 0.45,
  walls: 2,
  top_layers: 5,
  bottom_layers: 4,
  infill: 0.15,
  supports: false,
};

describe("against PrusaSlicer 2.7.2, on shapes chosen before the estimator was written", () => {
  compared("judged");
});

describe("what a print weighs", () => {
  test("the range covers the estimate's own error and the filament's density", () => {
    const { part, supports } = printMass(wasm, cube, everyday, pla, today);
    if (part.state === "unknown") throw new Error(part.reason);
    // Solid PLA would be 9.92 g.
    expect(part.number).toBeGreaterThan(0.002);
    expect(part.number).toBeLessThan(0.0045);
    const density = 1.24e-6;
    expect(part.range?.low).toBeCloseTo(((part.number / density) * 1.2e-6) / (1 + PRINT_ACCURACY), 9);
    expect(part.range?.high).toBeCloseTo(((part.number / density) * 1.31e-6) / (1 - PRINT_ACCURACY), 9);
    expect(part.evidence).toMatchObject({ supplied_by: "openform", obtained: "estimate" });
    expect(part.evidence.conditions).toContain("Within 10% of PrusaSlicer 2.7.2");
    expect(supports).toMatchObject({ state: "unknown", reason: "Supports are turned off." });
  });

  test("a full print is nearly solid, and an empty one is only its shell", () => {
    const grams = (infill: number) => {
      const { part } = printMass(wasm, cube, { ...everyday, infill }, pla, today);
      return part.state === "known" ? part.number * 1000 : Number.NaN;
    };
    expect(grams(1) / 9.92).toBeGreaterThan(0.95);
    expect(grams(1) / 9.92).toBeLessThan(1.05);
    expect(grams(0)).toBeLessThan(grams(0.5));
  });

  test("a filament with no density gives no weight", () => {
    const bare = { ...pla, properties: {} };
    expect(printMass(wasm, cube, everyday, bare, today).part).toMatchObject({ state: "unknown" });
  });

  test("impossible settings and open shapes are refused", () => {
    expect(() => printMass(wasm, cube, { ...everyday, infill: 1.5 }, pla, today)).toThrow("settings are not possible");
    expect(() => printMass(wasm, cube, { ...everyday, layer_mm: 0 }, pla, today)).toThrow("settings are not possible");
    expect(() => printMass(wasm, cube, { ...everyday, layer_mm: 0.6 }, pla, today)).toThrow("thinner than the layer");
    const open = { ...cube, triangles: Array.from(cube.triangles).slice(3) };
    expect(() => printMass(wasm, open, everyday, pla, today)).toThrow("not closed");
  });
});
