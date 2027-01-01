// Which way a piece can be put in: from far along a straight line to its place, through nothing
// that is already there. A build guide shows it coming that way.
import type { Solid } from "./contact.ts";
import type { Turn, Vector } from "./space.ts";
import { add, turnBy } from "./space.ts";

// Every 15 degrees in each of the three planes, which is close to the true shape of the flat-sided
// convex parts that shapes are made of.
const AXES: Vector[] = [0, 1, 2].flatMap((flat) =>
  Array.from({ length: 12 }, (_, n) => {
    const [c, s] = [Math.cos((n * Math.PI) / 12), Math.sin((n * Math.PI) / 12)];
    return (flat === 0 ? [c, s, 0] : flat === 1 ? [0, c, s] : [s, 0, c]) as Vector;
  }),
);

/** How far one convex part of a piece reaches along each axis, where it stands. */
export type Reach = [lowest: number, highest: number][];

/** As far as a part may press past another on its way: a pin that snaps into a slot a little narrower. */
const GIVE_MM = 0.4;
const STEP_MM = 0.5;
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The corners of a solid, in its part's own space. */
function corners(solid: Solid): Vector[] {
  if (solid.solid === "hull") return solid.points_mm;
  const { half_mm, at_mm, turn = [0, 0, 0, 1] } = solid;
  return [0, 1, 2, 3, 4, 5, 6, 7].map((n) =>
    add(at_mm, turnBy(turn, half_mm.map((h, k) => (n & (1 << k) ? h : -h)) as Vector)),
  );
}

export function reachOf(solids: readonly Solid[], at: Vector, turn: Turn): Reach[] {
  return solids.map((solid) => {
    const points = corners(solid).map((p) => add(at, turnBy(turn, p)));
    return AXES.map((axis) => {
      let [low, high] = [Infinity, -Infinity];
      for (const p of points) {
        const d = dot(p, axis);
        low = Math.min(low, d);
        high = Math.max(high, d);
      }
      return [low, high];
    });
  });
}

/** How far two parts are into each other, with `a` moved by `by`: the least along any axis. */
function into(a: Reach, b: Reach, by?: number[]) {
  let least = Infinity;
  for (let i = 0; i < a.length && least > GIVE_MM; i++) {
    const move = by?.[i] ?? 0;
    least = Math.min(least, a[i]![1] + move - b[i]![0], b[i]![1] - a[i]![0] - move);
  }
  return least;
}

// The first twelve axes hold x at 0 and y at 6, and z is the sixth of the second plane.
const SIZES = [0, 6, 18];
/** A leg of a part, which bends out of the way, is thin two ways. */
const stiff = (part: Reach) => SIZES.filter((i) => part[i]![1] - part[i]![0] <= 1.2).length < 2;

/**
 * The first of `ways` (unit vectors, away from the place) along which the piece comes to its place
 * through nothing. Parts that already share room where they end up, such as meshed teeth, are not
 * counted against each other. Gives nothing when every way is blocked.
 */
export function wayIn(piece: readonly Reach[], others: readonly Reach[], ways: readonly Vector[]): Vector | undefined {
  return ways.find((way) => inTheWay(piece, others, way, 1) === 0);
}

/** The way with the least in it, for a picture when none is clear: convex parts can be a coarse likeness. */
export function leastBlocked(piece: readonly Reach[], others: readonly Reach[], ways: readonly Vector[]) {
  const counts = ways.map((way) => inTheWay(piece, others, way, Infinity));
  return ways[counts.indexOf(Math.min(...counts))];
}

/**
 * How far off along `way` a piece starts: about its own length, as a hand brings it, not from across
 * the room. Only this much of the way is looked at, so a picture must not start it further off.
 */
export function travel(piece: readonly Reach[], way: Vector) {
  const ends = piece.map((p) => SIZES.map((i) => p[i]!));
  return (
    12 +
    [0, 1, 2].reduce(
      (sum, k) =>
        sum + Math.abs(way[k]!) * (Math.max(...ends.map((e) => e[k]![1])) - Math.min(...ends.map((e) => e[k]![0]))),
      0,
    )
  );
}

/** How many pairs of parts meet on the way, counted no further than `most`. */
function inTheWay(piece: readonly Reach[], others: readonly Reach[], way: Vector, most: number) {
  const pairs = piece
    .filter(stiff)
    .flatMap((a) => others.filter(stiff).flatMap((b) => (into(a, b) > GIVE_MM ? [] : [[a, b] as const])));
  const along = AXES.map((axis) => dot(axis, way));
  const size = travel(piece, way);
  const meets = ([a, b]: readonly [Reach, Reach]) => {
    // Most pairs are nowhere near each other's way, which their boxes show at once.
    const clear = SIZES.some((i) => {
      const far = along[i]! * size;
      return a[i]![1] + Math.max(0, far) - b[i]![0] <= GIVE_MM || b[i]![1] - a[i]![0] - Math.min(0, far) <= GIVE_MM;
    });
    if (clear) return false;
    for (let far = STEP_MM; far <= size; far += STEP_MM) {
      if (
        into(
          a,
          b,
          along.map((d) => d * far),
        ) > GIVE_MM
      )
        return true;
    }
    return false;
  };
  let met = 0;
  for (const pair of pairs) {
    if (meets(pair)) met++;
    if (met >= most) break;
  }
  return met;
}

/** Straight down first, then from below, then from each side. */
export const waysIn = (up: Vector): Vector[] => {
  const z = up[2] === 1;
  const side: Vector[] = z
    ? [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
      ]
    : [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 0, 1],
        [0, 0, -1],
      ];
  return [up, [-up[0], -up[1], -up[2]], ...side];
};
