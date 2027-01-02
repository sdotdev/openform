// The parts to print, laid out on a print bed as a slicer's "arrange" does. Slicers nest the
// outlines (libnest2d); here boxes are packed in rows, which is enough for a few parts.

import { LIMITS } from "../checks/printable";
import type { Point } from "./files";

/** Between two parts and from the edge of the bed, in mm. PrusaSlicer leaves 6. */
export const GAP_MM = 6;
export const BED_MM = LIMITS.bed_mm;
/** From one plate's corner to the next one's, side by side. Bambu Studio leaves a fifth of a plate between them. */
export const PLATE_STEP_MM = BED_MM * 1.2;

type Quat = [number, number, number, number];
const HALF = Math.SQRT1_2;
/** As drawn, on its back, and on each of the four sides. */
const WAYS: Quat[] = [
  [0, 0, 0, 1],
  [1, 0, 0, 0],
  [HALF, 0, 0, HALF],
  [-HALF, 0, 0, HALF],
  [0, HALF, 0, HALF],
  [0, -HALF, 0, HALF],
];

/** `q` applied to the point. */
export function turned([x, y, z]: Point, [a, b, c, w]: Quat): Point {
  const tx = 2 * (b * z - c * y);
  const ty = 2 * (c * x - a * z);
  const tz = 2 * (a * y - b * x);
  return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx];
}

/** `first`, then `then`. */
function after(then: Quat, first: Quat): Quat {
  const [a, b, c, d] = then;
  const [e, f, g, h] = first;
  return [
    d * e + a * h + b * g - c * f,
    d * f - a * g + b * h + c * e,
    d * g + a * f - b * e + c * h,
    d * h - a * e - b * f - c * g,
  ];
}

interface Shape {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
}

/** The box around a shape that is turned, and the area that would need support there. */
function stand({ positions, triangles }: Shape, way: Quat) {
  const points: Point[] = [];
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const p = turned([positions[i] as number, positions[i + 1] as number, positions[i + 2] as number], way);
    points.push(p);
    for (const k of [0, 1, 2] as const) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  const steep = Math.sin((LIMITS.overhang_deg * Math.PI) / 180) + 1e-3;
  let overhang = 0;
  let flat = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => points[triangles[t + n] as number] as Point) as [Point, Point, Point];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Point;
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as Point;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n);
    if (length < 1e-9 || (n[2] as number) / length > -steep) continue;
    if (Math.max(a[2], b[2], c[2]) <= min[2] + 0.3) flat += length / 2;
    else overhang += length / 2;
  }
  // The narrower side of the box around what touches the bed. A loop, since a fine mesh has more
  // points than Math.min takes arguments.
  const low = [Infinity, Infinity];
  const high = [-Infinity, -Infinity];
  for (const p of points) {
    if (p[2] > min[2] + 0.3) continue;
    for (const k of [0, 1] as const) {
      low[k] = Math.min(low[k] as number, p[k]);
      high[k] = Math.max(high[k] as number, p[k]);
    }
  }
  const narrow = Math.min((high[0] as number) - (low[0] as number), (high[1] as number) - (low[1] as number));
  return { min, max, overhang, flat, narrow };
}

/** Support under this much area more is worth a lower, sturdier print: the underside of a pin or two. */
const SLIGHT_MM2 = 150;

/** Taller than this many times the narrower side of what it stands on, a print tips over. */
const TIPPY = 4;

/** How it lies best: on a broad face, with little to support, then the lowest, then the most on the bed. */
export function lay(shape: Shape) {
  const ways = WAYS.map((turn) => ({ turn, ...stand(shape, turn) })).filter((w) =>
    [0, 1, 2].every((k) => (w.max[k] as number) - (w.min[k] as number) <= BED_MM),
  );
  // A plate stood on its edge saves the support under its pegs, and falls over in the print. Slicers'
  // auto orient weighs the area on the bed against the support, as OrcaSlicer's does, so that comes first.
  const tall = (w: (typeof ways)[number]) => w.max[2] - w.min[2];
  // A thin edge can have more area on the bed than a rim does, and still not hold what stands on it.
  const firm = ways.filter((w) => tall(w) <= TIPPY * w.narrow);
  const standing = firm.length ? firm : ways;
  const most = Math.max(...standing.map((w) => w.flat));
  const broad = standing.filter((w) => w.flat >= most / 3);
  const least = Math.min(...broad.map((w) => w.overhang));
  return broad.filter((w) => w.overhang <= least + SLIGHT_MM2).sort((a, b) => tall(a) - tall(b) || b.flat - a.flat)[0];
}

export interface Placed {
  id: string;
  plate: number;
  /** Where the part's own zero goes, on the plate, from its front left corner, and how it is turned. */
  at_mm: Point;
  turn: Quat;
  size_mm: Point;
}

/** Rows of boxes, the deepest first, each long side along the row, on as many plates as it takes. */
export function arrange(parts: { id: string; shape: Shape }[]) {
  const too_big: string[] = [];
  const boxes = parts.flatMap(({ id, shape }) => {
    const laid = lay(shape);
    if (!laid) {
      too_big.push(id);
      return [];
    }
    let { turn, min, max } = laid;
    if (max[1] - min[1] > max[0] - min[0]) {
      turn = after([0, 0, HALF, HALF], turn);
      [min, max] = [
        [-max[1], min[0], min[2]],
        [-min[1], max[0], max[2]],
      ];
    }
    return [{ id, turn, min, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as Point }];
  });
  boxes.sort((a, b) => b.size[1] - a.size[1] || b.size[0] - a.size[0]);
  /** Each row that has been begun: its plate, where it starts from the front and how far it is filled. */
  const rows: { plate: number; y: number; depth: number; x: number }[] = [];
  const placed: Placed[] = boxes.map(({ id, turn, min, size }) => {
    const [w, d] = size;
    // A part as large as the bed has no room left for the gap beside it.
    const edge = [w, d].map((side) => Math.min(GAP_MM, (BED_MM - side) / 2)) as [number, number];
    let row = rows.find((r) => r.x + w <= BED_MM - edge[0] && r.y + d <= BED_MM - edge[1] && d <= r.depth);
    if (!row) {
      const last = rows.at(-1);
      const y = last ? last.y + last.depth + GAP_MM : edge[1];
      const fits = last && y + d <= BED_MM - edge[1];
      row = { plate: fits ? last.plate : (last?.plate ?? -1) + 1, y: fits ? y : edge[1], depth: d, x: edge[0] };
      rows.push(row);
    }
    const x = row.x;
    row.x += w + GAP_MM;
    return { id, plate: row.plate, at_mm: [x - min[0], row.y - min[1], -min[2]], turn, size_mm: size };
  });
  return { placed, plates: rows.length ? (rows.at(-1)?.plate ?? 0) + 1 : 0, too_big };
}

/** The pieces where a file for a 3D printer has them: laid out on the plates, and not as in the product. */
export function onPlates<Piece extends { id: string }>(pieces: (Piece & { shape: Shape })[]) {
  const { placed, too_big } = arrange(pieces);
  const by = new Map(pieces.map((p) => [p.id, p]));
  return {
    laid: placed.map(({ id, plate, at_mm: [x, y, z], turn }) => {
      const { shape: _, ...piece } = by.get(id) as Piece & { shape: Shape };
      return { ...piece, id, at_mm: [x + plate * PLATE_STEP_MM, y, z] as Point, turn };
    }),
    too_big,
  };
}
