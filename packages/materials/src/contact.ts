import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Mesh, Point } from "./mesh.ts";
import { measureSolid } from "./solid.ts";

export interface ContactPieces {
  /** The corners of each piece. Together the pieces cover the whole part. The twin wraps each in a solid without dents. */
  pieces: Point[][];
  /** No piece reaches further than this past the triangles it was given, in mm. It makes contact seem early. */
  past_mm: number;
  /**
   * How far the triangles may be from the true surface, in mm. On an outer curve
   * they lie inside it, which makes contact seem late.
   */
  mesh_mm: number;
}

/** A plane, as `splitByPlane` takes it. */
interface Plane {
  way: Point;
  at: number;
}

/** A set of triangles, read out of Manifold in double precision. */
interface Shell {
  corners: Point[];
  /** Three corners for each triangle. */
  turns: ArrayLike<number>;
  planes: Plane[];
  /** Twice the area of each triangle. */
  sizes: number[];
  /** The longer of the two sides at the first corner of each triangle. */
  longest: number[];
  /** The original shape that each triangle came from. */
  origins: number[];
}

interface Piece {
  solid: Manifold;
  /** The part around this piece, exact to the last digits. It is what the piece is compared with. */
  around: Manifold;
  corners: Point[];
  /** Three directions at right angles, the first two across the thinnest sides. */
  axes: [Point, Point, Point];
  past: number;
  /** What it was sliced around. The small dents that are left on a slice no longer show it. */
  round?: Axis;
}

/** How many ways to cut a piece are compared. */
const CUTS = 12;
/** Above this many triangles, a piece is large, and a third as many are compared. */
const LARGE = 1000;
/** How many directions are tried when looking for the shortest way out of a gap. */
const WAYS = 40;
/** The most triangles a part may have. */
const MOST = 50_000;
/** How many triangles may be handled in all. It keeps the time to a few seconds, whatever the part. */
const WORK = 2e6;
/** An inner corner less deep than this, in mm, is not cut. */
const NOISE = 1e-4;
/** Rapier may not be able to use a piece thinner than this, in mm. Cuts can leave some, and a part may have a sheet that thin. */
const FLAKE = 1e-4;
/** So such a piece is made this much thicker on both sides, in mm. */
const PADDING = 5e-4;
/** Rapier refuses a piece whose width is under a thousandth of its length, when it is as thin the other way. */
const WIRE = 1.5e-3;

/**
 * Cuts a part into pieces without dents, for finding contact.
 *
 * `within_mm` is how far a piece may reach past the part. `most` caps how many
 * pieces there are, and there is a cap on the work too. When either is not
 * enough, `past_mm` says how far they really reach, which is then more than what
 * was asked for.
 */
export function contactPieces(
  wasm: ManifoldToplevel,
  mesh: Mesh,
  { within_mm, mesh_mm, most = 200 }: { within_mm: number; mesh_mm: number; most?: number },
): ContactPieces {
  if (!(within_mm > 0)) throw new RangeError("Say how far a piece may reach past the part, in mm. It must be above 0.");
  if (!(mesh_mm >= 0)) throw new RangeError("Say how far the triangles may be from the true surface, in mm.");
  if (!(most >= 1)) throw new RangeError("Allow at least one piece.");
  const count = mesh.triangles.length / 3;
  if (count > MOST) {
    throw new RangeError(
      `The shape has ${count} triangles, and at most ${MOST} can be cut into contact pieces. Save the part again with fewer triangles.`,
    );
  }
  // Refuses a shape that is open, inside out, or has lumps that overlap.
  measureSolid(mesh, 2 * mesh_mm + 1e-3);

  const cut = (slices: boolean) => cutUp(wasm, mesh, { within_mm, mesh_mm, most }, slices);
  const first = cut(false);
  // A part that is very far off would stay too far off, and take twice as long.
  if (first.past_mm <= within_mm || first.past_mm > 100 * within_mm) return first;
  // Slices are worse for most parts, and much better for one with a round hole that has a round rim, such as a bearing.
  const second = cut(true);
  return second.past_mm < first.past_mm ? second : first;
}

