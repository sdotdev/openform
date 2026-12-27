// Direct edits on a solid that has no history, such as an imported STEP file.
//
// Matching volume does not prove the right shape: deleting a boss and boring out a hole can
// remove the same amount. So each edit compares the part face by face. Everything except the
// named hole, or the faces a stretch runs along, must be unchanged. Anything else is refused.
import { cast, getOC, makeCylinder, makeVertex, basicFaceExtrusion, measureArea, measureDistanceBetween,
  measureShapeSurfaceProperties, measureVolume, Vector } from "replicad";

export class EditRefused extends Error {
  constructor(message, details = {}) { super(message); Object.assign(this, details); }
}
const refuse = (message, details) => { throw new EditRefused(message, details); };
export const MIN_WALL = 0.8; // mm of material that must remain around a resized hole
const LEN = 1e-3, FLAT = 1e-5; // mm; largest slope counted as parallel
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const along = (p, d, k) => p.map((v, i) => v + d[i] * k);
const size = (v) => Math.hypot(...v);
const fromAxis = (p, o, d) => { const v = sub(p, o); return size(sub(v, d.map((x) => x * dot(v, d)))); };

export const isValid = (shape) => new (getOC().BRepCheck_Analyzer)(shape.wrapped, true, false).IsValid();

// ---- Comparing parts face by face

const describe = (face) => ({ face, type: face.geomType, area: measureArea(face),
  centre: measureShapeSurfaceProperties(face).centerOfMass, loops: face.wires.length });
const sameFace = (a, b, move = [0, 0, 0]) => a.type === b.type && a.loops === b.loops
  && Math.abs(a.area - b.area) <= 1e-3 + a.area * 1e-6 && a.centre.every((v, i) => Math.abs(v + move[i] - b.centre[i]) <= LEN);

/** Pairs each expected face with one actual face and returns what is left over. */
function unmatched(expected, actual) {
  const rest = [...actual], missing = [];
  for (const { d, move } of expected) {
    const i = rest.findIndex((b) => sameFace(d, b, move));
    if (i < 0) missing.push(d); else rest.splice(i, 1);
  }
  return { missing, rest };
}

/** Whole-part checks. Exported, like the two below, so tests can hand them wrong parts directly. */
export function checkBody(before, after, predicted) {
  if (!isValid(after)) refuse("the result is not a valid solid");
  if (after.solids.length !== before.solids.length) refuse("the edit would change the number of bodies");
  const actual = measureVolume(after) - measureVolume(before);
  // Fixed allowance: it must not grow with the size of the part.
  if (Math.abs(actual - predicted) > Math.max(0.01, Math.abs(predicted) * 1e-5))
    refuse(`the edit ran into other geometry (expected ${predicted.toFixed(3)} mm³, got ${actual.toFixed(3)} mm³)`);
}

/** Removes only the seams an edit leaves behind. replicad's own clean-up also alters distant faces. */
function healSeams(shape, isSeam) {
  const tool = new (getOC().ShapeUpgrade_UnifySameDomain)(shape.wrapped, true, true, false);
  for (const e of shape.edges) {
    const ends = [e.startPoint.toTuple(), e.endPoint.toTuple()];
    if (![...ends, e.pointAt(0.3).toTuple(), e.pointAt(0.7).toTuple()].every(isSeam)) tool.KeepShape(e.wrapped);
    for (const p of ends) if (!isSeam(p)) for (const v of verticesOf(e)) if (size(sub(v.point, p)) < 1e-7) tool.KeepShape(v.wrapped);
  }
  tool.Build();
  return cast(tool.Shape());
}
function verticesOf(edge) {
  const oc = getOC(), out = [];
  for (const x = new oc.TopExp_Explorer(edge.wrapped, oc.TopAbs_ShapeEnum.TopAbs_VERTEX, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); x.More(); x.Next()) {
    const v = oc.TopoDS.Vertex(x.Current()), p = oc.BRep_Tool.Pnt(v);
    out.push({ wrapped: v, point: [p.X(), p.Y(), p.Z()] });
  }
  return out;
}

// ---- Holes

