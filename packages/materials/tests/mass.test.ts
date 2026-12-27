import type { Material, Part, Project, Quantity } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { describe, expect, test } from "vitest";
import {
  figureOf,
  find,
  massOf,
  type PartWeight,
  type Point,
  placed,
  together,
  trustOf,
  weigh,
  weighParts,
} from "../src";
import { madeFor, rustFloat } from "../src/mass";
import { evidence, known, solidPart } from "./helpers";

const metal: Material = {
  id: "m",
  name: "Metal",
  family: "metal",
  properties: { density: [{ value: { ...known(1e-6, "kg/mm3"), range: { low: 0.9e-6, high: 1.2e-6 } } as Quantity }] },
};
/** A 10 mm cube of 1 g, whose corner is at its origin. */
const cube = (id: string, more: Partial<Part> = {}): Part => ({
  ...solidPart(metal, {
    geometry: {
      volume: known(1000, "mm3"),
      centre: { state: "known", at_mm: [5, 5, 5], evidence },
      volume_inertia: { state: "known", moments: [1e5 / 6, 1e5 / 6, 1e5 / 6], products: [0, 0, 0], evidence },
    },
  }),
  id,
  name: id,
  ...more,
});
const bought = (mass: Quantity, more = {}): Partial<Part> => ({
  mass: {
    from: "supplied",
    mass,
    centre_of_gravity: { state: "known", at_mm: [0, 0, 0], evidence },
    inertia: { state: "unknown", reason: "Not measured." },
    ...more,
  },
});
const at = (id: string, at_mm: Point, turn: [number, number, number, number] = [0, 0, 0, 1], part_id = id) => ({
  id,
  part_id,
  name: id,
  place: { state: "known" as const, at_mm, turn },
  held: false,
});
const product = (parts: Part[], instances = parts.map((p) => at(p.id, [0, 0, 0]))): Project => ({
  ...example,
  materials: [metal],
  parts,
  instances,
});

describe("the example project", () => {
  test("one unknown part makes the total unknown, and the rest is still shown", () => {
    const report = weigh(example);
    expect(report.total.state).toBe("unknown");
    expect(report.unknown_parts.length).toBeGreaterThan(0);
    expect(report.unknown_parts.map((p) => p.part_id)).toContain("resistor");
    // The base alone is 36 cm³ of aluminium, at least 96 g.
    expect(report.known_kg).toBeGreaterThan(0.096);
    expect(report.centre.state).toBe("unknown");
  });

  test("a sliced mass counts only while the part is what it was made for", () => {
    const arm = example.parts.find((p) => p.id === "arm") as Part;
    if (arm.mass.from !== "calculated") throw new Error("the example changed");
    // The core wrote this fingerprint, so both sides agree on it.
    expect(madeFor(example, arm.mass, true)).toBe(arm.mass.masses[0]?.made_for);
    expect(massOf(example, arm)).toMatchObject({ state: "known", kg: 0.0046, trust: "sliced" });
    const heavier = structuredClone(example);
    const spool = heavier.materials.find((m) => m.id === "pla-spool") as Material;
    spool.properties.density = [{ value: known(1.3e-6, "kg/mm3") }];
    expect(massOf(heavier, arm)).toMatchObject({
      state: "unknown",
      reason: expect.stringContaining("before the part changed"),
    });
  });
});

test("the scales beat the datasheet, and an agent's own reading is only an estimate until the user agrees", () => {
  const with_ = (...all: Quantity[]): Material => ({
    ...metal,
    properties: { density: all.map((value) => ({ value })) },
  });
  const agent = known(3e-6, "kg/mm3", { supplied_by: "agent", obtained: "datasheet" });
  const book = known(2e-6, "kg/mm3", { supplied_by: "published_reference", obtained: "reference" });
  const scales = known(4e-6, "kg/mm3", { supplied_by: "user", obtained: "measured", date: "2020-01-01" });
  expect(figureOf(with_(agent, book), "density")).toBe(book);
  const agreed = known(3e-6, "kg/mm3", {
    supplied_by: "agent",
    obtained: "datasheet",
    confirmed_by_user: "2026-12-27",
  });
  expect(figureOf(with_(agreed, book), "density")).toBe(agreed);
  expect(figureOf(with_(agreed, scales, book), "density")).toBe(scales);
  const newer = known(5e-6, "kg/mm3", {
    supplied_by: "published_reference",
    obtained: "reference",
    date: "2027-01-01",
  });
  expect(figureOf(with_(book, newer), "density")).toBe(newer);
});

