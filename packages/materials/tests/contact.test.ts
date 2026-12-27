import initManifold, { type Manifold as Solid } from "manifold-3d";
import { describe, expect, test } from "vitest";
import type { Mesh, Point } from "../src";
import { type ContactPieces, contactPieces } from "../src/contact";
import { asCad, meshOf } from "./helpers";

const wasm = await initManifold();
wasm.setup();
const { Manifold } = wasm;
const box = (size: Point, at: Point = [0, 0, 0]) => Manifold.cube(size).translate(at);
const rod = (height: number, radius: number, sides: number, at: Point) =>
  Manifold.cylinder(height, radius, radius, sides).translate(at);
const cut = (solid: Solid, within_mm = 0.02, most?: number) =>
  contactPieces(wasm, meshOf(solid), { within_mm, mesh_mm: 0.01, ...(most && { most }) });

let seed = 7;
const random = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};

type Plane = [Point, number];
/** The outer planes of a set of corners, worked out here so that the code is not its own judge. */
function planesOf(corners: Point[]): Plane[] {
  const { vertProperties, triVerts } = Manifold.hull(corners).getMesh64();
  return trianglesOf({ positions: vertProperties, triangles: triVerts }).flatMap(([a, b, c]) => {
    const [u, v] = [sub(b, a), sub(c, a)];
    const way: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const size = Math.hypot(...way);
    if (size < 1e-9) return [];
    const unit = way.map((x) => x / size) as Point;
    return [[unit, dot(unit, a)] as Plane];
  });
}
const sub = (a: Point, b: Point) => a.map((x, k) => x - (b[k] as number)) as Point;
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const holds = (planes: Plane[], p: Point, give = 1e-4) => planes.every(([way, at]) => dot(way, p) <= at + give);

type Triangle = [Point, Point, Point];
const trianglesOf = ({ positions: p, triangles: t }: Mesh) =>
  Array.from({ length: t.length / 3 }, (_, i) =>
    [0, 1, 2].map((k) => {
      const at = 3 * (t[3 * i + k] as number);
      return [p[at], p[at + 1], p[at + 2]];
    }),
  ) as Triangle[];

/** Whether a point is in a solid, from how much of the view its triangles fill. */
function within(triangles: Triangle[], p: Point): boolean {
  let view = 0;
  for (const t of triangles) {
    const [a, b, c] = t.map((q) => sub(q, p)) as Triangle;
    const [x, y, z] = [Math.hypot(...a), Math.hypot(...b), Math.hypot(...c)];
    const turn =
      a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    view += Math.atan2(turn, x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y);
  }
  return Math.abs(view) > Math.PI;
}

/** How far a point is from a triangle, by closing in on the nearest place. */
function gapTo([a, b, c]: Triangle, p: Point): number {
  const [u, v, w] = [sub(b, a), sub(c, a), sub(p, a)];
  const [uu, uv, vv, wu, wv] = [dot(u, u), dot(u, v), dot(v, v), dot(w, u), dot(w, v)];
  const away = (s: number, t: number) =>
    Math.hypot(...w.map((x, k) => x - s * (u[k] as number) - t * (v[k] as number)));
  const clamp = (x: number) => Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
  const det = uu * vv - uv * uv;
  const [s, t] = [(vv * wu - uv * wv) / det, (uu * wv - uv * wu) / det];
  if (s >= 0 && t >= 0 && s + t <= 1) return away(s, t);
  const slant = clamp((wv - wu + uu - uv) / (uu - 2 * uv + vv));
  return Math.min(away(clamp(wu / uu), 0), away(0, clamp(wv / vv)), away(1 - slant, slant));
}

