import { describe, expect, it } from "vitest";
import { corrected, type TestPrint } from "./test-print";

const size = { id: "width", label: "Width", value: 40, min: 20, max: 60 };

describe("a test print", () => {
  it("draws it larger by what came out short, and does not add up over prints", () => {
    const first = corrected([], size, 39.7, "d") as TestPrint;
    expect(first).toMatchObject({ target: 40, set: 40.3 });
    expect(corrected([first], { ...size, value: 40.3 }, 39.9, "d")).toMatchObject({ target: 40, set: 40.4 });
  });

  it("takes a size changed by hand as the new aim, and refuses a wild figure", () => {
    const first = corrected([], size, 39.7, "d") as TestPrint;
    expect(corrected([first], { ...size, value: 50 }, 49.8, "d")).toMatchObject({ target: 50, set: 50.2 });
    expect(corrected([], size, 20, "d")).toHaveProperty("problem");
    expect(corrected([], size, Number.NaN, "d")).toHaveProperty("problem");
  });
});
