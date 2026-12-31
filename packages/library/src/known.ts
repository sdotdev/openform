// What an entry of the library is, and the short words that its figures are written with.
import type { Evidence, Location, Part, Pin, PinAbility, PinRole, Quantity, Setting, Unit } from "@openform/contracts";

/** A figure that is chosen when the part is added, because the part is sold in many values. */
export interface Choice {
  /** The setting that it becomes. */
  setting: string;
  label: string;
  unit: Unit;
  usual: number;
  least: number;
  most: number;
}

export type Kind = "board" | "input" | "output" | "screen" | "motor" | "basic" | "hardware";

/** A part as its maker sells it. */
export type Figures = Pick<Part, "mass" | "pins" | "joined_pins" | "shared_limits" | "settings"> &
  Pick<Part, "twin_model"> &
  Pick<Part, "actuator">;

export interface Known {
  /** Never changes, because designs name it. */
  id: string;
  name: string;
  kind: Kind;
  /** What it is, for somebody who has never seen one. */
  about: string;
  /** Other words that people look for it by. */
  words: string[];
  /** The exact product that the figures belong to. */
  product: string;
  /** What to know before using it, such as pins that are left out. */
  notes: string[];
  figures: Figures;
  choices: Choice[];
  /** The line that a motor turns something about, in the space of its shape. `axis` points out of the case. */
  shaft?: { at_mm: [number, number, number]; axis: [number, number, number] };
  /** The box around its shape, in the space of the shape. A test holds it to the real one. */
  box_mm: { min: [number, number, number]; max: [number, number, number] };
  /** The code of its simple shape, lying as it is mounted, with z up. */
  shape: string;
  /** Where the sizes of the shape are from, and which of them no document gives. */
  sizes: { from: Source[]; estimates: string };
}

/** The day on which the documents were read. */
const READ = "2026-12-28";

export interface Source {
  /** The document and its address. */
  source: string;
  supplied_by: Evidence["supplied_by"];
  obtained: Evidence["obtained"];
  licence?: string;
}

export const maker = (title: string, address: string): Source => ({
  source: `${title}, ${address}`,
  supplied_by: "manufacturer",
  obtained: "datasheet",
});

/** Said by openform, with the reason, where no document gives it and a run needs one. */
export const estimate = (why: string): Source => ({ source: why, supplied_by: "openform", obtained: "estimate" });

export const evidence = (from: Source, as_printed?: string, conditions?: string): Evidence => ({
  ...from,
  ...(as_printed !== undefined && { as_printed }),
  ...(conditions !== undefined && { conditions }),
  date: READ,
});

export function is(
  number: number,
  unit: Unit,
  from: Source,
  as_printed?: string,
  more: { range?: [low: number, high: number]; conditions?: string } = {},
): Quantity {
  const { range, conditions } = more;
  return {
    state: "known",
    number,
    unit,
    ...(range && { range: { low: range[0], high: range[1] } }),
    evidence: evidence(from, as_printed, conditions),
  };
}

export const unknown = (reason: string) => ({ state: "unknown", reason }) as const;
export const NOT_GIVEN = unknown("The maker's document does not give it.");

const GROUND: Quantity = is(0, "V", {
  source: "Every voltage is measured from ground.",
  supplied_by: "openform",
  obtained: "reference",
});
const NO_LIMIT = unknown("What a ground pin can take is not given.");

/** In the space of the shape's code, where z points up. */
export const at = (place: readonly [number, number, number], from: Source, as_printed?: string): Location => ({
  state: "known",
  at_mm: place.map((n) => Number(n.toFixed(3))) as [number, number, number],
  evidence: evidence(from, as_printed),
});

export const pin = (
  id: string,
  label: string,
  role: PinRole,
  volts: Quantity,
  max_amps: Quantity,
  place: Location,
  can: PinAbility[] = [],
): Pin => ({ id, label, role, can, volts, max_amps, place });

export const ground = (id: string, label: string, place: Location) => pin(id, label, "ground", GROUND, NO_LIMIT, place);

export const measured = (value: Quantity): Setting => ({ kind: "measured", value });
export const whole = (value: number): Setting => ({ kind: "whole", value });

export const weighs = (mass: Quantity): Figures["mass"] => ({
  from: "supplied",
  mass,
  centre_of_gravity: NOT_GIVEN,
  inertia: NOT_GIVEN,
});