function cutUp(
  wasm: ManifoldToplevel,
  mesh: Mesh,
  { within_mm, mesh_mm, most }: { within_mm: number; mesh_mm: number; most: number },
  slices: boolean,
): ContactPieces {
  // The work is done around the middle of the part, because figures are most exact near zero.
  const { middle, furthest } = extent(mesh);
  // Corners are often written in single precision, which can move them by this much.
  const rounding = 2 ** -22 * furthest;
  const whole = centred(wasm, mesh, middle, rounding);
  const job: Job = { wasm, within_mm, rounding, slices, work: 0 };
  const open: Piece[] = [];
  const done: Piece[] = [];
  try {
    // The cuts are made in single precision, which closes the thinnest slivers that rounding leaves.
    const coarse = whole.withPrecision(0);
    const lumps = coarse.decompose();
    // With fewer pieces allowed than there are lumps, one hull goes round all of them.
    if (lumps.length > most) for (const lump of lumps.splice(0)) lump.delete();
    const first = piecesOf(job, lumps.length ? lumps : [coarse.translate(0, 0, 0)], whole, Infinity);
    coarse.delete();
    if (!first) throw new Error("Part of the shape has no thickness. Repair it in the CAD model.");
    open.push(...first);
    while (open.length) {
      // The worst comes first, so that a cap leaves the best result it can.
      open.sort((a, b) => a.past - b.past);
      const worst = open.pop() as Piece;
      done.push(worst);
      const room = most - open.length - done.length + 1;
      if (worst.past <= within_mm || room < 2 || job.work > WORK) continue;
      const parts = split(job, worst, room);
      const cut = parts && piecesOf(job, parts, worst.around, worst.past);
      if (!cut) continue;
      if (worst.round) for (const piece of cut) piece.round = worst.round;
      done.pop();
      open.push(...cut);
      worst.solid.delete();
      worst.around.delete();
    }
    // Rounding can move each face, though never all the same way. If the volume
    // changed by more than that explains, a piece went missing.
    const left = done.reduce((sum, p) => sum + p.solid.volume(), 0);
    const area = done.reduce((sum, p) => sum + p.solid.surfaceArea(), 0);
    if (Math.abs(whole.volume() - left) > (rounding * area) / 5) {
      throw new Error("The part could not be cut into pieces without losing some of it, so it has no contact pieces.");
    }
    const finished = done.map(usable);
    return {
      pieces: finished.map((p) => p.corners.map((c) => plus(c, middle))),
      past_mm: Math.max(...finished.map((p) => p.past)),
      mesh_mm,
    };
  } finally {
    for (const { solid, around } of [...open, ...done]) {
      solid.delete();
      around.delete();
    }
    whole.delete();
  }
}

interface Job {
  wasm: ManifoldToplevel;
  within_mm: number;
  rounding: number;
  /** Whether to slice what is round, like a cake. */
  slices: boolean;
  /** How many triangles have been handled. Time would do, but then the same part would not always give the same pieces. */
  work: number;
}

function extent({ positions }: Mesh) {
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const [k, x] = [(i % 3) as 0, positions[i] as number];
    min[k] = Math.min(min[k], x);
    max[k] = Math.max(max[k], x);
  }
  return {
    middle: min.map((x, k) => (x + (max[k] as number)) / 2) as Point,
    furthest: Math.max(...[...min, ...max].map(Math.abs)),
  };
}

/** The part as Manifold holds it, moved so that `middle` is at zero. */
function centred(
  { Mesh64, Manifold }: ManifoldToplevel,
  { positions, triangles }: Mesh,
  middle: Point,
  rounding: number,
): Manifold {
  try {
    // CAD engines repeat the corners that two faces share. `merge` gives a new mesh.
    return new Manifold(
      new Mesh64({
        numProp: 3,
        vertProperties: Float64Array.from(positions, (x, i) => x - (middle[i % 3] as number)),
        triVerts: Uint32Array.from(triangles),
      }).merge(rounding),
    );
  } catch {
    throw new Error("The shape is not closed. Repair it in the CAD model.");
  }
}

/** Measures some solids. If one has no thickness, all are freed and there is no answer. */
function piecesOf(job: Job, solids: Manifold[], around: Manifold, before: number): Piece[] | undefined {
  const made: Piece[] = [];
  let whole = false;
  try {
    for (const solid of solids) {
      const piece = pieceOf(job, solid, around, before);
      if (!piece) return undefined;
      made.push(piece);
    }
    whole = true;
    return made;
  } finally {
    if (!whole) {
      for (const solid of solids) solid.delete();
      for (const piece of made) piece.around.delete();
    }
  }
}

