import test from "node:test";
import assert from "node:assert/strict";
import { loadKernel } from "../src/kernel.mjs";
import { makeBase, baseVolume } from "../src/desk-arm.mjs";
import { EditRefused, findCylinders, findStretchPlane, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP, toSTL } from "../src/import-export.mjs";
import { VOLUME, fixture, near, nearSize } from "./helpers.mjs";

const { oc, replicad } = await loadKernel();
const CTC01 = () => importPart(fixture("nist/nist_ctc_01_asme1_rd.stp"));

// Sizes and volumes read by a separate full OpenCascade 7.9 build (verify/verify.py).
const outside = {
  "nist/nist_ctc_01_asme1_rd.stp": [[800, 450, 150], 14642823.557],
  "nist/nist_ctc_03_asme1_rc.stp": [[302.963, 485.445, 162.680], 331938.272],
  "nist/nist_ftc_10_asme1_rb.stp": [[158, 31, 75], 188318.067],
};
for (const [file, [size, volume]] of Object.entries(outside)) {
  test(`${file} imports and measures correctly`, async () => {
    const p = await importPart(fixture(file));
    assert.ok(p.valid);
    assert.equal(p.solids.length, 1);
    nearSize(p.size, size, 0.001);
    near(p.volume, volume, volume * VOLUME, "volume");
  });
}

test("loose wireframe inflates the raw import, so only solids are measured", async () => {
  const p = await CTC01();
  near(measure(p.raw).size[0], 1170, 0.01);
  near(p.size[0], 800, 0.001);
});

test("a hole in someone else's part is resized, exported and read back", async () => {
  const p = await CTC01();
  const holes = findCylinders(p.shape).filter((c) => c.hollow && c.complete && Math.abs(c.radius - 17.5) < 1e-6);
  assert.equal(holes.length, 4);
  for (const radius of [20, 15]) {
    const edited = resizeHole(p.shape, holes[0], radius);
    const expected = p.volume + Math.PI * (17.5 ** 2 - radius ** 2) * 100;
    const back = await importPart(await toSTEP(edited));
    nearSize(back.size, p.size);
    near(back.volume, expected, expected * VOLUME, "volume");
    assert.ok(back.valid);
    const after = findCylinders(back.shape).filter((c) => c.hollow && c.complete);
    assert.equal(after.filter((c) => Math.abs(c.radius - radius) < 1e-6).length, 1);
    assert.equal(after.filter((c) => Math.abs(c.radius - 17.5) < 1e-6).length, 3, "other holes are untouched");
  }
});

test("someone else's part is made 25 mm longer without distorting its holes", async () => {
  const p = await CTC01();
  const plane = findStretchPlane(p.shape, "X");
  const back = await importPart(await toSTEP(stretch(p.shape, "X", plane.at, 25)));
  nearSize(back.size, [825, 450, 150]);
  assert.ok(back.valid);
  const radii = (s) => findCylinders(s).filter((c) => c.complete).map((c) => c.radius.toFixed(4)).sort().join();
  assert.equal(radii(back.shape), radii(p.shape));
});

test("widening an imported base gives the same solid as changing the original parameter", async () => {
  const p = await importPart(await toSTEP(makeBase()));
  for (const width of [100, 80]) {
    const edited = stretch(p.shape, "X", 10, width - 90, { allowPockets: true }).translate(-(width - 90) / 2, 0, 0);
    const wanted = makeBase({ width });
    near(measure(edited).volume, baseVolume({ width }), baseVolume({ width }) * VOLUME, "volume");
    near(replicad.measureVolume(edited.cut(wanted)) + replicad.measureVolume(wanted.cut(edited)), 0, 0.01, "difference");
  }
});

test("the floor of an imported base can be thickened", async () => {
  const { shape } = await importPart(await toSTEP(makeBase()));
  const v = baseVolume({ floor: 5, height: 42, cableHeight: 22 });
  near(measure(stretch(shape, "Z", 1.5, 2)).volume, v, v * VOLUME, "volume");
});

