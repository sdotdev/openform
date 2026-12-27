export type Vector = [number, number, number];
/** A unit quaternion: x, y, z, w. */
export type Turn = [number, number, number, number];
/** Where something is, and how it is turned. */
export interface Pose {
  at: Vector;
  turn: Turn;
}

export const STILL: Pose = { at: [0, 0, 0], turn: [0, 0, 0, 1] };

export const add = (a: Vector, b: Vector): Vector => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vector, by: number): Vector => [a[0] * by, a[1] * by, a[2] * by];
export const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vector) => Math.hypot(a[0], a[1], a[2]);

export function turnBy(turn: Turn, v: Vector): Vector {
  const axis: Vector = [turn[0], turn[1], turn[2]];
  const twice = scale(cross(axis, v), 2);
  return add(add(v, scale(twice, turn[3])), cross(axis, twice));
}

export function combine(a: Turn, b: Turn): Turn {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** First `inner`, then `outer`. */
export const after = (outer: Pose, inner: Pose): Pose => ({
  at: add(outer.at, turnBy(outer.turn, inner.at)),
  turn: combine(outer.turn, inner.turn),
});

/** A turn of so many degrees about a line, by the right hand. */
export function about(point: Vector, axis: Vector, degrees: number): Pose {
  const half = (degrees * Math.PI) / 360;
  const s = Math.sin(half);
  const turn: Turn = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
  return { at: minus(point, turnBy(turn, point)), turn };
}
