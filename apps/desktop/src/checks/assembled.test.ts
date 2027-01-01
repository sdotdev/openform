import { expect, it } from "vitest";
import { adrift, apart } from "./assembled";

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

it("names pieces that float together, away from what stays put", () => {
  const rocket = [piece("Base", 0), piece("Wheel", 10), piece("Body", 45), piece("Nose", 55)];
  expect(adrift(rocket, new Set(["Base"])).map((f) => f.piece)).toEqual(["Body", "Nose"]);
  expect(adrift(rocket.slice(0, 2), new Set(["Base"]))).toEqual([]);
});
