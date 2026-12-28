import type { Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { type Design, readReply } from "./blocks";
import { anyGap, designGaps, projectGaps } from "./gaps";

/** S's lamp: the head and the flag have pins or are held, and no shape was written. */
const lamp = (extra: object) =>
  readReply(
    `\`\`\`openform\n${JSON.stringify({
      kind: "design",
      summary: "A desk lamp with a flag.",
      requirements: [{ text: "The flag swings.", priority: "must" }],
      parts: [
        { id: "board", known: "esp32-s3-devkitc-1", at: [[0, 0, 0]] },
        { id: "base", name: "Base", shape: "x", at: [[0, 0, 0]] },
        { id: "head", name: "Lamp head", ...extra },
        { id: "screw", name: "Screw", count: 4 },
      ],
      joints: [{ piece: { part: "base" }, on: "outside", how: "fixed" }],
    })}\n\`\`\``,
  ).block as Design;

const bulbPins = [{ id: "a", label: "+", role: "input" }];

describe("what the model would leave out", () => {
  it("names a part that would be a piece with no shape, and not a screw", () => {
    expect(designGaps(lamp({ pins: bulbPins }))).toEqual({ noShape: ["Lamp head"], noPlace: [] });
  });

  it("names a shape that stands nowhere", () => {
    expect(designGaps(lamp({ shape: "x", bought: true }))).toEqual({ noShape: [], noPlace: ["Lamp head"] });
  });

  it("finds nothing when all is drawn", () => {
    expect(anyGap(designGaps(lamp({ shape: "x", at: [[0, 0, 40]] })))).toBe(false);
  });

  it("names the pieces of a project by what they lack", () => {
    const project = {
      instances: [
        { id: "1", part_id: "base", name: "Base", place: { state: "known" } },
        { id: "2", part_id: "head", name: "Lamp head", place: { state: "known" } },
        { id: "3", part_id: "flag", name: "Flag", place: { state: "unknown" } },
      ],
      artifacts: ["base", "flag"].map((id) => ({ kind: "shape", about: { record: "part", id } })),
    } as unknown as Project;
    expect(projectGaps(project)).toEqual({ noShape: ["Lamp head"], noPlace: ["Flag"] });
  });
});
