import { existsSync } from "node:fs";
import { materials } from "@openform/materials";
import { expect, test } from "vitest";
import { lookOf } from "./looks";

const file = (name: string) =>
  ["webp", "svg"].some((end) => existsSync(new URL(`./pictures/${name}.${end}`, import.meta.url)));

test("every material of the library has a picture that is there, but for mineral wool", () => {
  const without = materials.filter((m) => !lookOf(m)).map((m) => m.id);
  expect(without).toEqual(["mineral-wool"]);
  for (const m of materials) if (lookOf(m)) expect(file(lookOf(m) as string), m.id).toBe(true);
});

test("a material of the user's own takes the picture of what it is based on, or of its family", () => {
  expect(lookOf({ id: "mine", based_on: "walnut", family: "wood" })).toBe("walnut");
  expect(lookOf({ id: "mine", family: "filament" })).toBe("printed");
});