/** Every cylindrical wall, grouped by shared axis, radius and extent. */
export function findCylinders(shape) {
  const groups = new Map();
  for (const face of shape.faces) {
    if (face.geomType !== "CYLINDRE") continue;
    const cyl = new (getOC().BRepAdaptor_Surface)(face.wrapped, true).Cylinder();
    const loc = cyl.Axis().Location(), d0 = cyl.Axis().Direction();
    let dir = [d0.X(), d0.Y(), d0.Z()];
    const { uMin, uMax, vMin, vMax } = face.UVBounds, o = [loc.X(), loc.Y(), loc.Z()];
    let start = along(o, dir, vMin);
    const mid = face.pointOnSurface(0.5, 0.5).toTuple();
    const foot = along(o, dir, dot(sub(mid, o), dir));
    const hollow = dot(face.normalAt(mid).toTuple(), sub(mid, foot)) < 0;
    // Same hole, whichever way its axis points.
    if (dir.find((v) => Math.abs(v) > 1e-6) < 0) { start = along(o, dir, vMax); dir = dir.map((v) => -v); }
    const key = [...start, ...dir, cyl.Radius(), vMax - vMin, +hollow].map((v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4)).join();
    const g = groups.get(key) ?? { start, dir, radius: cyl.Radius(), length: vMax - vMin, hollow, faces: [], area: 0, sweep: 0 };
    g.faces.push(face); g.area += measureArea(face); g.sweep += uMax - uMin;
    groups.set(key, g);
  }
  // Complete is a quick filter by area. resizeHole() also checks the edges.
  return [...groups.values()].map((g) => ({
    ...g, complete: Math.abs(g.area - 2 * Math.PI * g.radius * g.length) < 1e-4 * g.area,
  }));
}

/** Other round walls on the same axis: the far lug of a hinge, a counterbore, a groove, a post inside the hole. */
export const relatedHoles = (cylinders, hole) => cylinders.filter((c) => (c.hollow || c.radius < hole.radius)
  && !(Math.abs(c.radius - hole.radius) < LEN && size(sub(c.start, hole.start)) < LEN && Math.abs(c.length - hole.length) < LEN)
  && Math.abs(Math.abs(dot(c.dir, hole.dir)) - 1) < 1e-6 && fromAxis(c.start, hole.start, hole.dir) < 0.1); // mm, because lugs in real files can be slightly out of line

/** Checks a hole is two end circles joined by straight seams, and returns the one flat face at each end. */
function holeEnds(shape, hole) {
  if (!hole.complete) refuse("this hole is not a plain full cylinder; another feature cuts into it");
  const height = (p) => dot(sub(p, hole.start), hole.dir), rims = [[], []], round = [0, 0];
  const seen = [];
  for (const e of hole.faces.flatMap((f) => f.edges)) {
    if (seen.some((s) => s.isSame(e))) continue;
    seen.push(e);
    const h = [0, 0.25, 0.5, 0.75, 1].map((t) => height(e.pointAt(t).toTuple()));
    const end = [0, hole.length].findIndex((z) => h.every((v) => Math.abs(v - z) < LEN));
    // Checked by position, not curve type: some exporters write plain lines and circles as splines.
    if (end >= 0) { rims[end].push(e); round[end] += e.length; }
    else if (Math.abs(e.length - hole.length) > LEN || Math.abs(Math.abs(h[4] - h[0]) - hole.length) > LEN) refuse("another opening cuts into the wall of this hole");
  }
  if (round.some((l) => Math.abs(l - 2 * Math.PI * hole.radius) > LEN)) refuse("the ends of this hole are not full circles");
  return rims.map((rim, end) => {
    const beside = shape.faces.filter((f) => !hole.faces.some((h) => h.isSame(f)) && f.edges.some((e) => rim.some((r) => r.isSame(e))));
    if (beside.some((f) => f.geomType !== "PLANE")) refuse("the hole edge is chamfered or rounded; that would need removing first");
    if (beside.length !== 1) refuse("the end of this hole crosses more than one face");
    if (Math.abs(Math.abs(dot(beside[0].normalAt().toTuple(), hole.dir)) - 1) > 1e-9) refuse("the hole meets its end face at an angle");
    return { face: beside[0], rim, centre: along(hole.start, hole.dir, end ? hole.length : 0) };
  });
}

