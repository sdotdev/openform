// A change against a clash that somebody else thought of, such as an AI. openform
// words it itself, and judges it in a whole run like its own.
import type { Evidence, InstanceId, Joint, JointId, Project, ProjectRecord } from "@openform/contracts";
import { inMm, jointOf, pieceName } from "./clash.ts";
import { measure, type Outline, type Remembered } from "./contact.ts";
import {
  aboutShape,
  type Fix,
  FURTHEST,
  growsInto,
  judge,
  lookAtMove,
  NOISE,
  outlineOf,
  PRESSED,
  partOf,
  type Resized,
  ROOM,
  roomFor,
  type Search,
  shifted,
  standsStill,
  withRecords,
  withSize,
  withStop,
} from "./fixes.ts";
import { Mechanism } from "./motion.ts";
import { add, type Pose, type Vector } from "./space.ts";
import type { Setup } from "./twin.ts";

/** What is asked for, by the ids of the records. */
export interface Wish {
  /** Where a piece goes, in the product's space. What hangs on it comes along. */
  moves: { id: InstanceId; to: Vector }[];
  stops: { id: JointId; lowest?: number; highest?: number }[];
}

/** What it does to the project, in openform's own words. */
export type Change = Pick<Fix, "kind" | "text" | "changes" | "records" | "look_at">;

const same = (a: Vector, b: Vector) => a.every((n, m) => Math.abs(n - (b[m] as number)) < 1e-6);

/** The records for it, or what is wrong with it, in words that whoever asked can act on. */
export function proposed(project: Project, { moves, stops }: Wish, evidence: Evidence): Change | { wrong: string } {
  let now = project;
  const texts: string[] = [];
  const changes: Fix["changes"] = [];
  const look_at: string[] = [];
  const write = (records: ProjectRecord[]) => {
    now = withRecords(now, records);
  };
  for (const { id, to } of moves) {
    const piece = now.instances.find((i) => i.id === id);
    if (!piece) return { wrong: `There is no piece "${id}".` };
    if (piece.place.state !== "known") return { wrong: `${piece.name} has no place yet, so it cannot be moved.` };
    if (piece.held)
      return { wrong: `${piece.name} is held by something outside the product, such as a desk. Move another piece.` };
    if (!standsStill(now, id))
      return {
        wrong: `${piece.name} moves in the run, so where it stands follows from its joint. Move what holds it.`,
      };
    const by = to.map((n, m) => n - (piece.place.state === "known" ? (piece.place.at_mm[m] as number) : 0)) as Vector;
    const far = Math.hypot(...by);
    if (same(by, [0, 0, 0])) return { wrong: `${piece.name} is there already.` };
    if (far > FURTHEST) return { wrong: `That moves ${piece.name} ${inMm(far)}. The most is ${inMm(FURTHEST)}.` };
    const move = shifted(now, id, by);
    texts.push(`Move ${piece.name} to x ${to[0]}, y ${to[1]}, z ${to[2]} mm.`);
    changes.push(...move.changes);
    look_at.push(...lookAtMove(now, id));
    write(move.records);
  }
  for (const { id, lowest, highest } of stops) {
    for (const [end, stop] of [["lowest", lowest] as const, ["highest", highest] as const]) {
      if (stop === undefined) continue;
      const joint: Joint | undefined = jointOf(now, id);
      if (!joint) return { wrong: `There is no joint "${id}".` };
      if (joint.moves.motion === "fixed") return { wrong: `${joint.name} is fixed, so it has no ends.` };
      const { [end]: old, [end === "lowest" ? "highest" : "lowest"]: other } = joint.moves;
      const further = end === "lowest" ? 1 : -1;
      if (old.state === "known" && (stop - old.number) * further <= 0)
        return { wrong: `The ${end} position of ${joint.name} is ${old.number}. A new one has to be inside that.` };
      if (other.state === "known" && (other.number - stop) * further <= 0)
        return { wrong: `The two ends of ${joint.name} would be the wrong way round.` };
      const change = withStop(now, joint, end, stop, evidence);
      texts.push(change.text);
      changes.push(...change.changes);
      look_at.push(...change.look_at);
      write(change.records);
    }
  }
  if (!texts.length) return { wrong: "It changes nothing." };
  // Each record once, as it is after all of it.
  const records = [
    ...now.instances.flatMap((value): ProjectRecord[] =>
      project.instances.includes(value) ? [] : [{ record: "instance", value }],
    ),
    ...now.joints.flatMap((value): ProjectRecord[] =>
      project.joints.includes(value) ? [] : [{ record: "joint", value }],
    ),
  ];
  return { kind: moves.length ? "move_piece" : "stop_joint", text: texts.join(" "), changes, records, look_at };
}

