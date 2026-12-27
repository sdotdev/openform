import test from "node:test";
import assert from "node:assert/strict";
import { loadKernel } from "../src/kernel.mjs";
import { makeArm, makeDome } from "../src/arm.mjs";
import { armByHand, baseByHand, lidByHand } from "../src/by-hand.mjs";
import { makeBase, makeLid } from "../src/desk-arm.mjs";
import { combine, inertiaAbout, solidMass } from "../src/mass.mjs";
import { density, table } from "../src/materials.mjs";
import { printedMass } from "../src/printed.mjs";
import { fixture, near } from "./helpers.mjs";

await loadKernel();
const MASS = 1e-6, CENTRE = 0.001, INERTIA = 1e-3; // share, mm, share of the largest value
function same(a, b, mass = MASS, centre = CENTRE, inertia = INERTIA) {
  near(a.mass, b.mass, b.mass * mass, "mass");
  a.centre.forEach((v, i) => near(v, b.centre[i], centre, `centre ${"XYZ"[i]}`));
  const big = Math.max(...b.inertia.flat().map(Math.abs));
  a.inertia.forEach((r, i) => r.forEach((v, j) => near(v, b.inertia[i][j], big * inertia, `inertia ${"XYZ"[i]}${"XYZ"[j]}`)));
}
const cases = [["base", makeBase, baseByHand, "aluminium-7075"], ["lid", makeLid, lidByHand, "pla"], ["arm", makeArm, armByHand, "birch-yellow"]];

for (const [name, make, byHand, material] of cases)
  test(`${name} in ${material}: mass, centre and inertia match formulas`, () => {
    const { value } = density(material);
    same(solidMass(make(), value), byHand(value));
  });

test("the three parts together match formulas", () => {
  const cad = combine(cases.map(([, make, , m]) => solidMass(make(), density(m).value)));
  const hand = combine(cases.map(([, , byHand, m]) => byHand(density(m).value)));
  same(cad, hand);
  // What a servo turning the arm about Z feels.
  const about = (b) => inertiaAbout(b, [0, 0, 0])[2][2], rho = density("birch-yellow").value;
  near(about(solidMass(makeArm(), rho)), about(armByHand(rho)), about(armByHand(rho)) * INERTIA, "about the pivot");
});

test("moving and turning a part moves its centre and keeps its mass", () => {
  const a = solidMass(makeArm(), 1), b = solidMass(makeArm().rotate(90, [0, 0, 0], [0, 0, 1]).translate(5, 0, 0), 1);
  near(b.mass, a.mass, a.mass * MASS); near(b.centre[0], 5, CENTRE); near(b.centre[1], a.centre[0], CENTRE);
  near(b.inertia[0][0], a.inertia[1][1], a.inertia[1][1] * INERTIA);
});

test("a full print is the same body as a solid part", () => {
  same(printedMass(makeArm(), 1, { infill: 1 }), armByHand(1), 1e-3, 0.02, 2e-3);
});

test("the print estimate is within 10% of the slicer on flat-sided parts, and reads up to 20% low on a ball", () => {
  const { rows } = JSON.parse(fixture("prusaslicer-2.7.2.json"));
  const parts = { base: makeBase(), lid: makeLid().rotate(180, [0, 0, 0], [1, 0, 0]), arm: makeArm(), dome: makeDome() }, rho = density("pla").value;
  assert.equal(rows.length, 44);
  for (const r of rows) {
    const ours = printedMass(parts[r.part], rho, { infill: r.infill / 100 }).mass, what = `${r.part} at ${r.infill}%`;
    near(ours, r.slicerG, r.slicerG * (r.part === "dome" ? 0.2 : 0.1), what);
    if (r.part === "dome") assert.ok(ours < r.slicerG, what);
  }
});

test("an unknown density is refused, never counted as zero", () => {
  for (const d of [null, undefined, 0, NaN, -1]) {
    assert.throws(() => solidMass(makeArm(), d), /density is unknown/);
    assert.throws(() => printedMass(makeArm(), d), /density is unknown/);
  }
});

test("every material value has a unit, source and range, or is openly unknown", () => {
  for (const [id, m] of Object.entries(table.materials)) for (const key of ["density", "youngsModulus", "poissonsRatio", "yieldStrength"]) {
    const v = m[key], at = `${id}.${key}`;
    assert.ok(v.unit, at);
    if (v.value === null) { assert.ok(v.note, at); assert.equal(v.source, null, at); continue; }
    assert.ok(table.sources[v.source]?.url && table.sources[v.source]?.terms, at);
    assert.ok(v.range, at);
    if (v.min !== null) assert.ok(v.min <= v.value && v.value <= v.max, at);
  }
});

test("an unknown density is an error, never zero", () => {
  assert.throws(() => density("aluminium-6061"), /no density we can use/);
  assert.throws(() => density("unobtainium"), /unknown material/);
});