test("numbers are written as the core writes them", () => {
  // The texts on the right were printed by serde_json 1.0.157, not worked out by hand.
  const same: [number, string][] = [
    [5760, "5760.0"],
    [0, "0.0"],
    [-0, "-0.0"],
    [0.2, "0.2"],
    [1.25e-6, "1.25e-6"],
    [1e-6, "1e-6"],
    [0.00012, "0.00012"],
    [0.00001, "0.00001"],
    [0.0000123, "0.0000123"],
    [12345.678, "12345.678"],
    [-3.5, "-3.5"],
    [1e15, "1000000000000000.0"],
    [9007199254740992, "9007199254740992.0"],
    [1e16, "1e+16"],
    [1.5e21, "1.5e+21"],
    [-2.5e20, "-2.5e+20"],
    [123456789012345680, "1.2345678901234568e+17"],
    [1.5e-7, "1.5e-7"],
    [5e-324, "5e-324"],
    [1.7976931348623157e308, "1.7976931348623157e+308"],
  ];
  for (const [x, text] of same) expect(rustFloat(x), text).toBe(text);
});

test("a figure that names no source is not used, unless it is the user's own", () => {
  const bare = known(0.01, "kg");
  if (bare.state === "known") delete bare.evidence.source;
  const report = weigh(product([cube("motor", bought(bare))]));
  expect(report.unknown_parts).toMatchObject([{ reason: "It does not name its source." }]);
  const mine = known(0.01, "kg", { supplied_by: "user", obtained: "measured" });
  if (mine.state === "known") delete mine.evidence.source;
  expect(weigh(product([cube("motor", bought(mine))])).total.state).toBe("known");
});

