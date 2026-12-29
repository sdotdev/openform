import type { Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { planned } from "./apply";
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

const made = (id: string, ...names: string[]) => ({
  kind: "shape",
  about: { record: "part", id },
  latest: { files: names.map((name) => ({ path: `cad/${id}/${name}` })) },
});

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

  it("marks a part that is there as bought when it gets its stand-in shape", () => {
    const design = lamp({ shape: "x", bought: true, at: [[0, 0, 40]] });
    const project = {
      manifest: { up: [0, 0, 1] },
      requirements: [],
      parts: [{ id: "head", name: "Lamp head", count: 1, pins: [], settings: {} }],
      instances: [],
      joints: [],
      wires: [],
      artifacts: [],
    } as unknown as Project;
    let n = 0;
    const { records } = planned(design, "Codex", project, () => `id-${n++}`);
    const head = records.find((r) => r.record === "part" && r.value.id === "head");
    expect(head?.record === "part" && head.value.settings.bought).toEqual({ kind: "yes", value: true });
  });

  it("names the pieces of a project by what they lack", () => {
    const project = {
      instances: [
        { id: "1", part_id: "base", name: "Base", place: { state: "known" } },
        { id: "2", part_id: "head", name: "Lamp head", place: { state: "known" } },
        { id: "3", part_id: "flag", name: "Flag", place: { state: "unknown" } },
      ],
      artifacts: [
        ...["base", "flag"].map((id) => made(id, "shape.json", "view.bin")),
        // A source that no shape was made from.
        made("head", "source.json", "head.js"),
      ],
    } as unknown as Project;
    expect(projectGaps(project)).toEqual({ noShape: ["Lamp head"], noPlace: ["Flag"] });
  });
});
