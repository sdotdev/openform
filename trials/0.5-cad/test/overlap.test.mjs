import test from "node:test";
import assert from "node:assert/strict";
import { drawCircle, makeBox, makeCylinder, makeSphere, measureVolume } from "replicad";
import { loadKernel } from "../src/kernel.mjs";
import { DEFAULTS as D, makeBase, makeLid } from "../src/desk-arm.mjs";
import { overlap } from "../src/overlap.mjs";
import { near, nearSize } from "./helpers.mjs";

await loadKernel();
const share = (a, b, s, what) => near(a, b, b * s, what);

test("two boxes overlap by exactly 500 mm³", () => {
  const r = overlap(makeBox([0, 0, 0], [20, 20, 20]), makeBox([10, 10, 15], [30, 30, 35]));
  near(r.volume, 500, 500e-6);
  nearSize(r.bounds[0], [10, 10, 15]); nearSize(r.bounds[1], [20, 20, 20]);
});

test("touching and separate parts have no overlap", () => {
  const a = makeBox([0, 0, 0], [10, 10, 10]);
  near(overlap(a, makeBox([10, 0, 0], [20, 10, 10])).volume, 0, 1e-6);
  near(overlap(a, makeBox([10.01, 0, 0], [20, 10, 10])).volume, 0, 0);
  near(overlap(a, makeBox([9.99, 0, 0], [20, 10, 10])).volume, 1, 1e-4);
});

test("crossed cylinders match 16r³/3 and improve with a finer mesh", () => {
  const x = makeCylinder(10, 40, [-20, 0, 0], [1, 0, 0]), y = makeCylinder(10, 40, [0, -20, 0], [0, 1, 0]);
  const exact = 16000 / 3;
  const err = [0.1, 0.01, 0.001].map((tolerance) => Math.abs(overlap(x, y, { tolerance, angularTolerance: 1 }).volume / exact - 1));
  assert.ok(err[0] > err[1] && err[1] > err[2], err.join());
  assert.ok(err[1] < 5e-3 && err[2] < 5e-4, err.join());
});

test("two spheres match the lens formula", () => {
  const R = 10, d = 12, exact = Math.PI * (4 * R + d) * (2 * R - d) ** 2 / 12;
  share(overlap(makeSphere(R), makeSphere(R).translate(d, 0, 0), { tolerance: 0.002, angularTolerance: 0.05 }).volume, exact, 5e-3);
});

test("desk arm: closed lid is clear, pressed lid and dropped arm clash by the calculated amount", () => {
  const base = makeBase(), lid = makeLid();
  near(overlap(base, lid).volume, 0, 0.01, "closed");
  const area = (o) => (D.width - 2 * o) * (D.depth - 2 * o) - (4 - Math.PI) * (D.cornerRadius - o) ** 2;
  const exact = area(0) - area(D.wall) + 4 * Math.PI * (D.bossRadius ** 2 - D.screwRadius ** 2);
  // clone() first: replicad deletes a shape when it is moved.
  const pressed = lid.clone().translate(0, 0, -1);
  share(overlap(base, pressed).volume, exact, 5e-3, "pressed 1 mm");
  share(measureVolume(base.intersect(pressed)), exact, 1e-6, "same clash, exact solids");
  const top = D.height + D.lidThickness;
  share(overlap(lid, makeBox([20, -5, top - 1.5], [40, 5, top + 10])).volume, 300, 1e-6, "arm in lid");
});

test("a coarse mesh reports a clash between parts that really fit", () => {
  // 0.05 mm of clearance all round, with the pin turned so its flats do not line up with the hole's.
  const block = makeBox([-20, -20, 0], [20, 20, 10]).cut(makeCylinder(10, 10));
  const pin = drawCircle(9.95).sketchOnPlane("XY").extrude(10).rotate(7, [0, 0, 0], [0, 0, 1]);
  assert.ok(overlap(block, pin, { tolerance: 0.2, angularTolerance: 1 }).volume > 0.1);
  near(overlap(block, pin, { tolerance: 0.01, angularTolerance: 0.1 }).volume, 0, 1e-9);
});