describe("one call gives the motion model every part", () => {
  const one = (part: Part) => weighParts(product([part]))[part.id] as PartWeight;

  test("a cube matches the hand figures", () => {
    // One cube, not three: 1 g, and m a²/6 about its centre.
    const { mass, centre_of_gravity, inertia } = one(cube("a", { count: 3 }));
    expect(mass).toMatchObject({ number: 0.001, unit: "kg", range: { low: 0.0009, high: 0.0012 } });
    expect(centre_of_gravity).toMatchObject({ state: "known", at_mm: [5, 5, 5] });
    if (inertia.state === "unknown") throw new Error(inertia.reason);
    for (const m of inertia.moments) expect(m).toBeCloseTo(0.1 / 6, 9);
    expect(inertia.about_mm).toEqual([5, 5, 5]);
  });

  test("a bought part's inertia is brought to its own centre and axes", () => {
    const { inertia } = one(
      cube(
        "motor",
        bought(known(2, "kg"), {
          centre_of_gravity: { state: "known", at_mm: [10, 0, 0], evidence },
          inertia: {
            state: "known",
            // About the origin, with its x along the part's y. Moving it takes off 2 × 10² about y and z.
            moments: [350, 100, 320],
            products: [0, 0, 0],
            about_mm: [0, 0, 0],
            axes: [
              [0, 1, 0],
              [-1, 0, 0],
              [0, 0, 1],
            ],
            evidence,
          },
        }),
      ),
    );
    if (inertia.state === "unknown") throw new Error(inertia.reason);
    inertia.moments.forEach((m, k) => {
      expect(m).toBeCloseTo([100, 150, 120][k] as number, 9);
    });
    expect(inertia).toMatchObject({
      about_mm: [10, 0, 0],
      axes: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    });
  });

  test("an unknown stays unknown, and does not hide the other parts", () => {
    const weights = weighParts(
      product([cube("a"), cube("b", bought(known(1, "mm"))), cube("c", bought(known(1, "kg")))]),
    );
    const states = Object.entries(weights).map(([id, w]) => [id, ...Object.values(w).map((x) => x.state)]);
    expect(states).toEqual([
      ["a", "known", "known", "known"],
      ["b", "unknown", "unknown", "unknown"],
      ["c", "known", "known", "unknown"],
    ]);
    expect(weights.b?.mass).toMatchObject({ reason: "Expected kg, but the value is in mm." });
    expect(weights.c?.inertia).toMatchObject({ reason: "Not measured." });
    const adrift = one(cube("d", bought(known(1, "kg"), { centre_of_gravity: { state: "unknown", reason: "Lost." } })));
    expect(adrift.centre_of_gravity).toMatchObject({ state: "unknown", reason: "Lost." });
    expect(adrift.inertia.state).toBe("unknown");
  });

  test("each part agrees with the whole product, in figures and in trust", () => {
    const project = product([cube("a"), cube("b")], [at("a", [0, 0, 0]), at("b", [30, 0, 0])]);
    const pieces = Object.values(weighParts(project)).map((w, k) => {
      if (w.mass.state === "unknown" || w.centre_of_gravity.state === "unknown" || w.inertia.state === "unknown") {
        throw new Error("unknown");
      }
      const piece = { kg: w.mass.number, centre: w.centre_of_gravity.at_mm, inertia: w.inertia };
      return placed(piece, { state: "known", at_mm: [30 * k, 0, 0], turn: [0, 0, 0, 1] });
    });
    const whole = together(pieces);
    expect(weigh(project)).toMatchObject({
      total: { kg: whole.kg },
      centre: { at_mm: whole.centre },
      inertia: { moments: whole.inertia.moments },
    });
  });

  test("a figure is trusted no more than what it was worked out from, and says what that was", () => {
    for (const [by, how, trust] of [
      ["published_reference", "reference", "published_reference"],
      ["manufacturer", "datasheet", "maker_datasheet"],
      ["agent", "datasheet", "estimate"],
      ["user", "measured", "calculated"],
    ] as const) {
      const value = known(1e-6, "kg/mm3", { supplied_by: by, obtained: how, source: "The book", conditions: "Dry" });
      const project = { ...product([cube("a")]), materials: [{ ...metal, properties: { density: [{ value }] } }] };
      const { mass, centre_of_gravity, inertia } = weighParts(project).a as PartWeight;
      const report = weigh(project);
      for (const [figure, total] of [
        [mass, report.total],
        [centre_of_gravity, report.centre],
        [inertia, report.inertia],
      ] as const) {
        if (figure.state === "unknown") throw new Error(figure.reason);
        expect(trustOf(figure.evidence)).toBe(trust);
        expect(total).toMatchObject({ trust });
      }
      expect(mass).toMatchObject({ evidence: { source: expect.stringContaining("The book"), conditions: "Dry" } });
    }
  });

  test("a figure from outside is worth what an agent's is", () => {
    for (const how of ["measured", "datasheet", "reference", "calculated", "sliced", "estimate"] as const) {
      const evidence = { supplied_by: "outside", obtained: how, date: "2026-12-27" } as const;
      expect(trustOf(evidence)).toBe("estimate");
      const confirmed = { ...evidence, confirmed_by_user: "2026-12-27" };
      expect(trustOf(confirmed)).toBe(trustOf({ ...confirmed, supplied_by: "agent" }));
    }
  });

  test("a print's balance and inertia are estimates, even when it was weighed", () => {
    const part = cube("arm");
    if (part.mass.from !== "calculated") throw new Error();
    const s = {
      layer_mm: 0.2,
      line_mm: 0.45,
      walls: 2,
      top_layers: 5,
      bottom_layers: 4,
      infill: 0.15,
      supports: false,
    };
    part.mass.process = { process: "printed", settings: s };
    const mass = known(0.0004, "kg", { supplied_by: "user", obtained: "measured" });
    part.mass.masses = [{ mass, made_for: madeFor(product([part]), part.mass, false) }];
    const weight = one(part);
    expect(weight.mass).toEqual(mass);
    for (const figure of [weight.centre_of_gravity, weight.inertia]) {
      if (figure.state === "unknown") throw new Error(figure.reason);
      expect(trustOf(figure.evidence)).toBe("estimate");
      expect(figure.evidence.conditions).toContain("evenly filled");
    }
  });
});

