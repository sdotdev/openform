import type { Instance, Part, PinAt, Project, Quantity, Setting } from "@openform/contracts";

export const known = (value: Quantity | undefined): number | undefined =>
  value?.state === "known" ? value.number : undefined;

export const range = (value: Quantity | undefined) => (value?.state === "known" ? value.range : undefined);

/** A setting as a number: a measured value or a whole number. Undefined when it is missing or unknown. */
export function settingNumber(part: Part, name: string): number | undefined {
  const setting: Setting | undefined = part.settings[name];
  if (setting?.kind === "measured") return known(setting.value);
  return setting?.kind === "whole" ? setting.value : undefined;
}

/** Where a screen lights up, in mm in its shape's own directions. The picture shows along +z, upright along +y. */
export interface Lit {
  width: number;
  height: number;
  x: number;
  y: number;
}

/** From the part's `lit_width`, `lit_height`, `lit_x` and `lit_y` settings, so a screen that openform has never seen shows too. */
export function litArea(part: Part): Lit | undefined {
  const [width, height] = [settingNumber(part, "lit_width"), settingNumber(part, "lit_height")];
  if (!width || !height || width < 0 || height < 0) return undefined;
  return { width, height, x: settingNumber(part, "lit_x") ?? 0, y: settingNumber(part, "lit_y") ?? 0 };
}

export interface Thrown {
  /** Where the shape lands from the light, in mm along the product's x and y. */
  x: number;
  y: number;
  /** How far the light is above the ground, in mm. */
  height: number;
  /** How wide the shape is on the ground, in mm. */
  width: number;
  /** Which way the chevrons point. */
  points: (typeof THROWN_WAYS)[number];
}

/** What a light draws on the ground through its lens: two chevrons that point away from it along x. */
/** In the order of quarter turns from x, anticlockwise from above. */
export const THROWN_WAYS = ["x", "y", "-x", "-y"] as const;

export function thrown(part: Part): Thrown | undefined {
  const shape = part.settings.throws;
  if (shape?.kind !== "word" || shape.value !== "double chevron") return undefined;
  const [height, width] = [settingNumber(part, "throws_height"), settingNumber(part, "throws_width")];
  if (!height || !width || height < 0 || width < 0) return undefined;
  const x = settingNumber(part, "throws_x") ?? 0;
  const way = part.settings.throws_points;
  // Away from the light along x, unless the part says which way.
  const points = THROWN_WAYS.find((w) => way?.kind === "word" && w === way.value) ?? (x < 0 ? "-x" : "x");
  return { x, y: settingNumber(part, "throws_y") ?? 0, height, width, points };
}

const round = (n: number) => String(Number(n.toPrecision(3)));
export const inVolts = (n: number) => `${round(n)} V`;
export const inAmps = (n: number) => (Math.abs(n) < 1 ? `${round(n * 1000)} mA` : `${round(n)} A`);

/** Makers of small servos give kg·cm, so it says that too. */
export const inStrength = (n: number, turns: boolean) =>
  turns ? `${round(n)} N·mm (${round(n / 98.0665)} kg·cm)` : `${round(n)} N`;

export type PinKey = string;
export const pinKey = (at: PinAt): PinKey => `${at.instance_id}/${at.pin_id}`;

/** One placed piece with its part. */
export interface Piece {
  instance: Instance;
  part: Part;
}

export function pieces(project: Project): Map<string, Piece> {
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const found = new Map<string, Piece>();
  for (const instance of project.instances) {
    const part = parts.get(instance.part_id);
    if (!part) throw new Error(`${instance.name} is a "${instance.part_id}", and the project has no such part.`);
    found.set(instance.id, { instance, part });
  }
  return found;
}
