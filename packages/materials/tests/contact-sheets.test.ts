import initManifold from "manifold-3d";
import { expect, test } from "vitest";
import type { Point } from "../src";
import { contactPieces } from "../src/contact";

/*
 * Thin sheets with holes, turned and moved at random. Rounding bends their faces a
 * little, which is hard on any proof of how far a piece reaches. Each sheet is
 * known as a rectangle with polygons cut out, so the true distances are worked out
 * from those, in the sheet's own axes, and share nothing with the code under test.
 */
const wasm = await initManifold();
wasm.setup();

type Flat = [number, number];
interface Hole {
  middle: Flat;
  radius: number;
  outline: Flat[];
}

let seed = 11;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const oneOf = <T>(all: T[]) => all[Math.floor(random() * all.length)] as T;

function holesIn([long, wide]: Flat): Hole[] {
  const holes: Hole[] = [];
  const wanted = 1 + Math.floor(6 * random());
  for (let i = 0; i < 3 * wanted && holes.length < wanted; i++) {
    const radius = 1 + 0.3 * Math.min(long, wide) * random();
    const middle: Flat = [(random() - 0.5) * (long - 2 * radius - 1), (random() - 0.5) * (wide - 2 * radius - 1)];
    const apart = (h: Hole) => Math.hypot(h.middle[0] - middle[0], h.middle[1] - middle[1]) - h.radius - radius;
    if (holes.some((h) => apart(h) < 0.5)) continue;
    const [sides, turn] = [oneOf([4, 12, 24, 48]), random()];
    const outline = Array.from({ length: sides }, (_, k): Flat => {
      const angle = turn + (2 * Math.PI * k) / sides;
      return [middle[0] + radius * Math.cos(angle), middle[1] + radius * Math.sin(angle)];
    });
    holes.push({ middle, radius, outline });
  }
  return holes;
}

/** Whether a point is in a hole, and how far it is from the edge. */
function inHole({ outline }: Hole, x: number, y: number) {
  let [inside, edge] = [false, Infinity];
  for (const [i, [ax, ay]] of outline.entries()) {
    const [bx, by] = outline.at(i - 1) as Flat;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const [ex, ey] = [bx - ax, by - ay];
    const along = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
    edge = Math.min(edge, Math.hypot(x - ax - along * ex, y - ay - along * ey));
  }
  return { inside, edge };
}

/** The rows of a random turn. */
function turning(): [Point, Point, Point] {
  const four = [0, 0, 0, 0].map(() => random() - 0.5);
  const size = Math.hypot(...four);
  const [x, y, z, w] = four.map((v) => v / size) as [number, number, number, number];
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Heights are made this much larger before a hull is made, because thin hulls are not exact. */
const TALL = 1000;

/** Which points are in a piece, with some give in mm. */
function insideOf(piece: Point[]) {
  const tall = piece.map(([x, y, z]): Point => [x, y, z * TALL]);
  // Made twice, because the first is only right to single precision.
  const rough = wasm.Manifold.hull(tall);
  const fine = rough.withPrecision(1e-12);
  const hull = wasm.Manifold.hull([fine, ...tall]);
  rough.delete();
  fine.delete();
  const { vertProperties: v, triVerts } = hull.getMesh64();
  hull.delete();
  const planes: { way: Point; at: number }[] = [];
  for (let t = 0; t < triVerts.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const i = 3 * (triVerts[t + k] as number);
      return [v[i], v[i + 1], v[i + 2]] as Point;
    }) as [Point, Point, Point];
    const [e, f] = [b.map((x, k) => x - (a[k] as number)), c.map((x, k) => x - (a[k] as number))] as [Point, Point];
    const across: Point = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const size = Math.hypot(...across);
    if (size < 1e-9) continue;
    const way = across.map((x) => x / size) as Point;
    planes.push({ way, at: dot(way, a) });
  }
  return ([x, y, z]: Point, give = 0) =>
    planes.length > 3 &&
    planes.every(({ way, at }) => dot(way, [x, y, z * TALL]) <= at + give * (1 + TALL * Math.abs(way[2])));
}

