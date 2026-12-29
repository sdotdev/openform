import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Solid } from "replicad";
import type { Engine } from "./engine.ts";
import { meshOf, pick } from "./make.ts";
import { turned } from "./mesh-files.ts";
import { isPart21 } from "./part21.ts";
import { Refused } from "./refused.ts";
import type { Fit, FitPair, Jobs, Point } from "./wire.ts";

/*
 * How the pieces of a product fit, worked out on their exact solids and not on triangles.
 *
 * The engine sometimes fails without saying so: it finds nothing shared where two solids
 * are in each other. So the gap and what is shared are also worked out on triangles, by
 * other code. Where the two differ by more than the triangles explain, there is no answer.
 */

/** Goes up when the same pieces would get other answers. */
const VERSION = "2";

/** In mm. Pieces that are closer than this, or in each other by less, touch. The known cases of `fit.test.ts` are right to a tenth of it. */
export const TOUCH_MM = 0.001;
/** Pieces further apart than this have room enough, and only their boxes are compared. */
const NEAR_MM = 5;
/** How far the shared volume may miss what the two make by the other way round, as a share of the smaller one. */
const SAME = 1e-6;
/**
 * Where the engine fails on the two as they are, it is asked again with this much play, in mm: faces that lie so close
 * count as one. It stays within what counts as touching, and the answer goes through the same two checks.
 */
const PLAY_MM = [TOUCH_MM / 2, TOUCH_MM];

/**
 * How closely each face's share of a volume is added up, as a share of it. The engine's usual way takes a set number
 * of points on a face, and on a swept or other free surface that can be far off: a lamp's neck came out 1.6 mm3 small,
 * and what is shared and what is left then did not make up the whole.
 */
const VOLUME_EPS = 1e-9;
/** How far the triangles for the second opinion may be from the surface, in mm, as long as they are not too many. */
const FINE_MM = 0.01;
const MOST = 500_000;

interface Tools {
  engine: Engine;
  wasm: ManifoldToplevel;
  rough: Map<Solid, { body: Manifold; mm: number } | undefined>;
}

interface Placed {
  id: string;
  solids: Solid[];
  box: { min: Point; max: Point };
}

export function fit(
  engine: Engine,
  wasm: ManifoldToplevel,
  { parts, pieces, near_mm = NEAR_MM }: Jobs["fit"]["ask"],
): Fit {
  const not_checked: Fit["not_checked"] = [];
  const shapes = parts.map((part): Solid[] | string => {
    // Triangles only come close to the true surface, and nobody knows how close.
    if (!isPart21(part.bytes)) return "Only triangles are known (STL), and not the true surface.";
    try {
      const { solids, scale } = pick(engine, part);
      return scale === 1 ? solids : solids.map((solid) => moved(engine, solid, { scale }));
    } catch (error) {
      if (error instanceof Refused && !error.broken) return error.message;
      throw error;
    }
  });
  const placed = pieces.flatMap(({ id, part, at_mm, turn }): Placed[] => {
    const shape = shapes[part];
    if (shape === undefined) throw new Refused("A piece belongs to a part that was not given.");
    if (typeof shape === "string") {
      not_checked.push({ piece: id, why: shape });
      return [];
    }
    if (![...at_mm, ...turn].every(Number.isFinite) || !Math.hypot(...turn))
      throw new Refused("A piece has a place that is not possible.");
    const solids = shape.map((solid) => moved(engine, solid, { at_mm, turn }));
    return [{ id, solids, box: around(solids) }];
  });
  const tools: Tools = { engine, wasm, rough: new Map() };
  const pairs: FitPair[] = [];
  let far = 0;
  for (const [at, a] of placed.entries()) {
    for (const b of placed.slice(at + 1)) {
      if (between(a.box, b.box) > near_mm) far += 1;
      else pairs.push({ pieces: [a.id, b.id], ...compare(tools, a.solids, b.solids) });
    }
  }
  return { tool: { name: "openform fit", version: VERSION }, pairs, far, near_mm, touch_mm: TOUCH_MM, not_checked };
}

