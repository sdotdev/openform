import { describe, expect, it } from "vitest";
import { figureText } from "./words";

const density = (number: number, low: number, high: number) =>
  figureText({
    state: "known",
    number: number / 1e6,
    unit: "kg/mm3",
    range: { low: low / 1e6, high: high / 1e6 },
    evidence: { supplied_by: "openform", obtained: "calculated", date: "" },
  });

describe("figureText", () => {
  it("leaves out a range that reads the same as the figure", () => {
    expect(density(8.02, 8.018, 8.022)).toBe("8.02 g/cm³");
  });
  it("keeps a range that says more", () => {
    expect(density(7.92, 7.9, 7.93)).toBe("7.92 g/cm³ (7.9 to 7.93)");
    expect(density(8.02, 8.03, 8.03)).toBe("8.02 g/cm³ (8.03 to 8.03)");
  });
});