/** `around` is some of the part that holds the solid, and `before` is how far past the part the hull that it was cut from reached. */
function pieceOf(job: Job, solid: Manifold, around: Manifold, before: number): Piece | undefined {
  const hull = hullOf(job, solid);
  if (!hull) return undefined;
  let nearby: Manifold | undefined;
  try {
    const shell = shellOf(hull);
    const { corners, planes, sizes } = shell;
    const axes = axesOf(corners, largest(planes, sizes));
    nearby = clip(job, around, hull);
    // The hull lies inside the one it was cut from, so it reaches no further.
    const past = Math.min(before, reach(job, solid, hull, nearby, shell, axes));
    return { solid, around: nearby, corners, axes, past };
  } catch (error) {
    nearby?.delete();
    throw error;
  } finally {
    hull.delete();
  }
}

/** Leaves out what is too far away to matter, so that small pieces of a large part take little time. */
function clip(job: Job, around: Manifold, hull: Manifold): Manifold {
  const [box, all] = [hull.boundingBox(), around.boundingBox()];
  const size = minus(box.max as Point, box.min as Point);
  const room = 0.1 * Math.max(...size) + 100 * job.rounding;
  const covers = (k: 0 | 1 | 2) =>
    Math.min(all.max[k], box.max[k] + room) - Math.max(all.min[k], box.min[k] - room) > 0.8 * (all.max[k] - all.min[k]);
  if (around.numTri() < 400 || (covers(0) && covers(1) && covers(2))) return around.translate(0, 0, 0);
  const cube = job.wasm.Manifold.cube(size.map((x) => x + 2 * room) as Point);
  const placed = cube.translate(box.min.map((x) => x - room) as Point);
  const nearby = around.intersect(placed);
  cube.delete();
  placed.delete();
  job.work += 2 * around.numTri();
  return nearby;
}

/**
 * The corners as Rapier can use them. It has trouble with a piece that has almost
 * no thickness, and refuses one that is as thin as a wire for its length.
 */
function usable({ corners, axes, past }: Piece): { corners: Point[]; past: number } {
  const [thin, wide, long] = axes.map((way) => widthAlong(corners, way)) as Point;
  const more = [thin < FLAKE ? PADDING : 0, Math.max(0, WIRE * long - wide) / 2];
  let grown = corners;
  for (const [k, by] of more.entries()) {
    const step = times(axes[k] as Point, by);
    if (by) grown = grown.flatMap((c) => [plus(c, step), minus(c, step)]);
  }
  return { corners: grown, past: past + Math.hypot(...more) };
}

/**
 * The solid without its dents.
 *
 * On nearly flat faces, Manifold sometimes leaves out a large part of a hull. So
 * it is checked, and made again with less care for the last digits if need be.
 */
function hullOf(job: Job, solid: Manifold): Manifold | undefined {
  const { corners } = shellOf(solid);
  for (const precision of [1e-12, 1e-10, 1e-8, 1e-7]) {
    const copy = solid.withPrecision(precision);
    const hull = copy.hull();
    copy.delete();
    if (holds(job, hull, corners)) return hull;
    hull.delete();
  }
  return undefined;
}

/** Whether a hull really goes round all the corners. */
function holds(job: Job, hull: Manifold, corners: Point[]): boolean {
  const { planes, sizes, longest } = shellOf(hull);
  job.work += planes.length + corners.length + (planes.length * corners.length) / 500;
  return (
    !hull.isEmpty() &&
    planes.every(
      ({ way, at }, i) =>
        // The direction of a triangle that is thinner than this is not exact enough to tell.
        (sizes[i] as number) < 1e-6 * (longest[i] as number) || highest(corners, way) - at <= job.rounding / 4,
    )
  );
}

/**
 * The most that a piece's hull can reach past the whole part. It is proven, not sampled.
 *
 * Rounding leaves faces that should be flat a little bent. The hull then lies
 * just above them, in layers with no real depth that join one hole to the next.
 * So the hull is first squeezed by a little more than the rounding, which moves
 * no point of it further than that. What is left between the two is real gaps.
 */
