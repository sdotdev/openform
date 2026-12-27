import type { Point } from "./mesh.ts";

type Triangle = readonly [Point, Point, Point];
interface Piece {
  triangles: Triangle[];
  /** Below zero when its faces look inwards, as those of a cavity do. */
  volume: number;
  area: number;
  low: Point;
  high: Point;
}

/**
 * Refuses a shape whose closed pieces do not add up to its real volume: a
 * cavity that faces the wrong way, a lump that is inside out, or two lumps that
 * share space. `groups` holds the triangles of each piece, and `touching` is
 * how far, in mm, two flattened curves may cut into each other by accident.
 */
export function checkPieces(groups: Triangle[][], touching: number): void {
  if (groups.length < 2) return;
  const pieces = groups.map(measure).filter((p) => p.area > 0);
  pieces.forEach((a, at) => {
    let depth = 0;
    pieces.forEach((b, other) => {
      if (at === other || !meet(a, b)) return;
      if (other > at && (cuts(a, b, touching) || cuts(b, a, touching))) throw overlap();
      // Nothing crosses, so any one place on the piece stands for all of it.
      if (holds(b, place(a, touching))) depth++;
    });
    // Outer skins face out, the cavities in them face in, and lumps in those face out again.
    if (depth % 2 === 0 && a.volume < 0) {
      throw new Error("Part of the shape is inside out, so it cannot be weighed. Repair it in the CAD model.");
    }
    if (depth % 2 === 1 && a.volume > 0) {
      throw new Error(
        "One lump of the shape lies inside another, or a hollow in it faces the wrong way, so it cannot be weighed. Join the lumps or cut the hollow in the CAD model.",
      );
    }
  });
}

const overlap = () =>
  new Error(
    "Two lumps of the shape overlap, or a hollow touches the surface, so it cannot be weighed. Join the lumps, or cut the hollow, in the CAD model.",
  );

function measure(triangles: Triangle[]): Piece {
  const low: Point = [Infinity, Infinity, Infinity];
  const high: Point = [-Infinity, -Infinity, -Infinity];
  const from = triangles[0]?.[0] ?? [0, 0, 0];
  let [volume, area] = [0, 0];
  for (const t of triangles) {
    const [a, b, c] = t.map((p) => minus(p, from)) as [Point, Point, Point];
    volume += dot(a, cross(b, c)) / 6;
    area += size(across(t)) / 2;
    for (const p of t) {
      for (const k of [0, 1, 2] as const) {
        low[k] = Math.min(low[k], p[k]);
        high[k] = Math.max(high[k], p[k]);
      }
    }
  }
  return { triangles, volume, area, low, high };
}

const meet = (a: { low: Point; high: Point }, b: { low: Point; high: Point }) =>
  ([0, 1, 2] as const).every((k) => a.low[k] <= b.high[k] && b.low[k] <= a.high[k]);

/** A point just within what a piece encloses, under its largest triangle. */
function place(piece: Piece, touching: number): Point {
  const { triangles, volume, area } = piece;
  const [t] = [...triangles].sort((a, b) => size(across(b)) - size(across(a))) as [Triangle];
  const middle = ([0, 1, 2] as const).map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3) as Point;
  return step(middle, t, piece, Math.min(touching, Math.abs(volume) / area / 2));
}

/** Whether a point is well within a piece, from how much of the view its triangles fill. */
function holds({ triangles }: Piece, point: Point): boolean {
  let view = 0;
  for (const t of triangles) {
    const [a, b, c] = t.map((p) => minus(p, point)) as [Point, Point, Point];
    const [x, y, z] = [size(a), size(b), size(c)];
    view += Math.atan2(dot(a, cross(b, c)), x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y);
  }
  // All round is 2π here. A point on the surface sees only part of that.
  return Math.abs(view) > 1.9 * Math.PI;
}

/** Whether an edge of `a` passes through a triangle of `b`, and the two share space there. */
function cuts(a: Piece, b: Piece, touching: number): boolean {
  const boxed = (from: Piece, other: Piece) =>
    from.triangles
      .map((t) => ({
        t,
        low: [0, 1, 2].map((k) => Math.min(...t.map((p) => p[k as 0]))) as Point,
        high: [0, 1, 2].map((k) => Math.max(...t.map((p) => p[k as 0]))) as Point,
      }))
      .filter((box) => meet(box, other))
      .sort((p, q) => p.low[0] - q.low[0]);
  const theirs = boxed(b, a);
  const widest = theirs.reduce((most, { low, high }) => Math.max(most, high[0] - low[0]), 0);
  let start = 0;
  for (const mine of boxed(a, b)) {
    while (start < theirs.length && (theirs[start] as { low: Point }).low[0] < mine.low[0] - widest) start++;
    for (let i = start; i < theirs.length; i++) {
      const box = theirs[i] as (typeof theirs)[number];
      if (box.low[0] > mine.high[0]) break;
      if (!meet(mine, box)) continue;
      const [p, q, r] = mine.t;
      for (const [from, to] of [
        [p, q],
        [q, r],
        [r, p],
      ] as const) {
        const hit = pierced(from, to, box.t, touching);
        if (!hit) continue;
        // Take a step into both. A step to one side of that must still be in both, or they only touch.
        const within = step(step(hit, mine.t, a, touching), box.t, b, touching);
        const aside = cross(across(mine.t), across(box.t));
        const by = touching / (size(aside) || 1);
        for (const way of [by, -by]) {
          const near = ([0, 1, 2] as const).map((k) => within[k] + aside[k] * way) as Point;
          if (holds(a, near) && holds(b, near)) return true;
        }
      }
    }
  }
  return false;
}

/** Moves a point from a triangle's plane into what its piece encloses. */
function step(point: Point, t: Triangle, { volume }: Piece, far: number): Point {
  const way = across(t);
  const by = ((volume < 0 ? 1 : -1) * far) / (size(way) || 1);
  return [point[0] + way[0] * by, point[1] + way[1] * by, point[2] + way[2] * by];
}

/** Where the line from `p` to `q` goes through a triangle, if it does. */
function pierced(p: Point, q: Point, t: Triangle, touching: number): Point | undefined {
  const way = across(t);
  const long = size(way);
  if (!long) return undefined;
  const [from, to] = [dot(minus(p, t[0]), way) / long, dot(minus(q, t[0]), way) / long];
  if (from * to >= 0 || Math.min(Math.abs(from), Math.abs(to)) <= touching) return undefined;
  const along = from / (from - to);
  const at = ([0, 1, 2] as const).map((k) => p[k] + (q[k] - p[k]) * along) as Point;
  const within = ([0, 1, 2] as const).every((k) => {
    const [a, b] = [t[k], t[((k + 1) % 3) as 0]];
    return dot(cross(minus(b, a), minus(at, a)), way) >= 0;
  });
  return within ? at : undefined;
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Point) => Math.hypot(a[0], a[1], a[2]);
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const across = ([a, b, c]: Triangle): Point => cross(minus(b, a), minus(c, a));
