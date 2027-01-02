import type { Part } from "@openform/contracts";
import { expect, test } from "vitest";
import { litArea } from "../src/index.ts";

test("a screen says where it lights up by its settings", () => {
  const screen = (settings: Part["settings"]) => litArea({ settings } as Part);
  const whole = (value: number) => ({ kind: "whole" as const, value });
  expect(screen({ lit_width: whole(55), lit_height: whole(27), lit_y: whole(3) })).toEqual({
    width: 55,
    height: 27,
    x: 0,
    y: 3,
  });
  expect(screen({ lit_width: whole(55) })).toBeUndefined();
});
