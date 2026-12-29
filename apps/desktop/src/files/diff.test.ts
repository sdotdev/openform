import { describe, expect, it } from "vitest";
import { diff } from "./diff";

const shown = (from: string, to: string) => diff(from, to).map((l) => `${l.mark}${l.text}`);

describe("diff", () => {
  it("shows a changed line with the lines around it", () => {
    const from = ["1", "2", "3", "4", "5", "6", "7", "8", "9"].join("\n");
    expect(shown(from, from.replace("5", "five"))).toEqual([" 2", " 3", " 4", "-5", "+five", " 6", " 7", " 8", "…"]);
  });

  it("keeps the lines that both have", () => {
    expect(shown("a\nb\nc", "b\nc\nd")).toEqual(["-a", " b", " c", "+d"]);
  });

  it("says nothing about two that are the same", () => {
    expect(shown("a\nb", "a\nb")).toEqual([]);
  });
});
