// What a motor has to move: weight, friction and inertia, seen from the motor through its joints.
import type {
  Drive,
  Inertia,
  InstanceId,
  Joint,
  JointId,
  Location,
  PartId,
  Project,
  Quantity,
} from "@openform/contracts";
import type { Mechanism } from "./motion.ts";
import { add, cross, dot, minus, scale, turnBy, type Vector } from "./space.ts";
import { known, range } from "./values.ts";

/**
 * What the twin needs to know about the weight of one piece of a part, in the
 * part's own space. The materials package fills it in, and the twin works out
 * none of it. A figure with a range counts with its middle value, and the
 * heaviest that a mass can be is only used to say that a motor may stall.
 */
export interface Weight {
  mass: Quantity;
  centre_of_gravity: Location;
  inertia: Inertia;
}
export type Weights = Record<PartId, Weight>;

/**
 * Forces and torques share one unit here, the energy in N·mm for each degree or
 * mm of motion, so that gears and racks need no special care. Inertia is the
 * force in that unit for one degree or mm per second, each second.
 */
export const PER_DEGREE = Math.PI / 180;
/** N is kg·m/s², and lengths are in mm. */
const MM_PER_M = 1000;
const GRAVITY_MM = 9.80665 * MM_PER_M;
/** What a small rubber-tyred wheel loses to rolling on a hard floor, as a share of the weight on it. */
const ROLLING = 0.03;

/** One figure for a motor that turns forwards, and one for backwards. */
export type Both = [forwards: number, backwards: number];
export const towards = (way: number, of: Both) => of[way < 0 ? 1 : 0];

export interface Load {
  /** What holds it still, positive when the motor must push forwards. */
  hold: number;
  /**
   * What rubs while it moves, and what must be overcome to start. Never below
   * zero. It holds what the gears lose: a motor that lifts needs more, by one
   * over their efficiency, and a load that drives it back arrives as less.
   */
  friction: Both;
  toStart: Both;
  /** What the motor would have to hold back with gears that lose nothing: while the load moves, and while it rests. */
  bare: { moving: number; still: number };
  /** What the heaviest pieces add to the load against each way: while it moves them, and while it holds them. */
  heavier: { moving: Both; holding: Both };
  /**
   * What the motor feels while it speeds up, so with the losses on the way.
   * Zero when `inertiaKnown` is false, and then it reaches its speed at once.
   */
  inertia: number;
  inertiaKnown: boolean;
  /** How fast the pull of lines grows as it moves. The step takes it into account, so that a stiff line cannot throw it about. */
  stiffness?: number;
  /** False when a friction or an efficiency is not known. Then it needs at least this much. */
  sure: boolean;
  /** The pieces that weigh on it, the heaviest load first. */
  from: { name: string; kg: number; hold: number }[];
}

export const NO_LOAD: Load = {
  hold: 0,
  friction: [0, 0],
  toStart: [0, 0],
  bare: { moving: 0, still: 0 },
  heavier: { moving: [0, 0], holding: [0, 0] },
  inertia: 0,
  inertiaKnown: true,
  sure: true,
  from: [],
};

interface Carried {
  id: InstanceId;
  name: string;
  weight: Weight | undefined;
}

interface Driven {
  joint: Joint;
  drive: Drive;
  carried: Carried[];
}

export class Loads {
  readonly #mechanism: Mechanism;
  readonly #down: Vector;
  readonly #driven = new Map<InstanceId, Driven[]>();
  /** Motors whose load nobody can work out. */
  readonly #unknown = new Set<InstanceId>();

  /** Joints that nothing drives. Each is kept under a name of its own, as if it had a motor. */
  readonly #free: JointId[] = [];
  readonly #lines: (joint: JointId) => { hold: number; stiffness: number };
  readonly #rolls = new Map<InstanceId, { kg: number; mm: number }>();

  /** Weights that a test has put on pieces, in kg. */
  readonly added: ReadonlyMap<InstanceId, number>;

