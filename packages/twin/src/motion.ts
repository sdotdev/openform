// Where every piece is, from the position of each joint.
import type { Joint, JointAt, JointId, Project } from "@openform/contracts";
import { wheelRadius } from "./drive.ts";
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
      // A wheel goes round and round, so that it has no stops says nothing.
      if ((lowest === undefined || highest === undefined) && !wheelRadius(project, joint.child)) {
        limits.add(`Where ${joint.name} stops is not known, so nothing stops it there.`);
      }
      const moving = { joint, position: 0, lowest, highest };
      this.#joints.set(joint.id, moving);
    }
    // A geared joint's stops are stops of the one that it follows, too.
    for (const { joint, lowest, highest } of this.#joints.values()) {
      const [lead, ratio] = this.lead(joint.id);
      const moving = this.#joints.get(lead);
      if (!moving || lead === joint.id) continue;
      const [low, high] = ratio > 0 ? [lowest, highest] : [highest, lowest];
      if (low !== undefined) moving.lowest = Math.max(moving.lowest ?? Number.NEGATIVE_INFINITY, low / ratio);
      if (high !== undefined) moving.highest = Math.min(moving.highest ?? Number.POSITIVE_INFINITY, high / ratio);
      if (moving.joint.driven_by) {
        // shortcut: gears pass motion only. Pass torques too when a check needs them.
        limits.add(`What ${joint.name} carries is not counted as load on the motor of ${moving.joint.name}.`);
      }
    }
    for (const moving of this.#joints.values()) moving.position = clamp(moving, 0);
    // A position given for a geared joint counts only when none is given for the one that it follows.
    const given = new Set(start.map((s) => s.joint_id));
    for (const { joint_id, position } of start) {
      const [lead] = this.lead(joint_id);
      if (lead === joint_id || !given.has(lead)) this.move(joint_id, this.within(joint_id, position));
    }
  }

  /** The joint that this one gets its position from, itself when it is not geared, and by what ratio. */
  lead(id: JointId): [JointId, number] {
    let ratio = 1;
    let at = id;
    for (let follows = this.#joints.get(at)?.joint.follows; follows; follows = this.#joints.get(at)?.joint.follows) {
      ratio *= follows.ratio;
      at = follows.joint;
    }
    return [at, ratio];
  }

  get joints(): Iterable<Joint> {
    return [...this.#joints.values()].map((m) => m.joint);
  }

  position(id: JointId): number {
    const [lead, ratio] = this.lead(id);
    return (this.#joints.get(lead)?.position ?? 0) * ratio + 0;
  }

  /** The nearest position within its stops, and those of the joints geared to it. */
  within(id: JointId, position: number): number {
    const [lead, ratio] = this.lead(id);
    const moving = this.#joints.get(lead);
    return moving ? clamp(moving, position / ratio) * ratio + 0 : 0;
  }

  /** Moving a geared joint moves the one that it follows. */
  move(id: JointId, position: number) {
    const [lead, ratio] = this.lead(id);
    const moving = this.#joints.get(lead);
    if (!moving || moving.position === position / ratio) return;
    moving.position = position / ratio;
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
