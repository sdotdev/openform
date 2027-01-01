// Whether a loose wire gets in the way while the product moves: pulled tight, caught by a
// moving piece, or wound up by a joint that turns round and round.

import RAPIER from "@dimforge/rapier3d-compat";
import type { InstanceId, JointId, PinAt, Project, Wire } from "@openform/contracts";
import { carriedBy, pieceName } from "./clash.ts";
import type { Shapes } from "./contact.ts";
import type { Mechanism } from "./motion.ts";
import type { Problems } from "./problems.ts";
import { add, minus, turnBy, type Vector } from "./space.ts";

/** How much longer than its way, when built, a wire is taken to be cut. */
const SPARE = 1.15;
const SPARE_MM = 5;
/** Between the points of a wire that are tried. */
const STEP_MM = 2;
/** Near its two ends a wire is meant to touch what it is plugged into. */
const PLUG_MM = 6;

/** The points a wire runs through: straight from point to point where a way is given, else an arc upwards. */
export function wirePath(a: Vector, b: Vector, via: readonly Vector[] | undefined, up: Vector): Vector[] {
  if (via?.length) return [a, ...via, b];
  const lift = 4 + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 0.15;
  return Array.from({ length: 25 }, (_, n) => {
    const t = n / 24;
    const s = 1 - t;
    return [0, 1, 2].map(
      (k) =>
        (a[k] as number) * (s ** 3 + 3 * s * s * t) +
        (b[k] as number) * (t ** 3 + 3 * s * t * t) +
        (up[k] as number) * lift * 3 * s * t,
    ) as Vector;
  });
}

/**
 * The points a wire is given to go through. One that is tied to a piece is said in that piece's own
 * space, so that it moves with the piece.
 */
export function wireWay(project: Pick<Project, "instances">, wire: Wire): { on?: InstanceId; at: Vector }[] {
  return (wire.via ?? []).map((at, n) => {
    const on = wire.via_on?.[n];
    const place = on ? project.instances.find((i) => i.id === on)?.place : undefined;
    if (!on || place?.state !== "known") return { at };
    const [x, y, z, w] = place.turn;
    return { on, at: turnBy([-x, -y, -z, w], minus(at, place.at_mm)) };
  });
}

const length = (points: readonly Vector[]) =>
  points.slice(1).reduce((sum, p, n) => {
    const q = points[n] as Vector;
    return sum + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  }, 0);

/** Points evenly along a path, without those at its two ends. */
function along(points: readonly Vector[]): Vector[] {
  const whole = length(points);
  const out: Vector[] = [];
  let walked = 0;
  for (let n = 1; n < points.length; n++) {
    const [p, q] = [points[n - 1] as Vector, points[n] as Vector];
    const d = length([p, q]);
    for (let at = 0; at < d; at += STEP_MM) {
      const s = walked + at;
      if (s > PLUG_MM && s < whole - PLUG_MM)
        out.push([0, 1, 2].map((k) => (p[k] as number) + (((q[k] as number) - (p[k] as number)) * at) / d) as Vector);
    }
    walked += d;
  }
  return out;
}

/** Jumper wires are sold in these lengths, in cm. */
const SOLD_CM = [10, 15, 20, 30];

/**
 * The jumper wire to use for a wire, in cm: its way in the model with some to spare, up to a
 * length that is sold. Past the longest sold one it is rounded up to 10 cm, to be joined.
 * Nothing when an end has no place yet.
 */
export function jumperCm(project: Project, wire: Wire): number | undefined {
  const [a, b] = [wire.from, wire.to].map(({ instance_id, pin_id }) => {
    const piece = project.instances.find((i) => i.id === instance_id);
    if (piece?.place.state !== "known") return undefined;
    const pin = project.parts.find((p) => p.id === piece.part_id)?.pins.find((p) => p.id === pin_id);
    const at: Vector = pin?.place?.state === "known" ? pin.place.at_mm : [0, 0, 0];
    return add(piece.place.at_mm, turnBy(piece.place.turn, at));
  });
  if (!a || !b) return undefined;
  const cm = (length(wirePath(a, b, wire.via, [0, 1, 0])) * SPARE + SPARE_MM) / 10;
  return SOLD_CM.find((sold) => sold >= cm) ?? Math.ceil(cm / 10) * 10;
}

