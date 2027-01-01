// A product with wheels rolls over a flat floor. A wheel is a turning joint whose
// moving piece has a part with a wheel_radius. A motor drives it, or the floor turns it
// as the product rolls. The rest of the product rides along.
import type { InstanceId, Project } from "@openform/contracts";
import type { Mechanism } from "./motion.ts";
import { add, cross, dot, length, type Pose, scale, turnBy, type Vector } from "./space.ts";
import { known } from "./values.ts";

/** Half the side of the square walled floor that a product with wheels drives on, in mm. */
export const ARENA_MM = 750;

/** Sideways grip counts this much against rolling, so that four wheels in two rows can still turn. */
const GRIP = 0.1;

export function wheelRadius(project: Project, instance: InstanceId): number | undefined {
  const part = project.instances.find((i) => i.id === instance)?.part_id;
  const setting = project.parts.find((p) => p.id === part)?.settings.wheel_radius;
  return setting?.kind === "measured" ? known(setting.value) : undefined;
}

export class Vehicle {
  readonly #wheels: { joint: string; radius: number; last: number }[];
  /** Wheels that no motor drives, which the floor turns. */
  readonly #free: { joint: string; radius: number }[];
  readonly #mechanism: Mechanism;
  readonly #up: Vector;
  /** Two directions along the floor, so that `#east` × `#north` is up. */
  readonly #east: Vector;
  readonly #north: Vector;
  /** For each motor that drives a wheel: how far that wheel rolls, in mm, for one degree of the motor. */
  readonly motors = new Map<InstanceId, number>();
  /** The circle on the floor that the wheels stay inside, which is what the walls stop. */
  #round: { at: [number, number]; r: number } | undefined;
  #at: [number, number] = [0, 0];
  #heading = 0;

