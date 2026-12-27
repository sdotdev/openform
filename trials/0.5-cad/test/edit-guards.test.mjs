// Every refusal in src/edit-imported.mjs, by its message. Parts come in through STEP, as a user's would.
import test from "node:test";
import assert from "node:assert/strict";
import { loadKernel } from "../src/kernel.mjs";
import { checkBody, checkResized, checkStretched, EditRefused, findCylinders, findStretchPlane, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP } from "../src/import-export.mjs";
import { fixture, near, nearSize } from "./helpers.mjs";

const { oc, replicad } = await loadKernel();
const { makeBox, makeCylinder, measureVolume } = replicad;
const raw = { simplify: false };
const viaSTEP = async (s) => (await importPart(await toSTEP(s))).shape;
const block = (x = 40, y = 40, z = 10) => makeBox([0, 0, 0], [x, y, z]);
const drill = (s, r, x, y, z = -1, h = 100) => s.cut(makeCylinder(r, h, [x, y, z], [0, 0, 1]));
const holeAt = (s, r, nth = 0) => findCylinders(s).filter((c) => c.hollow && Math.abs(c.radius - r) < 1e-6)[nth];
const refused = (fn, message) => assert.throws(fn, (e) => {
  assert.ok(e instanceof EditRefused, `${e?.stack ?? e}`); assert.match(e.message, message); return true;
});
const CTC01 = async () => (await importPart(fixture("nist/nist_ctc_01_asme1_rd.stp"))).shape;

test("a hole cannot grow through, or too close to, the side of the part", async () => {
  const s = await viaSTEP(drill(block(), 3, 5, 20)), h = holeAt(s, 3);
  for (const r of [4.3, 4.999, 5, 5.002, 6]) refused(() => resizeHole(s, h, r), /would reach an edge or step/);
  near(measureVolume(resizeHole(s, h, 4.2)), 16000 - Math.PI * 4.2 ** 2 * 10, 0.001, "volume");
  assert.ok(resizeHole(s, h, 4.9, { minWall: 0.05 }), "the caller can choose a thinner wall");
});

test("holes in the NIST part cannot break out of the side", async () => {
  const s = await CTC01();
  for (let n = 0; n < 4; n++) refused(() => resizeHole(s, holeAt(s, 17.5, n), 50.1), /would reach an edge or step/);
  // The part is not symmetrical: only the two holes at Y = 45 have an edge 55 mm away.
  const near45 = findCylinders(s).filter((c) => c.hollow && Math.abs(c.radius - 12.5) < 1e-6 && Math.abs(c.start[1] - 45) < 1e-6);
  assert.equal(near45.length, 2);
  for (const h of near45) refused(() => resizeHole(s, h, 55.1), /would reach an edge or step/);
});

test("a hole cannot grow into the hole beside it", async () => {
  const s = await viaSTEP(drill(drill(block(), 3, 15, 20), 3, 25, 20));
  for (const r of [6.3, 7, 7.5]) refused(() => resizeHole(s, holeAt(s, 3), r), /would reach an edge or step/);
});

test("a hole cannot grow into a cavity that its end faces do not show", async () => {
  const s = await viaSTEP(drill(block(40, 40, 30), 3, 10, 20).cut(makeBox([15, 10, 10], [30, 30, 20])));
  refused(() => resizeHole(s, holeAt(s, 3), 4.5), /less than 0.8 mm of material/);
  refused(() => resizeHole(s, holeAt(s, 3), 6), /ran into other geometry|not a valid solid/);
  assert.ok(resizeHole(s, holeAt(s, 3), 4));
});

test("boring out a boss cannot delete it", async () => {
  const s = await viaSTEP(drill(block().fuse(makeCylinder(8, 15, [20, 20, 10], [0, 0, 1])), 3, 20, 20)), h = holeAt(s, 3);
  for (const r of [7.5, 7.9999, 8, 9]) refused(() => resizeHole(s, h, r), /would reach an edge or step/);
  const ok = resizeHole(s, h, 5);
  nearSize(measure(ok).size, [40, 40, 25]);
});

