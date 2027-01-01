// What a person works on a part, a stick, a cap, a shaft or a lever, is a solid of its own in the
// part's shape. This finds its triangles, so that the view can move it and leave the rest.
import type { Mesh3d } from "./scene";

export interface Split {
  still: Mesh3d;
  moving: Mesh3d;
  /** The middle of its underside, about which it turns, in the part's own mm. */
  pivot: [number, number, number];
}

/** The highest of the solids that does not reach the lowest point. None when the shape is one solid. */
export function splitMoving(mesh: Mesh3d): Split | undefined {
  const { positions, triangles, colours } = mesh;
  // Corners in the same place are one: each face of a solid has its own.
  const places = new Map<string, number>();
  const corner = new Int32Array(positions.length / 3);
  const up: number[] = [];
  for (let n = 0; n < corner.length; n++) {
    const key = [0, 1, 2].map((k) => Math.round((positions[3 * n + k] as number) * 1000)).join(" ");
    let at = places.get(key);
    if (at === undefined) {
      at = up.push(up.length) - 1;
      places.set(key, at);
    }
    corner[n] = at;
  }
  const root = (n: number): number => {
    while (up[n] !== n) n = up[n] = up[up[n] as number] as number;
    return n;
  };
  const of = (t: number) => corner[triangles[t] as number] as number;
  for (let t = 0; t < triangles.length; t += 3) {
    for (const next of [of(t + 1), of(t + 2)]) up[root(next)] = root(of(t));
  }
  const boxes = new Map<number, { min: number[]; max: number[] }>();
  for (let t = 0; t < triangles.length; t++) {
    const id = root(of(t));
    const box = boxes.get(id) ?? { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let k = 0; k < 3; k++) {
      const value = positions[3 * (triangles[t] as number) + k] as number;
      box.min[k] = Math.min(box.min[k] as number, value);
      box.max[k] = Math.max(box.max[k] as number, value);
    }
    boxes.set(id, box);
  }
  const floor = Math.min(...[...boxes.values()].map((b) => b.min[2] as number));
  const [top] = [...boxes]
    .filter(([, b]) => (b.min[2] as number) > floor + 0.5)
    .sort((a, b) => (b[1].max[2] as number) - (a[1].max[2] as number));
  if (!top) return undefined;
  const [id, { min, max }] = top;
  // Each colour keeps its place in the list, so that the materials of the whole go with both.
  const halves = [false, true].map((wanted) => {
    const kept: number[] = [];
    let first = 0;
    const counts = colours.map(({ triangles: count, colour }) => {
      const before = kept.length;
      for (let t = 3 * first; t < 3 * (first + count); t += 3) {
        if ((root(of(t)) === id) !== wanted) continue;
        kept.push(triangles[t] as number, triangles[t + 1] as number, triangles[t + 2] as number);
      }
      first += count;
      return { triangles: (kept.length - before) / 3, colour };
    });
    return { ...mesh, triangles: new Uint32Array(kept), colours: counts };
  }) as [Mesh3d, Mesh3d];
  return {
    still: halves[0],
    moving: halves[1],
    pivot: [
      ((min[0] as number) + (max[0] as number)) / 2,
      ((min[1] as number) + (max[1] as number)) / 2,
      min[2] as number,
    ],
  };
}
