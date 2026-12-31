// A product with wheels rolls over a flat floor. A wheel is a driven joint whose
// moving piece has a part with a wheel_radius. The rest of the product rides along.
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
  readonly #mechanism: Mechanism;
  readonly #up: Vector;
  /** Two directions along the floor, so that `#east` × `#north` is up. */
  readonly #east: Vector;
  readonly #north: Vector;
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
      const [lead] = mechanism.lead(joint.id);
      const motor = [...mechanism.joints].find((j) => j.id === lead)?.driven_by;
      const radius = motor && wheelRadius(project, joint.child);
      return radius ? [{ joint: joint.id, radius, last: mechanism.position(joint.id) }] : [];
    });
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
    for (const wheel of this.#wheels) {
      const position = this.#mechanism.position(wheel.joint);
      const rolled = (((position - wheel.last) * Math.PI) / 180) * wheel.radius;
      wheel.last = position;
      turned ||= rolled !== 0;
      const line = this.#mechanism.line(wheel.joint);
      if (!line?.turns) continue;
      const forward = cross(line.axis, this.#up);
      const flat = length(forward);
      // A wheel that lies flat rolls nowhere.
      if (flat < 0.1) continue;
      const along = scale(forward, 1 / flat);
      const side = cross(this.#up, along);
      // How a point here moves when the whole product turns by one radian.
      const spin = cross(this.#up, line.point);
      ask([dot(along, this.#east), dot(along, this.#north), dot(along, spin)], rolled * flat, 1);
      ask([dot(side, this.#east), dot(side, this.#north), dot(side, spin)], 0, GRIP);
    }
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
    return true;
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
