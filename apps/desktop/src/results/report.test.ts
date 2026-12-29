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
  it("does not call a run clear when pieces could not be checked", () => {
    const run = JSON.stringify({ simulated: true, seconds: 1, contact_unsure: ["led"] });
    const report = readReport(run, project);
    expect(report?.found[0]).toBe("No hit or problem was found, but not every piece could be checked.");
    expect(report?.open).toEqual(["Whether these touch anything is not known: Red light."]);
  });
  it("leaves what a program printed alone", () => {
    expect(readReport("12 tests passed", project)).toBeUndefined();
    expect(readReport('{"passed":12,"failed":1}', project)).toBeUndefined();
  });
});
