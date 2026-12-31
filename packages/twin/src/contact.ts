// Finds where moving pieces touch. Rapier measures the distance between two shapes, and this file decides where to measure.
import RAPIER from "@dimforge/rapier3d-compat";
import type { Contact, InstanceId, Joint, JointId, PartId } from "@openform/contracts";
import type { Mechanism } from "./motion.ts";
import { add, after, dot, length, minus, type Pose, scale, type Turn, turnBy, type Vector } from "./space.ts";

/** A solid without dents, in its part's own space. Cut a part with dents into several. */
export type Solid =
  | { solid: "box"; half_mm: Vector; at_mm: Vector; turn?: Turn }
  /** The smallest solid without dents around these points. */
  | { solid: "hull"; points_mm: Vector[] };

/** The solids of each part, by part id. */
export type Shapes = Record<string, Solid[]>;

/**
 * How far the solids of a part are from its real shape, as `contactPieces` in
 * the materials package gives it.
 */
export interface Closeness {
  /** No solid reaches further than this past the part. It makes contact seem early. */
  past_mm: number;
  /** How far the part's surface may lie outside its solids. It makes contact seem late. */
  mesh_mm: number;
}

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

/**
 * The most that a part's solids may be off, in mm, before its contacts count as
 * not to be trusted. A home 3D printer is about this far off too. The figure is
 * openform's own.
 */
const CLOSE = 0.2;

/** In mm. Faces that lie on each other from the start, as at a bearing or a pivot, are this close. */
const FLUSH = 0.001;
/** In mm. Deeper than this, two such faces are going into each other. */
const INTO = 0.05;

interface Body {
  shape: RAPIER.Shape;
  local: Pose;
  /** Points that hold the solid between them, in the part's space. */
  corners: Vector[];
  /** A ball around the solid, in the part's space. */
  ball: { at: Vector; radius: number };
}

/** The solids of a part, and all their corners. */
export interface Outline {
  bodies: Body[];
  /** Each corner once, three numbers each, in the part's space. */
  corners: Float64Array;
  /** The solid that each corner belongs to. Any one of them, where several share it. */
  owners: Int32Array;
}

interface Pair {
  ids: [string, string];
  names: [string, string];
  a: Outline;
  b: Outline;
  last: Remembered;
  /** How far the pieces must still travel, at least, before they touch or come apart. */
  slack: number;
  /** Below zero when they overlap. */
  distance: number;
  /** They lay on each other when the run began, and have not come apart or gone in since. */
  rests?: boolean;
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

/**
 * The solid around some points, or nothing when they lie in one line. Given
 * only points, Rapier works out the faces again for each question it is asked.
 * So this has it done once, and takes the faces from there.
 */
function hull(points: Float32Array): RAPIER.Shape | undefined {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const made = world.createCollider(new RAPIER.ColliderDesc(new RAPIER.ConvexPolyhedron(points, null)));
    return new RAPIER.ConvexPolyhedron(made.vertices(), made.indices());
  } catch {
    return undefined;
  } finally {
    world.free();
  }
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
  if (solid.points_mm.length < 4 || !points.every(Number.isFinite)) {
    throw new Error(`The shape of "${part}" has too few corners, or a corner that is not a number.`);
  }
  const corners = solid.points_mm;
  const shape = hull(points);
  if (!shape) throw new Error(`The shape of "${part}" has a solid with all its corners in one line or one place.`);
  return { shape, local: { at: [0, 0, 0], turn: [0, 0, 0, 1] }, corners, ball: ballAround(corners) };
}