  constructor(
    project: Project,
    mechanism: Mechanism,
    weights: Weights,
    up: Vector,
    limits: Set<string>,
    /** What it takes to hold a joint against the lines, as `Physics.hold` says. */
    lines: (joint: JointId) => { hold: number; stiffness: number } = () => ({ hold: 0, stiffness: 0 }),
    added: ReadonlyMap<InstanceId, number> = new Map(),
    /** For each motor that turns a wheel on the floor: the mm it rolls for one degree of the motor. */
    rolls: ReadonlyMap<InstanceId, number> = new Map(),
  ) {
    this.added = added;
    this.#lines = lines;
    this.#mechanism = mechanism;
    this.#down = scale(up, -GRAVITY_MM);
    const parts = new Map(project.parts.map((p) => [p.id, p]));
    const nameOf = new Map(project.instances.map((i) => [i.id, i.name]));
    const carriedBy = new Map<JointId, typeof project.instances>();
    for (const piece of project.instances) {
      for (const joint of mechanism.chain(piece.id)) {
        carriedBy.set(joint.id, [...(carriedBy.get(joint.id) ?? []), piece]);
      }
    }
    const all = new Map([...mechanism.joints].map((j) => [j.id, j]));
    /** Its own motor, or through its gears that of the joint it follows. */
    const driving = (joint: Joint): Drive | undefined => {
      if (joint.driven_by) return joint.driven_by;
      const [lead, ratio] = mechanism.lead(joint.id);
      const drive = lead === joint.id ? undefined : all.get(lead)?.driven_by;
      return drive && { ...drive, ratio: drive.ratio * ratio };
    };
    const placed = new Set(mechanism.placed());
    // Each driving wheel carries, and has to speed up, an equal share of the whole product.
    let kg = 0;
    for (const piece of rolls.size ? project.instances : []) {
      const { mass } = parts.get(piece.part_id) ?? {};
      const weight = weights[piece.part_id] ?? (mass?.from === "supplied" ? mass : undefined);
      const own = known(weight?.mass);
      if (own === undefined)
        limits.add(`The mass of ${piece.name} is not known, so the wheels carry less than it weighs.`);
      else kg += own;
    }
    for (const [motor, mm] of rolls) this.#rolls.set(motor, { kg: kg / rolls.size, mm });
    for (const joint of mechanism.joints) {
      const [lead, geared] = mechanism.lead(joint.id);
      let drive = driving(joint);
      if (!drive) {
        // Nothing drives it. Its weight and the lines do what they will with it.
        if (lead === joint.id) this.#free.push(joint.id);
        drive = {
          motor: `joint ${lead}`,
          ratio: geared,
          offset: 0,
          efficiency: { state: "unknown", reason: "It has no motor." },
        };
      }
      const motor = nameOf.get(drive.motor) ?? drive.motor;
      const carried: Carried[] = [];
      for (const { id, name, part_id } of carriedBy.get(joint.id) ?? []) {
        const { mass } = parts.get(part_id) ?? {};
        const weight = weights[part_id] ?? (mass?.from === "supplied" ? mass : undefined);
        carried.push({ id, name, weight });
        const kg = known(weight?.mass);
        const free = !driving(joint);
        const missing =
          kg === undefined
            ? `the mass of ${name}`
            : kg > 0 && weight?.centre_of_gravity.state !== "known"
              ? `the centre of gravity of ${name}`
              : kg > 0 && !placed.has(id)
                ? `where ${name} sits`
                : undefined;
        if (missing !== undefined) {
          this.#unknown.add(drive.motor);
          if (free) continue;
          limits.add(
            `What ${motor} has to move is not known, because nobody knows ${missing}. It moves here as if nothing were attached, and neither its current nor whether it stalls is checked.`,
          );
        } else if (joint.moves.motion === "turns" && kg !== undefined && kg > 0 && weight?.inertia.state !== "known") {
          limits.add(
            free
              ? `The inertia of ${name} is not known, so it swings as if all its weight were at one point.`
              : `The inertia of ${name} is not known, so ${motor} reaches its speed here without any delay.`,
          );
        }
      }
      const { moves } = joint;
      if (moves.motion === "fixed") continue;
      const motorless = drive.motor === `joint ${lead}`;
      if (motorless) {
        this.#driven.set(drive.motor, [...(this.#driven.get(drive.motor) ?? []), { joint, drive, carried }]);
        continue;
      }
      if (known(moves.friction) === undefined) {
        limits.add(
          `The friction of ${joint.name} is not known, so ${motor} may need more strength than the twin says.`,
        );
      } else if (known(moves.to_start) === undefined) {
        limits.add(`What it takes to start ${joint.name} is not known, so ${motor} may need more strength to start.`);
      }
      if (known(drive.efficiency) === undefined) {
        limits.add(
          `How much of the strength of ${motor} reaches ${joint.name} is not known, so it may need more than the twin says.`,
        );
      }
      this.#driven.set(drive.motor, [...(this.#driven.get(drive.motor) ?? []), { joint, drive, carried }]);
    }
  }

