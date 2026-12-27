import { readFileSync } from "node:fs";
import { afterAll, expect, test } from "vitest";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
const text = (name: string) => readFileSync(new URL(`./files/${name}`, import.meta.url), "latin1");
const open = (step: string, unit_mm?: number) =>
  client.run({ job: "open", bytes: Uint8Array.from(step, (c) => c.charCodeAt(0)), ...(unit_mm && { unit_mm }) });

const named = text("assembly-named.step");
const nist = text("nist_ctc_03_asme1_rc.stp");
const MM = "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )";

test("each body has the name, colour, size and volume that the file gives it", async () => {
  const { format, unit, size, bodies, not_read } = await open(named);
  expect({ format, unit, not_read }).toEqual({ format: "STEP", unit: { name: "mm", mm: 1 }, not_read: [] });
  expect(size[0]).toBeCloseTo(44, 6);
  expect(bodies.map(({ part, colours }) => [part, colours])).toEqual([
    ["servo_bracket", ["#ff0000"]],
    ["servo_body", ["#0000ff"]],
  ]);
  expect(bodies.map((b) => b.size_mm?.map(Math.round))).toEqual([
    [20, 10, 5],
    [8, 8, 8],
  ]);
  expect(bodies.every((b) => b.closed && !b.faults.length)).toBe(true);
});

test("a part that is used twice is there twice, with its name", async () => {
  const { bodies } = await open(text("assembly-nested.step"));
  expect(bodies.map((b) => [b.part, Math.round(b.volume_mm3 ?? 0)])).toEqual([
    ["tip", 64],
    ["tip", 64],
  ]);
});

test("a real file in inches", async () => {
  const { unit, size, bodies, not_read } = await open(nist);
  expect(unit).toEqual({ name: "inch", mm: 25.4 });
  expect(size[1]).toBeCloseTo(19.112, 6);
  expect(bodies[0]?.size_mm?.[1]).toBeCloseTo(485.4448, 6);
  expect(bodies[0]).toMatchObject({ part: "nist_ctc_03_asme1_rc", colours: ["#98aaaf"] });
  expect(not_read).toEqual(["Loose lines and curves."]);
});

test.each([
  ["cm", ".CENTI.", 10],
  ["m", "$", 1000],
  ["µm", ".MICRO.", 0.001],
  ["nm", ".NANO.", 1e-6],
  ["dm", ".DECI.", 100],
  ["dam", ".DECA.", 1e4],
  ["hm", ".HECTO.", 1e5],
  ["km", ".KILO.", 1e6],
  ["Mm", ".MEGA.", 1e9],
  ["Gm", ".GIGA.", 1e12],
  ["Tm", ".TERA.", 1e15],
  ["Pm", ".PETA.", 1e18],
  ["Em", ".EXA.", 1e21],
])("the engine and the text agree about %s", async (name, prefix, mm) => {
  const { unit, size, bodies } = await open(named.replaceAll(".MILLI.,.METRE.", `${prefix},.METRE.`));
  expect(unit).toEqual({ name, mm });
  expect(size[0]).toBeCloseTo(44, 6);
  expect((bodies[0]?.volume_mm3 ?? 0) / mm ** 3).toBeCloseTo(1000, 6);
});

test("a unit too small for the engine is named", async () => {
  for (const [name, prefix] of [
    ["pm", "PICO"],
    ["fm", "FEMTO"],
    ["am", "ATTO"],
  ])
    await expect(open(named.replaceAll(".MILLI.,.METRE.", `.${prefix}.,.METRE.`))).rejects.toThrow(
      `None of the solid bodies in this STEP file could be made. It may be damaged, or its unit of ${name} may be wrong.`,
    );
});

test("an inch is an inch, whatever it is given in", async () => {
  const cm = nist.replaceAll("(25.4)", "(2.54)").replaceAll("SI_UNIT(.MILLI.,.METRE.)", "SI_UNIT(.CENTI.,.METRE.)");
  expect(cm).not.toBe(nist);
  const { unit, bodies } = await open(cm);
  expect(unit).toEqual({ name: "inch", mm: 25.4 });
  expect(bodies[0]?.volume_mm3).toBeCloseTo(331_938.272, 2);
});

test("without a unit nothing has a size, until the user gives one", async () => {
  const none = named.replaceAll(MM, "( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )");
  const { unit, size, bodies } = await open(none);
  expect(unit).toBeNull();
  expect(size.map(Math.round)).toEqual([44, 10, 8]);
  expect(bodies.map((b) => [b.size_mm, b.volume_mm3])).toEqual([
    [null, null],
    [null, null],
  ]);
  const inches = await open(none, 25.4);
  expect(inches.unit?.mm).toBe(25.4);
  expect(inches.bodies[0]?.volume_mm3).toBeCloseTo(1000 * 25.4 ** 3, 3);
  // What the file says wins over what the user thinks.
  expect((await open(named, 25.4)).bodies[0]?.volume_mm3).toBeCloseTo(1000, 6);
});

test("a unit that cannot be read is said, and never asked for", async () => {
  for (const file of [
    named.replaceAll(".MILLI.,.METRE.", ".LIGHT.,.METRE."),
    nist.replaceAll("(25.4)", "(-25.4)"),
    nist.replaceAll("'INCH'", "$"),
  ]) {
    expect([named, nist]).not.toContain(file);
    for (const unit of [undefined, 100])
      await expect(open(file, unit)).rejects.toThrow(/in a unit that openform cannot read/);
  }
});

