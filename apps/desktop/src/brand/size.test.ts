import { describe, expect, it } from "vitest";
import { example } from "../../../../crates/contracts/ts/example";
import type { Mesh } from "../cad/files";
import { drawnSize } from "./size";

/** Two opposite corners of a block, which is all that its reach needs. */
const block = (x: number, y: number, z: number): Mesh => ({
  positions: new Float32Array([0, 0, 0, x, y, z, 0, 0, 0]),
  normals: null,
  triangles: new Uint32Array([0, 1, 2]),
  colours: undefined as never,
});

describe("the size of what is drawn", () => {
  it("is nothing without a shape, and says which pieces are left out", () => {
    const drawn = drawnSize(example, {});
    expect(drawn.size).toBeUndefined();
    expect(drawn.missing).toHaveLength(example.instances.length);
  });

  it("has the longer side across as its front, and names the rest", () => {
    const piece = example.instances.find((i) => i.place.state === "known");
    if (!piece) throw new Error("the example places a piece");
    const one = {
      ...example,
      instances: [{ ...piece, place: { ...piece.place, at_mm: [0, 0, 0], turn: [0, 0, 0, 1] } }],
    };
    const drawn = drawnSize(one as typeof example, { [piece.part_id]: block(20, 30, 50) });
    expect(drawn).toEqual({ size: { length: 50, width: 20, height: 30 }, missing: [] });
  });
});
