import { describe, expect, it } from "vitest";
import { makingNotes } from "./making";

describe("making notes", () => {
  it("lists parts and wires, and keeps names from starting Markdown", () => {
    const text = makingNotes({
      manifest: { name: "Lamp # one" },
      parts: [
        {
          id: "p",
          name: "Nano\n## x",
          count: 2,
          settings: {},
          mass: { source: "unknown" },
          pins: [{ id: "a", label: "D2", volts: { state: "unknown" } }],
        },
      ],
      instances: [{ id: "i", part_id: "p", name: "Nano" }],
      settings: {},
      brief: "",
      requirements: [],
      wires: [{ from: { instance_id: "i", pin_id: "a" }, to: { instance_id: "i", pin_id: "b" } }],
      artifacts: [],
    } as never);
    expect(text).toContain("- 2 × Nano \\#\\# x");
    expect(text).toContain("- Nano D2 to Nano b");
    expect(text).not.toContain("\n## x");
  });
});
