import { expect, test } from "vitest";
import { expertCommand } from "./roles";

test("a field typed after a slash is taken from the words", () => {
  expect(expertCommand("/cad")).toEqual({ role: "cad", on: true, rest: "" });
  expect(expertCommand(" /Code off")).toEqual({ role: "code", on: false, rest: "" });
  expect(expertCommand("/electronics why does it reset?")).toEqual({
    role: "electronics",
    on: true,
    rest: "why does it reset?",
  });
  expect(expertCommand("/design offset the lid")).toEqual({ role: "design", on: true, rest: "offset the lid" });
  expect(expertCommand("/cadence")).toBeUndefined();
  expect(expertCommand("make /cad bigger")).toBeUndefined();
});
