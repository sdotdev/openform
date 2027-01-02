import { expect, test } from "vitest";
import { printable } from "./printable";

/** A closed box from its two far corners, with every face looking out. */
function box([x, y, z]: [number, number, number], lift = 0) {
  const positions = new Float32Array(
    [0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [n & 1 ? x : 0, n & 2 ? y : 0, (n & 4 ? z : 0) + lift]),
  );
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const triangles = new Uint32Array(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d] as number[]));
  return { positions, triangles };
}

test("finds a thin wall and the size, and nothing hangs on a box on the bed", () => {
  const found = printable(box([40, 20, 0.8]));
  expect(found.size).toEqual([40, 20, expect.closeTo(0.8)]);
  expect(found.wall_mm).toBeCloseTo(0.8);
  expect(found.overhang_mm2).toBe(0);
});

test("a thick box has no thin wall", () => {
  expect(printable(box([10, 10, 10])).wall_mm).toBeCloseTo(10);
});

test("says when something tall and narrow stands on a wide base", () => {
  const joined = (...some: ReturnType<typeof box>[]) => ({
    positions: new Float32Array(some.flatMap((m) => [...m.positions])),
    triangles: new Uint32Array(some.flatMap((m, i) => [...m.triangles].map((n) => n + 8 * i))),
  });
  expect(printable(joined(box([100, 100, 4]), box([10, 10, 60]))).tall_mm).toBeCloseTo(60);
  expect(printable(box([40, 40, 60])).tall_mm).toBe(0);
});