/** Tries many random points, and says how the pieces did against the true shape. */
function judge(solid: Solid, { pieces }: ContactPieces, count = 600) {
  const triangles = trianglesOf(meshOf(solid));
  const planes = pieces.map(planesOf);
  const { min, max } = solid.boundingBox();
  let [missed, furthest] = [0, 0];
  const look = (p: Point) => {
    const covered = planes.some((piece) => holds(piece, p));
    if (within(triangles, p)) missed += covered ? 0 : 1;
    else if (covered) furthest = Math.max(furthest, Math.min(...triangles.map((t) => gapTo(t, p))));
  };
  for (let i = 0; i < count; i++) {
    look(([0, 1, 2] as const).map((k) => min[k] + random() * (max[k] - min[k])) as Point);
  }
  // Thin parts are mostly missed by the box, so points on their surface are tried too.
  for (const [a, b, c] of triangles) {
    const [s, t] = [random(), random()].sort() as [number, number];
    const p = a.map((x, k) => x * s + (b[k] as number) * (t - s) + (c[k] as number) * (1 - t)) as Point;
    if (!planes.some((piece) => holds(piece, p))) missed++;
  }
  return { missed, furthest };
}

const holes = Manifold.union([10, 50].flatMap((x) => [10, 50].map((y) => rod(9, 3, 24, [x, y, -1]))));
const tray = box([60, 40, 15]).subtract(box([56, 36, 15], [2, 2, 2]));
const shapes: Record<string, [Solid, number]> = {
  "a plain box": [box([10, 20, 30]), 1],
  "an L bracket": [box([40, 20, 4]).add(box([4, 20, 40])), 2],
  "a tray": [tray, 5],
  "a plate with four holes": [box([60, 60, 5]).subtract(holes), 100],
  "a hinge knuckle": [
    rod(20, 5, 48, [0, 0, 0])
      .add(box([20, 2, 20], [0, 3, 0]))
      .subtract(rod(30, 2, 32, [0, 0, -5])),
    60,
  ],
  "a wall 0.4 mm thick, bent round a corner": [box([40, 0.4, 20]).add(box([0.4, 40, 20])), 2],
  "a thin tube": [rod(30, 8, 64, [0, 0, 0]).subtract(rod(40, 7.6, 64, [0, 0, -5])), 64],
  "a ball socket": [box([30, 30, 20]).subtract(Manifold.sphere(10, 20).translate([15, 15, 20])), 140],
  "a hollow ball": [Manifold.sphere(12, 16).subtract(Manifold.sphere(10, 16)), 150],
  "two lumps": [box([5, 5, 5]).add(box([5, 5, 5], [20, 0, 0])), 2],
  "a turned bracket, far away": [
    box([40, 20, 4])
      .add(box([4, 20, 40]))
      .rotate([20, 35, 50])
      .translate([900, -700, 300]),
    // The third is a sliver, from rounding.
    3,
  ],
};

