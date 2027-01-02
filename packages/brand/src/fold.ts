// The flat box cut into the pieces that turn, for showing it fold up.
import type { Box, Point } from "./box.ts";

export type Piece = {
  /** Its outline on the flat sheet. */
  outline: Point[];
  /** The piece it hangs from, which comes earlier in the list. The front has none. */
  parent?: number;
  /** A point on its fold line, and whether that line runs across or down the sheet. */
  hinge?: { at: Point; along: "x" | "y" };
  /** Which way it turns to go behind the front: a quarter turn about `along`, with y going up. */
  turn: 1 | -1;
  /** When it folds, as parts of the whole fold from 0 to 1. */
  when: [number, number];
};

/** The part of an outline that lies in a rectangle (Sutherland and Hodgman's clip). */
function within(outline: Point[], left: number, top: number, right: number, bottom: number): Point[] {
  const edges = [
    ["x", left, 1],
    ["x", right, -1],
    ["y", top, 1],
    ["y", bottom, -1],
  ] as const;
  return edges.reduce((points, [axis, limit, side]) => {
    const inside = (p: Point) => (p[axis] - limit) * side >= 0;
    return points.flatMap((p, i) => {
      const before = points.at(i - 1) as Point;
      if (inside(p) === inside(before)) return inside(p) ? [p] : [];
      const t = (limit - before[axis]) / (p[axis] - before[axis]);
      const cross = { x: before.x + (p.x - before.x) * t, y: before.y + (p.y - before.y) * t };
      return inside(p) ? [cross, p] : [cross];
    });
  }, outline);
}

/** The front first, and every piece after the one it hangs from. */
export function foldPieces(box: Box): Piece[] {
  const { front, right, back, left, top } = box.panels;
  const [y0, y1] = [front.y, front.y + front.height];
  const [x0, x1, x2, x3] = [front.x, right.x, back.x, left.x];
  const x4 = box.sheet.width;
  const [lid, end] = [top.height, box.sheet.height];
  const pieces: Piece[] = [];
  const add = (rect: [number, number, number, number], hung: Omit<Piece, "outline">) =>
    pieces.push({ outline: within(box.cut, ...rect), ...hung }) - 1;
  const down = (x: number, parent: number, turn: 1 | -1) => ({
    parent,
    hinge: { at: { x, y: y0 }, along: "y" as const },
    turn,
    when: [0, 0.55] as [number, number],
  });
  const across = (x: number, y: number, parent: number, turn: 1 | -1, when: [number, number]) => ({
    parent,
    hinge: { at: { x, y }, along: "x" as const },
    turn,
    when,
  });

  const first = add([x0, y0, x1, y1], { turn: 1, when: [0, 1] });
  add([0, y0, x0, y1], down(x0, first, -1));
  const side = add([x1, y0, x2, y1], down(x1, first, 1));
  const rear = add([x2, y0, x3, y1], down(x2, side, 1));
  const other = add([x3, y0, x4, y1], down(x3, rear, 1));
  // The dust flaps close first, then the lids over them, and each tongue bends just before its lid lands.
  for (const [parent, x, to] of [
    [side, x1, x2],
    [other, x3, x4],
  ] as const) {
    add([x, 0, to, y0], across(x, y0, parent, -1, [0.5, 0.7]));
    add([x, y1, to, end], across(x, y1, parent, 1, [0.5, 0.7]));
  }
  for (const [edge, away, turn] of [
    [y0, -1, -1],
    [y1, 1, 1],
  ] as const) {
    const fold = edge + away * lid;
    const flat = add([x2, Math.min(edge, fold), x3, Math.max(edge, fold)], across(x2, edge, rear, turn, [0.7, 1]));
    add([x2, away < 0 ? 0 : fold, x3, away < 0 ? fold : end], across(x2, fold, flat, turn, [0.65, 0.9]));
  }
  return pieces;
}
