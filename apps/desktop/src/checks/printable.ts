// Whether a part can be printed, read off its triangles. It stands as it was drawn, with z up.

import type { Mesh, Point } from "../cad/files";

/** What a part has to keep to. Common figures for an ordinary filament printer. */
export const LIMITS = { wall_mm: 1.2, clearance_mm: 0.3, bed_mm: 256, overhang_deg: 45 };
/** The rays times the triangles that are looked at, so that a fine mesh does not hold the window up. */
const WORK = 40_000_000;

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A base is taken to be this thick at most, and a piece that stands on it this tall at least. */
const BASE_MM = 8;
const TALL_MM = 40;

/**
 * How far something narrow stands above a wide base, or 0. Such a part is better
 * printed as two: the tall piece on its own, joined by a tab in a slot.
 */
function tall(positions: Float32Array, floor: number, [width, depth, height]: Point) {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if ((positions[i + 2] as number) <= floor + BASE_MM) continue;
    x0 = Math.min(x0, positions[i] as number);
    x1 = Math.max(x1, positions[i] as number);
    y0 = Math.min(y0, positions[i + 1] as number);
    y1 = Math.max(y1, positions[i + 1] as number);
  }
  // shortcut: one box around all that stands up, so two posts in far corners read as one wide thing.
  const narrow = (x1 - x0) * (y1 - y0) < 0.4 * width * depth;
  return narrow && height - BASE_MM >= TALL_MM ? height : 0;
}

export function printable({ positions, triangles }: Pick<Mesh, "positions" | "triangles">) {
  const at = (i: number): Point => [positions[3 * i] ?? 0, positions[3 * i + 1] ?? 0, positions[3 * i + 2] ?? 0];
  const faces: { a: Point; u: Point; v: Point; middle: Point; normal: Point; area: number }[] = [];
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => at(triangles[t + n] as number)) as [Point, Point, Point];
    for (const p of [a, b, c])
      for (const k of [0, 1, 2] as const) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
    const [u, v] = [minus(b, a), minus(c, a)];
    const n = cross(u, v);
    const length = Math.hypot(...n);
    if (length < 1e-9) continue;
    faces.push({
      a,
      u,
      v,
      middle: [0, 1, 2].map((k) => ((a[k] ?? 0) + (b[k] ?? 0) + (c[k] ?? 0)) / 3) as Point,
      normal: n.map((x) => x / length) as Point,
      area: length / 2,
    });
  }
  const size = minus(max, min);
  const steep = -Math.sin((LIMITS.overhang_deg * Math.PI) / 180) - 1e-3;
  const overhang = faces.reduce(
    (sum, f) => (f.normal[2] < steep && f.middle[2] > min[2] + 0.3 ? sum + f.area : sum),
    0,
  );

  // From the middle of a triangle straight into the material, to the face on the other side.
  // shortcut: every triangle is tried against every ray, and only so many rays. A tree of boxes would take them all.
  const every = Math.max(1, Math.ceil((faces.length * faces.length) / WORK));
  let wall = Infinity;
  for (let i = 0; i < faces.length; i += every) {
    const from = faces[i] as (typeof faces)[number];
    const way = from.normal.map((x) => -x) as Point;
    let near = Infinity;
    for (const face of faces) {
      // Only a face that looks the same way as the ray is the other side of a wall, and not the edge of a wedge.
      if (dot(face.normal, way) < 0.7) continue;
      const p = cross(way, face.v);
      const det = dot(face.u, p);
      if (Math.abs(det) < 1e-12) continue;
      const s = minus(from.middle, face.a);
      const x = dot(s, p) / det;
      if (x < -1e-6 || x > 1 + 1e-6) continue;
      const q = cross(s, face.u);
      const y = dot(way, q) / det;
      if (y < -1e-6 || x + y > 1 + 1e-6) continue;
      const far = dot(face.v, q) / det;
      if (far > 1e-4 && far < near) near = far;
    }
    wall = Math.min(wall, near);
  }
  return { size, overhang_mm2: overhang, wall_mm: wall, tall_mm: tall(positions, min[2], size) };
}