export function outline(bodies: Body[]): Outline {
  // Solids that a part was cut into share most of their corners.
  const once = new Map(bodies.flatMap(({ corners }, n) => corners.map((at) => [at.join(), { at, n }])));
  const all = [...once.values()];
  return {
    bodies,
    corners: new Float64Array(all.flatMap(({ at }) => at)),
    owners: new Int32Array(all.map(({ n }) => n)),
  };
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

/** Where the balls around a part's solids are, once the part is placed. */
const centres = (bodies: Body[], pose: Pose) => bodies.map(({ ball }) => add(pose.at, turnBy(pose.turn, ball.at)));

/** Rapier's distances are a hair off. To find the very nearest pair, one that seems this much further away, in mm, is still measured. */
const MARGIN = 1e-2;
/** Parts that are apart by some distance are known to be apart by at least this much of it. */
const MOST = 0.9;
/** Where parts overlap, they may do so by this much more than was measured, in mm. */
const LOOSE = 1e-4;

/** How far one solid reaches a way that is given in its part's own space. */
function reach({ corners }: Body, [x, y, z]: Vector): number {
  let most = Number.NEGATIVE_INFINITY;
  for (const [u, v, w] of corners) most = Math.max(most, x * u + y * v + z * w);
  return most;
}

/** How far a whole part reaches a way that is given in its own space, and the solid that does. */
function furthest({ corners, owners }: Outline, [x, y, z]: Vector): { far: number; solid: number } {
  let [far, which] = [Number.NEGATIVE_INFINITY, 0];
  for (let n = 0; n < corners.length; n += 3) {
    const here = x * (corners[n] as number) + y * (corners[n + 1] as number) + z * (corners[n + 2] as number);
    if (here > far) [far, which] = [here, n / 3];
  }
  return { far, solid: owners[which] as number };
}

const undo = ([x, y, z, w]: Turn): Turn => [-x, -y, -z, w];

/** What one measurement leaves for the next, which is nearly always about almost the same poses. */
export interface Remembered {
  nearest?: number;
  /** From which side two solids were last seen furthest apart, in the first part's space. */
  sides: Map<number, Vector>;
}

/** One ball around all the balls of a part. */
function around(balls: Vector[], bodies: Body[]): Body["ball"] {
  const at = ballAround(balls).at;
  return { at, radius: Math.max(...balls.map((ball, n) => length(minus(ball, at)) + (bodies[n] as Body).ball.radius)) };
}

/** What is known about the distance between two parts after measuring. */
export interface Measured {
  /** Between two of their solids, and below zero when they overlap. */
  distance: number;
  /** In the middle between those two. */
  at: Vector;
  /** How far one of the parts can move, at least, before they touch or come apart. */
  free: number;
}

/**
 * How far apart two parts are. That is the smallest distance over every pair of
 * their solids, but most pairs need no measuring, because two things say how
 * near a pair can be at most, also when it overlaps: the gap between the balls
 * around the two, and the gap between the two seen from any side. The sides
 * tried are that of the nearest pair so far, and the one that this pair was
 * last measured from. Often one side shows that the whole parts are far enough
 * apart, and no other pair has to be looked at.
 *
 * Whether the parts touch is as sure as with every pair measured. A distance
 * above zero may be up to a tenth too large, and `free` allows for that. One
 * below zero may be up to `LOOSE` too large. With `exact`, the distance is the
 * same as with every pair measured, whatever is remembered.
 */
export function measure(
  first: Outline,
  poseA: Pose,
  second: Outline,
  poseB: Pose,
  last: Remembered = { sides: new Map() },
  exact = false,
): Measured {
  const [a, b] = [first.bodies, second.bodies];
  const [backA, backB] = [undo(poseA.turn), undo(poseB.turn)];
  /** Both parts seen from one side: that side in the space of each, and how far apart their own zeros are. */
  const from = (side: Vector) => {
    const way = turnBy(poseA.turn, side);
    return { a: side, b: turnBy(backB, scale(way, -1)), zeros: dot(minus(poseB.at, poseA.at), way) };
  };
  let best = { distance: Number.POSITIVE_INFINITY, at: poseA.at, n: -1 };
  /** How far each solid reaches, seen from the side of the nearest pair so far. Worked out when it is asked for. */
  let seen: { by: ReturnType<typeof from>; a: number[]; b: number[] } | undefined;
  /** A pair that is at least this far apart does not matter. */
  const limit = () => {
    if (exact) return best.distance + MARGIN;
    return best.distance > 0 ? best.distance * MOST : best.distance - LOOSE;
  };
  const answer = (): Measured => {
    last.nearest = best.n;
    const { distance, at } = best;
    return { distance, at, free: distance > 0 && !exact ? distance * MOST : Math.abs(distance) };
  };
  const look = (n: number) => {
    const one = a[Math.floor(n / b.length)];
    const two = b[n % b.length];
    if (!one || !two) return;
    const hit = gap(one.shape, after(poseA, one.local), two.shape, after(poseB, two.local));
    const { distance, point1, point2, normal1 } = hit;
    const way: Vector = [normal1.x, normal1.y, normal1.z];
    const size = length(way);
    const side = size > 0 ? turnBy(backA, scale(way, 1 / size)) : undefined;
    if (side) last.sides.set(n, side);
    // Of two that are as near, the first counts, whatever the order of looking.
    if (distance > best.distance || (distance === best.distance && n > best.n)) return;
    best = {
      distance,
      at: [(point1.x + point2.x) / 2, (point1.y + point2.y) / 2, (point1.z + point2.z) / 2],
      n,
    };
    if (side) seen = { by: from(side), a: [], b: [] };
  };
  /** Whether a pair is further apart than the nearest so far, without measuring it. */
  const further = (n: number) => {
    const [i, j] = [Math.floor(n / b.length), n % b.length];
    const [one, two] = [a[i] as Body, b[j] as Body];
    if (seen) {
      seen.a[i] ??= reach(one, seen.by.a);
      seen.b[j] ??= reach(two, seen.by.b);
      if (seen.by.zeros - seen.a[i] - seen.b[j] > limit()) return true;
    }
    const side = last.sides.get(n);
    if (!side) return false;
    const by = from(side);
    return by.zeros - reach(one, by.a) - reach(two, by.b) > limit();
  };
  // What was nearest last time still is, or nearly. That leaves out most solids at once.
  if (last.nearest !== undefined) look(last.nearest);
  if (!exact) {
    // Seen from the side of the nearest pair, look at the two solids that reach furthest, until that is the nearest pair.
    let by = seen?.by ?? from(turnBy(backA, minus(poseB.at, poseA.at)));
    while (true) {
      const [one, two] = [furthest(first, by.a), furthest(second, by.b)];
      if (by.zeros - one.far - two.far >= limit()) return answer();
      const [before, n] = [best.n, one.solid * b.length + two.solid];
      if (n !== before && !further(n)) look(n);
      if (!seen || best.n === before) break;
      by = seen.by;
    }
  }
  const [ones, twos] = [centres(a, poseA), centres(b, poseB)];
  const near = (balls: Vector[], bodies: Body[], other: Body["ball"]) =>
    balls.flatMap((ball, n) =>
      length(minus(ball, other.at)) - (bodies[n] as Body).ball.radius - other.radius <= limit() ? [n] : [],
    );
  const [rows, columns] = [near(ones, a, around(twos, b)), near(twos, b, around(ones, a))];
  const left: { n: number; least: number }[] = [];
  for (const i of rows) {
    const [x, y, z] = ones[i] as Vector;
    const radius = (a[i] as Body).ball.radius;
    for (const j of columns) {
      const [u, v, w] = twos[j] as Vector;
      const between = Math.sqrt((x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2);
      const least = between - radius - (b[j] as Body).ball.radius;
      if (least <= limit()) left.push({ n: i * b.length + j, least });
    }
  }
  left.sort((m, n) => m.least - n.least);
  for (const { n, least } of left) {
    if (least > limit()) break;
    if (n !== last.nearest && !further(n)) look(n);
  }
  return answer();
}

/** What to say about a piece whose solids are not close enough to trust, or not known to be. */
function howFarOff(name: string, close: Closeness | undefined): string | undefined {
  if (!close) {
    return `Nobody knows how close the shape that openform uses for ${name} is to the real one. So its contacts are not sure, and neither is that it touches nothing.`;
  }
  const { past_mm: past, mesh_mm: mesh } = close;
  if (![past, mesh].every((mm) => Number.isFinite(mm) && mm >= 0)) {
    throw new Error(`How far the shape of ${name} is off must be 0 mm or more. Work out its contact shape again.`);
  }
  const mm = (n: number) => `${Number(n.toPrecision(2))} mm`;
  const how = [
    ...(past > CLOSE ? [`reaches up to ${mm(past)} past the real one, so a touch can be false or too early`] : []),
    ...(mesh > CLOSE ? [`leaves out up to ${mm(mesh)} of the real one, so a touch can be missed or too late`] : []),
  ];
  if (how.length === 0) return undefined;
  return `Do not trust the contacts of ${name}, or that it touches nothing. The shape that openform uses for it ${how.join(", and ")}. Check this by hand, or give the part a simpler shape.`;
}

export class Contacts {
  readonly #mechanism: Mechanism;
  readonly #mode: Contact;
  /** The pairs that each joint can change, also through the joints geared to it. */
  readonly #moved = new Map<JointId, { pair: Pair; by: { joint: JointId; ratio: number; mover: 0 | 1 }[] }[]>();
  readonly #pairs: Pair[] = [];
  /** Pieces that may touch something without the twin seeing it as it is. */
  readonly unsure: InstanceId[] = [];

  constructor(
    mechanism: Mechanism,
    pieces: { id: string; name: string; part: string }[],
    shapes: Shapes,
    closeness: Record<PartId, Closeness>,
    mode: Contact,
    limits: Set<string>,
  ) {
    this.#mechanism = mechanism;
    this.#mode = mode;
    const bodies = new Map<string, Outline>();
    const shaped = [];
    const placed = new Set(mechanism.placed());
    for (const piece of pieces) {
      const solids = shapes[piece.part];
      const off = solids?.length ? howFarOff(piece.name, closeness[piece.part]) : undefined;
      if (off !== undefined) limits.add(off);
      if (off !== undefined || !solids?.length || !placed.has(piece.id)) this.unsure.push(piece.id);
      if (!placed.has(piece.id)) continue;
      if (!solids || solids.length === 0) {
        limits.add(`${piece.name} has no shape, so whether anything touches it is not checked.`);
        continue;
      }
      let made = bodies.get(piece.part);
      if (!made) {
        made = outline(solids.map((solid) => body(solid, piece.part)));
        bodies.set(piece.part, made);
      }
      shaped.push({ ...piece, outline: made });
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
          a: a.outline,
          b: b.outline,
          last: { sides: new Map() },
          slack: 0,
          distance: 0,
        };
        this.#pairs.push(pair);
        for (const [joints, mover] of [
          [onlyA, 0],
          [onlyB, 1],
        ] as const) {
          for (const joint of joints) {
            const [lead, ratio] = mechanism.lead(joint.id);
            const mine = this.#moved.get(lead) ?? [];
            const last = mine.at(-1);
            const entry = last?.pair === pair ? last : { pair, by: [] };
            if (entry !== last) mine.push(entry);
            entry.by.push({ joint: joint.id, ratio, mover });
            this.#moved.set(lead, mine);
          }
        }
        const start = this.#measure(pair);
        pair.rests = start.distance <= FLUSH && start.distance > -INTO;
        this.#settle(pair, start, 0);
      }
    }
  }

  #measure(pair: Pair) {
    const [a, b] = pair.ids.map((id) => this.#mechanism.pose(id)) as [Pose, Pose];
    // Pieces that must not go deeper are compared with the step before, so there every hair counts.
    return measure(pair.a, a, pair.b, b, pair.last, this.#mode === "blocks" && pair.distance <= 0);
  }

  #settle(
    pair: Pair,
    { distance, at, free }: Measured,
    seconds: number,
    joint?: { joint_id: JointId; position: number },
  ) {
    pair.distance = distance;
    pair.slack = free;
    // Resting on each other is no hit. A real one goes in, or comes back after a gap.
    if (pair.rests) {
      if (distance > INTO || -distance >= INTO) pair.rests = false;
      else return;
    }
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
    // The line as the piece sees it, so that no corner has to be moved.
    const back = undo(pose.turn);
    const [u, v, n] = turnBy(back, line.axis);
    const [p, q, r] = turnBy(back, minus(line.point, pose.at));
    let most = 0;
    const { corners } = mover === 0 ? pair.a : pair.b;
    for (let i = 0; i < corners.length; i += 3) {
      const a = (corners[i] as number) - p;
      const b = (corners[i + 1] as number) - q;
      const c = (corners[i + 2] as number) - r;
      most = Math.max(most, (v * c - n * b) ** 2 + (n * a - u * c) ** 2 + (u * b - v * a) ** 2);
    }
    return (Math.sqrt(most) * Math.PI) / 180;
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
    const once = new Map<string, number>();
    // At most: what each geared joint adds, however the two ways point.
    const reaches = mine.map(({ pair, by }) =>
      by.reduce((sum, { joint, ratio, mover }) => {
        const key = `${joint} ${pair.ids[mover]}`;
        const reach = once.get(key) ?? this.#reach(joint, pair, mover);
        once.set(key, reach);
        return sum + reach * Math.abs(ratio);
      }, 0),
    );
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
          // What stops a joint is reported, also between faces that lay on each other.
          stop.pair.rests = false;
          if (!stop.pair.touch?.now) this.#settle(stop.pair, stop, seconds, { joint_id: joint, position: next });
          stop.pair.slack = 0;
          stop.pair.distance = Math.min(before, 0);
          mechanism.move(joint, from);
          return stop.pair.names;
        }
      }
      for (const [n, { pair }] of mine.entries()) pair.slack = Math.max(0, pair.slack - step * (reaches[n] as number));
      for (const { pair, ...measured } of found) {
        this.#settle(pair, measured, seconds, { joint_id: joint, position: next });
      }
      from = next;
    }
    return undefined;
  }

  touches(): Touch[] {
    return this.#pairs.flatMap((pair) => (pair.touch ? [{ ...pair.touch }] : []));
  }
}
