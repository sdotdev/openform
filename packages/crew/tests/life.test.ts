import { describe, expect, it } from "vitest";
import { acts, moods } from "../src/life";

const work = ["read", "nod", "perk"] as const;

describe("moods", () => {
  it("lets only an agent at work look like one", () => {
    for (const [status, mood] of Object.entries(moods)) {
      const all = [...mood.does, ...(mood.turns ? [mood.turns] : [])];
      if (status !== "working")
        expect(
          all.filter((a) => (work as readonly string[]).includes(a)),
          status,
        ).toEqual([]);
    }
  });

  it("rests between two movements, for longer than any movement lasts", () => {
    for (const [status, { every, does }] of Object.entries(moods)) {
      expect(every[0], status).toBeLessThanOrEqual(every[1]);
      if (status !== "working") expect(every[0] * 1000, status).toBeGreaterThan(Math.max(...does.map((a) => acts[a])));
    }
  });
});