test("panels are weighed dry, and the report says so", () => {
  const panel = find("plywood")[0] as Material;
  const part = cube("shelf");
  if (part.mass.from !== "calculated") throw new Error();
  part.mass.material_id = panel.id;
  const project = { ...product([part]), materials: [panel] };
  expect(weigh(project).notes).toEqual([expect.stringMatching(/shelf is for wood with no moisture/)]);
  expect(weigh({ ...project, materials: [{ ...metal, id: panel.id }] }).notes).toEqual([]);
});

describe("a product adds up", () => {
  test("every piece counts, and ranges stay ranges", () => {
    const report = weigh(product([cube("a", { count: 3 })], [at("1", [0, 0, 0], undefined, "a")]));
    expect(report.total).toMatchObject({ state: "known" });
    if (report.total.state === "unknown") throw new Error();
    expect(report.total.kg).toBeCloseTo(0.003, 12);
    expect(report.total.range?.low).toBeCloseTo(0.0027, 12);
    expect(report.total.range?.high).toBeCloseTo(0.0036, 12);
    expect(report.known_kg).toBeCloseTo(0.0027, 12);
    // Two of the three have no place yet, so where it balances is anyone's guess.
    expect(report.unplaced_parts).toMatchObject([{ part_id: "a", count: 2 }]);
    expect(report.centre).toEqual({ state: "unknown", reason: "2 pieces are not placed yet." });
  });

  test("two cubes balance half way between them", () => {
    const report = weigh(
      product([cube("a", { count: 2 })], [at("1", [0, 0, 0], undefined, "a"), at("2", [30, 0, 0], undefined, "a")]),
    );
    if (report.centre.state === "unknown" || report.inertia.state === "unknown") throw new Error();
    expect(report.centre.at_mm).toEqual([20, 5, 5]);
    const own = 0.001 * (100 / 6);
    expect(report.inertia.moments[0]).toBeCloseTo(2 * own, 9);
    expect(report.inertia.moments[1]).toBeCloseTo(2 * own + 0.002 * 225, 9);
  });

  test("turning the whole product turns its balance point and keeps its principal size", () => {
    const parts = [cube("a"), cube("b")];
    const here = weigh(product(parts, [at("a", [0, 0, 0]), at("b", [20, 10, 0])]));
    // A quarter turn about z takes x to y, and y to -x.
    const z = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as [number, number, number, number];
    const there = weigh(product(parts, [at("a", [0, 0, 0], z), at("b", [-10, 20, 0], z)]));
    if (here.centre.state === "unknown" || there.centre.state === "unknown") throw new Error();
    if (here.inertia.state === "unknown" || there.inertia.state === "unknown") throw new Error();
    const [x, y, up] = here.centre.at_mm;
    there.centre.at_mm.forEach((n, k) => {
      expect(n).toBeCloseTo([-y, x, up][k] as number, 9);
    });
    const [a, b, c] = here.inertia.moments;
    there.inertia.moments.forEach((n, k) => {
      expect(n).toBeCloseTo([b, a, c][k] as number, 9);
    });
    expect(here.inertia.products[0]).toBeGreaterThan(0);
    expect(there.inertia.products[0]).toBeCloseTo(-here.inertia.products[0], 9);
  });

  test("a bought part uses its own mass, centre and inertia, about any point and axes", () => {
    // A rod of 12 g, 100 mm long, lying along x in the part but given along z about one end.
    const rod = bought(known(0.012, "kg"), {
      centre_of_gravity: { state: "known", at_mm: [50, 0, 0], evidence },
      inertia: {
        state: "known",
        moments: [40, 40, 0],
        products: [0, 0, 0],
        about_mm: [0, 0, 0],
        axes: [
          [0, 1, 0],
          [0, 0, 1],
          [1, 0, 0],
        ],
        evidence,
      },
    });
    const { centre, inertia } = weigh(product([cube("rod", rod)]));
    if (centre.state === "unknown" || inertia.state === "unknown") throw new Error(JSON.stringify(inertia));
    expect(centre.at_mm).toEqual([50, 0, 0]);
    // m L²/3 about the end is m L²/12 about the middle.
    inertia.moments.forEach((n, k) => {
      expect(n).toBeCloseTo([0, 10, 10][k] as number, 9);
    });
  });

  test("a bought part whose inertia cannot be real is not used", () => {
    const wrong = bought(known(1, "kg"), {
      centre_of_gravity: { state: "known", at_mm: [50, 0, 0], evidence },
      inertia: {
        state: "known",
        moments: [1, 1, 1],
        products: [0, 0, 0],
        about_mm: [0, 0, 0],
        axes: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        evidence,
      },
    });
    const { total, centre, inertia } = weigh(product([cube("motor", wrong)]));
    expect([total.state, centre.state]).toEqual(["known", "known"]);
    expect(inertia).toMatchObject({ state: "unknown", reason: expect.stringContaining("motor") });
  });

  test("nor is one that is only impossible along a slant", () => {
    const wrong = bought(known(1, "kg"), {
      centre_of_gravity: { state: "known", at_mm: [1, 1, 0], evidence },
      // Moved to the centre this is [1, 1, 0] with a product of -1, which is negative along x = -y.
      inertia: {
        state: "known",
        moments: [2, 2, 2],
        products: [0, 0, 0],
        about_mm: [0, 0, 0],
        axes: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        evidence,
      },
    });
    expect(weigh(product([cube("motor", wrong)])).inertia.state).toBe("unknown");
  });

  test("an unknown centre of one part leaves the mass known and says which part", () => {
    const motor = bought(known(0.05, "kg"), { centre_of_gravity: { state: "unknown", reason: "Not measured." } });
    const report = weigh(product([cube("a"), cube("motor", motor)]));
    expect(report.total.state).toBe("known");
    expect(report.centre).toEqual({
      state: "unknown",
      reason: "The centre of gravity of motor is not known. Not measured.",
    });
  });

  test("a print's balance is only ever an estimate, and says so", () => {
    const part = cube("lid");
    if (part.mass.from !== "calculated") throw new Error();
    part.mass.process = { process: "printed" };
    const made_for = madeFor(product([part]), part.mass, false);
    part.mass.masses = [{ made_for, mass: known(0.0004, "kg", { supplied_by: "user", obtained: "measured" }) }];
    const report = weigh(product([part]));
    expect(report.total).toMatchObject({ state: "known", kg: 0.0004, trust: "user_measured" });
    expect(report.centre).toMatchObject({ state: "known", trust: "estimate" });
    expect(report.notes[0]).toContain("lid");
    if (report.inertia.state === "unknown") throw new Error();
    expect(report.inertia.moments[0]).toBeCloseTo(0.0004 * (100 / 6), 9);
  });

  test("a print without a mass is unknown, never weighed as if it were solid", () => {
    const part = cube("lid");
    if (part.mass.from !== "calculated") throw new Error();
    part.mass.process = { process: "printed" };
    expect(massOf(product([part]), part)).toMatchObject({
      state: "unknown",
      reason: expect.stringContaining("printed"),
    });
  });

  test("an empty project weighs nothing known, rather than zero", () => {
    expect(weigh(product([])).total).toEqual({ state: "unknown", reason: "The project has no parts yet." });
  });
});
