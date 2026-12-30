import assert from "node:assert/strict";
import type { Project } from "@openform/contracts";
import { test } from "vitest";
import { comeApart, refit, shift } from "../src/index.ts";

const piece = (id: string, part_id: string, at_mm: number[]) => ({
  id,
  part_id,
  name: id,
  held: false,
  place: { state: "known", at_mm, turn: [0, 0, 0, 1] },
});
const turns = (parent: string, child: string, about_mm: number[]) => ({
  id: `${parent}-${child}`,
  parent,
  child,
  moves: { motion: "turns", about_mm, axis: [0, 1, 0] },
});
/** A base, an arm that stands on it, a head on the arm's end and a light in the head. */
const project = {
  instances: [
    piece("base", "b", [0, 0, 0]),
    piece("arm", "a", [0, 0, 10]),
    piece("head", "h", [0, 0, 110]),
    piece("light", "l", [0, 0, 112]),
  ],
  joints: [
    turns("base", "arm", [0, 0, 10]),
    turns("arm", "head", [0, 0, 110]),
    { id: "head-light", parent: "head", child: "light", moves: { motion: "fixed" } },
  ],
} as unknown as Project;
const box = (top: number) => ({
  min: [-5, -5, 0] as [number, number, number],
  max: [5, 5, top] as [number, number, number],
});
const places = (r: ReturnType<typeof refit>) =>
  Object.fromEntries(r.instances.map((i) => [i.id, i.place.state === "known" && i.place.at_mm]));

test("a longer arm takes the head and all on it along", () => {
  const made = refit(project, "a", box(100), box(150));
  assert.deepEqual(places(made), { head: [0, 0, 160], light: [0, 0, 162] });
  assert.deepEqual(
    made.joints.map((j) => j.moves.motion === "turns" && j.moves.about_mm),
    [[0, 0, 160]],
  );
});

test("a moved piece takes along what hangs on it, and no more", () => {
  const made = shift(project, new Map([["arm", [5, 0, 0]]]));
  assert.deepEqual(
    made.instances.map((i) => i.id),
    ["arm", "head", "light"],
  );
});

test("a joint whose pieces stand apart is named", () => {
  const tops: Record<string, [number, number]> = { base: [0, 10], arm: [10, 60], head: [110, 130], light: [112, 115] };
  const found = comeApart(project, ({ id }) => ({ min: [0, 0, tops[id]![0]], max: [1, 1, tops[id]![1]] }));
  assert.deepEqual(found, [{ piece: "head", joined_to: "arm", gap_mm: 50 }]);
});

test("a piece that is told to stay is not taken along", () => {
  const made = shift(
    project,
    new Map([
      ["arm", [5, 0, 0]],
      ["head", [0, 0, 0]],
    ]),
  );
  assert.deepEqual(
    made.instances.map((i) => i.id),
    ["arm"],
  );
});