describe("contact pieces", () => {
  test.each(Object.entries(shapes))(
    "%s is covered, and no piece reaches past what is stated",
    { timeout: 60_000 },
    (_, [solid, most]) => {
      const found = cut(solid, 0.02, 400);
      expect(found.past_mm).toBeLessThanOrEqual(0.0205);
      expect(found.pieces.length).toBeLessThanOrEqual(most);
      const { missed, furthest } = judge(solid, found);
      expect(missed).toBe(0);
      // Give for the 0.0001 mm that `holds` allows, and more where it meets a sharp corner.
      expect(furthest).toBeLessThanOrEqual(found.past_mm + 1e-3);
    },
  );

  test("triangles as a CAD engine gives them, with no shared corners, come out the same", () => {
    for (const name of ["a plate with four holes", "a hinge knuckle"]) {
      const mesh = meshOf((shapes[name] as [Solid, number])[0]);
      const run = (m: Mesh) => contactPieces(wasm, m, { within_mm: 0.02, mesh_mm: 0 });
      expect(run(asCad(mesh)).pieces.length).toBe(run(mesh).pieces.length);
      expect(run(asCad(mesh)).past_mm).toBeCloseTo(run(mesh).past_mm, 3);
    }
  });

  test("a large part far from the origin is cut, though rounding changes its volume a little", () => {
    let plate = box([600, 400, 3]);
    for (let i = 0; i < 9; i++) {
      plate = plate.subtract(rod(9, 12, 16, [60 + 90 * Math.floor(i / 3), 70 + 120 * (i % 3), -3]));
    }
    const far = plate.rotate([31, 15.5, 31]).translate([300, 300, 300]);
    expect(cut(far, 1, 60).pieces.length).toBe(60);
  });

  test("a coarser cut has fewer pieces, and the stated distance is still true", { timeout: 60_000 }, () => {
    for (const [solid] of Object.values(shapes)) {
      const [fine, coarse] = [cut(solid, 0.02, 400), cut(solid, 1, 400)];
      expect(coarse.pieces.length).toBeLessThanOrEqual(fine.pieces.length);
      expect(coarse.past_mm).toBeLessThanOrEqual(1.001);
      const { missed, furthest } = judge(solid, coarse, 200);
      expect(missed).toBe(0);
      expect(furthest).toBeLessThanOrEqual(coarse.past_mm + 1e-3);
    }
  });

  test("a bearing with round rims is cut close enough to trust", { timeout: 60_000 }, () => {
    // The outline of the ring, 4 to 11 mm from the axis and 7 mm wide, with corners that are 0.3 mm round.
    const outline = [
      [10.7, 6.7, 0],
      [4.3, 6.7, 1],
      [4.3, 0.3, 2],
      [10.7, 0.3, 3],
    ].flatMap(([r = 0, z = 0, turn = 0]) =>
      [0, 1, 2, 3, 4].map((n) => {
        const angle = ((turn + n / 4) * Math.PI) / 2;
        return [r + 0.3 * Math.cos(angle), z + 0.3 * Math.sin(angle)] as const;
      }),
    );
    // As from a CAD engine, the corners along the rims are not in line.
    const sides = 48;
    const count = outline.length;
    const positions = outline.flatMap(([r, z], i) =>
      Array.from({ length: sides }, (_, n) => {
        const angle = ((n + (i % 2) / 2) * 2 * Math.PI) / sides;
        return [r * Math.cos(angle), r * Math.sin(angle), z];
      }).flat(),
    );
    const triangles = outline.flatMap((_, i) =>
      Array.from({ length: sides }, (_, n) => {
        const [a, b] = [i * sides, ((i + 1) % count) * sides];
        const next = (n + 1) % sides;
        return i % 2
          ? [a + n, b + next, b + n, a + n, a + next, b + next]
          : [a + n, a + next, b + n, a + next, b + next, b + n];
      }).flat(),
    );
    const ring = new Manifold(
      new wasm.Mesh({
        numProp: 3,
        vertProperties: Float32Array.from(positions),
        triVerts: Uint32Array.from(triangles),
      }),
    );
    for (const at of [
      [0, 0, 0],
      [300, -200, 100],
    ] as Point[]) {
      const placed = ring.rotate([at[0] / 10, at[1] / 7, 0]).translate(at);
      const found = cut(placed, 0.05);
      expect(found.past_mm).toBeLessThan(0.1);
      const { missed, furthest } = judge(placed, found);
      expect(missed).toBe(0);
      expect(furthest).toBeLessThanOrEqual(found.past_mm + 1e-3);
    }
  });

  test("a hinge pin stays free in its hole", () => {
    // The pin has 0.1 mm of room all round.
    const { pieces } = cut((shapes["a hinge knuckle"] as [Solid, number])[0]);
    const pin = rod(30, 1.88, 32, [0, 0, -5]);
    for (const piece of pieces) expect(pin.minGap(Manifold.hull(piece), 1)).toBeGreaterThan(0.08);
  });

  test("filled holes are never called exact, and a cap on pieces states the larger distance", () => {
    const plate = box([60, 60, 5]).subtract(holes);
    const one = cut(plate, 0.02, 1);
    expect(one.pieces).toHaveLength(1);
    // The middle of a hole is 3 mm from its edge. The proof gives at most its whole width.
    expect(one.past_mm).toBeGreaterThanOrEqual(2.9);
    expect(one.past_mm).toBeLessThanOrEqual(6.1);
    const some = cut(plate, 0.02, 20);
    expect(some.pieces.length).toBeLessThanOrEqual(20);
    expect(some.past_mm).toBeGreaterThan(0.02);
    expect(judge(plate, some).furthest).toBeLessThanOrEqual(some.past_mm + 1e-3);
  });

  test("a wide hole in a thin sheet is as deep as it is wide, not as it is thick", () => {
    const sheet = box([40, 40, 1]).subtract(rod(3, 10, 32, [20, 20, -1]));
    expect(cut(sheet, 0.02, 1).past_mm).toBeGreaterThanOrEqual(9.9);
  });

  test("a closed hollow is not filled in without saying so", () => {
    const hollow = box([20, 20, 20]).subtract(box([10, 10, 10], [5, 5, 5]));
    expect(cut(hollow, 0.02, 1).past_mm).toBeGreaterThanOrEqual(5);
    expect(cut(hollow).past_mm).toBeLessThan(0.001);
  });

  /** A block with four holes, notches or lumps at random places. */
  const anyPart = () => {
    let solid = box([10 + 30 * random(), 10 + 30 * random(), 3 + 10 * random()]);
    for (let k = 0; k < 4; k++) {
      const at: Point = [30 * random(), 30 * random(), 10 * random() - 5];
      const tool =
        random() < 0.5 ? rod(3 + 12 * random(), 1 + 5 * random(), 12, at) : box([8 * random() + 1, 8, 8], at);
      solid = random() < 0.6 ? solid.subtract(tool.rotate([0, 20 * random(), 0])) : solid.add(tool);
    }
    return solid;
  };

  test("random parts are covered, and never reach past what is stated", { timeout: 60_000 }, () => {
    seed = 7;
    for (let i = 0; i < 24; i++) {
      const solid = anyPart();
      const want = [0.02, 0.3, 2][i % 3] as number;
      const found = cut(solid, want, 300);
      expect(found.past_mm, `part ${i}`).toBeLessThanOrEqual(want + 1e-3);
      const { missed, furthest } = judge(solid, found, 300);
      expect(missed, `part ${i}`).toBe(0);
      expect(furthest, `part ${i}`).toBeLessThanOrEqual(found.past_mm + 1e-3);
    }
  });

  test("there are never more pieces than allowed, even when a part is in many lumps", () => {
    const lumps = Manifold.union([0, 20, 40, 60].map((x) => box([5, 5, 5], [x, 0, 0])));
    for (const most of [1, 3, 4, 10]) {
      const found = cut(lumps, 0.02, most);
      expect(found.pieces.length).toBeLessThanOrEqual(most);
      const { missed, furthest } = judge(lumps, found);
      expect(missed).toBe(0);
      expect(furthest).toBeLessThanOrEqual(found.past_mm + 1e-3);
    }
    seed = 7;
    for (let i = 0; i < 30; i++) {
      const most = 1 + Math.floor(12 * random());
      expect(cut(anyPart(), 0.02, most).pieces.length).toBeLessThanOrEqual(most);
    }
  });

  test("a sheet too thin for Rapier is made thicker, not left out", () => {
    const sheet = box([5, 5, 0.00008], [100, 0, 0]);
    const found = cut(box([5, 5, 5]).add(sheet));
    expect(found.pieces).toHaveLength(2);
    expect(found.pieces.map(planesOf).some((piece) => holds(piece, [102, 2, 0.00004]))).toBe(true);
    expect(found.past_mm).toBeGreaterThan(0.0005);
    expect(found.past_mm).toBeLessThan(0.0015);
  });

  test("a sheet with no thickness is refused, not left out", () => {
    const [a, b] = [meshOf(box([5, 5, 5])), meshOf(box([5, 5, 1], [20, 0, 0]))];
    const flat = Array.from(b.positions, (x, i) => (i % 3 === 2 ? 0 : x));
    const both = {
      positions: [...Array.from(a.positions), ...flat],
      triangles: [...Array.from(a.triangles), ...Array.from(b.triangles, (c) => c + a.positions.length / 3)],
    };
    expect(() => contactPieces(wasm, both, { within_mm: 0.02, mesh_mm: 0 })).toThrow("has no thickness");
  });

  test("a wire is made wide enough for Rapier, and that is stated", () => {
    // Rapier 0.21 refused all bars under a thousandth of their length in both directions.
    for (const [long, thick] of [
      [100, 0.01],
      [600, 0.3],
      [10, 0.001],
    ] as const) {
      const found = cut(box([long, thick, thick]));
      const across = [1, 2].map((k) => {
        const all = (found.pieces[0] as Point[]).map((p) => p[k as 1]);
        return Math.max(...all) - Math.min(...all);
      });
      expect(Math.max(...across)).toBeGreaterThan(0.0014 * long);
      expect(found.past_mm).toBeGreaterThanOrEqual((Math.max(...across) - thick) / 2);
    }
    expect(cut(box([100, 0.3, 0.3])).past_mm).toBeLessThan(0.001);
  });

  test("a finely curved hollow part stops in time, frees what it used, and states what is left", {
    timeout: 60_000,
  }, () => {
    const ball = Manifold.sphere(12, 96).subtract(Manifold.sphere(10, 96));
    const before = process.memoryUsage().rss;
    const found = cut(ball);
    // All the pieces it had tried were once kept to the end, which took 4.4 GB here.
    expect(process.memoryUsage().rss - before).toBeLessThan(500e6);
    expect(found.pieces.length).toBeGreaterThan(1);
    // Going on until there are 200 pieces takes over a minute.
    expect(found.pieces.length).toBeLessThan(60);
    // The middle of the hollow is 10 mm from the wall. The proof gives at most its whole width.
    expect(found.past_mm).toBeGreaterThanOrEqual(judge(ball, found, 5).furthest);
    expect(found.past_mm).toBeLessThanOrEqual(20.01);
  });

  test("cuts leave no flakes, which Rapier cannot use", { timeout: 60_000 }, () => {
    seed = 7;
    for (let i = 0; i < 60; i++) {
      for (const piece of cut(anyPart()).pieces) {
        const hull = Manifold.hull(piece);
        expect(hull.volume() / hull.surfaceArea(), `part ${i}`).toBeGreaterThan(5e-6);
      }
    }
  });

  test("the distance of the triangles from the true surface is given apart", () => {
    expect(cut(box([1, 1, 1])).mesh_mm).toBe(0.01);
  });

  test("open shapes and impossible requests are refused", () => {
    const { positions, triangles } = meshOf(box([1, 1, 1]));
    const open = { positions, triangles: Array.from(triangles).slice(3) };
    expect(() => contactPieces(wasm, open, { within_mm: 1, mesh_mm: 0 })).toThrow("not closed");
    const flipped = { positions, triangles: Array.from(triangles).reverse() };
    expect(() => contactPieces(wasm, flipped, { within_mm: 1, mesh_mm: 0 })).toThrow("inside out");
    const many = { positions, triangles: { length: 150_003 } };
    expect(() => contactPieces(wasm, many, { within_mm: 1, mesh_mm: 0 })).toThrow("has 50001 triangles");
    expect(() => cut(box([1, 1, 1]), 0)).toThrow("above 0");
    expect(() => contactPieces(wasm, open, { within_mm: 1, mesh_mm: -1 })).toThrow("true surface");
    expect(() => contactPieces(wasm, open, { within_mm: 1, mesh_mm: 0, most: 0 })).toThrow("at least one");
  });
});
