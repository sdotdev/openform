// Where a piece stands, in words that need no knowledge of its own zero point:
// its middle across, and its underside for the height.
import type { Project, ProjectRecord } from "@openform/contracts";
import { about, after, type Pose, putAt, turnBy, type Vector } from "@openform/twin";

export const AXES = ["x", "y", "z"] as const;
type Axis = 0 | 1 | 2;

/** What is up: which axis, and whether it counts upwards. */
export interface Up {
  axis: Axis;
  sign: 1 | -1;
}

export function upOf([x, y, z]: Vector): Up {
  const size = [x, y, z].map(Math.abs);
  const axis = size.indexOf(Math.max(...size)) as Axis;
  return { axis, sign: ([x, y, z][axis] ?? 1) < 0 ? -1 : 1 };
}

/** What each of the three figures is called. */
export function label(axis: Axis, up: Up): string {
  const name = AXES[axis];
  if (axis === up.axis) return `Height of its underside (${name})`;
  if (axis === 0) return `Its middle, left to right (${name})`;
  // The view starts in front of the product. With z up, y goes away from there.
  return up.axis === 1 ? `Its middle, back to front (${name})` : `Its middle, front to back (${name})`;
}

interface Box {
  min: Vector;
  max: Vector;
}

/** How far a piece reaches where it stands. `points` are the corners of its triangles, in its own directions. */
export function reach(points: Float32Array, { at, turn }: Pose): Box {
  const min: Vector = [Infinity, Infinity, Infinity];
  const max: Vector = [-Infinity, -Infinity, -Infinity];
  // The columns of the turn, because a shape can have a hundred thousand corners.
  const [a, b, c] = [turnBy(turn, [1, 0, 0]), turnBy(turn, [0, 1, 0]), turnBy(turn, [0, 0, 1])];
  for (let n = 0; n + 2 < points.length; n += 3) {
    const [x, y, z] = [points[n] as number, points[n + 1] as number, points[n + 2] as number];
    for (const axis of [0, 1, 2] as const) {
      const value = at[axis] + a[axis] * x + b[axis] * y + c[axis] * z;
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return min[0] > max[0] ? { min: at, max: at } : { min, max };
}

/** The three figures on screen. */
export function stands({ min, max }: Box, up: Up): Vector {
  const middle = min.map((low, n) => (low + (max[n] as number)) / 2) as Vector;
  middle[up.axis] = up.sign === 1 ? min[up.axis] : -max[up.axis];
  return middle;
}

/** The same turn, moved until its figures are these. */
function movedTo(points: Float32Array, pose: Pose, up: Up, wanted: Vector): Pose {
  const now = stands(reach(points, pose), up);
  const at = pose.at.map((n, axis) => {
    const by = (wanted[axis] as number) - (now[axis] as number);
    return n + (axis === up.axis ? up.sign * by : by);
  }) as Vector;
  return { at, turn: pose.turn };
}

export const TURNS = ["Turn", "Tip forward", "Tip sideways"] as const;
export type TurnName = (typeof TURNS)[number];

/** Turns it where it stands: its middle stays over the same spot, and its underside at the same height. */
function turnedBy(points: Float32Array, pose: Pose, up: Up, name: TurnName, degrees: number): Pose {
  const upwards: Vector = [0, 0, 0];
  upwards[up.axis] = up.sign;
  const across: Vector = up.axis === 0 ? [0, 1, 0] : [1, 0, 0];
  const front: Vector = [
    across[1] * upwards[2] - across[2] * upwards[1],
    across[2] * upwards[0] - across[0] * upwards[2],
    across[0] * upwards[1] - across[1] * upwards[0],
  ];
  // Seen from the front: anticlockwise from above, the top towards you, and the top to the right.
  const [axis, by] = {
    Turn: [upwards, degrees] as const,
    "Tip forward": [across, degrees] as const,
    "Tip sideways": [front, -degrees] as const,
  }[name];
  const next = after(about([0, 0, 0], axis, by), pose);
  return movedTo(points, next, up, stands(reach(points, pose), up));
}

/** What the user asked for. */
export type Wish =
  | { to: Vector }
  | { turn: TurnName; degrees: number }
  /** Middle above middle, let down until it stands on what is under it there. */
  | { onto: string };

export const poseOf = (project: Project, id: string): Pose | undefined => {
  const place = project.instances.find((i) => i.id === id)?.place;
  return place?.state === "known" ? { at: place.at_mm, turn: place.turn } : undefined;
};

/** The triangles of a shape. */
export interface Corners {
  positions: Float32Array;
  triangles: Uint32Array;
}

const NO_POINTS = new Float32Array();
/** Two edges that only meet do not carry each other. In mm. */
const OVERLAP_MM = 0.01;

/**
 * How high the piece underneath is below this footprint, counted upwards. Each
 * triangle counts as the box around it, so on a slope the result is a little
 * too high and never too low. Where nothing is below, it is the highest point.
 */
function topBelow({ positions, triangles }: Corners, pose: Pose, up: Up, footprint: Box): number {
  const whole = reach(positions, pose);
  const height = ({ min, max }: Box) => (up.sign === 1 ? max[up.axis] : -min[up.axis]);
  let top = -Infinity;
  const three = new Float32Array(9);
  for (let n = 0; n + 2 < triangles.length; n += 3) {
    for (let k = 0; k < 9; k++) {
      three[k] = positions[3 * (triangles[n + Math.floor(k / 3)] as number) + (k % 3)] as number;
    }
    const box = reach(three, pose);
    const under = ([0, 1, 2] as const).every(
      (axis) =>
        axis === up.axis ||
        (box.min[axis] < footprint.max[axis] - OVERLAP_MM && box.max[axis] > footprint.min[axis] + OVERLAP_MM),
    );
    if (under) top = Math.max(top, height(box));
  }
  return top === -Infinity ? height(whole) : top;
}

/** What to write for it, or nothing when the place of one of the two is not known. */
export function wished(
  project: Project,
  id: string,
  wish: Wish,
  shape: (pieceId: string) => Corners | undefined,
): ProjectRecord[] | undefined {
  const pose = poseOf(project, id);
  if (!pose) return undefined;
  const up = upOf(project.manifest.up);
  const own = shape(id)?.positions ?? NO_POINTS;
  if ("turn" in wish) return putAt(project, id, turnedBy(own, pose, up, wish.turn, wish.degrees));
  if ("to" in wish) return putAt(project, id, movedTo(own, pose, up, wish.to));
  const under = poseOf(project, wish.onto);
  if (!under) return undefined;
  const other = shape(wish.onto) ?? { positions: NO_POINTS, triangles: new Uint32Array() };
  const to = stands(reach(other.positions, under), up);
  const above = movedTo(own, pose, up, to);
  to[up.axis] = topBelow(other, under, up, reach(own, above));
  return putAt(project, id, movedTo(own, pose, up, to));
}
