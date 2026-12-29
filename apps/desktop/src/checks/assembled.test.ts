import { expect, it } from "vitest";
import { apart } from "./assembled";

const piece = (name: string, x: number) => ({
  id: name,
  name,
  box_mm: { min: [x, 0, 0] as [number, number, number], max: [x + 10, 10, 10] as [number, number, number] },
});

it("names a piece that hangs in the air, and none that meet", () => {
  expect(apart([piece("Base", 0), piece("Neck", 10), piece("Shade", 45)])).toEqual([
    { piece: "Shade", nearest: "Neck", gap_mm: 25 },
  ]);
  expect(apart([piece("Alone", 0)])).toEqual([]);
});
