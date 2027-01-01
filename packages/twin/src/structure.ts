// Whether the product stays standing and holds together: where its weight is over its foot, and what
// bends each joint against what its material takes. Both are estimates from the shapes and the weights.
import type { InstanceId, JointId, Project } from "@openform/contracts";
import { body, type Shapes } from "./contact.ts";
import type { Weights } from "./load.ts";
import type { Mechanism } from "./motion.ts";
import type { ProblemKind, Problems } from "./problems.ts";
import { add, cross, dot, length, minus, type Pose, scale, turnBy, type Vector } from "./space.ts";
import { known } from "./values.ts";

const GRAVITY = 9.80665;
/** Taken for a made part whose material has no strength on record: printed PLA across its layers, in MPa. */
const PRINTED = 30;
/** In mm. Corners this close to the lowest one stand on the floor. */
const STANDING = 1;

export interface Standing {
  /** How far inside its foot the centre of weight is, in mm. Below zero it tips over. */
  margin_mm: number;
  mass_g: number;
}

export interface Bending {
  /** What bends it there, in N·mm. */
  moment_nmm: number;
  /** How many times that it takes to break the part. */
  safety: number;
}

interface Piece {
  id: InstanceId;
  name: string;
  kg: number;
  /** In the part's own space. */
  centre: Vector;
}

interface Neck {
  joint: JointId;
  name: string;
  child: InstanceId;
  /** Strength in MPa times the section modulus in mm³, so N·mm. */
  takes: number;
  /** The pieces past the joint. */
  below: Set<InstanceId>;
}

export class Structure {
  readonly #mechanism: Mechanism;
  readonly #where: (id: InstanceId) => Pose | undefined;
  readonly #up: Vector;
  readonly #flat: [Vector, Vector];
  readonly #problems: Problems;
  readonly #pieces: Piece[] = [];
  readonly #necks: Neck[] = [];
  /** The corners of each piece, in its own space. */
  readonly #corners = new Map<InstanceId, Vector[]>();
  /** The problems that hold now, by what they are about. */
  readonly #wrong = new Map<string, string>();
  /** Weights that a test has put on pieces, in kg. */
  readonly added = new Map<InstanceId, number>();
  /** What the lines pull on, set before each check. */
  pulls: () => { piece: InstanceId; at: Vector; force: Vector }[] = () => [];
  readonly #floor: number;
  standing: Standing | undefined;
  bending: Record<JointId, Bending> = {};

  constructor(
    project: Project,
    mechanism: Mechanism,
    where: (id: InstanceId) => Pose | undefined,
    shapes: Shapes,
    weights: Weights,
    strengths: Record<string, number>,
    loose: ReadonlySet<InstanceId>,
    up: Vector,
    problems: Problems,
    limits: Set<string>,
  ) {
    this.#mechanism = mechanism;
    this.#where = where;
    this.#problems = problems;
    this.#up = scale(up, 1 / length(up));
    const east = cross(Math.abs(this.#up[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], this.#up);
    const unit = scale(east, 1 / length(east));
    this.#flat = [unit, cross(this.#up, unit)];
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const unweighed: string[] = [];
    const corners = this.#corners;
    for (const { id, name, part_id, strung } of project.instances) {
      const part = parts.get(part_id);
      if (!part || strung || loose.has(id)) continue;
      const solids = (shapes[part_id] ?? []).map((s) => body(s, part.name));
      const mine = solids.flatMap((s) => s.corners);
      if (mine.length) corners.set(id, mine);
      const weight = weights[part_id] ?? (part.mass.from === "supplied" ? part.mass : undefined);
      const centre = weight?.centre_of_gravity.state === "known" ? weight.centre_of_gravity.at_mm : undefined;
      // The mass is read only when it can be used, so that no figure counts as used when it is not.
      const kg = centre && mechanism.pose(id) ? known(weight?.mass) : undefined;
      if (kg === undefined || !centre) unweighed.push(name);
      else this.#pieces.push({ id, name, kg, centre });
    }

    const floor = this.#points().reduce((low, p) => Math.min(low, dot(p, this.#up)), Number.POSITIVE_INFINITY);
    this.#floor = Number.isFinite(floor) ? floor : 0;
    if (unweighed.length) {
      limits.add(
        `Whether it tips over or breaks leaves out the weight of ${unweighed.join(", ")}, which is not known.`,
      );
    }

    for (const joint of mechanism.all) {
      const child = project.instances.find((i) => i.id === joint.child);
      const part = child && parts.get(child.part_id);
      const mine = corners.get(joint.child);
      // A bought part's strength is its maker's business, and nothing is known of its inside.
      if (!part || !mine || part.mass.from !== "calculated") continue;
      const sizes = [0, 1, 2]
        .map((k) => Math.max(...mine.map((c) => c[k] as number)) - Math.min(...mine.map((c) => c[k] as number)))
        .sort((a, b) => a - b) as Vector;
      // A filled rectangle of its two smallest sizes: its thinnest way across.
      const modulus = (sizes[1] * sizes[0] ** 2) / 6;
      const strength = strengths[part.id];
      if (strength === undefined) {
        limits.add(`How strong ${part.name} is has not been measured, so ${PRINTED} MPa of printed PLA is taken.`);
      }
      this.#necks.push({
        joint: joint.id,
        name: joint.name,
        child: joint.child,
        takes: (strength ?? PRINTED) * modulus,
        below: new Set(
          project.instances
            .filter((i) => i.id === joint.child || mechanism.chain(i.id).some((j) => j.child === joint.child))
            .map((i) => i.id),
        ),
      });
    }
  }