function reach(job: Job, solid: Manifold, hull: Manifold, around: Manifold, shell: Shell, axes: Point[]): number {
  const { corners, planes } = shell;
  const middle = corners.reduce(plus, [0, 0, 0]).map((x) => x / corners.length) as Point;
  const half = axes.map((way) => Math.max(...corners.map((c) => Math.abs(dot(minus(c, middle), way)))));
  const far = Math.max(...corners.map((c) => Math.hypot(...minus(c, middle))));
  // Some of the part is no further away than the whole hull is long.
  let best = 2 * far;
  // The nearest face to the middle decides how much an even squeeze has to be.
  const near = Math.min(...planes.filter((p) => p.way.some(Boolean)).map((p) => p.at - dot(p.way, middle)));
  const by = 4 * job.rounding;
  const even = half.map((h) => Math.min(by / h, 0.25));
  // By the same length along each axis, or by the same share, or more where the rounding was worse.
  // A piece that is hardly thicker than the rounding also moves, to where its neighbours are.
  const tries: { share: number[]; side?: number }[] = [
    { share: even },
    { share: half.map(() => Math.min(by / near, 0.25)) },
    { share: even.map((s) => Math.min(16 * s, 0.25)) },
  ];
  const thin = (half[0] as number) < 4 * by;
  if (thin) tries.unshift(...[1, -1].map((side) => ({ share: [0, ...even.slice(1)], side })));
  // Rounding cannot explain a dent this large, so one measurement is enough.
  const real = !thin && hull.volume() - solid.volume() > 100 * job.rounding * hull.surfaceArea();
  for (const { share, side } of real ? tries.slice(0, 1) : tries) {
    if (best <= job.within_mm) break;
    const moved =
      Math.min(Math.hypot(...share.map((s, k) => s * (half[k] as number))), Math.max(...share) * far) + (side ? by : 0);
    if (moved >= best) continue;
    const squeezed = squeeze(job, hull, middle, axes, share, side && side * by);
    if (!squeezed) continue;
    const gaps = squeezed.subtract(around);
    const id = squeezed.originalID();
    squeezed.delete();
    const parts = gaps.decompose();
    job.work += 2 * gaps.numTri() + hull.numTri() + around.numTri();
    gaps.delete();
    let worst = 0;
    for (const part of parts) {
      worst = Math.max(worst, depth(part, id, axes));
      part.delete();
    }
    best = Math.min(best, worst + moved);
  }
  return best;
}

function axesOf(corners: Point[], ways: Point[]): [Point, Point, Point] {
  const thin = (all: Point[]) => {
    const across = all.map((way) => ({ way, size: widthAlong(corners, way) }));
    return across.sort((a, b) => a.size - b.size)[0]?.way;
  };
  const first = thin(ways) ?? [0, 0, 1];
  const flat = [...ways, ...AXES].flatMap((way) => {
    const rest = minus(way, times(first, dot(way, first)));
    const size = Math.hypot(...rest);
    return size > 0.5 ? [times(rest, 1 / size)] : [];
  });
  const second = thin(flat) as Point;
  return [first, second, cross(first, second)];
}

/** The hull made smaller by a share along each axis. With `shift`, it also moves that far along the first, and gets thicker. */
function squeeze(
  job: Job,
  hull: Manifold,
  middle: Point,
  axes: Point[],
  shrink: number[],
  shift?: number,
): Manifold | undefined {
  // Column by column: x less its part along each axis times that axis's share.
  const turn = [0, 1, 2].map((col) =>
    [0, 1, 2].map(
      (row) =>
        (row === col ? 1 : 0) -
        axes.reduce((sum, a, k) => sum + (shrink[k] as number) * (a[row] as number) * (a[col] as number), 0),
    ),
  ) as [Point, Point, Point];
  const still = [0, 1, 2].map(
    (row) =>
      (middle[row] as number) - turn.reduce((sum, c, col) => sum + (c[row] as number) * (middle[col] as number), 0),
  ) as Point;
  let moved = hull.transform([...turn[0], 0, ...turn[1], 0, ...turn[2], 0, ...still, 1]);
  if (shift) {
    const ends = [1, 5].map((by) => moved.translate(times(axes[0] as Point, by * shift)));
    moved.delete();
    moved = job.wasm.Manifold.hull(ends);
    const corners = ends.flatMap((end) => shellOf(end).corners);
    for (const end of ends) end.delete();
    if (!holds(job, moved, corners)) {
      moved.delete();
      return undefined;
    }
  }
  const own = moved.asOriginal();
  moved.delete();
  return own;
}