test("a body in a list of an unknown kind has the unit of the file", async () => {
  const odd = named.replaceAll("ADVANCED_BREP_SHAPE_REPRESENTATION", "SHAPE_REPRESENTATION_WITH_PARAMETERS");
  expect(odd).not.toBe(named);
  const { unit, bodies } = await open(odd.replaceAll(".MILLI.,.METRE.", ".CENTI.,.METRE."));
  expect(unit).toEqual({ name: "cm", mm: 10 });
  expect(bodies[0]?.volume_mm3).toBeCloseTo(1e6, 3);
  // With two units nobody can say which is meant, and an answer from the user would be converted twice.
  const two = await open(odd.replace(".MILLI.,.METRE.", ".CENTI.,.METRE."), 25.4);
  expect(two.unit).toEqual({ name: "cm", mm: 10 });
  expect(two.bodies.map((b) => b.volume_mm3)).toEqual([null, null]);
  expect(two.bodies[0]?.faults.join()).toContain("does not say which unit");
});

test("two units in one file, and a body without any", async () => {
  // The first is the assembly's own, the second the bracket's and the third the body's.
  let at = 0;
  const swap = (text: string) => named.replaceAll(MM, (all) => (++at === 3 ? text : all));
  const mixed = await open(swap("( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.CENTI.,.METRE.) )"));
  expect(mixed.bodies.map((b) => Math.round(b.volume_mm3 ?? 0))).toEqual([1000, 512_000]);
  expect(mixed.not_read.join()).toContain("mixes units: mm and cm");
  at = 0;
  const { bodies } = await open(swap("( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )"));
  expect(bodies[0]?.volume_mm3).toBeCloseTo(1000, 6);
  expect(bodies[1]).toMatchObject({ size_mm: null, volume_mm3: null });
  expect(bodies[1]?.faults.join()).toContain("does not say which unit");
});

test("faces with a colour of their own come after the colour of most", async () => {
  const [, face] = /CLOSED_SHELL\('',\(#(\d+)/.exec(named) ?? [];
  const extra = `#9001=STYLED_ITEM('',(#9002),#${face});
#9002=PRESENTATION_STYLE_ASSIGNMENT((#9003));
#9003=SURFACE_STYLE_USAGE(.BOTH.,#9004);
#9004=SURFACE_SIDE_STYLE('',(#9005));
#9005=SURFACE_STYLE_FILL_AREA(#9006);
#9006=FILL_AREA_STYLE('',(#9007));
#9007=FILL_AREA_STYLE_COLOUR('',#9008);
#9008=COLOUR_RGB('',0.5,1.,0.);
`;
  const { bodies } = await open(named.replace(/ENDSEC;\s*END-ISO/, `${extra}ENDSEC;\nEND-ISO`));
  expect(bodies.map((b) => b.colours)).toEqual([["#ff0000", "#80ff00"], ["#0000ff"]]);
});

test("a body with a face missing is not taken for a solid, and is named", async () => {
  // A part's surface with one of its six faces taken away.
  const gap = named.replace(/(CLOSED_SHELL\('',\()#\d+,/, "$1");
  const { bodies, not_read } = await open(gap);
  expect(bodies.map((b) => b.part)).toEqual(["servo_body"]);
  expect(not_read).toEqual([
    expect.stringMatching(/^1 body that could not be made solid.*gaps: servo_bracket\.$/),
    "5 loose surfaces that no body holds.",
  ]);
  // The same surface, but not said to be a body.
  const surface = named
    .replace(/MANIFOLD_SOLID_BREP\('',(#\d+)\)/, "SHELL_BASED_SURFACE_MODEL('',($1))")
    .replace("ADVANCED_BREP_SHAPE_REPRESENTATION", "MANIFOLD_SURFACE_SHAPE_REPRESENTATION");
  const half = await open(surface);
  expect(half.bodies.map((b) => b.part)).toEqual(["servo_body"]);
  expect(half.not_read).toContain("6 loose surfaces that no body holds.");
});

test("a text that the engine misreads moves its entries, and the names are still found", async () => {
  const odd = named.replaceAll("'servo_bracket','servo_bracket'", "'a''); #1=PRODUCT(''b','x'");
  expect(odd).not.toBe(named);
  const { bodies } = await open(odd);
  expect(bodies.map((b) => b.part)).toContain("servo_body");
});

test("a file with a damaged entry says so, even when a part is left", async () => {
  const { bodies, not_read } = await open(named.replace("MANIFOLD_SOLID_BREP", "MANIFOLD_SOLID_BREX"));
  expect(bodies).toHaveLength(1);
  expect(not_read[0]).toMatch(/^1 entry in the file that the CAD engine did not understand/);
});

test("files with many damaged lines never give a false size without a word", {
  timeout: 200_000,
}, async () => {
  const lines = named.split("\n");
  let refused = 0;
  for (let start = 0; start < 40; start++) {
    const broken = lines.map((line, i) =>
      i > 10 && (i * 7 + start) % 40 === 0 ? line.slice(0, line.length / 2) : line,
    );
    const said = await open(broken.join("\n")).catch((error: Error) => error);
    if (said instanceof Error) {
      expect(said.message).toMatch(/[.]$/);
      refused++;
      continue;
    }
    if (said.not_read.length) continue;
    expect(said.bodies).toHaveLength(2);
    for (const { volume_mm3, faults } of said.bodies) {
      const whole = [1000, 512].includes(Math.round(volume_mm3 ?? 0));
      expect(whole || faults.length > 0 || volume_mm3 === null, `start ${start}: ${volume_mm3}`).toBe(true);
    }
  }
  expect(refused).toBeGreaterThan(0);
});
