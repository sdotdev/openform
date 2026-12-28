// Puts a piece somewhere else by hand, with everything that hangs on it.
import type { InstanceId, JointAt, Project, ProjectRecord } from "@openform/contracts";
import { carriedBy } from "./clash.ts";
import { Mechanism } from "./motion.ts";
import { after, length, type Pose, scale, type Turn, turnBy, type Vector } from "./space.ts";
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