test("a hole with a side port is not treated as a plain hole", async () => {
  const box = drill(makeBox([0, 0, 0], [80, 80, 100]), 17.5, 40, 40);
  const s = await viaSTEP(box.cut(makeBox([40, 39.5, 50], [90, 40.5, 51]))), h = holeAt(s, 17.5);
  assert.ok(h.complete, "too small for the area check to notice");
  for (const r of [15, 20]) refused(() => resizeHole(s, h, r), /another opening cuts into the wall/);
});

test("holes on one axis are reported, and changed alone only when asked", async () => {
  const lugs = makeBox([0, 0, 0], [30, 30, 5]).fuse(makeBox([0, 0, 0], [5, 30, 30])).fuse(makeBox([0, 0, 25], [30, 30, 30]));
  const misaligned = await viaSTEP(drill(block(), 3, 20, 20, 7).cut(makeCylinder(3, 3, [20.02, 20, 0], [0, 0, 1])));
  const clevis = await viaSTEP(drill(lugs, 3, 18, 15));
  const counterbore = await viaSTEP(drill(drill(block(), 3, 20, 20), 6, 20, 20, 6));
  const groove = await viaSTEP(drill(drill(block(), 5, 20, 20), 7, 20, 20, 4, 2));
  const around = await viaSTEP(drill(block(), 8, 20, 20, 5).fuse(makeCylinder(3, 5, [20, 20, 5], [0, 0, 1])));
  for (const [s, r, count] of [[clevis, 3, 1], [misaligned, 3, 1], [counterbore, 3, 1], [counterbore, 6, 1], [groove, 5, 2], [groove, 7, 2], [around, 8, 1]])
    assert.throws(() => resizeHole(s, holeAt(s, r), r * 1.1), (e) => /share this hole's axis/.test(e.message) && e.related.length === count);
  const alone = { allowRelated: true };
  near(measureVolume(resizeHole(clevis, holeAt(clevis, 3), 4, alone)), measureVolume(clevis) - Math.PI * 7 * 5, 0.001);
  assert.ok(resizeHole(counterbore, holeAt(counterbore, 6), 7, alone));
  refused(() => resizeHole(counterbore, holeAt(counterbore, 3), 5.5, alone), /would reach an edge or step/);
  refused(() => resizeHole(counterbore, holeAt(counterbore, 3), 6, alone), /would reach an edge or step/);
  refused(() => resizeHole(counterbore, holeAt(counterbore, 6), 3, alone), /would reach a smaller hole or step/);
  refused(() => resizeHole(around, holeAt(around, 8), 3.5, alone), /would reach a smaller hole or step/);
});

test("a hole that is not plain, flat-ended and round is refused", async () => {
  const plain = drill(block(), 3, 20, 20);
  const rim = (e) => e.inPlane("XY", 10).ofCurveType("CIRCLE");
  const chamfered = await viaSTEP(plain.clone().chamfer(1, rim));
  refused(() => resizeHole(chamfered, holeAt(chamfered, 3), 4), /chamfered or rounded/);
  const crossed = await viaSTEP(plain.clone().cut(makeCylinder(2, 60, [-10, 20, 5], [1, 0, 0])));
  refused(() => resizeHole(crossed, holeAt(crossed, 3), 4), /not a plain full cylinder/);
  const stepped = await viaSTEP(plain.clone().cut(makeBox([20, 0, 8], [40, 40, 10])));
  refused(() => resizeHole(stepped, holeAt(stepped, 3), 4), /./);
  // Defects too small for the area check to notice.
  const slit = await viaSTEP(drill(makeBox([0, 0, 0], [80, 80, 100]), 17.5, 40, 40).cut(makeBox([40, 39.996, -1], [90, 40.004, 101])));
  refused(() => resizeHole(slit, holeAt(slit, 17.5), 20), /not full circles/);
  const tilted = await viaSTEP(block().cut(makeCylinder(3, 100, [20, 20, -50], [8e-5, 0, 1])));
  refused(() => resizeHole(tilted, holeAt(tilted, 3), 4), /at an angle/);
  const halves = block(20).fuse(makeBox([20, 0, 0], [40, 40, 10]), raw).cut(makeCylinder(3, 100, [20, 20, -1], [0, 0, 1]), raw);
  const split = await viaSTEP(halves);
  refused(() => resizeHole(split, holeAt(split, 3), 4), /crosses more than one face/);
  const post = findCylinders(await viaSTEP(block().fuse(makeCylinder(5, 10, [20, 20, 10], [0, 0, 1])))).find((c) => !c.hollow);
  refused(() => resizeHole(plain, post, 4), /is a post/);
  for (const r of [0, -1, NaN, null]) refused(() => resizeHole(plain, holeAt(plain, 3), r), /above zero/);
  refused(() => resizeHole(plain, holeAt(plain, 3), Infinity), /must be a number/);
  for (const r of [3, 3.0009]) refused(() => resizeHole(plain, holeAt(plain, 3), r), /already that size/);
});

test("blind holes can be resized and keep their floor", async () => {
  const s = await viaSTEP(drill(block(), 3, 20, 20, 4));
  for (const r of [2, 5]) near(measureVolume(resizeHole(s, holeAt(s, 3), r)), 16000 - Math.PI * r * r * 6, 0.001);
});

test("a stretch does not change the depth of holes that run along it", async () => {
  const s = await viaSTEP(makeBox([0, 0, 0], [60, 20, 20]).cut(makeCylinder(3, 6, [0, 10, 10], [1, 0, 0])));
  assert.throws(() => stretch(s, "X", 3, 10), (e) => /would change depth/.test(e.message) && e.holes.length === 1);
  const plane = findStretchPlane(s, "X");
  assert.ok(plane.at > 6);
  assert.equal(holeAt(stretch(s, "X", plane.at, 10), 3).length.toFixed(6), "6.000000");
  const through = await viaSTEP(makeBox([0, 0, 0], [60, 20, 20]).cut(makeCylinder(3, 60, [0, 10, 10], [1, 0, 0])));
  assert.equal(findStretchPlane(through, "X"), null);
});

test("a second body or a thin floor does not count as wall", async () => {
  const pocket = makeBox([25, 15, 5], [32, 25, 15]);
  const body = drill(block(40, 40, 20), 3, 20, 20).cut(pocket.clone());
  const s = await viaSTEP(replicad.makeCompound([body, pocket]));
  assert.equal(s.solids.length, 2);
  refused(() => resizeHole(s, holeAt(s, 3), 4.99), /mm of material would be left around/);
  assert.ok(resizeHole(s, holeAt(s, 3), 4));
  const thin = await viaSTEP(drill(block(), 3, 20, 20, 4).cut(makeBox([23.5, 14, 0], [32, 26, 3.95])));
  refused(() => resizeHole(thin, holeAt(thin, 3), 5), /mm of material would be left below/);
});

test("a stretch asks before changing the length of a pocket, slot or step", async () => {
  const bar = () => makeBox([0, 0, 0], [60, 20, 20]);
  const cuts = { pocket: makeBox([0, 5, 5], [40, 15, 15]), slot: makeBox([0, 5, 15], [40, 15, 20]), step: makeBox([0, 10, 10], [40, 20, 20]),
    groove: makeCylinder(5, 40, [0, 10, 24], [1, 0, 0]) };
  for (const [name, cut] of Object.entries(cuts)) {
    const s = await viaSTEP(bar().cut(cut));
    assert.throws(() => stretch(s, "X", 20, 10), (e) => /would change length/.test(e.message) && e.walls.length > 0, name);
    const plane = findStretchPlane(s, "X");
    assert.ok(plane.at > 40 && !plane.walls.length, `${name}: avoids it, though the place is narrower`);
  }
  const pocketed = await viaSTEP(bar().cut(makeBox([0, 5, 5], [40, 15, 15])));
  near(measureVolume(stretch(pocketed, "X", 20, 10, { allowPockets: true })), 70 * 400 - 50 * 100, 0.001);
  const channel = await viaSTEP(bar().cut(makeBox([0, 5, 15], [60, 15, 20])));
  assert.ok(findStretchPlane(channel, "X").walls.length > 0, "no other place, so the user has to choose");
  assert.equal(findStretchPlane(await viaSTEP(bar().fillet(3)), "X").walls.length, 0, "rounded corners are not pockets");
  for (const amount of [NaN, 0, null, Infinity]) refused(() => stretch(pocketed, "X", 50, amount), /length that is not zero/);
});

test("the volume allowance does not grow with the part", () => {
  const big = () => makeBox([0, 0, 0], [2000, 1000, 500]);
  refused(() => checkBody(big(), big().cut(makeBox([0, 0, 0], [1, 1, 1])), 0), /ran into other geometry/);
});

test("a stretch through a feature is refused", async () => {
  const s = await viaSTEP(drill(block(60), 3, 30, 20));
  refused(() => stretch(s, "X", 30, 5), /would be distorted/);
  refused(() => stretch(s, "X", 27, 5), /a face starts or ends/);
  refused(() => stretch(s, "X", 40, -9), /a face starts or ends/);
  for (const at of [-20, 80]) refused(() => stretch(s, "X", at, 5), /misses the part/);
  near(measure(stretch(s, "X", 50, -9)).size[0], 51, 1e-6);
});

// The checks on the finished part, given wrong parts that the first checks would normally stop.
test("the final checks catch wrong parts on their own", async () => {
  const s = drill(drill(block(), 3, 20, 20), 2, 8, 8), h = holeAt(s, 3), dV = Math.PI * (9 - 16) * 10;
  const bored = () => s.cut(makeCylinder(4, 10, [20, 20, 0], [0, 0, 1]), raw);
  checkResized(s, bored(), h, 4);
  refused(() => checkResized(s, s, h, 4), /ran into other geometry/);
  refused(() => checkResized(s, bored().fuse(makeBox([50, 0, 0], [51, 1, 1]), raw), h, 4), /number of bodies/);
  // Right volume, wrong shape.
  const wrongPlace = s.cut(makeCylinder(Math.sqrt(7), 10, [32, 32, 0], [0, 0, 1]), raw);
  near(measureVolume(wrongPlace) - measureVolume(s), dV, 1e-6);
  refused(() => checkResized(s, wrongPlace, h, 4), /exactly one hole of the requested size/);
  const moved = bored().fuse(makeCylinder(2, 10, [8, 8, 0], [0, 0, 1]), raw).cut(makeCylinder(2, 10, [8, 9, 0], [0, 0, 1]), raw);
  refused(() => checkResized(s, moved, h, 4), /not part of the hole/);
  const trimmed = (x) => makeBox([x, 0, 0], [x + 1, 1, 1]);
  const swapped = bored().fuse(trimmed(40), raw).cut(trimmed(0), raw);
  refused(() => checkResized(s, swapped, h, 4), /not part of the hole/);

  const bar = makeBox([0, 0, 0], [60, 20, 20]);
  checkStretched(bar, makeBox([0, 0, 0], [70, 20, 20]), "X", 30, 10, 4000);
  refused(() => checkStretched(bar, makeBox([-10, 0, 0], [60, 20, 20]), "X", 30, 10, 4000), /away from the cut/);
  const kinked = makeBox([0, 0, 0], [70, 20, 20]).cut(makeBox([30, 0, 0], [31, 1, 1])).fuse(makeBox([40, -1, 0], [41, 0, 1]));
  refused(() => checkStretched(bar, kinked, "X", 30, 10, 4000), /away from the cut/);
  // Bent like a bow: same volume, same ends, same number of faces.
  const bow = replicad.draw([0, 0]).threePointsArcTo([70, 0], [35, 2]).lineTo([70, 20]).threePointsArcTo([0, 20], [35, 22]).close()
    .sketchOnPlane("XY").extrude(20);
  near(measureVolume(bow), 28000, 1e-3);
  refused(() => checkStretched(bar, bow, "X", 30, 10, 4000), /along the stretch did not come out/);
});

test("an invalid solid is refused", () => {
  const inOut = new oc.BRepBuilderAPI_MakeSolid(); // a solid whose shell has one side missing
  const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false), box = block();
  for (const f of box.faces.slice(1)) sew.Add(f.wrapped);
  sew.Perform(new oc.Message_ProgressRange());
  inOut.Add(oc.TopoDS.Shell(sew.SewedShape()));
  refused(() => checkBody(box, replicad.cast(inOut.Solid()), 0), /not a valid solid/);
});
