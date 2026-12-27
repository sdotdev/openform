import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { toStored } from "../src";
import { scales } from "../src/units";

test("units turn into the stored ones, and one that measures something else is refused", () => {
  expect(toStored(2.7, "g/cm³", "kg/mm3")).toBe(2.7e-6);
  expect(toStored(7850, "kg/m3", "kg/mm3")).toBeCloseTo(7.85e-6, 15);
  expect(toStored(1000, "psi", "N/mm2")).toBeCloseTo(6.89475729316836, 12);
  expect(() => toStored(1, "kg", "kg/mm3")).toThrow("measure different things");
  expect(() => toStored(1, "MPa", "kg/mm3")).toThrow("measure different things");
  expect(() => toStored(1, "furlong", "mm")).toThrow("does not know");
  expect(() => toStored(Number.NaN, "mm", "mm")).toThrow("not a usable number");
});

describe("the core's table in crates/core/src/units.rs", () => {
  const rust = readFileSync(new URL("../../../crates/core/src/units.rs", import.meta.url), "utf8");
  const values: Record<string, number> = { INCH: 25.4, POUND: 0.45359237, GRAVITY: 9.80665 };
  const work = (text: string) =>
    text
      .split("*")
      .map((t) => values[t.trim()] ?? Number(t.trim().replaceAll("_", "")))
      .reduce((a, b) => a * b, 1);
  const table = new Map<string, number>();
  for (const [, names = "", , times = "", over = ""] of rust.matchAll(
    /scale\(\s*&\[([^\]]*)\],\s*Unit::(\w+),\s*([^,]+),\s*([^,)]+),?\s*\)/g,
  )) {
    for (const [, name = ""] of names.matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      table.set(name.replace('\\"', '"'), work(times) / work(over));
    }
  }
  test.each(scales.flatMap(([names, , times, over]) => names.map((n) => [n, times / over] as const)))(
    '"%s" means the same there',
    (name, factor) => {
      expect(table.get(name)).toBeDefined();
      expect((table.get(name) ?? 0) / factor).toBeCloseTo(1, 12);
    },
  );
});
