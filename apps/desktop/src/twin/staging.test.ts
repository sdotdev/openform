import { expect, it } from "vitest";
import { Staging } from "./staging";

it("puts new pieces in one after another, with no more than three hands, and ends", () => {
  const staging = new Staging();
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  staging.add(ids, 0);
  const first = staging.at(1);
  expect(first.turns.map((t) => t.id)).toEqual(["p0"]);
  expect(first.waiting.size).toBe(11);
  expect(new Set(staging.at(800).turns.map((t) => t.hand)).size).toBeLessThanOrEqual(3);
  // Those added later wait for a free hand.
  staging.add(["late"], 900);
  expect(staging.at(901).waiting.has("late")).toBe(true);
  expect(staging.at(60_000).turns).toEqual([]);
  expect(staging.busy).toBe(false);
});
