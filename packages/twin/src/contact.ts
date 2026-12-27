// Finds where moving pieces touch. Rapier measures the distance between two shapes, and this file decides where to measure.
import RAPIER from "@dimforge/rapier3d-compat";
import type { Contact, Joint, JointId } from "@openform/contracts";
import type { Mechanism } from "./motion.ts";
import { add, after, cross, length, minus, type Pose, STILL, type Turn, turnBy, type Vector } from "./space.ts";

/** A solid without dents, in its part's own space. Cut a part with dents into several. */
export type Solid =
  | { solid: "box"; half_mm: Vector; at_mm: Vector; turn?: Turn }
  /** The smallest solid without dents around these points. */
  | { solid: "hull"; points_mm: Vector[] };

/** The solids of each part, by part id. */
export type Shapes = Record<string, Solid[]>;

export interface Touch {
  /** The two pieces, in order of id. */
  pieces: [string, string];
  now: boolean;
  first: TouchStart;
  /** How often they came together. */
  times: number;
  deepest_mm: number;
}

export interface TouchStart {
  seconds: number;
  /** The joint that moved, and where it was. Absent when they touched from the start. */
  joint?: { joint_id: JointId; position: number };
  /** Between the two, in the product's space. */
  at_mm: Vector;
}

/** In degrees or mm. A touch is found at most this far after it begins. The brief allows 0.1. */
const STEP = 0.01;
/** Rapier counts in single precision, so depths this close, in mm, are the same depth. */
const NOISE = 1e-5;
/** Rapier is asked for distances up to this. */
const FAR = 1e6;

interface Body {
  shape: RAPIER.Shape;
  local: Pose;
  /** Points that hold the solid between them, in the part's space. */
  corners: Vector[];
  /** A ball around the solid, in the part's space. */
  ball: { at: Vector; radius: number };
}

interface Pair {
  ids: [string, string];
  names: [string, string];
  a: Body[];
  b: Body[];
  /** How far the pieces must still travel, at least, before they touch or come apart. */
  slack: number;
  /** Below zero when they overlap. */
  distance: number;
  touch?: Touch;
}

let ready: Promise<void> | undefined;
/** Must be done once before a run that checks contact. */
export const loadContact = () => {
  ready ??= RAPIER.init();
  return ready;
};

function ballAround(points: Vector[]): Body["ball"] {
  const middle = [0, 1, 2].map((n) => {
    const all = points.map((p) => p[n] as number);
    return (Math.min(...all) + Math.max(...all)) / 2;
  }) as Vector;
  return { at: middle, radius: Math.max(...points.map((p) => length(minus(p, middle)))) };
}

export function body(solid: Solid, part: string): Body {
  if (solid.solid === "box") {
    const [x, y, z] = solid.half_mm;
    const local: Pose = { at: solid.at_mm, turn: solid.turn ?? [0, 0, 0, 1] };
    const corners = [-1, 1].flatMap((i) =>
      [-1, 1].flatMap((j) => [-1, 1].map((k) => add(local.at, turnBy(local.turn, [i * x, j * y, k * z])))),
    );
    return { shape: new RAPIER.Cuboid(x, y, z), local, corners, ball: ballAround(corners) };
  }
  const points = new Float32Array(solid.points_mm.flat());
  const shape = new RAPIER.ConvexPolyhedron(points, null);
  if (solid.points_mm.length < 4 || !points.every(Number.isFinite)) {
    throw new Error(`The shape of "${part}" has too few corners, or a corner that is not a number.`);
  }
  const corners = solid.points_mm;
  return { shape, local: { at: [0, 0, 0], turn: [0, 0, 0, 1] }, corners, ball: ballAround(corners) };
}

const xyz = ([x, y, z]: Vector) => ({ x, y, z });
const xyzw = ([x, y, z, w]: Turn) => ({ x, y, z, w });

/** How far a shape is pushed aside, in mm, when Rapier gives no answer. */
const NUDGES = [1e-5, 2e-5, 5e-5, 1e-4, 2e-4, 5e-4, 1e-3].flatMap((by) =>
  [-by, by].flatMap((x) => [-by, by].flatMap((y) => [-by, by].map((z): Vector => [x, y, z]))),
);

/**
 * The distance between two shapes, below zero when they overlap. About once in
 * 50,000 times Rapier gives none for shapes that are less than 0.02 mm apart.
 * The same question a hair further on has an answer, which is as good.
 */
