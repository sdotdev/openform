// The fallback engine: the same OpenCascade with every function included.
process.env.CAD_ENGINE = "full";
const { default: test } = await import("node:test");
const { default: assert } = await import("node:assert/strict");
const { loadKernel } = await import("../src/kernel.mjs");
const { makeBase, baseVolume } = await import("../src/desk-arm.mjs");
const { findCylinders } = await import("../src/edit-imported.mjs");
const { importPart, measure, toSTEP } = await import("../src/import-export.mjs");
const { readNamedParts, removeFaces } = await import("../src/full-engine.mjs");
const { VOLUME, fixture, near, nearSize } = await import("./helpers.mjs");
await loadKernel();

test("the corner radius of an imported base can be changed", async () => {
  const { shape } = await importPart(await toSTEP(makeBase()));
  const outer = findCylinders(shape).filter((c) => !c.hollow && Math.abs(c.radius - 8) < 1e-6);
  assert.equal(outer.length, 4);
  const sharp = removeFaces(shape, outer.flatMap((c) => c.faces));
  const at = (r) => baseVolume() + (4 - Math.PI) * (64 - r * r) * 40;
  near(measure(sharp).volume, at(0), at(0) * VOLUME, "sharp corners");
  const corner = ([x, y]) => Math.abs(Math.abs(x) - 45) < 1e-6 && Math.abs(Math.abs(y) - 35) < 1e-6;
  const edges = (e) => corner(e.startPoint.toTuple()) && corner(e.endPoint.toTuple()) && Math.abs(e.length - 40) < 1e-6;
  const back = await importPart(await toSTEP(sharp.solids[0].fillet((e) => (edges(e) ? 6 : null))));
  near(back.volume, at(6), at(6) * VOLUME, "6 mm corners");
  nearSize(back.size, [90, 70, 40]);
  assert.ok(back.valid);
});

test("part names and positions are read from an assembly", () => {
  const parts = readNamedParts(fixture("assembly-named.step"));
  assert.deepEqual(parts.map((p) => p.name).sort(), ["servo_body", "servo_bracket"]);
  const body = parts.find((p) => p.name === "servo_body").shape;
  nearSize(body.boundingBox.center, [30, 0, 0]);
});

test("parts inside a moved and turned sub-assembly keep their real positions", () => {
  const parts = readNamedParts(fixture("assembly-nested.step"));
  assert.equal(parts.length, 2);
  const at = parts.map((p) => p.shape.boundingBox.center.map((v) => Math.round(v * 1e6) / 1e6 + 0)).sort((a, b) => a[1] - b[1]);
  nearSize(at[0], [0, -40, 0]);
  nearSize(at[1], [10, 50, 0]);
});
