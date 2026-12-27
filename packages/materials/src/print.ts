import type { Material, PrintSettings, Quantity } from "@openform/contracts";
import type { ManifoldToplevel } from "manifold-3d";
import type { Mesh } from "./mesh";
import { printVolume } from "./print-volume";
import { figureOf, positive, unknown } from "./value";

export type { Mesh } from "./mesh";
export { type PrintVolume, printVolume } from "./print-volume";

/** What a print weighs, as a range that has been tested. */
export interface PrintMass {
  /** The part itself. Give this to the part's record. */
  part: Quantity;
  /** The supports, which use up filament but are not part of the product. */
  supports: Quantity;
  layers: number;
}

/** Every shape in the tests came within this share of what PrusaSlicer reports. */
export const PRINT_ACCURACY = 0.1;
const TESTED = "PrusaSlicer 2.7.2 with a 0.4 mm nozzle";
/** Supports can take up to this many times the estimate. */
const SUPPORTS_UP_TO = 2;

/**
 * Estimates what a filament print weighs before anyone slices it. A figure from
 * the slicer, or better the scales, takes its place by itself once on record.
 */
export function printMass(
  wasm: ManifoldToplevel,
  mesh: Mesh,
  settings: PrintSettings,
  material: Material,
  date: string,
): PrintMass {
  const { part, supports, layers } = printVolume(wasm, mesh, settings);
  const density = positive(figureOf(material, "density"), "kg/mm3");
  if (density.state === "unknown") {
    const none = unknown(`The density of ${material.name} is not known. ${density.reason}`);
    return { part: none, supports: none, layers };
  }
  const d = density.range ?? { low: density.number, high: density.number };
  const mass = (volume: number, low: number, high: number, conditions: string): Quantity => ({
    state: "known",
    number: volume * density.number,
    unit: "kg",
    range: { low: volume * low * d.low, high: volume * high * d.high },
    evidence: {
      supplied_by: "openform",
      obtained: "estimate",
      source: "openform's print estimate",
      date,
      conditions,
    },
  });
  return {
    part: mass(
      part,
      1 / (1 + PRINT_ACCURACY),
      1 / (1 - PRINT_ACCURACY),
      `Within 10% of ${TESTED} for every shape tested. The range also covers the density of ${material.name}. Supports are not included. Printers differ, so weigh it once it is printed.`,
    ),
    supports: supports
      ? mass(
          supports,
          0,
          SUPPORTS_UP_TO,
          `A rough guide. ${TESTED} used from none to ${SUPPORTS_UP_TO} times this for the shapes tested.`,
        )
      : unknown(settings.supports ? "Nothing on this shape needs supports." : "Supports are turned off."),
    layers,
  };
}
