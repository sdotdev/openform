import type { Manifold, ManifoldToplevel } from "manifold-3d";
import type { Mesh, Point } from "./mesh";
import { measureSolid } from "./solid";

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

interface Piece {
  solid: Manifold;
  hull: Manifold;
  past: number;
}

/** How many ways to cut a piece are compared. */
const CUTS = 12;
/** Manifold's corners are this exact, in mm, on parts of ordinary size. */
const NOISE = 1e-4;
/** Rapier cannot use a piece thinner than this, in mm. Cuts can leave some, and a part may have a sheet that thin. */
const FLAKE = 1e-4;
/** So such a piece is made this much larger all round, in mm. */
const PADDING = 5e-4;

/**
 * Cuts a part into pieces without dents, for finding contact.
 *
 * `within_mm` is how far a piece may reach past the part. `most` caps how many
 * pieces there are. When that is not enough, `past_mm` says how far they really
 * reach, which is then more than what was asked for.
 */
export function contactPieces(
  wasm: ManifoldToplevel,
  mesh: Mesh,
  { within_mm, mesh_mm, most = 200 }: { within_mm: number; mesh_mm: number; most?: number },
): ContactPieces {
  if (!(within_mm > 0)) throw new RangeError("Say how far a piece may reach past the part, in mm. It must be above 0.");
  if (!(mesh_mm >= 0)) throw new RangeError("Say how far the triangles may be from the true surface, in mm.");
  if (!(most >= 1)) throw new RangeError("Allow at least one piece.");
  // Refuses a shape that is open, inside out, or has lumps that overlap.
  measureSolid(mesh, 2 * mesh_mm + 1e-3);
  const trash: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(made: T): T => {
    trash.push(made);
    return made;
  };
  const piece = (solid: Manifold): Piece => {
    const hull = keep(solid.hull());
    return { solid, hull, past: reach(solid, hull, within_mm, keep) };
  };
  try {
    const whole = keep(solidOf(wasm, mesh));
    const lumps = whole.decompose().map(keep);
    // With fewer pieces allowed than there are lumps, one hull goes round all of them.
    let open = (lumps.length <= most ? lumps : [whole]).map(piece);
    const done: Piece[] = [];
    while (open.length) {
      // The worst comes first, so that a cap leaves the best result it can.
      open.sort((a, b) => a.past - b.past);
      const worst = open.pop() as Piece;
      const cut = worst.past > within_mm ? split(worst.solid, worst.hull, keep) : undefined;
      if (cut && open.length + done.length + cut.length <= most) open = open.concat(cut.map(piece));
      else done.push(worst);
    }
    const volume = done.reduce((sum, p) => sum + p.solid.volume(), 0);
    if (Math.abs(volume / whole.volume() - 1) > 1e-6) {
      throw new Error("The part could not be cut into pieces without losing some of it. Repair it in the CAD model.");
    }
    const finished = done.map(({ hull, past }) => {
      if (thickness(hull) > FLAKE) return { points: corners(hull), past };
      const sides = [-PADDING, PADDING];
      const around = sides.flatMap((x) => sides.flatMap((y) => sides.map((z): Point => [x, y, z])));
      const points = corners(hull).flatMap((p) => around.map((by) => p.map((v, k) => v + by[k as 0]) as Point));
      return { points: corners(keep(wasm.Manifold.hull(points))), past: past + Math.sqrt(3) * PADDING };
    });
    // Corners are written in single precision, which can move them by this much.
    const { min, max } = whole.boundingBox();
    const rounding = 2 ** -22 * Math.max(...[...min, ...max].map(Math.abs));
    return {
      pieces: finished.map((p) => p.points),
      past_mm: Math.max(...finished.map((p) => p.past)) + rounding,
      mesh_mm,
    };
  } finally {
    for (const made of trash) made.delete();
  }
}

type Keep = <T extends { delete(): void }>(made: T) => T;

function solidOf(wasm: ManifoldToplevel, mesh: Mesh): Manifold {
  const made = new wasm.Mesh({
    numProp: 3,
    vertProperties: Float32Array.from(mesh.positions),
    triVerts: Uint32Array.from(mesh.triangles),
  });
  // CAD engines repeat the corners that two faces share.
  made.merge();
  try {
    return new wasm.Manifold(made);
  } catch {
    throw new Error("The shape is not closed, so it has no contact pieces.");
  }
}

/**
 * The most that a hull can reach past its piece. It is proven, not sampled.
 *
 * The space between the two falls into gaps. From any point in a gap, go
 * straight in one direction. If the gap's outer walls all face away from it, the
 * way out leads into the piece, and it is no longer than the gap is wide.
 */
function reach(solid: Manifold, hull: Manifold, within_mm: number, keep: Keep): number {
  const gaps = keep(hull.subtract(solid)).decompose().map(keep);
  if (!gaps.length) return 0;
  const outside = corners(hull);
  const most = Math.max(...gaps.map((gap) => width(gap, outside)));
  if (most <= within_mm) return most;
  // Rounding leaves gaps too thin for that proof. So shrink the hull a little about
  // a point in it: if it now fits in the piece, no point of it was further off than it moved.
  const middle = [0, 1, 2].map((k) => outside.reduce((sum, p) => sum + p[k as 0], 0) / outside.length) as Point;
  const far = Math.max(...outside.map((p) => Math.hypot(...minus(p, middle))));
  for (const move of [within_mm / 100, within_mm / 10, within_mm]) {
    if (move >= far) break;
    const back = middle.map((x) => -x) as Point;
    const smaller = keep(keep(keep(hull.translate(back)).scale(1 - move / far)).translate(middle));
    if (keep(smaller.subtract(solid)).isEmpty()) return move;
  }
  return most;
}

