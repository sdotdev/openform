import { expect, it } from "vitest";
import { writing } from "./writing";

it("tells which step of a design is being written", () => {
  const steps = writing(
    '```openform\n{"kind":"design","requirements":[],"parts":[{"name":"Base"},{"known":"arduino-nano"',
  );
  expect(steps?.map((s) => s.state)).toEqual(["done", "now", "later", "later"]);
  expect(steps?.[1]?.found).toBe("Base, arduino-nano");
  expect(writing('{"kind":"build"')).toBeUndefined();
});
