import assert from "node:assert/strict";
import { test } from "vitest";
import { tuckBox } from "../src/box.ts";
import { foldPieces } from "../src/fold.ts";

const area = (points: { x: number; y: number }[]) =>
  Math.abs(points.reduce((sum, p, i) => sum + p.x * (points.at(i - 1)?.y ?? 0) - p.y * (points.at(i - 1)?.x ?? 0), 0)) /
  2;

test("the pieces of a box are the whole sheet, each hung from an earlier one", () => {
  const box = tuckBox({ length: 80, width: 40, height: 60 }, 0.5);
  const pieces = foldPieces(box);
  assert.equal(pieces.length, 13);
  assert.ok(pieces.every((p, i) => p.outline.length > 2 && (i === 0 ? !p.hinge : (p.parent ?? i) < i)));
  const all = pieces.reduce((sum, p) => sum + area(p.outline), 0);
  assert.ok(Math.abs(all - area(box.cut)) < 0.01);
});