function width(gap: Manifold, outside: Point[]): number {
  const faces = facesOf(gap);
  const points = corners(gap);
  const lies = (way: Point) => points.map((p) => dot(p, way));
  // A face on the hull has the whole hull behind it.
  const open = faces.filter(({ way, at }) => outside.every((p) => dot(p, way) - at <= NOISE)).map((f) => f.way);
  // Whatever the shape, some of the piece is no further away than the whole gap is long.
  const { min, max } = gap.boundingBox();
  let least = Math.hypot(...minus(max as Point, min as Point));
  const axes: Point[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const tried = new Set<string>();
  for (const one of [...axes, ...faces.map((f) => f.way)]) {
    for (const way of [one, one.map((x) => -x) as Point]) {
      const name = way.map((x) => x.toFixed(4)).join();
      if (tried.has(name)) continue;
      tried.add(name);
      if (!open.every((o) => dot(o, way) >= -1e-6)) continue;
      const all = lies(way);
      least = Math.min(least, Math.max(...all) - Math.min(...all));
    }
  }
  return least;
}

/** How thin a piece is, across whichever of its faces it is thinnest. */
function thickness(hull: Manifold): number {
  const points = corners(hull);
  const across = facesOf(hull).map(({ way, at }) => at - Math.min(...points.map((p) => dot(p, way))));
  return across.length ? Math.min(...across) : 0;
}

/** Cuts a piece along one side of an inner corner, whichever leaves the least to fill. */
function split(solid: Manifold, hull: Manifold, keep: Keep): Manifold[] | undefined {
  const [along, between] = innerCorners(solid);
  const before = hull.volume() - solid.volume();
  const best = (planes: Plane[]) => {
    let found: { parts: Manifold[]; left: number } | undefined;
    for (const { way, at } of planes.slice(0, CUTS)) {
      const parts = solid
        .splitByPlane(way, at)
        .map(keep)
        .flatMap((half) => half.decompose().map(keep));
      const left = parts.reduce((sum, p) => sum + keep(p.hull()).volume() - p.volume(), 0);
      // One part alone is still a gain when the cut took off a flap with no thickness.
      if (parts.length < 2 && left > 0.999 * before) continue;
      if (!found || left < found.left) found = { parts, left };
    }
    return found?.parts;
  };
  return best(along) ?? best(between);
}

/**
 * The planes that could cut each inner corner, those that matter most first:
 * along the two faces that meet there, and midway between them.
 */
function innerCorners(solid: Manifold): [Plane[], Plane[]] {
  const { vertProperties: xyz, triVerts } = solid.getMesh();
  const corner = (i: number): Point => [xyz[3 * i] as number, xyz[3 * i + 1] as number, xyz[3 * i + 2] as number];
  const faces = facesOf(solid, true);
  const sides = new Map<string, number>();
  const along = new Map<string, Plane & { weight: number }>();
  const between: (Plane & { weight: number })[] = [];
  for (let t = 0; t < triVerts.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [triVerts[t + k] as number, triVerts[t + ((k + 1) % 3)] as number];
      sides.set(`${a}/${b}`, t / 3);
      const other = sides.get(`${b}/${a}`);
      if (other === undefined) continue;
      const mine = faces[t / 3] as Plane;
      const far = [0, 1, 2].map((n) => triVerts[3 * other + n] as number).find((c) => c !== a && c !== b);
      // At an inner corner, the next face rises in front of this one.
      const rise = far === undefined ? 0 : dot(corner(far), mine.way) - mine.at;
      if (rise <= NOISE) continue;
      const weight = rise * Math.hypot(...minus(corner(a), corner(b)));
      const middle = minus(mine.way, (faces[other] as Plane).way);
      const size = Math.hypot(...middle);
      if (size > 1e-9) {
        const way = middle.map((x) => x / size) as Point;
        between.push({ way, at: dot(corner(a), way), weight });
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
  return [[...along.values()].sort(heavy), between.sort(heavy)];
}

/** The plane of each triangle. One with no area has no direction, and is left out unless `all`. */
function facesOf(solid: Manifold, all = false): Plane[] {
  const { vertProperties: xyz, triVerts } = solid.getMesh();
  const planes: Plane[] = [];
  for (let t = 0; t < triVerts.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const at = 3 * (triVerts[t + k] as number);
      return [xyz[at], xyz[at + 1], xyz[at + 2]];
    }) as [Point, Point, Point];
    const across = cross(minus(b, a), minus(c, a));
    const size = Math.hypot(...across);
    if (size > 1e-9) {
      const way = across.map((x) => x / size) as Point;
      planes.push({ way, at: dot(a, way) });
    } else if (all) planes.push({ way: [0, 0, 0], at: 0 });
  }
  return planes;
}

function corners(solid: Manifold): Point[] {
  const { vertProperties: xyz } = solid.getMesh();
  return Array.from({ length: xyz.length / 3 }, (_, i) => [...xyz.slice(3 * i, 3 * i + 3)] as Point);
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
