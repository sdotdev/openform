import type { Quantity } from "@openform/contracts";
import { describe, expect, test } from "vitest";
import entries from "../library/entries.json";
import list from "../library/sources.json";
import { compare, credits, figureOf, find, materials, type Source, sources, unitOf, withoutSource } from "../src";
import { build, readFigure } from "../src/library";

const every = materials.flatMap((m) =>
  Object.entries(m.properties).flatMap(([property, readings]) => readings.map((r) => ({ m, property, r }))),
);
const knownOnes = every.flatMap(({ m, property, r }) =>
  r.value.state === "known" ? [{ m, property, r, q: r.value }] : [],
);
const get = (id: string) => materials.find((m) => m.id === id) ?? expect.fail(`no ${id}`);
const number = (q: Quantity) => (q.state === "known" ? q.number : Number.NaN);

describe("every figure in the library", () => {
  test("says where it is from, when, on what terms and under what conditions", () => {
    for (const { m, property, q } of knownOnes) {
      const { source, source_id, as_printed, date, licence, conditions, supplied_by } = q.evidence;
      const where = `${m.id} ${property}`;
      expect(
        sources.map((s) => s.id),
        where,
      ).toContain(source_id);
      expect(source, where).toMatch(/https:\/\//);
      expect(as_printed, where).toMatch(/\d.*, .*(page|table|filaments|section|certificate)/);
      expect(date, where).toBe("2026-12-27");
      expect(licence, where).toBeTruthy();
      expect(conditions?.length, where).toBeGreaterThan(10);
      // Nobody but the user or a maker's own record may be trusted above this.
      expect(supplied_by, where).toBe("published_reference");
    }
  });

  test("is in the right unit, has a range, and is a size that real things have", () => {
    const sizes: Record<string, [number, number]> = {
      density: [10e-9, 23_000e-9],
      stiffness: [100, 1_100_000],
      poissons_ratio: [0, 0.5],
      thermal_expansion: [1e-6, 300e-6],
      stretch_at_break: [0.001, 10],
    };
    for (const { m, property, q } of knownOnes) {
      const [low, high] = sizes[property] ?? [1, 3000];
      expect(q.unit, m.id).toBe(unitOf[property as keyof typeof unitOf]);
      expect(q.number, `${m.id} ${property}`).toBeGreaterThan(low);
      expect(q.number, `${m.id} ${property}`).toBeLessThan(high);
      expect(q.range?.low, m.id).toBeLessThanOrEqual(q.number);
      expect(q.range?.high, m.id).toBeGreaterThanOrEqual(q.number);
    }
  });

  test("the military handbook gives plain density and stiffness only", () => {
    const from = knownOnes.filter(({ q }) => q.evidence.source_id === "dod-5j");
    expect(from.length).toBeGreaterThan(20);
    expect(new Set(from.map((f) => f.property))).toEqual(new Set(["density", "stiffness"]));
  });

  test("wood says how damp it is, and strength along the grain is never given for across it", () => {
    for (const { m, property, r } of knownOnes.filter((k) => k.m.family === "wood" && k.property === "density")) {
      expect(r.moisture, `${m.id} ${property}`).toBeDefined();
    }
    const oak = get("red-oak");
    expect(figureOf(oak, "bending_strength", "along_grain").state).toBe("known");
    expect(figureOf(oak, "bending_strength", "across_grain")).toEqual({
      state: "unknown",
      reason: "It is known only along the grain, not across the grain.",
    });
    expect(figureOf(oak, "bending_strength")).toMatchObject({ state: "unknown" });
  });
});

describe("a few figures worked out by hand", () => {
  test.each([
    // 0.098 × 0.45359237 / 25.4³
    ["al-6061", "density", 2.71262e-6],
    // 9.9 million psi
    ["al-6061", "stiffness", 68_258],
    ["copper", "density", 8.96e-6],
    ["steel-structural", "density", 7.85e-6],
    // 0.63 × 1.12
    ["red-oak", "density", 0.7056e-6],
    ["stainless-304", "thermal_expansion", 14.83e-6],
    ["pla-prusament", "stretch_at_break", 0.0265],
  ] as const)("%s %s", (id, property, expected) => {
    const direction = id === "pla-prusament" ? "along_layers" : undefined;
    expect(number(figureOf(get(id), property, direction)) / expected).toBeCloseTo(1, 4);
  });
});

test("a printed figure keeps the precision it was printed with", () => {
  expect(readFigure("2,800")).toMatchObject({ number: 2800, low: 2750, high: 2850 });
  expect(readFigure("0.098")).toMatchObject({ low: 0.0975, high: 0.0985 });
  expect(readFigure("1.200 ± 0.002")).toMatchObject({ number: 1.2, low: 1.198, high: 1.202 });
  expect(readFigure("2.1–2.3")).toMatchObject({ number: 2.2, low: 2.1, high: 2.3 });
  for (const bad of ["", "about 5", "28,00", "-3", "1.2.3"])
    expect(() => readFigure(bad), bad).toThrow("is not a number");
});

describe("materials with no source", () => {
  test.each(["brass", "cast-iron", "nylon", "polypropylene", "hdpe", "ldpe", "silicone"])(
    "%s is listed as unknown",
    (id) => {
      const density = figureOf(get(id), "density");
      expect(density.state).toBe("unknown");
      if (density.state === "unknown") expect(density.reason).toMatch(/Weigh a part, or import a datasheet/);
      expect(knownOnes.filter((k) => k.m.id === id)).toEqual([]);
    },
  );
});

test("names are unique, and a product points at a material that exists", () => {
  const ids = materials.map((m) => m.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(materials.map((m) => m.name)).size).toBe(ids.length);
  for (const m of materials) if (m.based_on) expect(ids).toContain(m.based_on);
});

test("people find a material by the name they know", () => {
  const first = (text: string) => find(text)[0]?.id;
  expect(first("Perspex")).toBe("acrylic");
  expect(first("aluminum 6061")).toBe("al-6061");
  expect(first("drywall")).toBe("plasterboard");
  expect(first("pla")).toBe("pla");
  expect(first("304")).toBe("stainless-304");
  expect(first("brass")).toBe("brass");
  expect(find("unobtainium")).toEqual([]);
  expect(find("").length).toBe(materials.length);
});

test("comparing puts the lightest first and what is unknown last", () => {
  const all = compare(["steel-structural", "brass", "al-6061", "pla"].map(get), "density");
  expect(all.map((c) => c.material.id)).toEqual(["pla", "al-6061", "steel-structural", "brass"]);
});

describe("credits", () => {
  test("every source used is listed, with its licence and the notice it asks for", () => {
    expect(
      credits()
        .map((s) => s.id)
        .sort(),
    ).toEqual(sources.map((s) => s.id).sort());
    for (const s of credits()) expect(s.credit && s.licence && s.url, s.id).toBeTruthy();
    const ofd = credits([get("pla")]);
    expect(ofd.map((s) => s.id)).toEqual(["ofd"]);
    expect(ofd[0]?.notice).toMatch(/^Copyright © 2025 SimplyPrint ApS/);
    expect(ofd[0]?.notice).toContain("WITHOUT WARRANTY OF ANY KIND");
    for (const s of sources.filter((s) => s.licence.startsWith("CC BY"))) expect(s.licence_url, s.id).toBeTruthy();
  });

  test("one source can be taken out in one step", () => {
    const less = list.map((s): Source => (s.id === "dod-5j" ? { ...s, withdrawn: true } : s));
    const left = build(entries as Parameters<typeof build>[0], less);
    expect(left).toHaveLength(materials.length);
    expect(credits(left).map((s) => s.id)).not.toContain("dod-5j");
    const alloy = left.find((m) => m.id === "al-6061") ?? expect.fail();
    expect(figureOf(alloy, "density")).toMatchObject({
      state: "unknown",
      reason: expect.stringContaining("withdrawn"),
    });
    // A copy in a project is cleaned the same way, and other sources stay.
    expect(withoutSource(get("al-7075"), "dod-5j")).toEqual(get("al-7075"));
  });
});

test("a source that is not on the list stops the build", () => {
  const [first] = entries as Parameters<typeof build>[0];
  expect(() => build([first as never], [])).toThrow('steel-structural, density: There is no source "nbsir-3223".');
});
