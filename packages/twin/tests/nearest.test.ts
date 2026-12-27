// Looking at only a few pairs of solids must give the same answer as looking at all of them.
import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { body, measure, type Remembered } from "../src/contact.ts";
import { loadContact, type Solid } from "../src/index.ts";
import { about, after, type Pose, type Vector } from "../src/space.ts";
import { box, ring } from "./build.ts";

beforeAll(loadContact);

/** The same numbers on every run. */
function chance(seed: number) {
  let now = seed;
  return () => {
    now = (now * 48_271) % 2_147_483_647;
    return (now / 2_147_483_647) * 2 - 1;
  };
}

/** The four-sided plate with a hole in each corner, cut into slabs. */
const plate = (): Solid[] =>
  [-30, 30].flatMap((x) => [-20, 20].flatMap((y) => ring(12, 4, 9, 3).map((solid) => move(solid, [x, y, 0]))));
function move(solid: Solid, by: Vector): Solid {
  const to = (p: Vector): Vector => [p[0] + by[0], p[1] + by[1], p[2] + by[2]];
  return solid.solid === "box"
    ? { ...solid, at_mm: to(solid.at_mm) }
    : { ...solid, points_mm: solid.points_mm.map(to) };
}

describe("the nearest pair of solids", () => {
  it.each([
    ["two bearings", () => ring(48, 11, 15, 7), () => ring(48, 11, 15, 7), 20],
    ["a bearing and a plate", () => ring(48, 11, 15, 7), plate, 30],
    ["two plates", plate, plate, 40],
    ["boxes of very different sizes", () => [...box(200, 4, 4), ...box(2, 2, 2, [50, 5, 0])], plate, 40],
  ])("is the same as with every pair: %s", (_, first, second, spread) => {
    const [a, b] = [first().map((s) => body(s, "a")), second().map((s) => body(s, "b"))];
    const random = chance(11);
    const pose = (reach: number): Pose => {
      const turn = [random(), random(), random(), random()];
      const size = Math.hypot(...turn);
      return {
        at: [random() * reach, random() * reach, random() * reach],
        turn: turn.map((n) => n / size) as Pose["turn"],
      };
    };
    let [near, apart] = [0, 0];
    const last: Remembered = { sides: new Map() };
    for (let n = 0; n < 300; n++) {
      const [p, q] = [pose(5), pose(spread)];
      // One against one leaves nothing out.
      let all = { distance: Number.POSITIVE_INFINITY, at: p.at };
      for (const one of a) {
        for (const two of b) {
          const found = measure([one], p, [two], q);
          if (found.distance < all.distance) all = found;
        }
      }
      expect(measure(a, p, b, q)).toEqual(all);
      // Also with what the last pose left behind, however far away that was.
      expect(measure(a, p, b, q, last)).toEqual(all);
      if (all.distance < 0) near++;
      else apart++;
    }
    // Both kinds came up often.
    expect(Math.min(near, apart)).toBeGreaterThan(20);
  });
});

// Out of 2,304 pairs. Without the sides that the last pose left, the first takes more than 80 for each pose.
it.each([
  ["swings through another", 41, 0.05, 2.8],
  ["passes 0.5 mm from another, in larger steps", 70.5, 3, 6.5],
])("hardly measures a bearing that %s", (_, away, step, most) => {
  const bearing = ring(48, 11, 15, 7).map((s) => body(s, "bearing"));
  const asked = vi.spyOn(RAPIER.Shape.prototype, "contactShape");
  const last: Remembered = { sides: new Map() };
  const start: Pose = { at: [40, 0, 0], turn: [0, 0, 0, 1] };
  const other: Pose = { at: [0, away, 0], turn: [0, 0, 0, 1] };
  let steps = 0;
  for (let at = 45; at < 135; at += step, steps++) {
    measure(bearing, after(about([0, 0, 0], [0, 0, 1], at), start), bearing, other, last);
  }
  const each = asked.mock.calls.length / steps;
  asked.mockRestore();
  expect(each).toBeLessThan(most);
});
