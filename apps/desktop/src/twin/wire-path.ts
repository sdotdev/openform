// A wire that is given no way of its own arcs from pin to pin. Where that arc would go through a part, it
// is led out of the parts at its two ends, across over what is between them and down again, no higher than it has to. Found by rays against
// what is drawn, so a hollow case is a wall and what is inside it is not.
import { Box3, type Object3D, Raycaster, Vector3 } from "three";

/** How far from its pin a wire may still be inside the part that has the pin, in mm. */
const OWN = 10;
/** What a led wire keeps off the parts it is led round, in mm. */
const CLEAR = 3;

export interface End {
  pin: Vector3;
  piece: Object3D;
}

/** The way from one pin to the other, as the points to run straight through. The first is the plain arc. */
export function wireWays(a: End, b: End, up: Vector3, pieces: Iterable<Object3D>): Vector3[][] {
  const height = (p: Vector3) => p.dot(up);
  const lowest = Math.max(height(a.pin), height(b.pin)) + CLEAR;
  const box = new Box3();
  // The heights to try going across at: over the pins, and over the top of each thing that is higher.
  const levels = new Set([lowest]);
  for (const piece of pieces) {
    box.setFromObject(piece);
    // The highest corner along `up`.
    const top =
      up.x * (up.x > 0 ? box.max.x : box.min.x) +
      up.y * (up.y > 0 ? box.max.y : box.min.y) +
      up.z * (up.z > 0 ? box.max.z : box.min.z) +
      CLEAR;
    if (top > lowest) levels.add(Math.round(top));
  }
  const side = new Vector3().crossVectors(up, Math.abs(up.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0));
  side.normalize();
  const other = new Vector3().crossVectors(up, side);
  const sides = [side, side.clone().negate(), other, other.clone().negate()];
  const raise = (p: Vector3, top: number) => p.clone().addScaledVector(up, top - height(p));
  // From a pin to the top: straight up, or first sideways out of its own part.
  const climbs = ({ pin, piece }: End, top: number) => {
    box.setFromObject(piece);
    return [
      [raise(pin, top)],
      ...sides.map((way) => {
        const face = way.x * (way.x > 0 ? box.max.x : box.min.x) + way.y * (way.y > 0 ? box.max.y : box.min.y);
        const out = face + way.z * (way.z > 0 ? box.max.z : box.min.z) - way.dot(pin) + CLEAR;
        const beside = pin.clone().addScaledVector(way, out);
        return [beside, raise(beside, top)];
      }),
    ];
  };
  const over = [...levels].flatMap((top) => {
    const down = climbs(b, top);
    return climbs(a, top).flatMap((from) => down.map((to) => [a.pin, ...from, ...[...to].reverse(), b.pin]));
  });
  const lift = up.clone().multiplyScalar(4 + a.pin.distanceTo(b.pin) * 0.15);
  const arc = Array.from({ length: 25 }, (_, n) => {
    const t = n / 24;
    // The cubic with both middle points lifted, as it is drawn.
    return a.pin
      .clone()
      .lerp(b.pin, t * t * (3 - 2 * t))
      .addScaledVector(lift, 3 * t * (1 - t));
  });
  // Always in this order, so that a place in it names the same way while the product moves.
  return [arc, ...over];
}

const ray = new Raycaster();

/** How many times a way goes into a part. */
function hits(points: Vector3[], a: End, b: End, pieces: Object3D[]) {
  let count = 0;
  for (let n = 1; n < points.length; n++) {
    const along = points[n]!.clone().sub(points[n - 1]!);
    ray.far = along.length();
    ray.set(points[n - 1]!, along.normalize());
    count += ray
      .intersectObjects(pieces)
      .filter(
        (hit) =>
          (hit.object as { isMesh?: boolean }).isMesh &&
          ![a, b].some((end) => hit.point.distanceTo(end.pin) < OWN && holds(end.piece, hit.object)),
      ).length;
  }
  return count;
}

function holds(piece: Object3D, part: Object3D | null): boolean {
  return part !== null && (part === piece || holds(piece, part.parent));
}

const long = (points: Vector3[]) => points.reduce((sum, p, n) => sum + (n ? p.distanceTo(points[n - 1]!) : 0), 0);

/** Which way goes through least: the arc, or else the shortest that goes through nothing, where there is one. */
export function clearest(ways: Vector3[][], a: End, b: End, pieces: Object3D[]): number {
  let best = 0;
  let fewest = Number.POSITIVE_INFINITY;
  const led = ways.map((way, at) => ({ way, at, length: at ? long(way) : 0 })).sort((p, q) => p.length - q.length);
  for (const { way, at } of led) {
    const count = hits(way, a, b, pieces);
    if (count === 0) return at;
    if (count < fewest) [best, fewest] = [at, count];
  }
  return best;
}
