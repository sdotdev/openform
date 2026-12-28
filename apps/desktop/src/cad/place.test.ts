// Where a piece stands, as the figures on screen say it.
import type { Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { type Vector, withRecords } from "@openform/twin";
import { describe, expect, it } from "vitest";
import { type Corners, label, poseOf, reach, stands, upOf, type Wish, wished } from "./place";

const Y: Vector = [0, 1, 0];
const Z: Vector = [0, 0, 1];
/** Boxes that do not lie around their own zero point, each with the twelve triangles of its sides. */
function boxes(...all: [Vector, Vector][]): Corners {
  const sides = [
    0, 1, 3, 0, 3, 2, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 3, 7, 1, 7, 5,
  ];
  return {
    positions: new Float32Array(
      all.flatMap(([min, max]) =>
        [0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [n & 1, n & 2, n & 4].map((far, a) => (far ? max : min)[a] ?? 0)),
      ),
    ),
    triangles: new Uint32Array(all.flatMap((_, at) => sides.map((n) => 8 * at + n))),
  };
}
const plate = boxes([
  [10, 0, 0],
  [70, 40, 5],
]);
const cube = boxes([
  [0, 0, 0],
  [20, 20, 20],
]);
/** The plate with a tall socket at one end, as a board has. */
const board = boxes(
  [
    [10, 0, 0],
    [70, 40, 5],
  ],
  [
    [10, 0, 5],
    [20, 40, 16],
  ],
);

function project(up: Vector, change: Partial<Project> = {}): Project {
  const piece = (id: string, at_mm: Vector) => ({
    id,
    part_id: id,
    name: id,
    place: { state: "known" as const, at_mm, turn: [0, 0, 0, 1] as [number, number, number, number] },
    held: false,
  });
  return {
    ...example,
    manifest: { ...example.manifest, up },
    instances: [piece("plate", [0, 0, 0]), piece("cube", [200, 100, 50])],
    joints: [],
    ...change,
  };
}
const shape = (id: string) => ({ plate, cube, board })[id];

function after(before: Project, id: string, wish: Wish): { project: Project; figures: Vector; size: Vector } {
  const now = withRecords(before, wished(before, id, wish, shape) ?? []);
  const pose = poseOf(now, id);
  if (!pose) throw new Error("It has no place.");
  const { min, max } = reach(shape(id)?.positions ?? new Float32Array(), pose);
  const tidy = (v: number[]) => v.map((n) => Number(n.toFixed(2)) + 0) as Vector;
  return {
    project: now,
    figures: tidy(stands({ min, max }, upOf(now.manifest.up))),
    size: tidy(max.map((n, a) => n - (min[a] ?? 0))),
  };
}

describe("where a piece stands", () => {
  it("is its middle and its underside, whatever its own zero point is", () => {
    expect(after(project(Z), "plate", { to: [0, 0, 0] })).toMatchObject({ figures: [0, 0, 0] });
    const { project: now } = after(project(Z), "plate", { to: [0, 0, 12] });
    expect(poseOf(now, "plate")?.at).toEqual([-40, -20, 12]);
    expect([0, 1, 2].map((n) => label(n as 0 | 1 | 2, upOf(Y)))).toEqual([
      "Its middle, left to right (x)",
      "Height of its underside (y)",
      "Its middle, back to front (z)",
    ]);
    expect(label(1, upOf(Z))).toBe("Its middle, front to back (y)");
    expect(label(2, upOf(Z))).toBe("Height of its underside (z)");
  });

  it("stays the same spot on the same height when it is turned", () => {
    for (const up of [Y, Z]) {
      const from = after(project(up), "plate", { to: [30, 30, 30] });
      expect(from.figures).toEqual([30, 30, 30]);
      for (const turn of ["Turn", "Tip forward", "Tip sideways"] as const) {
        expect(after(from.project, "plate", { turn, degrees: 90 }).figures).toEqual([30, 30, 30]);
      }
    }
  });

  it("turns about up, and tips towards you or to the right", () => {
    const seen = (up: Vector, turn: "Turn" | "Tip forward" | "Tip sideways", point: Vector) => {
      const one = project(up);
      const { project: now } = after(one, "cube", { turn, degrees: 90 });
      const to = poseOf(now, "cube");
      if (!to) throw new Error("It has no place.");
      const { min } = reach(new Float32Array(point), { at: [0, 0, 0], turn: to.turn });
      return min.map((n) => Math.round(n) + 0);
    };
    // Its top goes to the front, which is z when y is up, and -y when z is up.
    expect(seen(Y, "Tip forward", [0, 1, 0])).toEqual([0, 0, 1]);
    expect(seen(Z, "Tip forward", [0, 0, 1])).toEqual([0, -1, 0]);
    expect(seen(Y, "Tip sideways", [0, 1, 0])).toEqual([1, 0, 0]);
    expect(seen(Z, "Tip sideways", [0, 0, 1])).toEqual([1, 0, 0]);
    expect(seen(Y, "Turn", [0, 1, 0])).toEqual([0, 1, 0]);
    // Anticlockwise from above: what points right points away from you.
    expect(seen(Y, "Turn", [1, 0, 0])).toEqual([0, 0, -1]);
    expect(seen(Z, "Turn", [1, 0, 0])).toEqual([0, 1, 0]);
  });

  it("is on top of another piece, middle above middle", () => {
    const up = after(project(Z), "cube", { onto: "plate" });
    expect(up.figures).toEqual([40, 20, 5]);
    expect(after(project(Y), "cube", { onto: "plate" }).figures).toEqual([40, 40, 2.5]);
    // Also when the lower one stands on its edge.
    const edge = after(project(Z), "plate", { turn: "Tip forward", degrees: 90 }).project;
    expect(after(edge, "cube", { onto: "plate" }).figures[2]).toBe(40);
  });

  it("stands on what is under it, and not on a taller thing beside that", () => {
    const one = project(Z);
    const [piece] = one.instances;
    if (piece) one.instances[0] = { ...piece, id: "board" };
    expect(after(one, "cube", { onto: "board" }).figures).toEqual([40, 20, 5]);
    // A longer one lies over the socket too.
    const [, small] = one.instances;
    if (small) one.instances[1] = { ...small, id: "plate" };
    expect(after(one, "plate", { onto: "board" }).figures).toEqual([40, 20, 16]);
  });

  it("is written for a product that hangs upside down too", () => {
    const down = project([0, 0, -1]);
    expect(after(down, "plate", { to: [0, 0, 7] }).figures).toEqual([0, 0, 7]);
    const { project: now } = after(down, "cube", { onto: "plate" });
    // Up is -z, so the top of the plate is at z 0, and the cube reaches from there to -20.
    expect(poseOf(now, "cube")?.at[2]).toBe(-20);
  });
});
