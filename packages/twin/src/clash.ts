// Says in plain words where two pieces hit each other in a run.
import type { InstanceId, Joint, JointId, Project } from "@openform/contracts";
import type { Vector } from "./space.ts";
import type { Frame } from "./twin.ts";

export interface Clash {
  /** The two pieces, in order of id. */
  pieces: [InstanceId, InstanceId];
  /** When they first touched. */
  seconds: number;
  /** The joint that moved then, and where it was in degrees or mm. Absent when they touch from the start. */
  joint?: { joint_id: JointId; position: number };
  /** Where they first touched, in the product's space. */
  at_mm: Vector;
  /** How far they went into each other, at least. Parts are cut into simple solids, and each pair is measured alone. */
  deepest_mm: number;
  now: boolean;
  /** Such as "Arm hits Lid after 0.61 s, when Shoulder is at 31.3 degrees." */
  text: string;
  /** Where, how far, and how often. */
  more: string;
  /** Why the clash itself may be wrong. Show it with the clash. */
  unsure?: string;
}

export const inMm = (n: number) => `${Number(n.toFixed(n < 1 ? 2 : 1))} mm`;
export const inUnit = (n: number, turns: boolean) => `${Number(n.toFixed(1))} ${turns ? "degrees" : "mm"}`;

export const pieceName = ({ instances }: Project, id: InstanceId) => instances.find((i) => i.id === id)?.name ?? id;
export const jointOf = ({ joints }: Project, id: JointId) => joints.find((j) => j.id === id);
/** Both ways round are the same two pieces. */
export const samePieces = (a: readonly string[], b: readonly string[]) => a.every((id) => b.includes(id));

/** Every two pieces that touched in this run, the first to touch first. */
export function clashes(project: Project, frame: Frame): Clash[] {
  const found = frame.touches.map(({ pieces, now, first, times, deepest_mm }): Clash => {
    const joint = first.joint && jointOf(project, first.joint.joint_id);
    // The one that the joint moves is the one that hits.
    const movers = joint ? movedBy(project, joint) : new Set<string>();
    const [one, two] = !movers.has(pieces[0]) && movers.has(pieces[1]) ? [pieces[1], pieces[0]] : pieces;
    const names = [pieceName(project, one), pieceName(project, two)];
    const text =
      joint && first.joint
        ? `${names[0]} hits ${names[1]} after ${Number(first.seconds.toFixed(2))} s, when ${joint.name} is at ${inUnit(first.joint.position, joint.moves.motion === "turns")}.`
        : `${names[0]} and ${names[1]} touch from the start.`;
    const [x, y, z] = first.at_mm.map((n) => Number(n.toFixed(1)) + 0);
    const where = `They meet at x ${x}, y ${y}, z ${z} mm.`;
    const deep = deepest_mm >= 0.05 ? ` They go at least ${inMm(deepest_mm)} into each other.` : "";
    const often = times > 1 ? ` This happens ${times} times.` : "";
    const rough = pieces.filter((id) => frame.contact_unsure.includes(id)).map((id) => pieceName(project, id));
    return {
      pieces,
      seconds: first.seconds,
      ...(first.joint && { joint: first.joint }),
      at_mm: first.at_mm,
      deepest_mm,
      now,
      text,
      more: `${where}${deep}${often}`,
      ...(rough.length > 0 && {
        unsure: `This may be wrong, because the shape that openform uses for ${rough.join(" and ")} may be too far from the real one.`,
      }),
    };
  });
  return found.sort((a, b) => a.seconds - b.seconds);
}

/** Every piece that a joint moves, with what the joints geared to it move. */
export function movedBy(project: Project, joint: Joint): Set<InstanceId> {
  const geared = new Set([joint.id]);
  for (const id of geared) for (const j of project.joints) if (j.follows?.joint === id) geared.add(j.id);
  return new Set(project.joints.filter((j) => geared.has(j.id)).flatMap((j) => [...carriedBy(project, j.child)]));
}

/** A piece, and everything that hangs on it. */
export function carriedBy({ joints }: Project, piece: InstanceId): Set<InstanceId> {
  const all = new Set([piece]);
  // A set also gives what is added on the way.
  for (const id of all) for (const { parent, child } of joints) if (parent === id) all.add(child);
  return all;
}