/** Other outlines on an end face must stay on the same side of the hole edge, with room to spare. */
function checkRoom({ face, rim, centre }, old, radius, minWall) {
  const middle = makeVertex(centre);
  let inside = 0;
  for (const e of face.edges) {
    if (rim.some((r) => r.isSame(e))) continue;
    const near = measureDistanceBetween(middle, e), far = Math.max(...Array.from({ length: 33 }, (_, i) => size(sub(e.pointAt(i / 32).toTuple(), centre))));
    if (near >= old - LEN) { if (near < radius + minWall - LEN) refuse("the new size would reach an edge or step beside the hole"); }
    else if (far > radius - minWall + LEN) refuse("the new size would reach a smaller hole or step inside it");
    else inside++;
  }
  return inside;
}

/**
 * Changes the radius of one round, flat-ended hole.
 * Holes on the same axis usually belong together, so they cause a refusal that lists them in `related`.
 * Pass allowRelated only after the user has chosen to change this one alone.
 */
export function resizeHole(shape, hole, radius, { minWall = MIN_WALL, allowRelated = false } = {}) {
  if (!hole.hollow) refuse("this cylinder is a post, not a hole");
  if (!(radius > 0)) refuse("the radius must be above zero");
  if (!Number.isFinite(radius)) refuse("the radius must be a number");
  if (Math.abs(radius - hole.radius) < LEN) refuse("the hole is already that size, within 0.001 mm");
  const ends = holeEnds(shape, hole);
  const related = relatedHoles(findCylinders(shape), hole);
  if (related.length && !allowRelated) refuse(`${related.length} other round wall(s) share this hole's axis and may need to change too`, { related });
  for (const end of ends) checkRoom(end, hole.radius, radius, minWall);

  const cyl = (r) => makeCylinder(r, hole.length, hole.start, hole.dir), raw = { simplify: false };
  let after = radius > hole.radius ? shape.cut(cyl(radius), raw) : shape.fuse(cyl(hole.radius).cut(cyl(radius), raw), raw);
  const height = (p) => dot(sub(p, hole.start), hole.dir);
  after = healSeams(after, (p) => (Math.abs(fromAxis(p, hole.start, hole.dir) - hole.radius) < LEN
    && Math.min(Math.abs(height(p)), Math.abs(height(p) - hole.length)) < LEN));
  checkResized(shape, after, hole, radius, minWall);
  return after;
}

/** Refuses unless `after` is `shape` with this one hole resized and nothing else touched. */
export function checkResized(shape, after, hole, radius, minWall = MIN_WALL) {
  checkBody(shape, after, Math.PI * (hole.radius ** 2 - radius ** 2) * hole.length);
  const ends = holeEnds(shape, hole), raw = { simplify: false };
  const cyl = (r) => makeCylinder(r, hole.length, hole.start, hole.dir);
  const same = (c) => c.hollow && Math.abs(c.radius - radius) < 1e-6 && Math.abs(c.length - hole.length) < LEN
    && size(sub(c.start, hole.start)) < LEN && Math.abs(dot(c.dir, hole.dir) - 1) < 1e-9;
  // Look in each body separately: a second body touching the hole is not its wall.
  const found = after.solids.flatMap((body) => findCylinders(body).filter(same).map((c) => ({ body, c })));
  if (found.length !== 1) refuse("the result does not have exactly one hole of the requested size");
  const [{ body, c: result }] = found;
  const newEnds = holeEnds(after, result);
  const filled = (space) => { const wanted = measureVolume(space); return Math.abs(measureVolume(space.intersect(body, raw)) - wanted) <= Math.max(1e-3, wanted * 1e-6); };
  if (!filled(cyl(radius + minWall).cut(cyl(radius), raw))) refuse(`less than ${minWall} mm of material would be left around the hole`);
  newEnds.forEach(({ face, rim }, end) => {
    if (!face.clone().outerWire().edges.some((e) => rim.some((r) => r.isSame(e)))) return; // open, or a wider step
    const below = basicFaceExtrusion(face, new Vector(hole.dir.map((v) => v * (end ? minWall : -minWall))));
    if (!filled(below)) refuse(`less than ${minWall} mm of material would be left below the hole`);
  });

  // Only the two faces at the hole's ends may differ. In a closed solid whose other faces are all unchanged,
  // the hole's edge is the only part of those two that can have moved.
  const isEnd = (f) => ends.some((e) => e.face.isSame(f));
  const others = shape.faces.filter((f) => !hole.faces.some((h) => h.isSame(f)) && !isEnd(f)).map((f) => ({ d: describe(f) }));
  const { missing, rest } = unmatched(others, after.faces.filter((f) => !result.faces.some((h) => h.isSame(f))).map(describe));
  if (missing.length || rest.length !== 2) refuse("the edit would change faces that are not part of the hole");
}