const placeOf = (project: Project, id: InstanceId): Vector | undefined => {
  const place = project.instances.find((i) => i.id === id)?.place;
  return place?.state === "known" ? place.at_mm : undefined;
};

/**
 * Tries a change in a whole run. With `resized` the change is another shape of
 * that part. The run does not look at pieces that are joined, so whether it
 * puts one inside another is looked at here.
 */
export function tryChange(from: Search, change: Change, resized?: Resized): Fix {
  const { setup, pieces, moments, clash } = from;
  if (!clash) {
    const names = pieces.map((id) => pieceName(setup.project, id)).join(" and ");
    const tried = { seconds: setup.simulation.seconds, clashes: [], new_problems: [], contact_unsure: [] };
    return {
      ...change,
      works: false,
      why_not: `${names} do not touch in this run, so there is nothing to fix.`,
      tried,
    };
  }
  const records = withRecords(setup.project, change.records);
  const after = resized ? withSize({ ...setup, project: records }, resized) : { ...setup, project: records };
  const shape = (id: InstanceId): Outline =>
    outlineOf(partOf(after.project, id), after.shapes?.[partOf(after.project, id)]);
  const by = (id: InstanceId): Vector => {
    const [old, now] = [placeOf(setup.project, id), placeOf(after.project, id)];
    return old && now ? (now.map((n, m) => n - (old[m] as number)) as Vector) : [0, 0, 0];
  };
  const outlines = pieces.map(shape) as [Outline, Outline];
  const last: Remembered = { sides: new Map() };
  const moved = (pose: Pose, id: InstanceId): Pose => ({ ...pose, at: add(pose.at, by(id)) });
  const room = roomFor(after, pieces);
  const close =
    change.kind !== "stop_joint" &&
    moments.some(
      ({ a, b }) =>
        measure(outlines[0], moved(a, pieces[0]), outlines[1], moved(b, pieces[1]), last, true).distance < room - NOISE,
    );
  const look_at = [
    ...change.look_at,
    ...(resized ? aboutShape(setup.project, resized.part) : []),
    ...(clash.unsure ? [clash.unsure] : []),
    ...(close
      ? [`The two come closer than ${inMm(ROOM)} to each other, which is about what a home 3D printer is off.`]
      : []),
  ];
  const fix = judge(from, { ...change, look_at }, after);
  if (!fix.works) return fix;
  const inside = resized ? growsInto(from, after, resized.part.id) : meets(setup, shape, by);
  return inside
    ? { ...fix, works: false, why_not: "A piece would sit inside another one that it does not touch now." }
    : fix;
}

/** Whether two pieces that move apart from each other end further inside each other than they are now. */
function meets({ project, simulation }: Setup, shape: (id: InstanceId) => Outline, by: (id: InstanceId) => Vector) {
  const mechanism = new Mechanism(project, simulation.start, new Set());
  const placed = project.instances.flatMap(({ id }) => {
    const pose = mechanism.pose(id);
    const solids = shape(id);
    return pose && solids.bodies.length ? [{ solids, pose, by: by(id) }] : [];
  });
  return placed.some((a, n) =>
    placed.slice(n + 1).some((b) => {
      if (same(a.by, b.by)) return false;
      const after = measure(
        a.solids,
        { ...a.pose, at: add(a.pose.at, a.by) },
        b.solids,
        { ...b.pose, at: add(b.pose.at, b.by) },
        undefined,
        true,
      ).distance;
      return (
        after < -PRESSED && after < measure(a.solids, a.pose, b.solids, b.pose, undefined, true).distance - PRESSED
      );
    }),
  );
}
