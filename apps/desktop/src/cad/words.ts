// How sizes and shapes are written.
import type { Size } from "@openform/cad";
import type { Quantity } from "@openform/contracts";
import type { Point, ShapeFile } from "./files";

const number = (n: number, digits = 3) =>
  Number(n.toPrecision(digits)).toLocaleString("en", { maximumFractionDigits: 6 });

/** A length to a tenth of a millimetre, and finer for something small. */
const length = (mm: number) => (mm >= 10 ? mm.toLocaleString("en", { maximumFractionDigits: 1 }) : number(mm, 2));

export const sizeText = (size: Point) => `${size.map(length).join(" × ")} mm`;

export const sizeOf = ({ min, max }: ShapeFile["box_mm"]): Point => [max[0] - min[0], max[1] - min[1], max[2] - min[2]];

export function volumeText(volume: Quantity): string {
  if (volume.state === "unknown") return `Volume not known. ${volume.reason}`;
  const { number: mm3 } = volume;
  return mm3 >= 1000 ? `${number(mm3 / 1000)} cm³` : `${number(mm3)} mm³`;
}

/** As the twin has it (`CLOSE` in packages/twin/src/contact.ts): further off than this, a touch proves nothing. */
const CLOSE_MM = 0.2;

/** Why contact with this part is not to be trusted, or nothing when it is. */
export function contactDoubt(contact: ShapeFile["contact"]): string | undefined {
  if ("why_none" in contact) return `openform cannot tell what this part touches. ${contact.why_none}`;
  const { past_mm, mesh_mm } = contact;
  if (past_mm > CLOSE_MM) {
    return `The part is too detailed to follow closely, so a touch can seem to start up to ${number(past_mm)} mm too early.`;
  }
  if (mesh_mm > CLOSE_MM) return `A touch can be missed until the parts are ${number(mesh_mm)} mm into each other.`;
  return undefined;
}

const unitText = { mm: " mm", deg: "°", count: "" };

export const limitsText = ({ min, max, unit }: Size) => `${min} to ${max}${unitText[unit]}`;

/** Why a size cannot be what was typed, or nothing when it can. */
export function sizeProblem(size: Size, typed: string): string | undefined {
  const value = Number(typed);
  if (!typed.trim() || !Number.isFinite(value) || value < size.min || value > size.max) {
    return `Give a number from ${limitsText(size)}.`;
  }
  return size.unit === "count" && !Number.isInteger(value) ? "Give a whole number." : undefined;
}
