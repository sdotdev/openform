import test from "node:test";
import assert from "node:assert/strict";
import { loadKernel } from "../src/kernel.mjs";
import { DEFAULTS, makeBase, makeLid, baseVolume, lidVolume } from "../src/desk-arm.mjs";
import { importPart, measure, measureSTL, toSTEP, toSTL } from "../src/import-export.mjs";
import { LENGTH, VOLUME, near, nearSize } from "./helpers.mjs";

await loadKernel();
const variants = [{}, { width: 100 }, { height: 55 }, { wall: 2.2 }, { cornerRadius: 12 }, { servoRadius: 9.5 }];

for (const v of variants) {
  test(`desk arm with ${JSON.stringify(v)} matches hand-worked volumes and survives STEP and STL`, async () => {
    const p = { ...DEFAULTS, ...v };
    for (const [make, expected, height] of [
      [makeBase, baseVolume(v), p.height], [makeLid, lidVolume(v), p.lidThickness + p.lipHeight],
    ]) {
      const part = make(v), size = [p.width, p.depth, height], m = measure(part);
      assert.ok(m.valid);
      assert.equal(part.solids.length, 1);
      nearSize(m.size, size);
      near(m.volume, expected, expected * VOLUME, "volume");

      const back = await importPart(await toSTEP(part));
      nearSize(back.size, size);
      near(back.volume, expected, expected * VOLUME, "STEP volume");
      assert.ok(back.valid);

      const stl = measureSTL(await toSTL(part));
      nearSize(stl.size, size, 0.01);
      near(stl.volume, expected, expected * 1e-3, "STL volume");
      assert.equal(stl.openEdges, 0, "STL is watertight");
    }
  });
}

test("one size changes only what it should", () => {
  near(measure(makeBase({ width: 100 })).size[0] - measure(makeBase()).size[0], 10, LENGTH);
  assert.equal(makeBase({ width: 100 }).faces.length, makeBase().faces.length);
});

test("impossible sizes are refused", () => {
  assert.throws(() => makeBase({ cornerRadius: 3 }), RangeError);
  assert.throws(() => makeLid({ bossInset: 7 }), RangeError);
});