function gap(one: RAPIER.Shape, p: Pose, two: RAPIER.Shape, q: Pose): RAPIER.ShapeContact {
  const ask = (aside: Vector) =>
    one.contactShape(xyz(p.at), xyzw(p.turn), two, xyz(add(q.at, aside)), xyzw(q.turn), FAR);
  let hit = ask([0, 0, 0]);
  for (let n = 0; !hit && n < NUDGES.length; n++) hit = ask(NUDGES[n] as Vector);
  if (!hit) {
    throw new Error("The distance between two pieces could not be measured. Move one of them a little and run again.");
  }
  return hit;
}

/** Rapier's distances are a hair off, so a pair of balls this much further away, in mm, is still looked at. */
const MARGIN = 1e-2;

/**
 * The smallest distance between two parts, over every pair of their solids. The
 * gap between two balls is never more than the distance between what they hold,
 * also when that is below zero. So most pairs of a part in many pieces need no
 * measuring, and the answer is the same as with all of them.
 */
export function measure(a: Body[], poseA: Pose, b: Body[], poseB: Pose): { distance: number; at: Vector } {
  const place = (pose: Pose) => (one: Body) => ({
    ...one,
    pose: after(pose, one.local),
    centre: after(pose, { at: one.ball.at, turn: STILL.turn }).at,
  });
  const [ones, twos] = [a.map(place(poseA)), b.map(place(poseB))];
  const least = new Float64Array(ones.length * twos.length);
  let nearest = 0;
  for (const [i, one] of ones.entries()) {
    for (const [j, two] of twos.entries()) {
      const n = i * twos.length + j;
      const [x, y, z] = one.centre;
      const [u, v, w] = two.centre;
      least[n] = Math.sqrt((x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2) - one.ball.radius - two.ball.radius;
      if ((least[n] as number) < (least[nearest] as number)) nearest = n;
    }
  }
  let best = { distance: Number.POSITIVE_INFINITY, at: poseA.at, n: -1 };
  const look = (n: number) => {
    const one = ones[Math.floor(n / twos.length)];
    const two = twos[n % twos.length];
    if (!one || !two) return;
    const { distance, point1, point2 } = gap(one.shape, one.pose, two.shape, two.pose);
    // Of two that are as near, the first counts, whatever the order of looking.
    if (distance > best.distance || (distance === best.distance && n > best.n)) return;
    best = {
      distance,
      at: [(point1.x + point2.x) / 2, (point1.y + point2.y) / 2, (point1.z + point2.z) / 2],
      n,
    };
  };
  look(nearest);
  const could = (n: number) => (least[n] as number) <= best.distance + MARGIN;
  const left: number[] = [];
  for (let n = 0; n < least.length; n++) if (n !== nearest && could(n)) left.push(n);
  left.sort((m, n) => (least[m] as number) - (least[n] as number));
  for (const n of left) {
    if (!could(n)) break;
    look(n);
  }
  return { distance: best.distance, at: best.at };
}

export class Contacts {
  readonly #mechanism: Mechanism;
  readonly #mode: Contact;
  /** The pairs that each joint can change, with the piece that it moves first. */
  readonly #moved = new Map<JointId, { pair: Pair; mover: 0 | 1 }[]>();
  readonly #pairs: Pair[] = [];

  constructor(
    mechanism: Mechanism,
    pieces: { id: string; name: string; part: string }[],
    shapes: Shapes,
    mode: Contact,
    limits: Set<string>,
  ) {
    this.#mechanism = mechanism;
    this.#mode = mode;
    const bodies = new Map<string, Body[]>();
    const shaped = [];
    const placed = new Set(mechanism.placed());
    for (const piece of pieces) {
      if (!placed.has(piece.id)) continue;
      const solids = shapes[piece.part];
      if (!solids || solids.length === 0) {
        limits.add(`${piece.name} has no shape, so whether anything touches it is not checked.`);
        continue;
      }
      let made = bodies.get(piece.part);
      if (!made) {
        made = solids.map((solid) => body(solid, piece.part));
        bodies.set(piece.part, made);
      }
      shaped.push({ ...piece, bodies: made });
    }
    const movable = (list: Joint[]) => list.filter((j) => j.moves.motion !== "fixed");
    for (const [index, a] of shaped.entries()) {
      for (const b of shaped.slice(index + 1)) {
        const [up, down] = [movable(mechanism.chain(a.id)), movable(mechanism.chain(b.id))];
        const onlyA = up.filter((j) => !down.includes(j));
        const onlyB = down.filter((j) => !up.includes(j));
        // Pieces that never move against each other cannot start to touch.
        if (onlyA.length + onlyB.length === 0) continue;
        const direct = mechanism.chain(a.id)[0]?.parent === b.id || mechanism.chain(b.id)[0]?.parent === a.id;
        if (direct) {
          limits.add(`${a.name} and ${b.name} meet at a joint, so touching each other is not reported.`);
          continue;
        }
        const pair: Pair = {
          ids: [a.id, b.id],
          names: [a.name, b.name],
          a: a.bodies,
          b: b.bodies,
          slack: 0,
          distance: 0,
        };
        this.#pairs.push(pair);
        for (const [joints, mover] of [
          [onlyA, 0],
          [onlyB, 1],
        ] as const) {
          for (const joint of joints) {
            const mine = this.#moved.get(joint.id) ?? [];
            mine.push({ pair, mover });
            this.#moved.set(joint.id, mine);
          }
        }
        this.#settle(pair, this.#measure(pair), 0);
      }
    }
  }

  #measure(pair: Pair) {
    const [a, b] = pair.ids.map((id) => this.#mechanism.pose(id)) as [Pose, Pose];
    return measure(pair.a, a, pair.b, b);
  }

  #settle(
    pair: Pair,
    { distance, at }: { distance: number; at: Vector },
    seconds: number,
    joint?: { joint_id: JointId; position: number },
  ) {
    pair.distance = distance;
    pair.slack = Math.abs(distance);
    const touching = distance <= 0;
    const { touch } = pair;
    if (touching && !touch) {
      const first = { seconds, at_mm: at, ...(joint && { joint }) };
      pair.touch = { pieces: pair.ids, now: true, first, times: 1, deepest_mm: -distance };
    } else if (touch) {
      if (touching && !touch.now) touch.times++;
      touch.now = touching;
      touch.deepest_mm = Math.max(touch.deepest_mm, -distance);
    }
  }

  /** How far the outermost point of a piece travels for each degree or mm of a joint. */
  #reach(joint: JointId, pair: Pair, mover: 0 | 1): number {
    const line = this.#mechanism.line(joint);
    if (!line) return 0;
    if (!line.turns) return 1;
    const pose = this.#mechanism.pose(pair.ids[mover]) as Pose;
    let most = 0;
    for (const { corners } of mover === 0 ? pair.a : pair.b) {
      for (const corner of corners) {
        const from = minus(after(pose, { at: corner, turn: [0, 0, 0, 1] }).at, line.point);
        most = Math.max(most, length(cross(line.axis, from)));
      }
    }
    return (most * Math.PI) / 180;
  }

  /**
   * Moves one joint, and looks at every touch on the way. No thin piece is
   * jumped over: a step is never longer than the gap that is left, or `STEP`.
   * Returns the piece names when something stopped it.
   */
  move(joint: JointId, to: number, seconds: number): [string, string] | undefined {
    const mechanism = this.#mechanism;
    const mine = this.#moved.get(joint) ?? [];
    let from = mechanism.position(joint);
    const way = Math.sign(to - from);
    const reaches = mine.map(({ pair, mover }) => this.#reach(joint, pair, mover));
    while (from !== to) {
      let step = Math.abs(to - from);
      for (const [n, { pair }] of mine.entries()) {
        const reach = reaches[n] as number;
        // Pieces that must not go deeper are looked at all the time, or they could jump to the other side.
        const free = this.#mode === "blocks" && pair.distance <= 0 ? 0 : pair.slack;
        if (reach > 0) step = Math.min(step, Math.max(free / reach, STEP));
      }
      const last = step >= Math.abs(to - from) - 1e-9;
      const next = last ? to : from + way * step;
      mechanism.move(joint, next);
      const close = mine.filter(
        ({ pair }, n) => pair.distance <= 0 || pair.slack - step * (reaches[n] as number) <= 1e-9,
      );
      const found = close.map(({ pair }) => ({ pair, ...this.#measure(pair) }));
      if (this.#mode === "blocks") {
        // Pieces that overlap already may move apart, but never closer.
        const stop = found.find(
          ({ pair, distance }) => distance <= 0 && !(pair.distance <= 0 && distance > pair.distance - NOISE),
        );
        if (stop) {
          // Both the last free place and the touch are known. The joint stays at the first.
          const before = stop.pair.distance;
          if (!stop.pair.touch?.now) this.#settle(stop.pair, stop, seconds, { joint_id: joint, position: next });
          stop.pair.slack = 0;
          stop.pair.distance = Math.min(before, 0);
          mechanism.move(joint, from);
          return stop.pair.names;
        }
      }
      for (const [n, { pair }] of mine.entries()) pair.slack = Math.max(0, pair.slack - step * (reaches[n] as number));
      for (const { pair, distance, at } of found) {
        this.#settle(pair, { distance, at }, seconds, { joint_id: joint, position: next });
      }
      from = next;
    }
    return undefined;
  }

  touches(): Touch[] {
    return this.#pairs.flatMap((pair) => (pair.touch ? [{ ...pair.touch }] : []));
  }
}
