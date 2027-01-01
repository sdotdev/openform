import { describe, expect, it } from "vitest";
import { againstSketch, formsOf } from "./forms";

const sketch =
  '<svg><path d="M0 0" data-part="Shade" data-form="cone"/><g data-form="ball" data-part="Bulb"></g></svg>';
const step = (surface: string) => new TextEncoder().encode(`#1=${surface}('',#2,1.);`);

describe("the sketch's forms", () => {
  it("reads the marks in any order", () => {
    expect(formsOf(sketch)).toEqual([
      { form: "cone", part: "Shade" },
      { form: "ball", part: "Bulb" },
    ]);
  });

  it("refuses a box where the sketch has a cone", () => {
    const solids = new Map([
      ["shade", step("PLANE")],
      ["bulb", step("SPHERICAL_SURFACE")],
    ]);
    expect(againstSketch([sketch], solids, new Set()).wrong).toEqual([
      '"Shade" is a cone in the sketch, and its shape has no cone surface',
    ]);
    solids.set("shade", step("CONICAL_SURFACE"));
    expect(againstSketch([sketch], solids, new Set()).wrong).toEqual([]);
  });

  it("leaves alone a part that is there, and says when nothing is marked", () => {
    expect(againstSketch([sketch], new Map(), new Set(["shade", "bulb"])).wrong).toEqual([]);
    expect(againstSketch([sketch], new Map(), new Set()).wrong).toHaveLength(2);
    expect(againstSketch(["<svg></svg>"], new Map(), new Set())).toEqual({ marked: false, wrong: [] });
  });
});
