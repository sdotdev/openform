import Module from "manifold-3d";
import { expect, test } from "vitest";
import { swing } from "../src/swing.ts";

test("finds the step at which a mover goes into a piece that stands still", async () => {
  const wasm = await Module();
  wasm.setup();
  const mesh = wasm.Manifold.cube([10, 10, 10], true).getMesh();
  const parts = [{ positions: mesh.vertProperties, triangles: mesh.triVerts }];
  const at = (x: number) => ({ at_mm: [x, 0, 0] as [number, number, number], turn: [0, 0, 0, 1] });
  // The second box comes from 30 mm away towards the first, 5 mm a step. At 10 mm they only touch.
  const steps = [30, 25, 20, 15, 10, 5].map((x) => [at(0), at(x)]);
  const { runs, open } = swing(wasm, { parts, pieces: [0, 0], drawn: [at(0), at(30)], runs: [{ movers: [1], steps }] });
  expect(open).toEqual([]);
  expect(runs[0]).toMatchObject({ step: 5, pieces: [1, 0] });
});
