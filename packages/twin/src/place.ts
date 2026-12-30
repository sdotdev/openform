// Puts a piece somewhere else by hand, with everything that hangs on it.
import type { Instance, InstanceId, Joint, JointAt, PartId, Project, ProjectRecord } from "@openform/contracts";
import { carriedBy } from "./clash.ts";
import { Mechanism } from "./motion.ts";
import { add, after, length, minus, type Pose, scale, type Turn, turnBy, type Vector } from "./space.ts";
import type { Frame } from "./twin.ts";

/** How exactly a place is written, so that no figure ends in 0.30000000000000004. */
const round = (n: number, digits: number) => Number(n.toFixed(digits)) + 0;
const at = (v: Vector) => v.map((n) => round(n, 3)) as Vector;
const unit = (v: number[]) => {
  const size = Math.hypot(...v);
  return v.map((n) => n / size);
};

function back({ at, turn: [x, y, z, w] }: Pose): Pose {
  const turn: Turn = [-x, -y, -z, w];
  return { at: turnBy(turn, scale(at, -1)), turn };
}

/**
 * What to write so that the piece stands there. All that hangs on it comes
 * along, and so do the lines that those pieces turn about. The line that the
 * piece itself turns about stays, because it belongs to what holds it.
 */
export function putAt(project: Project, id: InstanceId, to: Pose): ProjectRecord[] {
  const piece = project.instances.find((i) => i.id === id);
  if (!piece) return [];
  const from = piece.place.state === "known" ? { at: piece.place.at_mm, turn: piece.place.turn } : undefined;
  // Where a piece without a place stood is not known, so nothing can come along with it.
  const move = from && after(to, back(from));
  const all = move ? carriedBy(project, id) : new Set([id]);
  const records: ProjectRecord[] = [];
  for (const instance of project.instances) {
    if (!all.has(instance.id)) continue;
    const { place } = instance;
    const next =
      instance.id === id
        ? to
        : move && place.state === "known"
          ? after(move, { at: place.at_mm, turn: place.turn })
          : undefined;
    if (!next) continue;
    records.push({
      record: "instance",
      value: { ...instance, place: { state: "known", at_mm: at(next.at), turn: unit(next.turn) as Turn } },
    });
  }
  if (!move) return records;
  for (const joint of project.joints) {
    const { moves } = joint;
    if (!all.has(joint.parent) || moves.motion === "fixed") continue;
    const turned = turnBy(move.turn, moves.axis);
    const axis = scale(turned, 1 / length(turned));
    records.push({
      record: "joint",
      value: {
        ...joint,
        moves:
          moves.motion === "turns"
            ? { ...moves, axis, about_mm: at(after(move, { at: moves.about_mm, turn: [0, 0, 0, 1] }).at) }
            : { ...moves, axis },
      },
    });
  }
  return records;
}

/** Where every piece is with the joints at these positions. Joints that are not named are at zero, or at their nearest limit. */
export function posesAt(project: Project, joints: readonly JointAt[]): Frame["places"] {
  const mechanism = new Mechanism(project, joints, new Set());
  return Object.fromEntries(
    project.instances.flatMap(({ id }) => {
      const pose = mechanism.pose(id);
      return pose ? [[id, { at_mm: pose.at, turn: pose.turn }]] : [];
    }),
  );
}

export interface Box {
  min: Vector;
  max: Vector;
}

/**
 * Moves pieces by so many mm each. What hangs on a piece that moves comes along,
 * unless it has a move of its own. A joint's line goes with the piece that it carries.
 */
export function shift(project: Project, by: ReadonlyMap<InstanceId, Vector>) {
  const carrier = new Map(project.joints.map((j) => [j.child, j.parent]));
  const of = (id: InstanceId | undefined): Vector | undefined => {
    while (id !== undefined && !by.has(id)) id = carrier.get(id);
    return id === undefined ? undefined : by.get(id);
  };
  const instances: Instance[] = [];
  const joints: Joint[] = [];
  for (const instance of project.instances) {
    const move = of(instance.id);
    const { place } = instance;
    if (!move?.some(Boolean) || place.state !== "known") continue;
    instances.push({ ...instance, place: { ...place, at_mm: at(add(place.at_mm, move)) } });
  }
  for (const joint of project.joints) {
    const move = of(joint.child);
    const { moves } = joint;
    if (!move?.some(Boolean) || moves.motion !== "turns") continue;
    joints.push({ ...joint, moves: { ...moves, about_mm: at(add(moves.about_mm, move)) } });
  }
  return { instances, joints };
}

