import { expect, it } from "vitest";
import { splitMoving } from "./moving";

it("takes the solid on top, with its colour, and leaves the one on the floor", () => {
  // Two triangles that share no corner: one lies on the floor, the other stands above it.
  const positions = new Float32Array([0, 0, 0, 4, 0, 0, 0, 4, 0, 1, 1, 5, 3, 1, 5, 2, 3, 7]);
  const mesh = {
    positions,
    normals: null,
    triangles: new Uint32Array([0, 1, 2, 3, 4, 5]),
    colours: [
      { triangles: 1, colour: "#000000" },
      { triangles: 1, colour: "#ffffff" },
    ],
  };
  const split = splitMoving(mesh);
  expect([...(split?.moving.triangles ?? [])]).toEqual([3, 4, 5]);
  expect(split?.moving.colours.map((c) => c.triangles)).toEqual([0, 1]);
  expect(split?.still.colours.map((c) => c.triangles)).toEqual([1, 0]);
  expect(split?.pivot).toEqual([2, 2, 5]);
  expect(splitMoving({ ...mesh, triangles: new Uint32Array([0, 1, 2]) })).toBeUndefined();
});
