// Looking at only a few pairs of solids must give the same answer as looking at all of them.
import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { body, measure, outline, type Remembered } from "../src/contact.ts";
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
    const [A, B] = [outline(a), outline(b)];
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
    const quick: Remembered = { sides: new Map() };
    const alone = (one: (typeof a)[number]) => outline([one]);
    const [as, bs] = [a.map(alone), b.map(alone)];
    for (let n = 0; n < 300; n++) {
      const [p, q] = [pose(5), pose(spread)];
      // One against one leaves nothing out.
      let all = { distance: Number.POSITIVE_INFINITY, at: p.at };
      for (const one of as) {
        for (const two of bs) {
          const found = measure(one, p, two, q, undefined, true);
          if (found.distance < all.distance) all = found;
        }
      }
      expect(measure(A, p, B, q, undefined, true)).toEqual(all);
      // Also with what the last pose left behind, however far away that was.
      expect(measure(A, p, B, q, last, true)).toEqual(all);
      // Without asking for the exact distance, it is nearly right, and never says that there is more room than there is.
      for (const found of [measure(A, p, B, q), measure(A, p, B, q, quick)]) {
        expect(found.distance).toBeGreaterThanOrEqual(all.distance);
        expect(found.distance).toBeLessThanOrEqual(
          all.distance > 0 ? all.distance / 0.9 + 1e-4 : all.distance + 1.1e-4,
        );
        expect(found.free).toBeLessThanOrEqual(Math.abs(all.distance) + 1e-4);
      }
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
  const bearing = outline(ring(48, 11, 15, 7).map((s) => body(s, "bearing")));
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

it("measures next to nothing while a bearing passes flat over others", () => {
  // Flat sides have hundreds of pairs that are exactly as near.
  const bearing = outline(ring(48, 11, 15, 7).map((s) => body(s, "bearing")));
  const asked = vi.spyOn(RAPIER.Shape.prototype, "contactShape");
  const start: Pose = { at: [40, 0, 0], turn: [0, 0, 0, 1] };
  const each = [7.5, 7.1, 6.9].map((z) => {
    const last: Remembered = { sides: new Map() };
    asked.mockClear();
    let steps = 0;
    for (let at = 45; at < 135; at += 0.1, steps++) {
      const pose = after(about([0, 0, 0], [0, 0, 1], at), start);
      const { distance } = measure(bearing, pose, bearing, { at: [0, 40, z], turn: [0, 0, 0, 1] }, last);
      // At 90 degrees one is right above the other.
      if (Math.abs(at - 90) < 1) expect(distance).toBeCloseTo(z - 7, 3);
    }
    return asked.mock.calls.length / steps;
  });
  asked.mockRestore();
  for (const questions of each) expect(questions).toBeLessThan(2);
});

it("says so when a solid is only a line", () => {
  const line: Solid = {
    solid: "hull",
    points_mm: [
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
      [3, 0, 0],
    ],
  };
  expect(() => body(line, "wire")).toThrow('The shape of "wire" has a solid with all its corners in one line');
  // The next shape is not harmed by it.
  expect(() => ring(6, 1, 2, 1).map((s) => body(s, "ring"))).not.toThrow();
});

it("is off by a ten thousandth of a mm at most where parts overlap, and by nothing when asked", () => {
  const one = outline(box(10, 10, 10).map((s) => body(s, "one")));
  const zero: Pose = { at: [0, 0, 0], turn: [0, 0, 0, 1] };
  for (const more of [5e-5, 5e-3]) {
    // Two blocks above it, 1 mm deep, and the second a little deeper.
    const two = outline([...box(4, 10, 4, [-3, 9, 0]), ...box(4, 10, 4, [3, 9 - more, 0])].map((s) => body(s, "two")));
    const deep = (exact: boolean) => measure(one, zero, two, zero, { nearest: 0, sides: new Map() }, exact).distance;
    expect(Math.abs(deep(true) + 1 + more)).toBeLessThan(1e-5);
    expect(Math.abs(deep(false) + 1 + more)).toBeLessThan(1.1e-4);
  }
});