// ---- Stretching

const extent = (f, i) => { const [a, b] = f.boundingBox.bounds; return [a[i], b[i]]; };
function parallelTo(face, dir) {
  for (const u of [0.05, 0.35, 0.65, 0.95]) for (const v of [0.05, 0.35, 0.65, 0.95])
    if (Math.abs(dot(face.normalAt(face.pointOnSurface(u, v)).toTuple(), dir)) > FLAT) return false;
  return true;
}
/** Holes and slots that run along the stretch and would get deeper or shallower. Inside corners do not count. */
const holesAlong = (cylinders, dir, lo, hi) => cylinders.filter((c) => {
  if (!c.hollow || Math.abs(Math.abs(dot(c.dir, dir)) - 1) > 1e-6) return false;
  const a = dot(c.start, dir), b = a + c.length * dot(c.dir, dir);
  const sweep = cylinders.filter((o) => o.hollow && Math.abs(o.radius - c.radius) < LEN && Math.abs(Math.abs(dot(o.dir, dir)) - 1) < 1e-6
    && fromAxis(o.start, c.start, c.dir) < LEN).reduce((s, o) => s + o.sweep, 0);
  return sweep > Math.PI / 2 + 0.01 && Math.min(a, b) < hi + 1e-4 && Math.max(a, b) > lo - 1e-4;
});

/** The part below a cut, and its cut faces. replicad's XZ normal points along -Y. */
function cutAt(shape, axis, at, keepLow) {
  const sign = axis === "Y" ? -1 : 1;
  return shape.cutPlane({ X: "YZ", Y: "XZ", Z: "XY" }[axis], sign * at, (sign > 0) === keepLow ? "negative" : "positive");
}
function sectionAt(shape, axis, at) {
  const low = cutAt(shape, axis, at, true), i = "XYZ".indexOf(axis);
  if (!low) refuse("the cut plane misses the part");
  return { low, section: low.faces.filter((f) => f.geomType === "PLANE" && extent(f, i).every((v) => Math.abs(v - at) < pad)) };
}

/**
 * Points on walls of pockets, slots and steps that run through a cut, whatever their shape.
 * A wall counts if it lies inside the smallest outline with no inward corners that fits around the cut.
 */
function wallsInside(section, axis) {
  const i = "XYZ".indexOf(axis), flat = (p) => p.filter((_, k) => k !== i);
  const edges = section.flatMap((f) => f.edges).map((e) => {
    const n = e.geomType === "LINE" ? 2 : 64;
    return Array.from({ length: n + 1 }, (_, k) => e.pointAt(k / n).toTuple());
  });
  const points = edges.flat().map(flat).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (ps) => ps.reduce((h, p) => { while (h.length > 1 && turn(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); return h; }, []).slice(0, -1);
  const hull = [...half(points), ...half([...points].reverse())];
  const depth = (p) => Math.min(...hull.map((a, k) => { const b = hull[(k + 1) % hull.length]; return turn(a, b, p) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1); }));
  return edges.map((ps) => ps.find((p) => depth(flat(p)) > LEN)).filter(Boolean);
}

const pad = 1e-4;
/** Splits the faces into those that stay, those that move, and those the stretch runs along. */
function sortFaces(shape, axis, at, amount) {
  const dir = AXES[axis], i = "XYZ".indexOf(axis);
  const lo = amount > 0 ? at : at + amount, hi = at, crossing = [], fixed = [];
  for (const f of shape.faces) {
    const [a, b] = extent(f, i);
    if (b < lo - pad) { fixed.push({ d: describe(f) }); continue; }
    if (a > hi + pad) { fixed.push({ d: describe(f), move: dir.map((v) => v * amount) }); continue; }
    if (!(a < lo - pad && b > hi + pad)) refuse(`a face starts or ends where the part would be ${amount > 0 ? "cut" : "shortened"}`);
    if (!parallelTo(f, dir)) refuse("a feature crosses the cut and would be distorted");
    crossing.push(describe(f));
  }
  return { lo, hi, crossing, fixed };
}