function trySheet(large = false) {
  const size: Flat = large
    ? [600 + 2400 * random(), 300 + 1700 * random()]
    : [20 + 580 * random(), 20 + 400 * random() * random()];
  const thick = oneOf([0.05, 0.2, 1, 3, 8]);
  const holes = holesIn(size);
  const outer = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]): Flat => [((x as number) * size[0]) / 2, ((y as number) * size[1]) / 2]);
  const outline = new wasm.CrossSection([outer, ...holes.map((h) => [...h.outline].reverse())]);
  const solid = outline.extrude(thick);
  const { vertProperties, triVerts } = solid.getMesh64();
  outline.delete();
  solid.delete();
  const turn = turning();
  const away = oneOf([0, 300, 1000, 5000]);
  const move = [0, 0, 0].map(() => away * (2 * random() - 1)) as Point;
  const positions = new Float32Array(vertProperties.length);
  for (let i = 0; i < positions.length; i += 3) {
    const p: Point = [
      vertProperties[i] as number,
      vertProperties[i + 1] as number,
      (vertProperties[i + 2] as number) - thick / 2,
    ];
    for (const k of [0, 1, 2] as const) positions[i + k] = dot(turn[k], p) + move[k];
  }

  const within_mm = oneOf([0.02, 0.1, 0.5, 1.2]);
  const found = contactPieces(
    wasm,
    { positions, triangles: triVerts },
    { within_mm, mesh_mm: 0, most: oneOf([1, 2, 6, 16]) },
  );

  const back = (p: Point) => {
    const from = p.map((x, k) => x - (move[k] as number)) as Point;
    return [0, 1, 2].map((k) =>
      turn.reduce((sum, row, n) => sum + (row[k] as number) * (from[n] as number), 0),
    ) as Point;
  };
  const distance = ([x, y, z]: Point) => {
    let flat = Math.hypot(Math.max(0, Math.abs(x) - size[0] / 2), Math.max(0, Math.abs(y) - size[1] / 2));
    for (const hole of holes) {
      const { inside, edge } = inHole(hole, x, y);
      if (inside) flat = edge;
    }
    return Math.hypot(flat, Math.max(0, Math.abs(z) - thick / 2));
  };
  const pieces = found.pieces.map((p) => p.map(back));
  const inside = pieces.map(insideOf);
  let measured = 0;
  for (const piece of pieces) {
    for (let i = 0; i < 100; i++) {
      // A random mix of a few corners is in the piece.
      const shares = Array.from({ length: 2 + Math.floor(3 * random()) }, () => ({
        corner: oneOf(piece),
        share: -Math.log(random()),
      }));
      const all = shares.reduce((sum, s) => sum + s.share, 0);
      const at = [0, 1, 2].map((k) => shares.reduce((sum, s) => sum + (s.share * (s.corner[k] as number)) / all, 0));
      measured = Math.max(measured, distance(at as Point));
    }
  }
  for (const { middle, radius } of holes) {
    for (let i = 0; i < 60; i++) {
      const [angle, out] = [2 * Math.PI * random(), i ? radius * random() : 0];
      const at: Point = [
        middle[0] + out * Math.cos(angle),
        middle[1] + out * Math.sin(angle),
        ((i % 3) - 1) * 0.45 * thick,
      ];
      const far = distance(at);
      if (far > measured && inside.some((has) => has(at))) measured = far;
    }
  }
  let missed = 0;
  const rounding = 1e-6 + 5e-7 * (size[0] + 2 * away);
  for (let i = 0; i < 150; i++) {
    const at: Point = [(random() - 0.5) * size[0], (random() - 0.5) * size[1], 0.99 * (random() - 0.5) * thick];
    if (distance(at) === 0 && !inside.some((has) => has(at, rounding))) missed++;
  }
  return { stated: found.past_mm, measured, missed };
}

test("no piece of 500 thin sheets with holes reaches past what is stated", { timeout: 600_000 }, () => {
  const wrong: object[] = [];
  let filled = 0;
  for (let i = 0; i < 500; i++) {
    const { stated, measured, missed } = trySheet();
    if (measured > stated || missed) wrong.push({ i, stated, measured, missed });
    if (measured > 1) filled++;
  }
  expect(wrong).toEqual([]);
  // The caps leave holes filled in many of them, or this would prove little.
  expect(filled).toBeGreaterThan(200);
});

test("sheets of up to 3 m are not refused because of rounding", { timeout: 60_000 }, () => {
  // The three that moved most of 700.
  for (const start of [527082376, 826684197, 2085749497]) {
    seed = start;
    const { stated, measured, missed } = trySheet(true);
    expect(measured).toBeLessThanOrEqual(stated);
    expect(missed).toBe(0);
  }
});
