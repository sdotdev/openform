import { describe, expect, it } from "vitest";
import { arrange, BED_MM, GAP_MM, onPlates, PLATE_STEP_MM, turned } from "./plate";

/** A box from zero to the sizes, as triangles that look outwards. */
function box(x: number, y: number, z: number) {
  const positions = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0]);
  // biome-ignore format: one face a line.
  const triangles = [
    0, 2, 3, 0, 3, 1,
    4, 5, 7, 4, 7, 6,
    0, 1, 5, 0, 5, 4,
    2, 6, 7, 2, 7, 3,
    0, 4, 6, 0, 6, 2,
    1, 3, 7, 1, 7, 5,
  ];
  return { positions, triangles };
}

/** Where a placed box ends up on its plate. */
const spot = ({ at_mm, turn }: { at_mm: number[]; turn: [number, number, number, number] }, positions: number[]) => {
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    turned([positions[3 * i] as number, positions[3 * i + 1] as number, positions[3 * i + 2] as number], turn).map(
      (v, k) => v + (at_mm[k] as number),
    ),
  );
  return [0, 1, 2].map((k) => {
    const all = points.map((p) => p[k] as number);
    return [Math.min(...all), Math.max(...all)] as [number, number];
  });
};

describe("laying parts on the bed", () => {
  it("lays them flat, on the bed, apart from each other and on more plates when one is full", () => {
    const shapes = [box(5, 60, 200), box(150, 150, 10), box(150, 150, 10), box(40, 20, 10)];
    const { placed, plates, too_big } = arrange(shapes.map((shape, i) => ({ id: String(i), shape })));
    expect(too_big).toEqual([]);
    expect(plates).toBe(2);
    const spots = placed.map((p) => ({ plate: p.plate, at: spot(p, shapes[Number(p.id)]?.positions ?? []) }));
    for (const { at } of spots) {
      expect(at[2]?.[0]).toBeCloseTo(0);
      for (const k of [0, 1]) {
        expect(at[k]?.[0]).toBeGreaterThanOrEqual(-1e-6);
        expect(at[k]?.[1]).toBeLessThanOrEqual(BED_MM + 1e-6);
      }
    }
    // The tall thin one lies on its broad side.
    expect(spot(placed.find((p) => p.id === "0") as never, shapes[0]?.positions ?? [])[2]?.[1]).toBeCloseTo(5);
    for (const [i, a] of spots.entries())
      for (const b of spots.slice(i + 1)) {
        const apart = [0, 1].some(
          (k) => (a.at[k]?.[1] ?? 0) < (b.at[k]?.[0] ?? 0) || (b.at[k]?.[1] ?? 0) < (a.at[k]?.[0] ?? 0),
        );
        expect(a.plate !== b.plate || apart).toBe(true);
      }
  });

  it("says which part does not fit", () => {
    expect(arrange([{ id: "long", shape: box(400, 300, 10) }]).too_big).toEqual(["long"]);
  });
});

/** Two shapes as one. */
function both(a: ReturnType<typeof box>, b: ReturnType<typeof box>) {
  const first = a.positions.length / 3;
  return {
    positions: [...a.positions, ...b.positions],
    triangles: [...a.triangles, ...b.triangles.map((i) => i + first)],
  };
}
const moved = (s: ReturnType<typeof box>, by: number[]) => ({
  ...s,
  positions: s.positions.map((v, i) => v + (by[i % 3] as number)),
});

it("keeps a hollow base flat, and does not stand it on its edge to save the support inside", () => {
  const wall = () => box(120, 20, 8);
  const base = both(both(moved(box(120, 100, 4), [0, 0, 8]), wall()), moved(wall(), [0, 80, 0]));
  expect(arrange([{ id: "base", shape: base }]).placed[0]?.size_mm[2]).toBeCloseTo(12);
});

it("stands a tall pad on its rim, not on the thin edge of it", () => {
  const rim = (x: number, y: number, at: number[]) => moved(box(x, y, 22), at);
  const walls = both(
    both(rim(172, 4, [0, 0, 0]), rim(172, 4, [0, 145, 0])),
    both(rim(4, 141, [0, 4, 0]), rim(4, 141, [168, 4, 0])),
  );
  const pad = both(both(walls, moved(box(172, 149, 4), [0, 0, 22])), moved(box(8, 12, 161), [101, 69, 26]));
  expect(arrange([{ id: "pad", shape: pad }]).placed[0]?.size_mm[2]).toBeCloseTo(187);
});

it("a file for a printer has each piece on the bed, and a second plate beside the first", () => {
  // A square of 200 mm, drawn far from its own zero: two of them do not fit on one bed.
  const shape = { positions: [500, 500, 40, 700, 500, 40, 700, 700, 40, 500, 700, 40], triangles: [0, 1, 2, 0, 2, 3] };
  const { laid, too_big } = onPlates(["a", "b"].map((id) => ({ id, shape })));
  expect(too_big).toEqual([]);
  // Where each ends up: turned, then moved.
  const low = laid.map(({ at_mm, turn }) => {
    const points = [0, 3, 6, 9].map((i) => turned(shape.positions.slice(i, i + 3) as [number, number, number], turn));
    return [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k] as number)) + (at_mm[k] as number));
  });
  expect(low.map((p) => p[0])).toEqual([GAP_MM, GAP_MM + PLATE_STEP_MM]);
  expect(low.map((p) => p[2])).toEqual([0, 0]);
});
