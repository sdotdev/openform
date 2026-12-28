import { expect, test } from "vitest";
import { cost, sizes, type TypedCost } from "./Selling";

const typed: TypedCost = {
  kind: "assembly",
  how: "time",
  amount: "18",
  currency: "gbp",
  seconds: "7",
  units: "",
  note: " a friend's quote ",
  link: "",
};

test("batch sizes are read in order, once each", () => {
  expect(sizes("1000, 100 100")).toEqual([100, 1000]);
  for (const wrong of ["", "0", "1.5", "1,2,3,4,5,6,7", "2000000"]) expect(typeof sizes(wrong)).toBe("string");
});

test("a cost is what was typed, with its day", () => {
  expect(cost(typed, "2026-12-28")).toMatchObject({
    kind: "assembly",
    how: { how: "time", seconds: 7, per_hour: { millionths: 18_000_000, currency: "GBP" } },
    note: "a friend's quote",
    seen: "2026-12-28",
  });
  expect(cost({ ...typed, how: "nothing", amount: "" }, "2026-12-28")).toMatchObject({ how: { how: "nothing" } });
});

test("what cannot be right is not taken", () => {
  for (const wrong of [{ amount: "" }, { currency: "£" }, { seconds: "0" }, { link: "http://a.example" }])
    expect(typeof cost({ ...typed, ...wrong }, "2026-12-28")).toBe("string");
});
