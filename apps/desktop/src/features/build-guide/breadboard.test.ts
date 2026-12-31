import type { GuideStep, Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { holeName, jumperHole, layout } from "./breadboard";

const pin = (id: string, x: number, y: number) => ({ id, label: id, place: { state: "known", at_mm: [x, y, 0] } });
const project = {
  instances: [
    { id: "led", part_id: "L" },
    { id: "button", part_id: "B" },
  ],
  parts: [
    { id: "L", pins: [pin("plus", 1.27, 0), pin("minus", -1.27, 0)] },
    { id: "B", pins: [pin("a1", -3.25, 2.25), pin("a2", 3.25, 2.25), pin("b1", -3.25, -2.25), pin("b2", 3.25, -2.25)] },
  ],
} as unknown as Project;
const steps = [{ step: { breadboard: true, pieces: ["led", "button"] } }] as unknown as GuideStep[];

describe("the breadboard", () => {
  const { placed } = layout(project, steps);
  const at = (part: number) => Object.fromEntries((placed[part]?.pins ?? []).map((p) => [p.pin.id, holeName(p)]));

  it("gives each leg its own strip", () => {
    expect(at(0)).toEqual({ minus: "c2", plus: "c3" });
  });
  it("sets a button astride the gap, the joined legs across it", () => {
    // a1 and a2 are joined inside: the same column, one each side of the gap.
    expect(at(1)).toEqual({ a1: "e8", a2: "f8", b1: "e6", b2: "f6" });
  });
  it("puts a jumper in another hole of the pin's strip", () => {
    const taken = new Set<string>();
    expect(holeName(jumperHole({ column: 1, row: 2 }, taken))).toBe("e2");
    expect(holeName(jumperHole({ column: 1, row: 2 }, taken))).toBe("d2");
  });
});
