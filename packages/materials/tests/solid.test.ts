import type { Geometry, Material, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import initManifold from "manifold-3d";
import { describe, expect, test } from "vitest";
import { figureOf, geometryOf, type Mesh, materials, measureSolid, type Point, weigh } from "../src";
import { known, meshOf, solidPart, today } from "./helpers";

const wasm = await initManifold();
wasm.setup();
const { Manifold } = wasm;

const near = (a: number, b: number, scale = Math.abs(b)) => expect(Math.abs(a - b)).toBeLessThanOrEqual(scale * 1e-3);
const nearly = (a: Point, b: Point, scale: number) =>
  a.forEach((x, k) => {
    near(x, b[k as 0], scale);
  });

/** Each with its volume, centre and moments worked out by hand. */
const shapes = {
  box: {
    solid: Manifold.cube([10, 20, 30]).translate([5, 0, -7]),
    volume: 6000,
    centre: [10, 10, 8],
    // V/12 (b² + c²), and so on.
    moments: [500 * (400 + 900), 500 * (100 + 900), 500 * (100 + 400)],
  },
  cylinder: {
    solid: Manifold.cylinder(40, 8, 8, 256).translate([0, 0, 5]),
    volume: Math.PI * 64 * 40,
    centre: [0, 0, 25],
    // V (3r² + h²)/12 across, and V r²/2 along.
    moments: [1, 1, 0].map((side) => Math.PI * 64 * 40 * (side ? (3 * 64 + 1600) / 12 : 32)),
  },
  sphere: {
    solid: Manifold.sphere(15, 256).translate([100, -50, 20]),
    volume: (4 / 3) * Math.PI * 15 ** 3,
    centre: [100, -50, 20],
    moments: [1, 1, 1].map(() => (4 / 3) * Math.PI * 15 ** 3 * 0.4 * 225),
  },
  "hollow box": {
    solid: Manifold.cube([40, 40, 40], true).subtract(Manifold.cube([30, 30, 30], true)),
    volume: 64000 - 27000,
    centre: [0, 0, 0],
    // V a²/6 of the outside, less that of the inside.
    moments: [1, 1, 1].map(() => (64000 * 1600 - 27000 * 900) / 6),
  },
} as const;

describe("solids match formulas worked out by hand, within 0.1%", () => {
  test.each(Object.entries(shapes))("%s", (_, { solid, volume, centre, moments }) => {
    const found = measureSolid(meshOf(solid));
    near(found.volume, volume);
    nearly(found.centre, [...centre] as Point, 10);
    found.moments.forEach((m, k) => {
      near(m, moments[k] as number);
    });
    found.products.forEach((p) => {
      near(p, 0, moments[0] as number);
    });
  });

  test("a wedge, whose products are not zero", () => {
    // A right triangle with legs of 6 along x and y, 10 thick. Its area is 18.
    const wedge = Manifold.hull(
      [0, 10].flatMap(
        (z) =>
          [
            [0, 0, z],
            [6, 0, z],
            [0, 6, z],
          ] as Point[],
      ),
    );
    const found = measureSolid(meshOf(wedge));
    near(found.volume, 180);
    nearly(found.centre, [2, 2, 5], 1);
    // For a right triangle, the integral of xy about its centre is -a²b²h/72.
    near(found.products[0], (-36 * 36 * 10) / 72);
    near(found.products[1], 0, 180);
    near(found.moments[2], (10 * (6 * 6 ** 3 + 6 ** 3 * 6)) / 36);
  });

  test("a small part far from the origin loses nothing", () => {
    const found = measureSolid(meshOf(Manifold.cube([2, 2, 2]).translate([4000, 4000, 4000])));
    near(found.volume, 8);
    near(found.moments[0], (8 / 12) * 8);
  });
});

const weighable = materials.filter((m) => figureOf(m, "density").state === "known");

const measured = Object.fromEntries(
  Object.entries(shapes).map(([name, { solid }]) => [name, geometryOf(meshOf(solid), 0, today)]),
) as Record<keyof typeof shapes, Geometry>;

/** A project with one box and one cylinder lying on its side, 50 mm apart. */
function assembly(material: Material): Project {
  const part = (id: string, shape: keyof typeof shapes) => ({
    ...solidPart(material, { geometry: measured[shape] }),
    id,
    name: id,
  });
  const half = Math.SQRT1_2;
  const piece = (id: string, at_mm: Point, turn: [number, number, number, number]) => ({
    id,
    part_id: id,
    name: id,
    place: { state: "known" as const, at_mm, turn },
    held: false,
  });
  return {
    ...example,
    materials: [material],
    parts: [part("box", "box"), part("cylinder", "cylinder")],
    // A quarter turn about x takes the cylinder's z to -y.
    instances: [piece("box", [0, 0, 0], [0, 0, 0, 1]), piece("cylinder", [60, 35, 0], [half, 0, 0, half])],
  };
}

describe("every material with a density", () => {
  test("there are at least 40", () => expect(weighable.length).toBeGreaterThanOrEqual(40));

  test.each(weighable.map((m) => [m.name, m] as const))("%s", (_, material) => {
    const density = figureOf(material, "density");
    if (density.state === "unknown") throw new Error(density.reason);
    const d = density.number;
    for (const [name, { volume }] of Object.entries(shapes)) {
      const part = solidPart(material, { geometry: measured[name as keyof typeof shapes] });
      const { total } = weigh({ ...example, materials: [material], parts: [part], instances: [] });
      if (total.state === "unknown") throw new Error(total.reason);
      near(total.kg, volume * d);
      near(total.range?.low ?? 0, volume * (density.range?.low ?? d));
      near(total.range?.high ?? 0, volume * (density.range?.high ?? d));
    }
    const whole = weigh(assembly(material));
    if (whole.total.state === "unknown" || whole.centre.state === "unknown" || whole.inertia.state === "unknown") {
      throw new Error(JSON.stringify(whole));
    }
    const [a, b] = [6000 * d, Math.PI * 64 * 40 * d];
    near(whole.total.kg, a + b);
    // The cylinder's centre goes from (0, 0, 25) to (0, -25, 0), then to (60, 10, 0).
    const [p, q] = [[10, 10, 8] as Point, [60, 10, 0] as Point];
    const c = p.map((x, k) => (a * x + b * (q[k] as number)) / (a + b)) as Point;
    nearly(whole.centre.at_mm, c, 10);
    // The two centres are (50, 0, -8) apart, so each tensor gains that much of the shared mass.
    const shared = (a * b) / (a + b);
    const across = b * ((3 * 64 + 1600) / 12);
    near(whole.inertia.moments[0], (a / 12) * 1300 + across + shared * 64);
    near(whole.inertia.moments[1], (a / 12) * 1000 + b * 32 + shared * (2500 + 64));
    near(whole.inertia.moments[2], (a / 12) * 500 + across + shared * 2500);
    near(whole.inertia.products[0], 0, whole.inertia.moments[0]);
    near(whole.inertia.products[1], shared * 50 * -8);
    near(whole.inertia.products[2], 0, whole.inertia.moments[0]);
  });
});

test("curves have a range that holds the true volume", () => {
  // 48 sides on a 15 mm radius cut in by up to 15 (1 - cos(π/48)) = 0.032 mm, twice over on a ball.
  const { volume } = geometryOf(meshOf(Manifold.sphere(15, 48)), 0.065, today);
  if (volume.state === "unknown" || !volume.range) throw new Error("no range");
  expect(volume.number).toBeLessThan(shapes.sphere.volume);
  expect(volume.range.high).toBeGreaterThan(shapes.sphere.volume);
});

test("open, empty and inside-out shapes are refused", () => {
  const { positions, triangles } = meshOf(Manifold.cube([1, 1, 1]));
  const all = Array.from(triangles);
  expect(() => measureSolid({ positions, triangles: all.slice(3) })).toThrow("not closed");
  expect(() => measureSolid({ positions, triangles: [...all].reverse() })).toThrow("inside out");
  expect(() => measureSolid({ positions, triangles: [] })).toThrow("empty");
  expect(() => measureSolid({ positions: [0, 0, Number.NaN], triangles: [0, 0, 0] })).toThrow("damaged");
});

describe("a shape made of several closed pieces", () => {
  const { cube, cylinder } = Manifold;
  const box = (size: number, at: Point = [0, 0, 0]) => meshOf(cube([size, size, size], true).translate(at));
  const flip = ({ positions, triangles }: Mesh) => ({ positions, triangles: Array.from(triangles).reverse() });
  const both = (...meshes: Mesh[]): Mesh => {
    const [positions, triangles]: [number[], number[]] = [[], []];
    for (const m of meshes) {
      const from = positions.length / 3;
      positions.push(...Array.from(m.positions));
      triangles.push(...Array.from(m.triangles, (c) => c + from));
    }
    return { positions, triangles };
  };
  const volume = (...meshes: Mesh[]) => measureSolid(both(...meshes)).volume;

  test("a hollow, a lump in the hollow, and lumps apart or touching all add up", () => {
    near(volume(box(40), flip(box(30))), 37000);
    near(volume(box(40), flip(box(30)), box(20)), 45000);
    near(volume(box(40), flip(box(30)), box(20), flip(box(10))), 44000);
    near(volume(box(10), box(10, [30, 0, 0])), 2000);
    near(volume(box(10), box(10, [10, 0, 0])), 2000);
    // A lump that fills its hollow exactly.
    near(volume(box(40), flip(box(30)), box(30)), 64000);
  });

  test("a hollow that faces the wrong way adds nothing", () => {
    expect(() => volume(box(40), box(30))).toThrow("faces the wrong way");
  });

  test("a separate lump that is inside out takes nothing off", () => {
    expect(() => volume(box(40), flip(box(10, [100, 0, 0])))).toThrow("inside out");
    expect(() => volume(box(40), flip(box(30)), flip(box(20)))).toThrow("inside out");
  });

  test.each([
    ["at a corner", box(10, [7, 7, 7]), "overlap"],
    ["along two faces", box(10, [5, 0, 0]), "overlap"],
    ["by a hundredth", box(10, [9.99, 1, 1]), "overlap"],
    ["exactly", box(10), "same face twice"],
    ["as a cross", meshOf(cube([60, 2, 2], true)), "overlap"],
    ["through a hollow", both(flip(box(8)), meshOf(cube([60, 2, 2], true))), "overlap"],
  ])("lumps that overlap %s are not counted twice", (_, other, why) => {
    expect(() => volume(box(10), other)).toThrow(why);
  });

  test("a round pin in its hole is only touching", () => {
    // The two circles have different corners, so each cuts a little into the other.
    const plate = cube([40, 40, 10], true).subtract(cylinder(10, 8, 8, 48, true));
    const pin = cylinder(20, 8, 8, 37, true);
    const pair = both(meshOf(plate), meshOf(pin));
    const { volume } = geometryOf(pair, 0.03, today);
    if (volume.state === "unknown") throw new Error(volume.reason);
    near(volume.number, 16000 + Math.PI * 64 * 10, 16000 * 5);
    const wide = both(meshOf(plate), meshOf(cylinder(20, 9, 9, 37, true)));
    expect(() => geometryOf(wide, 0.03, today)).toThrow("overlap");
  });

  test("300 random pairs are refused exactly when they share space", { timeout: 60_000 }, () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const whole = (n: number) => Math.floor(random() * n);
    const shape = () => {
      // Half of them sit on a grid, so that many touch without overlapping.
      const size = whole(2) ? whole : (n: number) => random() * n;
      const made = [
        () => cube([1 + size(8), 1 + size(8), 1 + size(8)], true),
        () => cylinder(1 + size(8), 1 + size(4), 1 + size(4), 12 + whole(30), true),
        () => Manifold.sphere(1 + size(5), 24),
      ][whole(3)] as () => typeof ball;
      return made()
        .rotate([90 * whole(4), 90 * whole(4), whole(2) * random() * 360])
        .translate([size(10) - 5, size(10) - 5, size(6) - 3]);
    };
    const ball = Manifold.sphere(1);
    const seen = { apart: 0, shared: 0 };
    for (let i = 0; i < 300; i++) {
      const [a, b] = [shape(), shape()];
      const shared = a.intersect(b).volume();
      if (shared > 0 && shared < 1e-3) continue;
      const run = () => volume(meshOf(a), meshOf(b));
      if (shared) expect(run, `pair ${i}`).toThrow(/overlap|inside another/);
      else expect(run, `pair ${i}`).not.toThrow();
      seen[shared ? "shared" : "apart"]++;
    }
    expect(Math.min(seen.apart, seen.shared)).toBeGreaterThan(100);
  });

  test("a large shape in two pieces is checked quickly", { timeout: 60_000 }, () => {
    const [ball, far] = [Manifold.sphere(20, 256), Manifold.sphere(20, 256).translate([30, 27, 0])];
    const start = performance.now();
    near(measureSolid(both(meshOf(ball), meshOf(far))).volume, 2 * ball.volume());
    expect(performance.now() - start).toBeLessThan(20_000);
  });
});

test("a figure in the wrong unit is never multiplied", () => {
  const [material] = weighable;
  const geometry = geometryOf(meshOf(shapes.box.solid), 0, today);
  const run = (m: Material, volume = geometry.volume) =>
    weigh({ ...example, materials: [m], parts: [solidPart(m, { geometry: { ...geometry, volume } })], instances: [] });
  const [m] = [material as Material];
  expect(run(m).total.state).toBe("known");
  const wrong = run(m, known(6, "mm"));
  expect(wrong.total.state).toBe("unknown");
  expect(wrong.unknown_parts[0]?.reason).toContain("Expected mm3");
  const dense = run({ ...m, properties: { density: [{ value: known(2.7, "kg") }] } });
  expect(dense.unknown_parts[0]?.reason).toContain("Expected kg/mm3");
});