/**
 * How far any point in a gap can be from the part.
 *
 * From the point, go straight in one direction. The way leaves the gap through
 * one of its walls. If that wall belongs to the part, the point was no further
 * from it than the gap is long that way. If the wall belongs to the hull, there
 * is no such proof, so a direction counts only if it does not lead out through
 * any of those.
 *
 * Hull faces are never quite level with that direction. So the point first moves
 * a share of the way towards the middle of the gap, just enough that the way
 * passes under every such face. That share of the gap is added to the distance.
 */
function depth(gap: Manifold, hull: number, axes: Point[]): number {
  const { corners, planes, sizes, origins } = shellOf(gap);
  const { min, max } = gap.boundingBox();
  // Whatever the shape, some of the part is no further away than the whole gap is long.
  let least = Math.hypot(...minus(max as Point, min as Point));
  const middle = corners.reduce(plus, [0, 0, 0]).map((x) => x / corners.length) as Point;
  const round = Math.max(...corners.map((c) => Math.hypot(...minus(c, middle))));
  const open = planes.flatMap(({ way, at }, i) => {
    if (origins[i] !== hull || !way.some(Boolean)) return [];
    // The hull should lie under each of its faces. Rounding can leave some of it above.
    const above = Math.max(at, highest(corners, way)) - at;
    return [{ way, above, under: at + above - dot(way, middle) }];
  });
  for (const one of [...axes, ...AXES, ...largest(planes, sizes)]) {
    const long = widthAlong(corners, one);
    if (long >= least) continue;
    for (const way of [one, times(one, -1)]) {
      let share = 0;
      for (const face of open) {
        const out = dot(face.way, way);
        if (out > 0) share = Math.max(share, (face.above + out * long) / face.under);
        if (!(share <= 1 && long + share * round < least)) {
          share = Infinity;
          break;
        }
      }
      least = Math.min(least, long + share * round);
    }
  }
  return least;
}

/** The directions that the most area faces, without repeats. */
function largest(planes: Plane[], sizes: number[]): Point[] {
  const found = new Map<string, { way: Point; size: number }>();
  for (const [i, { way }] of planes.entries()) {
    if (!way.some(Boolean)) continue;
    const name = way.map((x) => Math.round(x * 1000)).join();
    const same = found.get(name);
    if (same) same.size += sizes[i] as number;
    else found.set(name, { way, size: sizes[i] as number });
  }
  const sorted = [...found.values()].sort((a, b) => b.size - a.size);
  return sorted.slice(0, WAYS).map((f) => f.way);
}

function highest(corners: Point[], way: Point): number {
  let high = -Infinity;
  for (const c of corners) high = Math.max(high, dot(c, way));
  return high;
}

const widthAlong = (corners: Point[], way: Point) => highest(corners, way) + highest(corners, times(way, -1));

type Three = [Point, Point, Point];
/** An inner corner: the plane midway between its two sides, and the middle of the edge. */
interface Dent extends Plane {
  weight: number;
  place: Point;
}

/** Cuts a piece along one side of an inner corner, whichever leaves the least to fill. */
function split(job: Job, piece: Piece, room: number): Manifold[] | undefined {
  const { solid } = piece;
  const [along, between, dents] = innerCorners(solid);
  const spare = (solid: Manifold) => {
    const hull = solid.hull();
    const left = hull.volume() - solid.volume();
    job.work += solid.numTri() + hull.numTri();
    hull.delete();
    return left;
  };
  const before = spare(solid);
  const best = (planes: Plane[]) => {
    let found: { parts: Manifold[]; left: number } | undefined;
    for (const { way, at } of planes.slice(0, solid.numTri() > LARGE ? CUTS / 3 : CUTS)) {
      if (job.work > WORK) break;
      const parts = solid.splitByPlane(way, at).flatMap((half) => {
        const lumps = half.decompose();
        half.delete();
        return lumps;
      });
      job.work += 2 * solid.numTri();
      const left = parts.reduce((sum, p) => sum + spare(p), 0);
      // One part alone is still a gain when the cut took off a flap with no thickness.
      const gain = parts.length <= room && (parts.length > 1 || left <= 0.999 * before);
      const better = gain && (!found || left < found.left);
      for (const old of better ? (found?.parts ?? []) : parts) old.delete();
      if (better) found = { parts, left };
    }
    return found?.parts;
  };
  if (job.slices) {
    const axis = piece.round ?? axisOf(dents);
    const slices = axis && best(halves(dents, axis, piece.round ? LATER : SHARE));
    if (slices) piece.round = axis;
    if (slices) return slices;
  }
  return best(along) ?? best(between);
}