/**
 * Makes a part longer or shorter along one axis at a plane, keeping holes and corners at their size.
 * A pocket, slot or step running through the cut changes length too, so that is refused with its `walls`.
 * Pass allowPockets only after the user has chosen it. Round holes are always refused.
 */
export function stretch(shape, axis, at, amount, { allowPockets = false } = {}) {
  if (!AXES[axis] || !Number.isFinite(at) || !Number.isFinite(amount) || !amount) refuse("a stretch needs an axis, a place and a length that is not zero");
  const dir = AXES[axis], i = "XYZ".indexOf(axis);
  const { lo, hi } = sortFaces(shape, axis, at, amount);
  const holes = holesAlong(findCylinders(shape), dir, lo, hi);
  if (holes.length) refuse(`${holes.length} hole or slot wall(s) run along the stretch and would change depth`, { holes });
  const { low, section } = sectionAt(shape, axis, lo), high = cutAt(shape, axis, hi, false);
  if (!high) refuse("the cut plane misses the part");
  const walls = wallsInside(section, axis);
  if (walls.length && !allowPockets) refuse(`${walls.length} wall(s) of a pocket, slot or step run along the stretch and would change length`, { walls });
  const area = section.reduce((s, f) => s + measureArea(f), 0), raw = { simplify: false };
  let after = low;
  if (amount > 0) for (const f of section) after = after.fuse(basicFaceExtrusion(f, new Vector(dir.map((v) => v * amount))), raw);
  after = after.fuse(high.translate(dir.map((v) => v * amount)), raw);
  const seams = amount > 0 ? [lo, lo + amount] : [lo];
  after = healSeams(after, (p) => seams.some((s) => Math.abs(p[i] - s) < pad));
  checkStretched(shape, after, axis, at, amount, area * amount);
  return after;
}

/** Refuses unless `after` is `shape` with only the faces along the stretch made longer or shorter. */
export function checkStretched(shape, after, axis, at, amount, predicted) {
  checkBody(shape, after, predicted);
  const i = "XYZ".indexOf(axis), { crossing, fixed } = sortFaces(shape, axis, at, amount);
  const { missing, rest } = unmatched(fixed, after.faces.map(describe));
  if (missing.length || rest.length !== crossing.length) refuse("the edit would change faces away from the cut");
  // Every face that crosses the cut keeps its kind, its outlines and where it starts and ends.
  for (const c of crossing) {
    const [a, b] = extent(c.face, i);
    const k = rest.findIndex((r) => { const [x, y] = extent(r.face, i); return r.type === c.type && r.loops === c.loops && Math.abs(x - a) < LEN && Math.abs(y - b - amount) < LEN; });
    if (k < 0) refuse("a face along the stretch did not come out as expected");
    rest.splice(k, 1);
  }
}

/**
 * The widest safe place to stretch along an axis, or null. Places that would change a round hole's depth are left out.
 * It prefers a place with no pocket, slot or step. If the widest five all have one, it returns `walls`, and the user must choose.
 */
export function findStretchPlane(shape, axis, minGap = 1) {
  const i = "XYZ".indexOf(axis), dir = AXES[axis], cylinders = findCylinders(shape);
  const ex = shape.faces.map((f) => ({ f, e: extent(f, i) }));
  const cuts = [...new Set(ex.flatMap(({ e }) => e))].sort((a, b) => a - b), places = [];
  for (let k = 1; k < cuts.length; k++) if (cuts[k] - cuts[k - 1] >= minGap) places.push({ at: (cuts[k] + cuts[k - 1]) / 2, gap: cuts[k] - cuts[k - 1] });
  let first = null, tried = 0;
  for (const { at, gap } of places.sort((a, b) => b.gap - a.gap)) {
    const crossing = ex.filter(({ e }) => e[0] < at && e[1] > at);
    if (!crossing.length || !crossing.every(({ f }) => parallelTo(f, dir)) || holesAlong(cylinders, dir, at, at).length) continue;
    const walls = wallsInside(sectionAt(shape, axis, at).section, axis);
    if (!walls.length) return { at, gap, walls };
    first ??= { at, gap, walls };
    if (++tried === 5) break;
  }
  return first;
}