  /** The load on each joint that nothing drives. */
  *free(): Generator<[JointId, Load]> {
    for (const joint of this.#free) {
      const load = this.on(`joint ${joint}`);
      if (load) yield [joint, load];
    }
  }

  /** The load as everything is placed now. Undefined when nobody can say. */
  on(motor: InstanceId): Load | undefined {
    if (this.#unknown.has(motor)) return undefined;
    const all = this.#driven.get(motor);
    if (!all) return NO_LOAD;
    const load: Load = {
      ...NO_LOAD,
      friction: [0, 0],
      toStart: [0, 0],
      heavier: { moving: [0, 0], holding: [0, 0] },
      from: [],
    };
    // One motor can turn several joints, and what sits behind two of them moves with both.
    const moved = new Map<Carried["id"], { carried: Carried; push: Vector; spin: Vector; loss: number }>();
    const joints = { moving: 0, still: 0 };
    for (const { joint, drive, carried } of all) {
      const { moves } = joint;
      const line = this.#mechanism.line(joint.id);
      if (moves.motion === "fixed" || !line) continue;
      const perUnit = line.turns ? PER_DEGREE : 1;
      const ratio = Math.abs(drive.ratio) * perUnit;
      const friction = known(moves.friction);
      const toStart = Math.max(friction ?? 0, known(moves.to_start) ?? 0);
      const efficiency = known(drive.efficiency);
      if (friction === undefined || known(moves.to_start) === undefined || efficiency === undefined) load.sure = false;
      // What gets lost on the way must be pushed too.
      const loss = 1 / (efficiency ?? 1);
      // The lines pull on the joint that leads, which already counts what follows it.
      let hold = 0;
      if (this.#mechanism.lead(joint.id)[0] === joint.id) {
        const pull = this.#lines(joint.id);
        hold = pull.hold * drive.ratio;
        load.stiffness = (load.stiffness ?? 0) + pull.stiffness * drive.ratio ** 2;
      }
      const heavier: Both = [0, 0];
      for (const piece of carried) {
        const kg = (known(piece.weight?.mass) ?? 0) + (this.added.get(piece.id) ?? 0);
        const pose = this.#mechanism.pose(piece.id);
        if (kg === 0 || !pose || piece.weight?.centre_of_gravity.state !== "known") continue;
        const at = add(pose.at, turnBy(pose.turn, piece.weight.centre_of_gravity.at_mm));
        // How its centre moves, and how it turns, for one degree or mm of the motor.
        const spin = line.turns ? scale(line.axis, drive.ratio * PER_DEGREE) : ([0, 0, 0] as Vector);
        const push = line.turns ? cross(spin, minus(at, line.point)) : scale(line.axis, drive.ratio);
        const pull = -(kg * dot(push, this.#down)) / MM_PER_M;
        hold += pull;
        const high = range(piece.weight.mass)?.high ?? kg;
        heavier[pull < 0 ? 1 : 0] += Math.abs(pull) * Math.max(0, high / kg - 1);
        const old = moved.get(piece.id);
        moved.set(piece.id, {
          carried: piece,
          push: old ? add(old.push, push) : push,
          spin: old ? add(old.spin, spin) : spin,
          loss: Math.max(loss, old?.loss ?? 1),
        });
      }
      load.hold += hold;
      const kept = Math.abs(hold) * (1 - 1 / loss);
      joints.moving += (friction ?? 0) * ratio;
      joints.still += toStart * ratio;
      for (const n of [0, 1] as const) {
        const against = n === 0 ? hold > 0 : hold < 0;
        const lost = against ? Math.abs(hold) * (loss - 1) : kept;
        load.friction[n] += lost + (friction ?? 0) * ratio * loss;
        load.toStart[n] += lost + toStart * ratio * loss;
        load.heavier.moving[n] += heavier[n] * loss;
        load.heavier.holding[n] += heavier[n];
      }
    }
    const without = (rubs: number) => Math.max(0, Math.abs(load.hold) - rubs);
    load.bare = { moving: without(joints.moving), still: without(joints.still) };
    const motorless = motor.startsWith("joint ");
    for (const { carried, push, spin, loss } of moved.values()) {
      const kg = (known(carried.weight?.mass) ?? 0) + (this.added.get(carried.id) ?? 0);
      load.from.push({ name: carried.name, kg, hold: -(kg * dot(push, this.#down)) / MM_PER_M });
      // A swinging joint needs some inertia to fall at all, so a piece without one counts as a point.
      const about = this.#about(carried, known(carried.weight?.mass) ?? 0, spin) ?? (motorless ? 0 : undefined);
      if (about === undefined) load.inertiaKnown = false;
      else load.inertia += ((kg * dot(push, push) + about) * loss) / MM_PER_M;
    }
    if (!load.inertiaKnown) load.inertia = 0;
    const rolling = this.#rolls.get(motor);
    if (rolling) {
      // The product's own weight dwarfs the inertia of a wheel, so it is felt even when that is not known.
      const { mm } = rolling;
      // Weights that a test puts on come and go during a run.
      const kg = rolling.kg + [...this.added.values()].reduce((sum, more) => sum + more, 0) / this.#rolls.size;
      const rubs = (ROLLING * kg * GRAVITY_MM * mm) / MM_PER_M;
      load.inertia += (kg * mm * mm) / MM_PER_M;
      load.inertiaKnown = true;
      for (const n of [0, 1] as const) {
        load.friction[n] += rubs;
        load.toStart[n] += rubs;
      }
      load.from.unshift({ name: "the whole product, on its wheels", kg, hold: 0 });
    }
    load.from.sort((a, b) => Math.abs(b.hold) - Math.abs(a.hold));
    return load;
  }

  /** Twice the energy of a piece that turns about its own centre, for this rate in radians. */
  #about({ id, weight }: Carried, kg: number, spin: Vector): number | undefined {
    if (dot(spin, spin) === 0) return 0;
    const pose = this.#mechanism.pose(id);
    if (!pose || weight?.inertia.state !== "known" || weight.centre_of_gravity.state !== "known") return undefined;
    const { moments, products, axes, about_mm } = weight.inertia;
    const [x, y, z, w] = pose.turn;
    const own = turnBy([-x, -y, -z, w], spin);
    const [a, b, c] = axes.map((axis) => dot(axis as Vector, own)) as Vector;
    const taken =
      moments[0] * a * a +
      moments[1] * b * b +
      moments[2] * c * c -
      2 * (products[0] * a * b + products[1] * a * c + products[2] * b * c);
    // The record may take it about another point than the centre, which makes it larger.
    const off = cross(own, minus(weight.centre_of_gravity.at_mm, about_mm));
    return taken - kg * dot(off, off);
  }
}

/** One step of a motion that something pushes, with friction that only ever slows it down. */
export function nextSpeed(now: {
  speed: number;
  seconds: number;
  /** The push at standstill, and how much of it goes for each unit of speed. */
  push: number;
  drag: number;
  load: Pick<Load, "hold" | "friction" | "toStart" | "inertia" | "stiffness">;
}): number {
  const { speed, seconds, push, drag, load } = now;
  const net = push - load.hold;
  const stays = Math.abs(net) <= towards(net, load.toStart);
  if (speed === 0 && stays) return 0;
  const mass = load.inertia / seconds + drag + (load.stiffness ?? 0) * seconds;
  if (mass === 0) return 0;
  const free = ((load.inertia / seconds) * speed + net) / mass;
  const slowed = Math.max(0, Math.abs(free) - towards(free, load.friction) / mass);
  const next = Math.sign(free) * slowed;
  // Friction can stop it, but cannot turn it round.
  return speed !== 0 && Math.sign(next) === -Math.sign(speed) && stays ? 0 : next;
}
