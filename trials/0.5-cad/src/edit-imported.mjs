// Direct edits on a solid that has no history, such as an imported STEP file.
// Each edit either gives the exact expected volume or throws EditRefused. It never guesses.
import { getOC, measureArea, measureVolume, makeCylinder, basicFaceExtrusion, Vector } from "replicad";

export class EditRefused extends Error {}
const refuse = (m) => { throw new EditRefused(m); };
export const EPS = 1e-6;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (p, d, k) => p.map((v, i) => v + d[i] * k);
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

export const isValid = (shape) => new (getOC().BRepCheck_Analyzer)(shape.wrapped, true, false).IsValid();

/** Accept an edit only if the solid is valid, still one body, and changed by the predicted volume. */
function accept(before, after, predicted) {
  if (!isValid(after)) refuse("the result is not a valid solid");
  if (after.solids.length !== before.solids.length) refuse("the edit would change the number of bodies");
  const actual = measureVolume(after) - measureVolume(before);
  // 1e-6 of the whole part allows for replicad's face clean-up, which shifts volume slightly.
  if (Math.abs(actual - predicted) > Math.max(0.01, Math.abs(predicted) * 1e-4, measureVolume(before) * 1e-6))
    refuse(`the edit ran into other geometry (expected ${predicted.toFixed(3)} mm³, got ${actual.toFixed(3)} mm³)`);
  return after;
}

/** Every cylindrical wall, grouped by shared axis, radius and extent. */
export function findCylinders(shape) {
  const groups = new Map();
  for (const face of shape.faces) {
    if (face.geomType !== "CYLINDRE") continue;
    const cyl = new (getOC().BRepAdaptor_Surface)(face.wrapped, true).Cylinder();
    const loc = cyl.Axis().Location(), d0 = cyl.Axis().Direction();
    let dir = [d0.X(), d0.Y(), d0.Z()];
    const { uMin, uMax, vMin, vMax } = face.UVBounds;
    const o = [loc.X(), loc.Y(), loc.Z()];
    let start = along(o, dir, vMin);
    const mid = face.pointOnSurface(0.5, 0.5).toTuple();
    const foot = along(o, dir, dot(mid.map((v, i) => v - o[i]), dir));
    const hollow = dot(face.normalAt(mid).toTuple(), mid.map((v, i) => v - foot[i])) < 0;
    // Same hole, whichever way its axis points.
    const lead = dir.find((v) => Math.abs(v) > EPS);
    if (lead < 0) { start = along(o, dir, vMax); dir = dir.map((v) => -v); }
    const key = [...start, ...dir, cyl.Radius(), vMax - vMin, +hollow].map((v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4)).join();
    const g = groups.get(key) ?? { start, dir, radius: cyl.Radius(), length: vMax - vMin, hollow, faces: [], area: 0, sweep: 0 };
    g.faces.push(face); g.area += measureArea(face); g.sweep += uMax - uMin;
    groups.set(key, g);
  }
  // Complete means a full circle with flat ends and nothing crossing it.
  return [...groups.values()].map((g) => ({
    ...g, complete: Math.abs(g.area - 2 * Math.PI * g.radius * g.length) < 1e-4 * g.area,
  }));
}

/** Changes the radius of one round, flat-ended hole. */
export function resizeHole(shape, hole, radius) {
  if (!hole.hollow) refuse("this cylinder is a post, not a hole");
  if (!hole.complete) refuse("this hole is not a plain full cylinder; another feature cuts into it");
  if (!(radius > 0)) refuse("the radius must be above zero");
  const mine = hole.faces.flatMap((f) => f.edges);
  for (const f of shape.faces) {
    if (hole.faces.some((h) => h.isSame(f)) || f.geomType === "PLANE") continue;
    if (f.edges.some((e) => mine.some((m) => m.isSame(e)))) refuse("the hole edge is chamfered or rounded; that would need removing first");
  }
  const cyl = (r) => makeCylinder(r, hole.length, hole.start, hole.dir);
  // simplify:false because the default clean-up also touches faces far from the edit.
  const raw = { simplify: false };
  const after = radius > hole.radius ? shape.cut(cyl(radius), raw) : shape.fuse(cyl(hole.radius).cut(cyl(radius)), raw);
  return accept(shape, after, Math.PI * (hole.radius ** 2 - radius ** 2) * hole.length);
}

const extent = (f, i) => { const [a, b] = f.boundingBox.bounds; return [a[i], b[i]]; };
function parallelTo(face, dir) {
  for (const u of [0.05, 0.35, 0.65, 0.95]) for (const v of [0.05, 0.35, 0.65, 0.95])
    if (Math.abs(dot(face.normalAt(face.pointOnSurface(u, v)).toTuple(), dir)) > 1e-5) return false;
  return true;
}

/** Makes a part longer or shorter along one axis at a plane, keeping holes and corners at their size. */
export function stretch(shape, axis, at, amount) {
  if (!amount) return shape;
  const dir = AXES[axis], i = "XYZ".indexOf(axis);
  const lo = amount > 0 ? at : at + amount, hi = at;
  const pad = 1e-4;
  for (const f of shape.faces) {
    const [a, b] = extent(f, i);
    if (b < lo - pad || a > hi + pad) continue;
    if (!(a < lo - pad && b > hi + pad)) refuse(`a face starts or ends where the part would be ${amount > 0 ? "cut" : "shortened"}`);
    if (!parallelTo(f, dir)) refuse("a feature crosses the cut and would be distorted");
  }
  const plane = { X: "YZ", Y: "XZ", Z: "XY" }[axis], sign = axis === "Y" ? -1 : 1; // replicad's XZ normal points along -Y
  const low = shape.cutPlane(plane, sign * lo, sign > 0 ? "negative" : "positive");
  const high = shape.cutPlane(plane, sign * hi, sign > 0 ? "positive" : "negative");
  if (!low || !high) refuse("the cut plane misses the part");
  const section = low.faces.filter((f) => f.geomType === "PLANE" && extent(f, i).every((v) => Math.abs(v - lo) < 1e-4));
  const area = section.reduce((s, f) => s + measureArea(f), 0);
  let after = low;
  if (amount > 0) for (const f of section) after = after.fuse(basicFaceExtrusion(f, new Vector(dir.map((v) => v * amount))));
  after = after.fuse(high.translate(dir.map((v) => v * amount)));
  return accept(shape, after, area * amount);
}

/** First place along an axis where a stretch is safe, or null. */
export function findStretchPlane(shape, axis, minGap = 1) {
  const i = "XYZ".indexOf(axis), dir = AXES[axis];
  const ex = shape.faces.map((f) => ({ f, e: extent(f, i) }));
  const cuts = [...new Set(ex.flatMap(({ e }) => e))].sort((a, b) => a - b);
  let best = null;
  for (let k = 1; k < cuts.length; k++) {
    const gap = cuts[k] - cuts[k - 1], mid = (cuts[k] + cuts[k - 1]) / 2;
    if (gap < minGap || (best && gap <= best.gap)) continue;
    const crossing = ex.filter(({ e }) => e[0] < mid && e[1] > mid);
    if (crossing.length && crossing.every(({ f }) => parallelTo(f, dir))) best = { at: mid, gap };
  }
  return best;
}
