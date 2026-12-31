// How far each joint can turn or slide before pieces go into each other.
import type { CadClient, Placing } from "@openform/cad";
import type { Joint, JointAt, Project } from "@openform/contracts";
import { known, Mechanism, movedBy, posesAt } from "@openform/twin";
import type { Mesh } from "./files";

/** How far apart the positions that are looked at are, in degrees or mm, and how many at most each way. */
const STEP = { turns: 2, slides: 1 };
const MOST_STEPS = 180;
const SWING_S = 300;

export interface Range {
  joint: Joint;
  turns: boolean;
  /** The ends that the joint has. A turning joint without one goes half way round. */
  lowest: number;
  highest: number;
  /** As far as it gets from where it is before something is in the way. */
  free: [number, number];
  /** What is in the way, each way, by the ids of two pieces. */
  hits: { at: number; pieces: [string, string]; others: "as they are" | "at their lowest" | "at their highest" }[];
}

/** The joints that move, with the ends that they are looked at between. */
export function ends(project: Project) {
  const mechanism = new Mechanism(project, [], new Set());
  return project.joints.flatMap((joint) => {
    const { moves } = joint;
    // A geared joint moves with the one that it follows, and is looked at with it.
    if (moves.motion === "fixed" || joint.follows) return [];
    const turns = moves.motion === "turns";
    const lowest = mechanism.within(joint.id, known(moves.lowest) ?? (turns ? -180 : 0));
    const highest = mechanism.within(joint.id, known(moves.highest) ?? (turns ? 180 : 0));
    return highest > lowest ? [{ joint, turns, lowest, highest }] : [];
  });
}

/**
 * Looks at each joint in both ways from where it is now. With `corners` it also does so with all
 * other joints at their lowest, and at their highest.
 */
export async function swing(
  client: CadClient,
  project: Project,
  meshes: Record<string, Mesh>,
  now: readonly JointAt[] = [],
  { corners = false, stop }: { corners?: boolean; stop?: AbortSignal } = {},
): Promise<{ ranges: Range[]; open: string[] }> {
  const joints = ends(project);
  const pieces = project.instances.filter((i) => i.place.state === "known" && meshes[i.part_id]);
  if (!joints.length || pieces.length < 2) return { ranges: [], open: [] };
  const mechanism = new Mechanism(project, [], new Set());
  const partIds = [...new Set(pieces.map((i) => i.part_id))];
  const others = corners
    ? (["as they are", "at their lowest", "at their highest"] as const)
    : (["as they are"] as const);
  const runs = joints.flatMap(({ joint, turns, lowest, highest }) => {
    const moving = movedBy(project, joint);
    return others.flatMap((rest) => {
      const at = joints.map((j) => ({
        joint_id: j.joint.id,
        position:
          rest === "at their lowest"
            ? j.lowest
            : rest === "at their highest"
              ? j.highest
              : (now.find((p) => p.joint_id === j.joint.id)?.position ?? 0),
      }));
      const from = Math.min(highest, Math.max(lowest, at.find((p) => p.joint_id === joint.id)?.position ?? 0));
      return [lowest, highest].map((to) => {
        const n = Math.min(MOST_STEPS, Math.ceil(Math.abs(to - from) / STEP[turns ? "turns" : "slides"]));
        const positions = Array.from({ length: n + 1 }, (_, k) => from + (n ? ((to - from) * k) / n : 0));
        const steps = positions.map((position): Placing[] => {
          const places = posesAt(project, [
            ...at.filter((p) => p.joint_id !== joint.id),
            { joint_id: joint.id, position },
          ]);
          return pieces.map((i) => places[i.id] as Placing);
        });
        const movers = pieces.flatMap((i, k) => (moving.has(i.id) ? [k] : []));
        // Pieces that different geared joints carry also move against each other.
        const by = (k: number) =>
          mechanism
            .chain((pieces[k] as (typeof pieces)[number]).id)
            .find((j) => j.moves.motion !== "fixed" && mechanism.lead(j.id)[0] === joint.id)?.id;
        const carriers = movers.map(by);
        const apart = movers.flatMap((a, n) =>
          movers.flatMap((b, m): [number, number][] => (m > n && carriers[n] !== carriers[m] ? [[a, b]] : [])),
        );
        return { joint, rest, to, positions, movers, apart, steps };
      });
    });
  });
  const found = await client.run(
    {
      job: "swing",
      parts: partIds.map((id) => {
        const { positions, triangles } = meshes[id] as Mesh;
        return { positions, triangles };
      }),
      pieces: pieces.map((i) => partIds.indexOf(i.part_id)),
      drawn: (() => {
        const places = posesAt(project, []);
        return pieces.map((i) => places[i.id] as Placing);
      })(),
      runs: runs.map(({ movers, apart, steps }) => ({ movers, apart, steps })),
    },
    SWING_S,
    stop,
  );
  const ranges = joints.map(({ joint, turns, lowest, highest }): Range => {
    const range: Range = { joint, turns, lowest, highest, free: [lowest, highest], hits: [] };
    for (const [n, run] of runs.entries()) {
      const hit = found.runs[n];
      if (run.joint !== joint || !hit) continue;
      const way = run.to === lowest ? 0 : 1;
      if (run.rest === "as they are") range.free[way] = run.positions[Math.max(0, hit.step - 1)] as number;
      range.hits.push({
        at: run.positions[hit.step] as number,
        pieces: hit.pieces.map((p) => pieces[p]?.id as string) as [string, string],
        others: run.rest,
      });
    }
    return range;
  });
  return { ranges, open: found.open.map((n) => pieces[n]?.id as string) };
}

/** Such as "Head hits Upper arm at -32°". */
export function hitText(project: Project, { turns }: Range, { at, pieces }: Range["hits"][number]) {
  const [a, b] = pieces.map((id) => project.instances.find((i) => i.id === id)?.name ?? id);
  return `${a} hits ${b} at ${Math.round(at)}${turns ? "°" : " mm"}`;
}
