import { describe, expect, it } from "vitest";
import { claimsCompiled } from "./compiled";

describe("a claim that a program compiled", () => {
  it("is found", () => {
    for (const said of [
      "The sketch compiled and fits the board.",
      "Done. It builds without errors!",
      "Firmware built successfully",
      "I checked it: it compiles cleanly.",
      "The firmware compiles with no warnings.",
      "The firmware compiled successfully under Arduino IDE.",
    ])
      expect(claimsCompiled(said), said).toBe(true);
  });

  it("is not seen in what says otherwise", () => {
    for (const said of [
      "I have not compiled it.",
      "It isn't compiled yet.",
      "Press build, and once it compiled you can run it.",
      "This is untested and uncompiled.",
      "```\n// compiles\n```",
    ])
      expect(claimsCompiled(said), said).toBe(false);
  });
});