interface Lead {
  wire: Wire;
  ends: { id: InstanceId; at: Vector }[];
  /** How long it is cut, in mm. */
  cut: number;
  /** Turning joints with one end of the wire on each side, and where they were at the start. */
  across: { id: JointId; from: number; name: string }[];
  /** The pieces that a point of the wire was inside of as built. */
  inside: Set<InstanceId>;
  /** The problems with this wire that are happening now. */
  open: string[];
}

export class Snags {
  readonly #project: Project;
  readonly #mechanism: Mechanism;
  readonly #problems: Problems;
  readonly #up: Vector;
  readonly #leads: Lead[] = [];
  /** The solids of each piece that a joint moves. */
  readonly #moving: {
    id: InstanceId;
    solids: {
      shape: RAPIER.Shape;
      box: boolean;
      low: Vector;
      high: Vector;
      reach: number;
      at: Vector;
      turn: [number, number, number, number];
    }[];
  }[] = [];

  constructor(project: Project, mechanism: Mechanism, shapes: Shapes, problems: Problems, up: Vector) {
    this.#project = project;
    this.#mechanism = mechanism;
    this.#problems = problems;
    this.#up = up;
    const moved = new Set(
      project.joints.filter((j) => j.moves.motion !== "fixed").flatMap((j) => [...carriedBy(project, j.child)]),
    );
    for (const { id, part_id } of project.instances) {
      if (!moved.has(id)) continue;
      const solids = (shapes[part_id] ?? []).flatMap((s) => {
        const shape =
          s.solid === "box"
            ? new RAPIER.Cuboid(...s.half_mm)
            : new RAPIER.ConvexPolyhedron(new Float32Array(s.points_mm.flat()), null);
        const at: Vector = s.solid === "box" ? s.at_mm : [0, 0, 0];
        const turn = (s.solid === "box" && s.turn) || ([0, 0, 0, 1] as [number, number, number, number]);
        // The box round the solid, in the solid's own space.
        const bound = (pick: (...n: number[]) => number, side: number): Vector =>
          [0, 1, 2].map((k) =>
            s.solid === "box" ? side * (s.half_mm[k] as number) : pick(...s.points_mm.map((p) => p[k] as number)),
          ) as Vector;
        const [low, high] = [bound(Math.min, -1), bound(Math.max, 1)];
        // No corner of that box is further than this from the solid's own middle.
        const reach = Math.hypot(...low.map((n, k) => Math.max(Math.abs(n), Math.abs(high[k] as number))));
        return [{ shape, box: s.solid === "box", low, high, reach, at, turn }];
      });
      this.#moving.push({ id, solids });
    }
    for (const wire of project.wires) {
      const ends = [wire.from, wire.to].map((pin) => this.#end(pin));
      if (ends.some((e) => !e)) continue;
      const lead: Lead = { wire, ends: ends as Lead["ends"], cut: 0, across: [], inside: new Set(), open: [] };
      const path = this.#path(lead);
      if (!path) continue;
      lead.cut = length(path) * SPARE + SPARE_MM;
      for (const joint of project.joints) {
        if (joint.moves.motion !== "turns") continue;
        const carried = carriedBy(project, joint.child);
        if (carried.has(wire.from.instance_id) !== carried.has(wire.to.instance_id)) {
          lead.across.push({ id: joint.id, from: mechanism.position(joint.id), name: joint.name });
        }
      }
      for (const id of this.#hits(lead, path)) lead.inside.add(id);
      this.#leads.push(lead);
    }
  }

  get any() {
    return this.#leads.length > 0;
  }

  #end({ instance_id, pin_id }: PinAt) {
    const piece = this.#project.instances.find((i) => i.id === instance_id);
    const pin = this.#project.parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
    if (!piece || piece.place.state !== "known") return undefined;
    return { id: instance_id, at: (pin?.place?.state === "known" ? pin.place.at_mm : [0, 0, 0]) as Vector };
  }

  #path({ wire, ends }: Lead) {
    const [a, b] = ends.map(({ id, at }) => {
      const pose = this.#mechanism.pose(id);
      return pose && add(pose.at, turnBy(pose.turn, at));
    });
    const via = wireWay(this.#project, wire).map(({ on, at }) => {
      const pose = on && this.#mechanism.pose(on);
      return pose ? add(pose.at, turnBy(pose.turn, at)) : at;
    });
    return a && b && wirePath(a, b, via, this.#up);
  }

  /** The moving pieces that hold neither end and that the wire runs through now. */
  #hits({ wire, ends }: Lead, path: Vector[]): InstanceId[] {
    const points = along(path);
    // The box round the wire. Most solids are nowhere near it, so their points need not be tried.
    const least = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k] as number)));
    const most = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k] as number)));
    return this.#moving
      .filter(({ id, solids }) => {
        const pose = this.#mechanism.pose(id);
        // A piece that the wire ends on or is tied along is one it is meant to touch.
        if (!pose || ends.some((e) => e.id === id) || wire.via_on?.includes(id)) return false;
        return solids.some(({ shape, box, low, high, reach, at, turn }) => {
          const centre = add(pose.at, turnBy(pose.turn, at));
          if (centre.some((c, k) => c + reach < (least[k] as number) || c - reach > (most[k] as number))) return false;
          const [x, y, z, w] = turn;
          const [a, b, c, d] = pose.turn;
          const rotation = {
            x: d * x + a * w + b * z - c * y,
            y: d * y - a * z + b * w + c * x,
            z: d * z + a * y - b * x + c * w,
            w: d * w - a * x - b * y - c * z,
          };
          const where = { x: centre[0], y: centre[1], z: centre[2] };
          const back: [number, number, number, number] = [-rotation.x, -rotation.y, -rotation.z, rotation.w];
          // Rapier builds the whole shape again for each point it is asked about, so ask
          // only about points that are in the box round a hull. A box is that box.
          return points.some((p) => {
            const near = turnBy(back, minus(p, centre));
            if (near.some((n, k) => n < (low[k] as number) || n > (high[k] as number))) return false;
            return box || shape.containsPoint(where, rotation, { x: p[0], y: p[1], z: p[2] });
          });
        });
      })
      .map(({ id }) => id);
  }

  /** Looks at every wire where the pieces are now. */
  check(seconds: number) {
    for (const lead of this.#leads) {
      const path = this.#path(lead);
      if (!path) continue;
      const { from, to } = lead.wire;
      const [one, two] = [from, to].map((p) => pieceName(this.#project, p.instance_id));
      const name = `The ${lead.wire.colour ? `${lead.wire.colour} ` : ""}wire from ${one} to ${two}`;
      const short = length(path) - lead.cut;
      const open: string[] = [];
      const found = (kind: "wire_pulled" | "wire_twisted" | "wire_caught", text: string) =>
        open.push(this.#problems.begin(seconds, kind, text, [from, to]));
      if (short > 0) {
        found(
          "wire_pulled",
          `${name} is pulled tight: it needs ${Math.ceil(short)} mm more. Leave a longer loop at the joint, or move an end nearer to it.`,
        );
      }
      for (const joint of lead.across) {
        if (Math.abs(this.#mechanism.position(joint.id) - joint.from) <= 360) continue;
        found(
          "wire_twisted",
          `${name} winds round ${joint.name} and will tangle or break. Put both ends on one side of the joint, or pass it through a slip ring.`,
        );
      }
      for (const id of this.#hits(lead, path)) {
        if (lead.inside.has(id)) continue;
        found(
          "wire_caught",
          `${pieceName(this.#project, id)} moves into ${name.replace("The", "the")} and can snag it. Route the wire away, or tie it down.`,
        );
      }
      for (const key of lead.open) if (!open.includes(key)) this.#problems.end(seconds, key);
      lead.open = open;
    }
  }
}