  constructor(project: Project, mechanism: Mechanism, up: Vector) {
    this.#mechanism = mechanism;
    this.#up = scale(up, 1 / length(up));
    const east = cross(Math.abs(this.#up[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], this.#up);
    this.#east = scale(east, 1 / length(east));
    this.#north = cross(this.#up, this.#east);
    this.#wheels = [...mechanism.joints].flatMap((joint) => {
      // Its own motor, or that of the joint it is geared to.
      const [lead, ratio] = mechanism.lead(joint.id);
      const drive = [...mechanism.joints].find((j) => j.id === lead)?.driven_by;
      const radius = drive && wheelRadius(project, joint.child);
      if (drive && radius) this.motors.set(drive.motor, Math.abs(drive.ratio * ratio) * (Math.PI / 180) * radius);
      return radius ? [{ joint: joint.id, radius, last: mechanism.position(joint.id) }] : [];
    });
    const driven = new Set(this.#wheels.map((w) => w.joint));
    this.#free = [...mechanism.joints].flatMap((joint) => {
      const radius = driven.has(joint.id) ? undefined : wheelRadius(project, joint.child);
      return radius ? [{ joint: joint.id, radius }] : [];
    });
    const wheels = [...this.#wheels, ...this.#free].flatMap(({ joint, radius }) => {
      const line = mechanism.line(joint);
      return line?.turns ? [{ at: [dot(line.point, this.#east), dot(line.point, this.#north)], radius }] : [];
    });
    if (wheels.length) {
      const mean = (i: number) => wheels.reduce((sum, w) => sum + w.at[i]!, 0) / wheels.length;
      const at: [number, number] = [mean(0), mean(1)];
      this.#round = {
        at,
        r: Math.max(...wheels.map((w) => Math.hypot(w.at[0]! - at[0], w.at[1]! - at[1]) + w.radius)),
      };
    }
  }

  get drives() {
    return this.#wheels.length > 0;
  }

  /** Rolls as far as its wheels turned since the last step. True when it moved. */
  step(): boolean {
    // Least squares for (east, north, turn about up) with no slip at any wheel.
    const m = [
      [1e-9, 0, 0, 0],
      [0, 1e-9, 0, 0],
      [0, 0, 1e-9, 0],
    ];
    const ask = (row: [number, number, number], want: number, weight: number) => {
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 4; j++) m[i]![j]! += weight * row[i]! * (j < 3 ? row[j]! : want);
      }
    };
    let turned = false;
    /** How the ground passes under a wheel: which way it rolls, and how far off upright it is. */
    const under = (joint: string) => {
      const line = this.#mechanism.line(joint);
      if (!line?.turns) return;
      const forward = cross(line.axis, this.#up);
      const flat = length(forward);
      // A wheel that lies flat rolls nowhere.
      if (flat < 0.1) return;
      const along = scale(forward, 1 / flat);
      const side = cross(this.#up, along);
      // How a point here moves when the whole product turns by one radian.
      const spin = cross(this.#up, line.point);
      const row = (way: Vector): [number, number, number] => [
        dot(way, this.#east),
        dot(way, this.#north),
        dot(way, spin),
      ];
      return { flat, ahead: row(along), aside: row(side) };
    };
    for (const wheel of this.#wheels) {
      const position = this.#mechanism.position(wheel.joint);
      const rolled = (((position - wheel.last) * Math.PI) / 180) * wheel.radius;
      wheel.last = position;
      turned ||= rolled !== 0;
      const ground = under(wheel.joint);
      if (!ground) continue;
      ask(ground.ahead, rolled * ground.flat, 1);
      ask(ground.aside, 0, GRIP);
    }
    const free = this.#free.flatMap((wheel) => {
      const ground = under(wheel.joint);
      // It does not slide sideways either, so it holds against turning as the others do.
      if (ground) ask(ground.aside, 0, GRIP);
      return ground ? [{ ...wheel, ...ground }] : [];
    });
    if (!turned) return false;
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) {
        if (k === i) continue;
        const by = m[k]![i]! / m[i]![i]!;
        for (let j = i; j < 4; j++) m[k]![j]! -= by * m[i]![j]!;
      }
    }
    const [east, north, turn] = [0, 1, 2].map((i) => m[i]![3]! / m[i]![i]!) as [number, number, number];
    const [c, s] = [Math.cos(this.#heading), Math.sin(this.#heading)];
    this.#at = [this.#at[0] + c * east - s * north, this.#at[1] + s * east + c * north];
    this.#heading += turn;
    this.#keepIn();
    for (const { joint, radius, flat, ahead } of free) {
      const rolled = (ahead[0] * east + ahead[1] * north + ahead[2] * turn) / flat;
      this.#mechanism.move(joint, this.#mechanism.position(joint) + (rolled / radius) * (180 / Math.PI));
    }
    return true;
  }

  /** A wall stops it: it goes no further, and its wheels slip where they are. */
  #keepIn() {
    if (!this.#round) return;
    const { at, r } = this.#round;
    const [c, s] = [Math.cos(this.#heading), Math.sin(this.#heading)];
    const here = [this.#at[0] + c * at[0] - s * at[1], this.#at[1] + s * at[0] + c * at[1]];
    const room = Math.max(0, ARENA_MM - r);
    for (const i of [0, 1] as const) this.#at[i] += Math.max(-room, Math.min(room, here[i]!)) - here[i]!;
  }

  /** How everything has moved from where it started. */
  get pose(): Pose {
    const s = Math.sin(this.#heading / 2);
    const [x, y, z] = this.#up;
    return {
      at: add(scale(this.#east, this.#at[0]), scale(this.#north, this.#at[1])),
      turn: [x * s, y * s, z * s, Math.cos(this.#heading / 2)],
    };
  }

  /** How far it is from a point in the product's starting space to a wall, looking this way. */
  toWall(from: Vector, look: Vector): number {
    const { at, turn } = this.pose;
    const here = add(at, turnBy(turn, from));
    const way = turnBy(turn, look);
    let nearest = Number.POSITIVE_INFINITY;
    for (const axis of [this.#east, this.#north]) {
      const speed = dot(way, axis);
      if (Math.abs(speed) < 1e-6) continue;
      nearest = Math.min(nearest, Math.max(0, (Math.sign(speed) * ARENA_MM - dot(here, axis)) / speed));
    }
    return nearest;
  }
}