/**
 * The planes that could cut each inner corner, those that matter most first:
 * along the two faces that meet there, and midway between them.
 */
function innerCorners(solid: Manifold): [Plane[], Plane[], Dent[]] {
  const { corners, turns, planes: faces } = shellOf(solid);
  const sides = new Map<string, number>();
  const along = new Map<string, Plane & { weight: number }>();
  const between: Dent[] = [];
  for (let t = 0; t < turns.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [turns[t + k] as number, turns[t + ((k + 1) % 3)] as number];
      sides.set(`${a}/${b}`, t / 3);
      const other = sides.get(`${b}/${a}`);
      if (other === undefined) continue;
      const mine = faces[t / 3] as Plane;
      const far = [0, 1, 2].map((n) => turns[3 * other + n] as number).find((c) => c !== a && c !== b);
      // At an inner corner, the next face rises in front of this one.
      const rise = far === undefined ? 0 : dot(corners[far] as Point, mine.way) - mine.at;
      if (rise <= NOISE) continue;
      const weight = rise * Math.hypot(...minus(corners[a] as Point, corners[b] as Point));
      const middle = minus(mine.way, (faces[other] as Plane).way);
      const size = Math.hypot(...middle);
      if (size > 1e-9) {
        const way = middle.map((x) => x / size) as Point;
        const place = times(plus(corners[a] as Point, corners[b] as Point), 0.5);
        between.push({ way, at: dot(corners[a] as Point, way), weight, place });
      }
      for (const plane of [mine, faces[other] as Plane]) {
        if (!plane.way.some(Boolean)) continue;
        const name = [...plane.way.map((x) => x.toFixed(3)), plane.at.toFixed(2)].join();
        const same = along.get(name);
        if (same) same.weight += weight;
        else along.set(name, { ...plane, weight });
      }
    }
  }
  const heavy = (a: { weight: number }, b: { weight: number }) => b.weight - a.weight;
  return [[...along.values()].sort(heavy), between.sort(heavy), between];
}

/** The axis of a round hole, as a direction and a place on it. */
type Axis = { way: Point; at: Point };

/**
 * The axis that most of the dents of a piece go round. Midway between two sides
 * of a round hole, a plane goes through its axis. The triangles on a round rim
 * have other dents too, so what lies far from the axis counts less each time.
 */
function axisOf(dents: Dent[]): Axis | undefined {
  if (dents.length < 6) return undefined;
  let found: Axis | undefined;
  for (let round = 0; round < 12; round++) {
    const seen = found;
    const weights = dents.map((d) => d.weight * (seen ? 1 / (1 + (20 * off(d, seen)) ** 2) : 1));
    const spread = [0, 1, 2].map((i) =>
      [0, 1, 2].map((j) =>
        dents.reduce((sum, { way }, n) => sum + (weights[n] as number) * (way[i] as number) * (way[j] as number), 0),
      ),
    ) as Three;
    const way = leastOf(spread);
    if (!way) return undefined;
    const [u, v] = acrossOf(way);
    // The place that lies on the most of the planes.
    let [uu, uv, vv, ua, va] = [0, 0, 0, 0, 0];
    for (const [n, dent] of dents.entries()) {
      const weight = weights[n] as number;
      const [p, q] = [dot(dent.way, u), dot(dent.way, v)];
      uu += weight * p * p;
      uv += weight * p * q;
      vv += weight * q * q;
      ua += weight * p * dent.at;
      va += weight * q * dent.at;
    }
    const size = uu * vv - uv * uv;
    if (!(size > 1e-9 * (uu + vv) ** 2)) return undefined;
    found = { way, at: plus(times(u, (ua * vv - va * uv) / size), times(v, (va * uu - ua * uv) / size)) };
  }
  return found;
}

