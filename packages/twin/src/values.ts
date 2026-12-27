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