/** The same solid somewhere else, turned by a unit quaternion (x, y, z, w) and then moved. */
export function moved(
  { oc, cad, keep }: Engine,
  solid: Solid,
  { scale = 1, turn = [0, 0, 0, 1], at_mm = [0, 0, 0] }: { scale?: number; turn?: number[]; at_mm?: Point },
): Solid {
  const [x, y, z] = turned(turn).map((row) => row.map((v) => v * scale)) as [Point, Point, Point];
  const how = keep.it(new oc.gp_Trsf());
  how.SetValues(...x, at_mm[0], ...y, at_mm[1], ...z, at_mm[2]);
  const made = keep.it(new oc.BRepBuilderAPI_Transform(solid.wrapped, how, true));
  return cad.cast(keep.it(made.Shape())) as Solid;
}

export function around(solids: Solid[]): Placed["box"] {
  const box = { min: [Infinity, Infinity, Infinity] as Point, max: [-Infinity, -Infinity, -Infinity] as Point };
  for (const solid of solids) {
    const [min, max] = solid.boundingBox.bounds;
    for (const axis of [0, 1, 2] as const) {
      box.min[axis] = Math.min(box.min[axis], min[axis]);
      box.max[axis] = Math.max(box.max[axis], max[axis]);
    }
  }
  return box;
}

/** The gap between two boxes, which is never more than that between what they hold. */
const between = (a: Placed["box"], b: Placed["box"]) =>
  Math.hypot(...([0, 1, 2] as const).map((i) => Math.max(0, a.min[i] - b.max[i], b.min[i] - a.max[i])));

type Found = FitPair extends infer P ? (P extends FitPair ? Omit<P, "pieces"> : never) : never;

function compare(tools: Tools, as: Solid[], bs: Solid[]): Found {
  let gap = Infinity;
  let at: [Point, Point] | undefined;
  let shared = 0;
  let thick = 0;
  let box: Placed["box"] | undefined;
  for (const a of as) {
    for (const b of bs) {
      const near = distance(tools, a, b);
      if (!near) return { fit: "not_checked", why: UNSURE };
      if (near.gap < gap) [gap, at] = [near.gap, near.at];
      // Where the boxes are clear of each other, nothing can be shared.
      if (near.gap > TOUCH_MM && between(around([a]), around([b])) > 0) continue;
      const both = common(tools, a, b);
      if (!both) return { fit: "not_checked", why: UNSURE };
      if (!both.volume) continue;
      shared += both.volume;
      thick = Math.max(thick, both.thick);
      if (both.thick > TOUCH_MM) box = join(box, both.box);
    }
  }
  if (box) return { fit: "overlap", shared_mm3: shared, thick_mm: thick, box_mm: box };
  if (!at) return { fit: "not_checked", why: UNSURE };
  return gap > TOUCH_MM ? { fit: "apart", gap_mm: gap, at_mm: at } : { fit: "touch", at_mm: at[0] };
}

const UNSURE = "The CAD engine could not compare the two exactly. Their shapes may be damaged or too detailed.";

const join = (a: Placed["box"] | undefined, b: Placed["box"]): Placed["box"] =>
  a
    ? {
        min: a.min.map((v, i) => Math.min(v, b.min[i] as number)) as Point,
        max: a.max.map((v, i) => Math.max(v, b.max[i] as number)) as Point,
      }
    : b;

function distance(tools: Tools, a: Solid, b: Solid): { gap: number; at: [Point, Point] } | undefined {
  const { oc, keep } = tools.engine;
  const query = keep.it(new oc.BRepExtrema_DistShapeShape());
  query.LoadS1(a.wrapped);
  query.LoadS2(b.wrapped);
  if (!query.Perform(keep.it(new oc.Message_ProgressRange())) || !query.IsDone() || query.NbSolution() < 1) return;
  const [p, q] = [keep.it(query.PointOnShape1(1)), keep.it(query.PointOnShape2(1))];
  const gap = query.Value();
  const [one, other] = [roughOf(tools, a), roughOf(tools, b)];
  if (!one || !other) return;
  const off = 2 * (one.mm + other.mm);
  if (Math.abs(one.body.minGap(other.body, gap + 2 * off) - gap) > off) return;
  return {
    gap,
    at: [
      [p.X(), p.Y(), p.Z()],
      [q.X(), q.Y(), q.Z()],
    ],
  };
}

type Common = { volume: number; thick: number; box: Placed["box"] };

