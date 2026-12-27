import initManifold from "manifold-3d";
import { expect, test } from "vitest";
import { printMass } from "../src/print";
import { known, meshOf, today } from "./helpers";
import {
  edgeSettings,
  gridSettings,
  gridShapes,
  hangingShapes,
  heldShapes,
  plainSettings,
  plainShapes,
  printShapes,
  settings,
  thinShapes,
} from "./print-shapes.mjs";
import recorded from "./prusaslicer.json";

const wasm = await initManifold();
wasm.setup();
const sets = {
  judged: printShapes,
  thin: thinShapes,
  hanging: hangingShapes,
  held: heldShapes,
  grid: gridShapes,
  edge: gridShapes,
  plain: plainShapes,
};
const every = { ...settings, ...gridSettings, ...edgeSettings, ...plainSettings };
/** PrusaSlicer was run at 1 g/cm³ exactly. */
const plain = {
  id: "plain",
  name: "Plain",
  family: "filament" as const,
  properties: { density: [{ value: known(1e-6, "kg/mm3") }] },
};

/**
 * Compares the estimate with the figures recorded for one set of shapes: every
 * one, or one in `step`. `close` asks for more than the range promises.
 */
export function compared(set: keyof typeof sets, step = 1, count = Object.keys(settings).length, close?: number) {
  const shapes: Record<string, Parameters<typeof meshOf>[0]> = sets[set](wasm);
  const rows = recorded.rows.filter((r) => r.set === set);
  test("every shape was sliced at every setting", () => {
    expect(rows.length).toBe(Object.keys(shapes).length * count);
  });
  test.each(rows.filter((_, at) => at % step === 0))("$shape, $settings", { timeout: 120_000 }, (row) => {
    const supports = "support_grams" in row;
    const chosen = { ...every[row.settings as keyof typeof every], supports };
    const shape = shapes[row.shape] ?? expect.fail("no such shape");
    const estimate = printMass(wasm, meshOf(shape), chosen, plain, today);
    if (estimate.part.state === "unknown") throw new Error(estimate.part.reason);
    within(estimate.part, row.grams);
    if (close) expect(Math.abs((estimate.part.number * 1000) / row.grams - 1)).toBeLessThan(close);
    if (row.support_grams !== undefined) within(estimate.supports, row.support_grams);
  });
}

function within(estimate: ReturnType<typeof known>, grams: number) {
  if (estimate.state === "unknown" || !estimate.range) throw new Error("There is no range.");
  expect(grams).toBeGreaterThanOrEqual(estimate.range.low * 1000);
  expect(grams).toBeLessThanOrEqual(estimate.range.high * 1000);
}
