import initManifold from "manifold-3d";
import { describe, expect, test } from "vitest";
import { materials } from "../src";
import { HOLLOW_ACCURACY, PRINT_ACCURACY, printMass, printVolume } from "../src/print";
import { asCad, meshOf, today } from "./helpers";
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

  test("triangles as a CAD engine gives them, with no shared corners, weigh the same", () => {
    const { part } = printMass(wasm, asCad(cube), everyday, pla, today);
    expect(part).toEqual(printMass(wasm, cube, everyday, pla, today).part);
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

  const spread = (settings: Partial<typeof everyday>) => {
    const { part } = printMass(wasm, cube, { ...everyday, ...settings }, pla, today);
    if (part.state === "unknown" || !part.range) return Number.NaN;
    return part.range.high / part.number / (1.31 / 1.24);
  };

  test("almost hollow prints get the wider range that the tests showed they need", () => {
    expect(spread({})).toBeCloseTo(1 / (1 - PRINT_ACCURACY), 6);
    for (const hollow of [{ infill: 0 }, { infill: 0.1 }, { top_layers: 0 }, { bottom_layers: 1 }]) {
      expect(spread(hollow)).toBeCloseTo(1 / (1 - HOLLOW_ACCURACY), 6);
    }
  });

  test.each([
    ["layer height", { layer_mm: 0.05 }],
    ["layer height", { layer_mm: 0.4 }],
    ["line width", { line_mm: 0.8 }],
    ["number of walls", { walls: 0 }],
    ["number of walls", { walls: 9 }],
    ["number of top layers", { top_layers: 12 }],
  ])("a %s that nobody compared gives no figure, and says so", (name, settings) => {
    const { part } = printMass(wasm, cube, { ...everyday, ...settings }, pla, today);
    expect(part).toMatchObject({
      state: "unknown",
      reason: expect.stringContaining(`not tested at these settings. The ${name} is`),
    });
  });

  test("a print never takes much more than a solid one", () => {
    const thin = meshOf(wasm.Manifold.cube([80, 60, 1]));
    for (const layer_mm of [0.1, 0.2]) {
      const { part } = printMass(wasm, thin, { ...everyday, layer_mm, infill: 1 }, pla, today);
      expect(part.state === "known" && part.number).toBeLessThan(80 * 60 * 1.07 * 1.24e-6 + 1e-12);
    }
  });

  test("a shape with a lump counted twice is refused", () => {
    const { positions, triangles } = cube;
    const other = Array.from(positions, (x) => x + 5);
    const from = positions.length / 3;
    const twice = {
      positions: [...Array.from(positions), ...other],
      triangles: [...Array.from(triangles), ...Array.from(triangles, (c) => c + from)],
    };
    expect(() => printMass(wasm, twice, everyday, pla, today)).toThrow("overlap");
    expect(() => printVolume(wasm, twice, everyday)).toThrow("overlap");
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