test("an imported file has no parameters to change", async () => {
  const text = new TextDecoder().decode(await toSTEP(makeBase(), "base"));
  assert.match(text, /CYLINDRICAL_SURFACE/);
  assert.doesNotMatch(text, /cornerRadius|clearance|SKETCH|EXTRUDED|FEATURE/i);
  // Plain scaling is the only one-call resize, and it changes everything, including the wall.
  const p = await importPart(await toSTEP(makeBase()));
  const scaled = measure(p.shape.scale(100 / 90, [0, 0, 0]));
  near(scaled.size[1], 70 * 100 / 90, 0.001);
  assert.ok(Math.abs(scaled.volume - baseVolume({ width: 100 })) > 1000);
});

test("edits that cannot be done cleanly are refused", async () => {
  const base = (await importPart(await toSTEP(makeBase()))).shape;
  assert.throws(() => stretch(base, "X", -20, 5), EditRefused, "through the cable hole");
  assert.throws(() => stretch(base, "Z", 3, 5), EditRefused, "along a face");
  const wall = findCylinders(base).find((c) => !c.hollow && Math.abs(c.radius - 8) < 1e-6);
  assert.throws(() => resizeHole(base, wall, 9), EditRefused, "outer corner");
  const cable = findCylinders(base).find((c) => c.hollow && Math.abs(c.radius - 4) < 1e-6);
  assert.throws(() => resizeHole(base, cable, 30), EditRefused, "bigger than the wall");
  const { shape } = await CTC01();
  const crossed = findCylinders(shape).filter((c) => c.hollow && !c.complete);
  assert.ok(crossed.length > 0);
  for (const h of crossed) assert.throws(() => resizeHole(shape, h, h.radius * 1.05), EditRefused);
});

test("replicad's stock engine lacks what fillet removal and named import need", { skip: process.env.CAD_ENGINE === "full" }, () => {
  for (const name of ["BRepAlgoAPI_Defeaturing", "STEPCAFControl_Reader", "BRepBuilderAPI_GTransform", "IGESControl_Reader"])
    assert.equal(name in oc, false, name);
});

test("names, colours and annotations do not survive an import", async () => {
  const assembly = fixture("assembly-named.step"), before = assembly.toString("latin1");
  assert.match(before, /servo_bracket/); assert.match(before, /COLOUR/);
  const p = await importPart(assembly);
  assert.equal(p.solids.length, 2);
  near(p.volume, 20 * 10 * 5 + 8 * 8 * 8, 0.001, "volume");
  nearSize(p.min, [-10, -5, -4]); nearSize(p.max, [34, 5, 4]);
  assert.doesNotMatch(new TextDecoder().decode(await toSTEP(p.shape)), /servo_bracket/);

  const pmi = fixture("nist/nist_ctc_01_asme1_ap242-e1.stp");
  assert.match(pmi.toString("latin1"), /GEOMETRIC_TOLERANCE/);
  const out = new TextDecoder().decode(await toSTEP((await importPart(pmi)).shape));
  assert.doesNotMatch(out, /GEOMETRIC_TOLERANCE/);
});

test("broken files give a clear error", async () => {
  const whole = fixture("nist/nist_ctc_01_asme1_rd.stp");
  for (const bad of ["", "hello", whole.subarray(0, 100000)])
    await assert.rejects(importPart(bad, "case.step"), /case\.step is not a readable STEP file/);
  assert.ok((await importPart(whole)).valid, "a good file still opens afterwards");
});

test("an STL opens as a measured mesh that can be checked for overlap", async () => {
  const mesh = await replicad.importSTLAsMesh(new Blob([await toSTL(makeBase())]));
  near(mesh.volume(), baseVolume(), baseVolume() * 1e-3, "volume");
  const probe = replicad.makeBox([-5, -5, 1], [5, 5, 10]).meshShape({ tolerance: 0.01, angularTolerance: 0.1 });
  near(mesh.intersect(probe).volume(), 200, 0.001, "overlap with the 3 mm floor");
});
