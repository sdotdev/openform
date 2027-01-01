// Rubber bands, strings and springs. A line runs from piece to piece, over any in between, and pulls its
// ends together. What it takes from a motor is the change of its stored energy with each joint (virtual
// work), so pulleys and blocks gain what they would. The approach is that of MuJoCo's spatial tendons.
import type { Instance, InstanceId, Part, Project, Strung } from "@openform/contracts";
import type { Weights } from "./load.ts";
import type { Mechanism } from "./motion.ts";
import { add, length, minus, type Pose, scale, turnBy, type Vector } from "./space.ts";
import { known, settingNumber } from "./values.ts";

export type LineKind = "rubber-band" | "string" | "spring";

/** Taken when the part does not say: N for each mm, N before it breaks, and grams. */
const TYPICAL: Record<LineKind, { stiffness: number; breaks: number; grams: number }> = {
  "rubber-band": { stiffness: 0.1, breaks: 30, grams: 1 },
  string: { stiffness: 20, breaks: 80, grams: 0.5 },
  spring: { stiffness: 0.5, breaks: 100, grams: 2 },
};
const NAMED: Record<LineKind, string> = { "rubber-band": "rubber band", string: "string", spring: "spring" };

export const lineKind = (part: Part): LineKind | undefined =>
  part.twin_model === "rubber-band" || part.twin_model === "string" || part.twin_model === "spring"
    ? part.twin_model
    : undefined;

export interface Line {
  id: InstanceId;
  name: string;
  kind: LineKind;
  ties: Strung["path"];
  winds?: Strung["winds"];
  letsGo?: Strung["lets_go"];
  /** N for each mm of stretch. */
  stiffness: number;
  /** In N. */
  breaks: number;
  kg: number;
  /** Its length with no pull on it, before anything is wound, in mm. */
  free: number;
}

/** Where a piece is now. */
export type Where = (piece: InstanceId) => Pose | undefined;

export function points(line: Pick<Line, "ties">, where: Where): Vector[] | undefined {
  const found: Vector[] = [];
  for (const { instance_id, at_mm } of line.ties) {
    const pose = where(instance_id);
    if (!pose) return undefined;
    found.push(add(pose.at, turnBy(pose.turn, at_mm)));
  }
  return found;
}

export const lengthAlong = (way: readonly Vector[]) =>
  way.slice(1).reduce((sum, p, i) => sum + length(minus(p, way[i] as Vector)), 0);

/** How far it is longer than it wants to be, in mm. Only a spring pushes back when it is shorter. */
export function stretch(line: Line, way: readonly Vector[], mechanism: Mechanism): number {
  const wound = line.winds ? (mechanism.position(line.winds.joint_id) * Math.PI * line.winds.radius_mm) / 180 : 0;
  const over = lengthAlong(way) - Math.max(0, line.free - wound);
  return line.kind === "spring" ? over : Math.max(0, over);
}

export const tension = (line: Line, way: readonly Vector[], mechanism: Mechanism) =>
  line.stiffness * stretch(line, way, mechanism);

/** The stored energy in N·mm. */
export function energy(line: Line, mechanism: Mechanism, where: Where): number {
  const way = points(line, where);
  return way ? 0.5 * line.stiffness * stretch(line, way, mechanism) ** 2 : 0;
}

export function linesOf(project: Project, mechanism: Mechanism, weights: Weights, limits: Set<string>): Line[] {
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const where: Where = (id) => mechanism.pose(id);
  return project.instances.flatMap((piece: Instance) => {
    const part = parts.get(piece.part_id);
    const kind = part && lineKind(part);
    if (!part || !kind) return [];
    const strung = piece.strung;
    if (!strung) {
      limits.add(`${piece.name} is not strung between any pieces, so it does nothing.`);
      return [];
    }
    const way = points({ ties: strung.path }, where);
    if (!way) {
      limits.add(`A piece that ${piece.name} is tied to has no place, so ${piece.name} does nothing.`);
      return [];
    }
    const typical = TYPICAL[kind];
    const stiffness = settingNumber(part, "stiffness");
    const free = settingNumber(part, "free_length");
    if (stiffness === undefined) {
      limits.add(
        `How stiff ${piece.name} is has not been given, so a typical ${NAMED[kind]} of ${typical.stiffness} N/mm is taken.`,
      );
    }
    if (free === undefined) {
      limits.add(`${piece.name} has no free length given, so it starts with no pull on it.`);
    }
    const mass = known(weights[part.id]?.mass ?? (part.mass.from === "supplied" ? part.mass.mass : undefined));
    return [
      {
        id: piece.id,
        name: piece.name,
        kind,
        ties: strung.path,
        winds: strung.winds,
        letsGo: strung.lets_go,
        stiffness: stiffness ?? typical.stiffness,
        breaks: settingNumber(part, "breaks_at") ?? typical.breaks,
        kg: mass ?? typical.grams / 1000,
        free: free ?? lengthAlong(way),
      },
    ];
  });
}

/** The unit direction from `a` to `b`, or nothing when they are at one place. */
export function towards(a: Vector, b: Vector): Vector {
  const d = minus(b, a);
  const l = length(d);
  return l > 1e-9 ? scale(d, 1 / l) : [0, 0, 0];
}
