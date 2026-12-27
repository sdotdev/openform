import type { Evidence, Geometry } from "@openform/contracts";
import type { Mesh, Point } from "./mesh.ts";
import { checkPieces } from "./pieces.ts";

/** The volume of a closed shape, where it balances, and its moments about that point. */
export interface Solid {
  volume: number;
  /** The area of its surface, in mm². */
  area: number;
  centre: Point;
  /** About x, y and z through the centre, in mm⁵. */
  moments: Point;
  /** The positive integrals of xy, xz and yz, in mm⁵. */
  products: Point;
}

/** Corners closer than this, in mm, are one corner. */
const SAME = 1e-5;

/**
 * Measures a closed shape, whatever its form, by adding up a pyramid under each
 * triangle. `touching` is how far, in mm, separate lumps may cut into each other
 * by accident, because their curves were made flat.
 */
export function measureSolid({ positions, triangles }: Mesh, touching = 1e-3): Solid {
  if (triangles.length % 3 || positions.length % 3) throw new Error("The shape is damaged: a corner is missing.");
  const corner = (i: number): Point => {
    const at = 3 * (triangles[i] as number);
    const p: Point = [positions[at] as number, positions[at + 1] as number, positions[at + 2] as number];
    if (!p.every(Number.isFinite)) throw new Error("The shape is damaged: a corner has no place.");
    return p;
  };
  // Measuring from a corner of the shape keeps small parts exact far from the origin.
  const from: Point = triangles.length ? corner(0) : [0, 0, 0];
  const ids = new Map<string, number>();
  /** Each place gets one number, because CAD engines repeat the corners that faces share. */
  const placeOf = Array.from({ length: positions.length / 3 }, (_, at) => {
    const name = [0, 1, 2].map((k) => Math.round((positions[3 * at + k] as number) / SAME)).join();
    const id = ids.get(name) ?? ids.size;
    ids.set(name, id);
    return id;
  });
  const edges = new Map<number, number>();
  const faces = new Set<string>();
  /** The first triangle of the closed piece that each triangle belongs to. */
  const piece = Array.from({ length: triangles.length / 3 }, (_, t) => t);
  const firstOf = (t: number): number => {
    let at = t;
    while (piece[at] !== at) {
      piece[at] = piece[piece[at] as number] as number;
      at = piece[at] as number;
    }
    return at;
  };
  const seen = new Map<number, number>();
  let [volume, area] = [0, 0];
  const first = [0, 0, 0];
  const second = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < triangles.length; i += 3) {
    const [p, q, r] = [i, i + 1, i + 2].map((k) => placeOf[triangles[k] as number] as number) as Point;
    const face = p < q && p < r ? [p, q, r] : q < r ? [q, r, p] : [r, p, q];
    if (p !== q && q !== r && r !== p && faces.size === faces.add(face.join()).size) {
      throw new Error("The shape has the same face twice, so it cannot be weighed. Remove the copy in the CAD model.");
    }
    const at = [corner(i), corner(i + 1), corner(i + 2)] as const;
    // Each edge must be passed once each way, or the shape has a hole.
    for (let k = 0; k < 3; k++) {
      const [a, b] = [i + k, i + ((k + 1) % 3)].map((c) => placeOf[triangles[c] as number] as number) as [
        number,
        number,
      ];
      if (a === b) continue;
      const edge = Math.min(a, b) * ids.size + Math.max(a, b);
      edges.set(edge, (edges.get(edge) ?? 0) + (a < b ? 1 : -1));
      const neighbour = seen.get(edge);
      if (neighbour === undefined) seen.set(edge, i / 3);
      else piece[firstOf(i / 3)] = firstOf(neighbour);
    }
    const [a, b, c] = at.map((p) => minus(p, from)) as [Point, Point, Point];
    const six = dot(a, cross(b, c));
    volume += six / 6;
    area += Math.hypot(...cross(minus(b, a), minus(c, a))) / 2;
    for (let k = 0; k < 3; k++) (first[k] as number) += (six / 24) * (n(a, k) + n(b, k) + n(c, k));
    PAIRS.forEach(([j, k], at) => {
      const sum = (n(a, j) + n(b, j) + n(c, j)) * (n(a, k) + n(b, k) + n(c, k));
      second[at] = n(second, at) + (six / 120) * (sum + n(a, j) * n(a, k) + n(b, j) * n(b, k) + n(c, j) * n(c, k));
    });
  }
  if ([...edges.values()].some((n) => n !== 0)) throw new Error("The shape is not closed, so it cannot be weighed.");
  const pieces = new Map<number, (readonly [Point, Point, Point])[]>();
  piece.forEach((_, t) => {
    const own = pieces.get(firstOf(t)) ?? [];
    own.push([corner(3 * t), corner(3 * t + 1), corner(3 * t + 2)]);
    pieces.set(firstOf(t), own);
  });
  checkPieces([...pieces.values()], touching);
  if (!(volume > 0)) throw new Error("The shape is empty or inside out, so it cannot be weighed.");
  const c = first.map((v) => v / volume) as Point;
  const [xx, yy, zz, xy, xz, yz] = PAIRS.map(([j, k], at) => n(second, at) - volume * n(c, j) * n(c, k)) as Six;
  return {
    volume,
    area,
    centre: [c[0] + from[0], c[1] + from[1], c[2] + from[2]],
    moments: [yy + zz, xx + zz, xx + yy],
    products: [xy, xz, yz],
  };
}

type Six = [number, number, number, number, number, number];
/** xx, yy, zz, xy, xz and yz. */
const PAIRS = [
  [0, 0],
  [1, 1],
  [2, 2],
  [0, 1],
  [0, 2],
  [1, 2],
] as const;
const n = (list: ArrayLike<number>, at: number) => list[at] as number;
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * A part's geometry, ready for its record.
 *
 * Flat triangles cut the corners off curves, so say how far they may be from the
 * true surface, in mm, as the CAD engine was asked. The volume then has a range.
 */
export function geometryOf(mesh: Mesh, tolerance_mm: number, date: string): Geometry {
  if (!(tolerance_mm >= 0)) throw new RangeError("Say how far the triangles may be from the true surface, in mm.");
  const { volume, area, centre, moments, products } = measureSolid(mesh, 2 * tolerance_mm + 1e-3);
  const give = area * tolerance_mm;
  const evidence: Evidence = { supplied_by: "openform", obtained: "calculated", source: "The shape of the part", date };
  return {
    volume: {
      state: "known",
      number: volume,
      unit: "mm3",
      ...(give > 0 && { range: { low: Math.max(0, volume - give), high: volume + give } }),
      evidence,
    },
    centre: { state: "known", at_mm: centre, evidence },
    volume_inertia: { state: "known", moments, products, evidence },
  };
}