/** A point this near a face of a shape, in mm or in shares of its length, is fixed to that face. */
const NEAR = { mm: 12, share: 0.1 };

/**
 * Where a point that was fixed to the old shape is on the new one, in the part's own directions.
 * Near a face it keeps its distance to that face, as an arm's end does. Farther in it
 * stays, because new code keeps what is inside a shape at the same figures.
 * shortcut: the box stands for the shape. Named points on a shape would say it exactly.
 */
function onNew(point: Vector, was: Box, is: Box): Vector {
  return point.map((p, n) => {
    const [low, high] = [was.min[n] as number, was.max[n] as number];
    const near = Math.max(NEAR.mm, (high - low) * NEAR.share);
    const [toLow, toHigh] = [Math.abs(p - low), Math.abs(high - p)];
    if (Math.min(toLow, toHigh) > near || toLow === toHigh) return p;
    return p + (toLow < toHigh ? (is.min[n] as number) - low : (is.max[n] as number) - high);
  }) as Vector;
}

/**
 * When the shape of a part changes, what hangs on its pieces stays where it was
 * fixed to them: a longer arm takes the head along. `middleOf` gives the middle
 * of a piece that is screwed on, where its shape is known.
 */
export function refit(
  project: Project,
  partId: PartId,
  was: Box,
  is: Box,
  middleOf: (piece: Instance) => Vector | undefined = () => undefined,
) {
  let now = project;
  const changed = { instances: new Map<InstanceId, Instance>(), joints: new Map<string, Joint>() };
  for (const { id, part_id } of project.instances) {
    if (part_id !== partId) continue;
    for (const held of project.joints.filter((j) => j.parent === id)) {
      const parent = now.instances.find((i) => i.id === id);
      const child = now.instances.find((i) => i.id === held.child);
      const joint = now.joints.find((j) => j.id === held.id) as Joint;
      if (parent?.place.state !== "known" || child?.place.state !== "known") continue;
      const fixedAt = joint.moves.motion === "turns" ? joint.moves.about_mm : (middleOf(child) ?? child.place.at_mm);
      const [x, y, z, w] = parent.place.turn;
      const own = turnBy([-x, -y, -z, w], minus(fixedAt, parent.place.at_mm));
      const move = at(turnBy(parent.place.turn, minus(onNew(own, was, is), own)));
      const next = shift(now, new Map([[child.id, move]]));
      for (const i of next.instances) changed.instances.set(i.id, i);
      for (const j of next.joints) changed.joints.set(j.id, j);
      now = {
        ...now,
        instances: now.instances.map((i) => changed.instances.get(i.id) ?? i),
        joints: now.joints.map((j) => changed.joints.get(j.id) ?? j),
      };
    }
  }
  return { instances: [...changed.instances.values()], joints: [...changed.joints.values()] };
}

/** A piece's box in the product's directions, from the box of its shape. */
export function boxAt({ min, max }: Box, { at: where, turn }: Pose): Box {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((n) =>
    add(where, turnBy(turn, [0, 1, 2].map((a) => (n & (1 << a) ? max[a] : min[a])) as Vector)),
  );
  return {
    min: [0, 1, 2].map((a) => Math.min(...corners.map((c) => c[a] as number))) as Vector,
    max: [0, 1, 2].map((a) => Math.max(...corners.map((c) => c[a] as number))) as Vector,
  };
}

/** Joints whose two pieces stand apart by their boxes, so that nothing can hold one on the other. */
export function comeApart(project: Project, boxOf: (piece: Instance) => Box | undefined) {
  return project.joints.flatMap(({ parent, child }) => {
    const [one, two] = [parent, child].map((id) => project.instances.find((i) => i.id === id));
    const [a, b] = [one && boxOf(one), two && boxOf(two)];
    if (!one || !two || !a || !b) return [];
    const gap = Math.hypot(
      ...[0, 1, 2].map((n) =>
        Math.max(0, (a.min[n] as number) - (b.max[n] as number), (b.min[n] as number) - (a.max[n] as number)),
      ),
    );
    return gap > 1 ? [{ piece: two.name, joined_to: one.name, gap_mm: round(gap, 1) }] : [];
  });
}