  /** Every corner of the product, where it is now. */
  #points(): Vector[] {
    return [...this.#corners].flatMap(([id, mine]) => {
      const pose = this.#mechanism.pose(id);
      return pose ? mine.map((c) => add(pose.at, turnBy(pose.turn, c))) : [];
    });
  }

  /** Keeps a problem for as long as it holds. */
  #say(now: number, about: string, kind: ProblemKind, text: string | undefined) {
    const held = this.#wrong.get(about);
    if (text === undefined) {
      if (held) this.#problems.end(now, held);
      this.#wrong.delete(about);
    } else this.#wrong.set(about, this.#problems.begin(now, kind, text, [], about));
  }

  #onFloor(p: Vector): [number, number] {
    return [dot(p, this.#flat[0]), dot(p, this.#flat[1])];
  }

  /** Where the weight of a piece is now, and how much it is with what was put on it. */
  #weight({ id, kg, centre }: Piece): { at: Vector; kg: number } | undefined {
    const pose = this.#where(id);
    return pose && { at: add(pose.at, turnBy(pose.turn, centre)), kg: kg + (this.added.get(id) ?? 0) };
  }

  check(now: number) {
    const pulls = this.pulls();
    // Every force on the product: its weights downwards, and what the lines pull with. A line from one piece
    // of the product to another pulls both ways and so cancels out.
    const forces = [
      ...this.#pieces.flatMap((p) => {
        const w = this.#weight(p);
        return w ? [{ piece: p.id, at: w.at, force: scale(this.#up, -w.kg * GRAVITY), kg: w.kg }] : [];
      }),
      ...pulls.map((p) => ({ ...p, kg: 0 })),
    ];
    const kg = forces.reduce((sum, f) => sum + f.kg, 0);
    const down = forces.reduce((sum, f) => sum - dot(f.force, this.#up), 0);
    // What stands on the floor now: a part that is lifted off it no longer holds anything up.
    const foot = hull(
      this.#points()
        .filter((p) => dot(p, this.#up) < this.#floor + STANDING)
        .map((p) => this.#onFloor(p)),
    );
    if (foot.length >= 3 && kg > 0 && down > 0) {
      // The spot on the floor about which the forces have no turning left.
      let [x, y] = [0, 0];
      for (const { at, force } of forces) {
        const pressed = -dot(force, this.#up);
        const high = dot(at, this.#up) - this.#floor;
        const [ax, ay] = this.#onFloor(at);
        const [fx, fy] = this.#onFloor(force);
        x += (pressed * ax + fx * high) / down;
        y += (pressed * ay + fy * high) / down;
      }
      const margin = inside(foot, [x, y]);
      this.standing = { margin_mm: margin, mass_g: kg * 1000 };
      this.#say(
        now,
        "tips",
        "tips",
        margin < 0
          ? `It would tip over unless it is held down: the weight and pull on its ${Math.round(kg * 1000)} g come down ${Math.round(-margin)} mm outside what it stands on. Make the base wider or heavier on the other side, or keep the load closer in.`
          : undefined,
      );
    }
    for (const { joint, name, child, takes, below } of this.#necks) {
      const line = this.#mechanism.line(joint);
      const pose = this.#where(child);
      if (!pose) continue;
      // Where it is joined: the spot that it turns about, or else its own origin.
      const about = line?.turns ? line.point : pose.at;
      let moment: Vector = [0, 0, 0];
      for (const { piece, at, force } of forces) {
        if (below.has(piece)) moment = add(moment, cross(minus(at, about), force));
      }
      const bending = length(moment);
      const safety = takes / bending;
      if (bending) this.bending[joint] = { moment_nmm: bending, safety };
      else delete this.bending[joint];
      this.#say(
        now,
        `overloaded ${joint}`,
        "overloaded",
        safety < 1
          ? `${name} would break: what it carries bends it with ${Math.round(bending)} N·mm, and the part takes about ${Math.round(takes)}. Make it thicker there, or take load off.`
          : undefined,
      );
    }
  }
}

/** The outline around points on a plane, anticlockwise. */
function hull(points: [number, number][]): [number, number][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length > 1 && turning(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const turning = (a: [number, number], b: [number, number], c: [number, number]) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** How far a point is inside an outline, below zero when it is outside. */
function inside(outline: [number, number][], point: [number, number]): number {
  return Math.min(
    ...outline.map((a, n) => {
      const b = outline[(n + 1) % outline.length]!;
      return turning(a, b, point) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
    }),
  );
}
