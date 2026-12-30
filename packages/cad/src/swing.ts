// Moves pieces step by step and finds the first step at which two of them go into each other.
// On triangles, which is fast enough to do for every joint and while somebody drags one.
import type { Manifold, ManifoldToplevel } from "manifold-3d";
import { turned } from "./mesh-files.ts";
import type { Jobs, Placing, Swing } from "./wire.ts";

/** In mm³. Less than this more than the two share as drawn is what their triangles make by themselves. */
export const GROWN_MM3 = 1;

export function swing(wasm: ManifoldToplevel, { parts, pieces, drawn, runs }: Jobs["swing"]["ask"]): Swing {
  const bodies = parts.map(({ positions, triangles }) => {
    try {
      // `merge` joins the corners that two faces share. It throws when the triangles do not close.
      return new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: triangles }).merge());
    } catch {
      return undefined;
    }
  });
  const at = (piece: number, { at_mm, turn }: Placing): Manifold | undefined => {
    const [x, y, z] = turned(turn) as [number[], number[], number[]];
    // Column by column, as manifold takes it.
    const matrix = [0, 1, 2].flatMap((n) => [x[n], y[n], z[n], 0]) as number[];
    return bodies[pieces[piece] as number]?.transform([...matrix, ...at_mm, 1] as never);
  };
  const shared = (a: Manifold, b: Manifold) => {
    const [p, q] = [a.boundingBox(), b.boundingBox()];
    if (
      [0, 1, 2].some((n) => (p.min[n] as number) > (q.max[n] as number) || (q.min[n] as number) > (p.max[n] as number))
    )
      return 0;
    const both = a.intersect(b);
    const volume = both.volume();
    both.delete();
    return volume;
  };
  // Against the drawing, and not against where a run starts: a joint that was moved must not excuse an overlap.
  const before = new Map<string, number>();
  const asDrawn = (m: number, s: number) => {
    let mm3 = before.get(`${m} ${s}`);
    if (mm3 === undefined) {
      const [a, b] = [at(m, drawn[m] as Placing), at(s, drawn[s] as Placing)];
      mm3 = a && b ? shared(a, b) : 0;
      a?.delete();
      b?.delete();
      before.set(`${m} ${s}`, mm3);
    }
    return mm3;
  };
  const found = runs.map(({ movers, apart = [], steps }) => {
    const moving = new Set(movers);
    const still = pieces.map((_, n) => n).filter((n) => !moving.has(n));
    const first = steps[0] as Placing[];
    const held = new Map(still.map((n) => [n, at(n, first[n] as Placing)]));
    let hit: Swing["runs"][number] = null;
    for (const [step, places] of steps.entries()) {
      for (const m of movers) {
        const one = at(m, places[m] as Placing);
        if (!one) continue;
        for (const [s, other] of held) {
          if (!other) continue;
          const mm3 = shared(one, other);
          if (mm3 > GROWN_MM3 && mm3 > asDrawn(m, s) + GROWN_MM3) hit ??= { step, pieces: [m, s], mm3 };
        }
        one.delete();
      }
      for (const [m, s] of apart) {
        const [one, other] = [at(m, places[m] as Placing), at(s, places[s] as Placing)];
        const mm3 = one && other ? shared(one, other) : 0;
        if (mm3 > GROWN_MM3 && mm3 > asDrawn(m, s) + GROWN_MM3) hit ??= { step, pieces: [m, s], mm3 };
        one?.delete();
        other?.delete();
      }
      if (hit) break;
    }
    for (const body of held.values()) body?.delete();
    return hit;
  });
  const open = pieces.flatMap((part, n) => (bodies[part] ? [] : [n]));
  for (const body of bodies) body?.delete();
  return { runs: found, open };
}