/** What two solids share, or nothing when the engine contradicts itself, also with a little play. */
function common(tools: Tools, a: Solid, b: Solid): Common | undefined {
  for (const play of [0, ...PLAY_MM]) {
    const both = shared_of(tools, a, b, play);
    if (both) return both;
  }
}

function shared_of(tools: Tools, a: Solid, b: Solid, play: number): Common | undefined {
  const { oc, cad, keep } = tools.engine;
  // Not a number when the engine cannot add it up, and then nothing below holds.
  const volume = (shape: { wrapped: Solid["wrapped"] }) => {
    const all = keep.it(new oc.GProp_GProps());
    const off = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, all, VOLUME_EPS, true, false, false, false, false);
    // It also answers -1 for what has no faces, which is what two solids share when they share nothing.
    if (off >= 0) return all.Mass();
    const faces = keep.it(
      new oc.TopExp_Explorer(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE),
    );
    return faces.More() ? Number.NaN : 0;
  };
  const made = (tool: "BRepAlgoAPI_Common" | "BRepAlgoAPI_Cut") => {
    const range = () => keep.it(new oc.Message_ProgressRange());
    let does: InstanceType<(typeof oc)[typeof tool]>;
    if (!play) does = keep.it(new oc[tool](a.wrapped, b.wrapped, range()));
    else {
      does = keep.it(new oc[tool]());
      const [first, second] = [a, b].map((solid) => {
        const list = keep.it(new oc.NCollection_List_TopoDS_Shape());
        list.Append(solid.wrapped);
        return list;
      }) as [
        InstanceType<typeof oc.NCollection_List_TopoDS_Shape>,
        InstanceType<typeof oc.NCollection_List_TopoDS_Shape>,
      ];
      does.SetArguments(first);
      does.SetTools(second);
      does.SetFuzzyValue(play);
      // The solids are compared with others after this, so they stay as they are.
      does.SetNonDestructive(true);
      does.Build(range());
    }
    return does.IsDone() && !does.HasErrors() ? keep.it(does.Shape()) : undefined;
  };
  const [both, rest] = [made("BRepAlgoAPI_Common"), made("BRepAlgoAPI_Cut")];
  if (!both || !rest) return undefined;
  const [shared, left, whole, other] = [volume({ wrapped: both }), volume({ wrapped: rest }), volume(a), volume(b)];
  const sides = keep.it(new oc.GProp_GProps());
  oc.BRepGProp.SurfaceProperties(both, sides, false, false);
  const area = sides.Mass();
  // What is shared and what is left have to make up the whole. If they do not, one of the two is wrong.
  // With play, the sides of what they share may have moved by that much.
  if (!(Math.abs(shared + left - whole) <= SAME * Math.min(whole, other) + play * area + 1e-9)) return undefined;
  const [p, q] = [roughOf(tools, a), roughOf(tools, b)];
  if (!p || !q) return undefined;
  const second = keep.it(p.body.intersect(q.body));
  // Every side of what they share may be off by as much as the triangles are.
  const off = 2 * Math.max(p.mm, q.mm);
  if (second.volume() - shared > off * second.surfaceArea() || shared - second.volume() > off * area) return undefined;
  if (shared <= 0) return { volume: 0, thick: 0, box: { min: [0, 0, 0], max: [0, 0, 0] } };
  const { solids } = cad.cast(both) as InstanceType<typeof cad.Compound>;
  // Between two large faces that go into each other, this is how far.
  return { volume: shared, thick: (2 * shared) / area, box: around(solids) };
}

/** The solid as triangles, for the code that gives the second opinion. Nothing when they do not close. */
function roughOf({ engine: { keep }, wasm, rough }: Tools, solid: Solid) {
  if (rough.has(solid)) return rough.get(solid);
  let mm = FINE_MM;
  let { positions, triangles } = meshOf([solid], 1, mm, 0.5);
  while (triangles.length > 3 * MOST) {
    mm *= 2;
    ({ positions, triangles } = meshOf([solid], 1, mm, 0.5));
  }
  // The engine repeats the corners that two faces share. `merge` gives a new mesh.
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: positions, triVerts: triangles }).merge();
  let found: { body: Manifold; mm: number } | undefined;
  try {
    found = { body: keep.it(new wasm.Manifold(mesh)), mm };
  } catch {
    // It throws when the triangles do not close.
  }
  rough.set(solid, found);
  return found;
}
