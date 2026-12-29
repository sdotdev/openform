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

// A closed block, 10 mm along each axis.
const block = () => {
  const positions = [0, 1].flatMap((z) => [0, 0, z, 1, 0, z, 1, 1, z, 0, 1, z]).map((n) => n * 10);
  const faces = [
    [0, 2, 1, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const triangles = faces.flatMap(([a, b, c, d], n) => (n === 0 ? [0, 3, 2, 0, 2, 1] : [a, b, c, a, c, d])) as number[];
  return { positions: new Float32Array(positions), triangles: new Uint32Array(triangles) };
};

const red = (pixels: Uint8ClampedArray) => {
  let count = 0;
  for (let at = 0; at < pixels.length; at += 4)
    if ((pixels[at] as number) > 2 * (pixels[at + 1] as number) && (pixels[at] as number) > 40) count++;
  return count;
};

it("shows the inside of a shape that is cut open, in another colour", () => {
  expect(red(draw(block()))).toBe(0);
  for (const across of ["width", "depth", "height"] as const)
    expect(red(draw({ ...block(), cut: { across, at: 50 } }))).toBeGreaterThan(10_000);
});

it("draws each mark in its own colour", () => {
  const pixels = draw({ ...block(), marks: new Uint8Array(12).fill(1) });
  const [left, top] = [SIDE / 2, SIDE + SIDE / 2];
  const at = (top * 2 * SIDE + left) * 4;
  expect(pixels[at]).toBeGreaterThan(pixels[at + 2] as number);
});
