import { expect, it } from "vitest";
import { draw, SIDE } from "./picture";

// A flat square, 10 by 10 mm, lying at z = 0.
const square = {
  positions: new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]),
  triangles: new Uint32Array([0, 1, 2, 0, 2, 3]),
};

const drawn = (pixels: Uint8ClampedArray, side: number) => {
  const [left, top] = [(side % 2) * SIDE, Math.floor(side / 2) * SIDE];
  let count = 0;
  for (let y = top; y < top + SIDE; y++)
    for (let x = left; x < left + SIDE; x++) if (pixels[(y * 2 * SIDE + x) * 4] !== 255) count++;
  return count;
};

it("shows a flat square from the top and the corner, and not from its edge", () => {
  const pixels = draw(square);
  const [front, right, top, corner] = [0, 1, 2, 3].map((side) => drawn(pixels, side));
  expect([front, right]).toEqual([0, 0]);
  expect(top).toBeGreaterThan(50_000);
  expect(corner).toBeGreaterThan(10_000);
});

it("says no to a shape with too many faces", () => {
  const triangles = new Uint32Array(3 * 200_001);
  expect(() => draw({ positions: square.positions, triangles })).toThrow("too many faces");
});
