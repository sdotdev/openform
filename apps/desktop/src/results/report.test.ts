import type { Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { readReport } from "./report";

const project = {
  instances: [{ id: "led", name: "Red light" }],
  joints: [{ id: "j", name: "Lift", moves: { motion: "turns" } }],
} as unknown as Project;

describe("readReport", () => {
  it("says a simulated run in words", () => {
    const run = JSON.stringify({
      simulated: true,
      seconds: 3,
      joints: { j: { position: 45 } },
      readings: { led: { kind: "light", lit: "yes" } },
      problems: [],
      clashes: [],
    });
    expect(readReport(run, project)?.found).toEqual([
      "Nothing hit anything, and no problem was found.",
      "Lift ended at 45°.",
      "Red light was on at the end.",
      "Ran for 3 s of simulated time.",
    ]);
  });
  it("leaves what a program printed alone", () => {
    expect(readReport("12 tests passed", project)).toBeUndefined();
  });
});
