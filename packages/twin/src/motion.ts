// Where every piece is, from the position of each joint.
import type { Joint, JointAt, JointId, Project } from "@openform/contracts";
import { about, after, type Pose, STILL, turnBy, type Vector } from "./space.ts";
import { known } from "./values.ts";

interface Moving {
  joint: Joint;
  position: number;
  lowest: number | undefined;
  highest: number | undefined;
}

export class Mechanism {
  readonly #joints = new Map<JointId, Moving>();
  /** The joint that carries each piece. */
  readonly #carrier = new Map<string, Joint>();
  readonly #places = new Map<string, Pose>();
  readonly #poses = new Map<string, Pose>();

  constructor(project: Project, start: readonly JointAt[], limits: Set<string>) {
    for (const { id, name, place } of project.instances) {
      if (place.state === "known") this.#places.set(id, { at: place.at_mm, turn: place.turn });
      else limits.add(`Where ${name} sits is not known, so it is not drawn or checked for contact.`);
    }
    for (const joint of project.joints) {
      this.#carrier.set(joint.child, joint);
      const { moves } = joint;
      if (moves.motion === "fixed") continue;
      const lowest = known(moves.lowest);
      const highest = known(moves.highest);
      if (lowest === undefined || highest === undefined) {
        limits.add(`Where ${joint.name} stops is not known, so nothing stops it there.`);
      }
      const moving = { joint, position: 0, lowest, highest };
      moving.position = clamp(moving, start.find((s) => s.joint_id === joint.id)?.position ?? 0);
      this.#joints.set(joint.id, moving);
    }
  }

  get joints(): Iterable<Joint> {
    return [...this.#joints.values()].map((m) => m.joint);
  }

  position(id: JointId): number {
    return this.#joints.get(id)?.position ?? 0;
  }

  /** The nearest position within its stops. */
  within(id: JointId, position: number): number {
    const moving = this.#joints.get(id);
    return moving ? clamp(moving, position) : 0;
  }

  move(id: JointId, position: number) {
    const moving = this.#joints.get(id);
    if (!moving || moving.position === position) return;
    moving.position = position;
    this.#poses.clear();
  }

  /** How everything on `piece` has moved since all joints were at zero. */
  #moved(piece: string): Pose {
    // Up to the first that is worked out already, and then down again. Chains can be long.
    const way: Joint[] = [];
    let top = piece;
    while (!this.#poses.has(top)) {
      const joint = this.#carrier.get(top);
      if (!joint) break;
      way.push(joint);
      top = joint.parent;
    }
    let pose = this.#poses.get(top) ?? STILL;
    for (const { id, child, moves } of way.reverse()) {
      const position = this.position(id);
      if (moves.motion === "turns") pose = after(pose, about(moves.about_mm, moves.axis, position));
      else if (moves.motion === "slides") {
        const [x, y, z] = moves.axis;
        pose = after(pose, { at: [x * position, y * position, z * position], turn: STILL.turn });
      }
      this.#poses.set(child, pose);
    }
    return pose;
  }

  /** Undefined when nobody has placed it yet. */
  pose(piece: string): Pose | undefined {
    const place = this.#places.get(piece);
    return place && after(this.#moved(piece), place);
  }

  placed(): string[] {
    return [...this.#places.keys()];
  }

  /** The line a joint moves about or along, as it is now. */
  line(id: JointId): { turns: boolean; point: Vector; axis: Vector } | undefined {
    const joint = this.#joints.get(id)?.joint;
    if (!joint || joint.moves.motion === "fixed") return undefined;
    const parent = this.#moved(joint.parent);
    const turns = joint.moves.motion === "turns";
    const point =
      joint.moves.motion === "turns" ? after(parent, { at: joint.moves.about_mm, turn: STILL.turn }).at : parent.at;
    return { turns, point, axis: turnBy(parent.turn, joint.moves.axis) };
  }

  /** The joints between a piece and what holds it, nearest first. */
  chain(piece: string): Joint[] {
    const found: Joint[] = [];
    for (let j = this.#carrier.get(piece); j; j = this.#carrier.get(j.parent)) found.push(j);
    return found;
  }
}

function clamp({ lowest, highest }: Moving, position: number) {
  return Math.min(highest ?? Number.POSITIVE_INFINITY, Math.max(lowest ?? Number.NEGATIVE_INFINITY, position));
}