/** Two directions at right angles to one and to each other. */
function acrossOf(way: Point): [Point, Point] {
  const side = cross(way, Math.abs(way[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0]);
  const u = times(side, 1 / Math.hypot(...side));
  return [u, cross(way, u)];
}

/** How far a dent is from going round an axis: 0 when its plane goes through it, and 1 when it goes another way. */
function off({ way, at, place }: Dent, axis: Axis): number {
  const out = minus(place, axis.at);
  const far = Math.hypot(...minus(out, times(axis.way, dot(out, axis.way))));
  return Math.max(Math.abs(dot(way, axis.way)), Math.abs(dot(way, axis.at) - at) / Math.max(far, 1e-9));
}

/**
 * The plane through the axis that halves what goes round it, when that is most
 * of the dents. Slices like those of a cake fill a round hole far less than cuts
 * along its sides, however round its rim is.
 */
function halves(dents: Dent[], axis: Axis, share: number): Plane[] {
  const [u, v] = acrossOf(axis.way);
  const all = dents.reduce((sum, d) => sum + d.weight, 0);
  const round = dents.filter((d) => off(d, axis) < 0.1);
  if (!round.length || round.reduce((sum, d) => sum + d.weight, 0) < share * all) return [];
  const angles = round.map(({ place }) => {
    const out = minus(place, axis.at);
    return Math.atan2(dot(out, v), dot(out, u));
  });
  // They lie between the two ends of the widest gap.
  angles.sort((a, b) => a - b);
  let [gap, first] = [2 * Math.PI + (angles[0] as number) - (angles.at(-1) as number), angles[0] as number];
  for (let i = 1; i < angles.length; i++) {
    const wide = (angles[i] as number) - (angles[i - 1] as number);
    if (wide > gap) [gap, first] = [wide, angles[i] as number];
  }
  const half = first + (2 * Math.PI - gap) / 2;
  const way = plus(times(u, -Math.sin(half)), times(v, Math.cos(half)));
  return [{ way, at: dot(way, axis.at) }];
}
/** The share of a piece's dents that has to go round an axis, at first and once it is a slice. */
const SHARE = 0.5;
const LATER = 0.05;

/** The direction in which a spread is smallest, by turning it until only its own axes are left. */
function leastOf(spread: Three): Point | undefined {
  const m = spread.map((row) => [...row]) as Three;
  const turned: Three = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let round = 0; round < 12; round++) {
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      if (Math.abs(m[p][q]) < 1e-15) continue;
      const angle = Math.atan2(2 * m[p][q], m[q][q] - m[p][p]) / 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      for (const rows of [m, turned]) {
        for (const row of rows) [row[p], row[q]] = [c * row[p] - s * row[q], s * row[p] + c * row[q]];
      }
      for (const k of [0, 1, 2] as const) [m[p][k], m[q][k]] = [c * m[p][k] - s * m[q][k], s * m[p][k] + c * m[q][k]];
    }
  }
  const least = ([0, 1, 2] as const).reduce((a, b) => (m[b][b] < m[a][a] ? b : a));
  const way = turned.map((row) => row[least]) as Point;
  return way.every(Number.isFinite) ? way : undefined;
}

function shellOf(solid: Manifold): Shell {
  const { numProp, vertProperties: xyz, triVerts: turns, runIndex, runOriginalID } = solid.getMesh64();
  const corners = Array.from({ length: xyz.length / numProp }, (_, i) => {
    const at = i * numProp;
    return [xyz[at], xyz[at + 1], xyz[at + 2]] as Point;
  });
  const shell: Shell = { corners, turns, planes: [], sizes: [], longest: [], origins: [] };
  for (let t = 0, run = 0; t < turns.length; t += 3) {
    while (t >= (runIndex[run + 1] ?? Infinity)) run++;
    const [a, b, c] = [0, 1, 2].map((k) => corners[turns[t + k] as number]) as [Point, Point, Point];
    const [u, v] = [minus(b, a), minus(c, a)];
    const across = cross(u, v);
    const size = Math.hypot(...across);
    // A triangle this thin has no direction, and is too small to matter.
    const long = Math.max(Math.hypot(...u), Math.hypot(...v));
    const real = size > 1e-9 * long;
    const way = real ? times(across, 1 / size) : ([0, 0, 0] as Point);
    shell.planes.push({ way, at: dot(a, way) });
    shell.sizes.push(size);
    shell.longest.push(long);
    shell.origins.push(runOriginalID[run] as number);
  }
  return shell;
}

const AXES: Point[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Point, by: number): Point => [a[0] * by, a[1] * by, a[2] * by];
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
