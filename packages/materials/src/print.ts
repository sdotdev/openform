import type { Material, PrintSettings, Quantity } from "@openform/contracts";
import type { ManifoldToplevel } from "manifold-3d";
import type { Mesh } from "./mesh.ts";
import { printVolume } from "./print-volume.ts";
import { figureOf, positive, unknown } from "./value.ts";

export type { Mesh } from "./mesh.ts";
export { type PrintVolume, printVolume } from "./print-volume.ts";

/** For a print that nobody chose settings for: an ordinary 0.4 mm nozzle. */
/** Where an estimated weight says it comes from. */
export const ESTIMATE = "openform's print estimate";

export const DEFAULT_PRINT: PrintSettings = {
  layer_mm: 0.2,
  line_mm: 0.45,
  walls: 3,
  top_layers: 4,
  bottom_layers: 4,
  infill: 0.2,
  supports: false,
};

/** What a print weighs, as a range that has been tested. */
export interface PrintMass {
  /** The part itself. Give this to the part's record. */
  part: Quantity;
  /** The supports, which use up filament but are not part of the product. */
  supports: Quantity;
  layers: number;
}

/** Every ordinary print in the tests came within this share of what PrusaSlicer reports. */
export const PRINT_ACCURACY = 0.1;
/** Almost hollow prints missed that: the worst was 12.2% off. */
export const HOLLOW_ACCURACY = 0.2;
const TESTED = "PrusaSlicer 2.7.2 with a 0.4 mm nozzle";
/** Supports can take up to this many times the estimate. */
const SUPPORTS_UP_TO = 2;

/** The least and most of each setting that was compared with the slicer. Beyond these, nobody has checked. */
const TRIED = [
  ["layer_mm", "layer height", " mm", 0.07, 0.35],
  ["line_mm", "line width", " mm", 0.4, 0.6],
  ["walls", "number of walls", "", 1, 8],
  ["top_layers", "number of top layers", "", 0, 9],
  ["bottom_layers", "number of bottom layers", "", 0, 9],
] as const;

/** Why openform has no tested estimate for these settings, or nothing if it has one. */
function untested(settings: PrintSettings): string | undefined {
  const beyond = TRIED.filter(([key, , , low, high]) => settings[key] < low || settings[key] > high).map(
    ([key, name, unit, low, high]) =>
      `The ${name} is ${settings[key]}${unit}, and only ${low} to ${high}${unit} was tested.`,
  );
  if (!beyond.length) return undefined;
  return `The estimate is not tested at these settings. ${beyond.join(" ")} Slice the part, or weigh the print.`;
}

/**
 * How far the estimate may be from the slicer. Below 15% filling, or with
 * hardly any top or bottom, much rests on how the slicer bridges the gap.
 */
function accuracy({ infill, top_layers, bottom_layers }: PrintSettings): number {
  return infill < 0.15 || Math.min(top_layers, bottom_layers) < 2 ? HOLLOW_ACCURACY : PRINT_ACCURACY;
}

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
  const why = untested(settings);
  if (why) return { part: unknown(why), supports: unknown(why), layers };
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
      source: ESTIMATE,
      date,
      conditions,
    },
  });
  const off = accuracy(settings);
  return {
    part: mass(
      part,
      1 / (1 + off),
      1 / (1 - off),
      `Within ${off * 100}% of ${TESTED} for every shape tested at settings like these. The range also covers the density of ${material.name}. Supports are not included. Printers differ, so weigh it once it is printed.`,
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
