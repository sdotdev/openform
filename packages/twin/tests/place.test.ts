// A piece that is put somewhere else by hand takes along what hangs on it.
import type { Instance, Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { withRecords } from "../src/fixes.ts";
import { putAt } from "../src/place.ts";
import { about } from "../src/space.ts";
import * as b from "./build.ts";

const HALF = Math.SQRT1_2;
const setup = (): Project => {
  const piece = (id: string, at_mm: [number, number, number]): Instance => ({
    id,
    part_id: "part",
    name: id,
    place: { state: "known", at_mm, turn: [0, 0, 0, 1] },
    held: false,
  });
  const project = b.exampleSetup().project;
  return {
    ...project,
    instances: [
      piece("base", [0, 0, 0]),
      piece("servo", [10, 20, 0]),
      piece("arm", [30, 20, 5]),
      piece("far", [500, 0, 0]),
    ],
    joints: [b.turns("base-servo", "base", "servo", [1, 2, 3]), b.turns("servo-arm", "servo", "arm", [12, 20, 0])],
  };
};
const written = (records: ReturnType<typeof putAt>) => {
  const now: Record<string, unknown> = {};
  for (const { record, value } of records) {
    if (record === "instance") now[value.id] = value.place;
    if (record === "joint" && value.moves.motion === "turns") {
      now[value.id] = { about_mm: value.moves.about_mm, axis: value.moves.axis };
    }
  }
  return now;
};

describe("a piece that is put somewhere else", () => {
  it("takes along what hangs on it, and the line that this turns about", () => {
    const now = written(putAt(setup(), "servo", { at: [10, 50, 0], turn: [0, 0, 0, 1] }));
    // The line that the servo itself turns about belongs to the base, which stays.
    expect(Object.keys(now).sort()).toEqual(["arm", "servo", "servo-arm"]);
    expect(now).toMatchObject({
      servo: { at_mm: [10, 50, 0] },
      arm: { at_mm: [30, 50, 5] },
      "servo-arm": { about_mm: [12, 50, 0] },
    });
  });

  it("turns them all as one, with the direction of the line", () => {
    const project = setup();
    const before = project.joints[1]?.moves;
    expect(before?.motion === "turns" && before.axis).toEqual([0, 0, 1]);
    // A quarter about y through its own zero point: x goes to -z, and z to x.
    const now = written(putAt(project, "servo", { at: [10, 20, 0], turn: about([0, 0, 0], [0, 1, 0], 90).turn }));
    expect(now.arm).toMatchObject({ at_mm: [15, 20, -20] });
    const line = now["servo-arm"] as { about_mm: number[]; axis: number[] };
    expect(line.about_mm).toEqual([10, 20, -2]);
    for (const [n, want] of [1, 0, 0].entries()) expect(line.axis[n]).toBeCloseTo(want, 9);
    const { turn } = now.arm as { turn: number[] };
    for (const [n, want] of [0, HALF, 0, HALF].entries()) expect(turn[n]).toBeCloseTo(want, 9);
  });

  it("moves back to exactly where it was", () => {
    const project = setup();
    const there = putAt(project, "servo", { at: [1, 2, 3], turn: about([0, 0, 0], [0, 1, 0], 90).turn });
    const moved = withRecords(project, there);
    const back = written(putAt(moved, "servo", { at: [10, 20, 0], turn: [0, 0, 0, 1] }));
    expect(back.arm).toMatchObject({ at_mm: [30, 20, 5] });
    expect(back["servo-arm"]).toMatchObject({ about_mm: [12, 20, 0] });
  });

  it("gets its first place by itself", () => {
    const project = setup();
    const servo = project.instances[1];
    if (servo) servo.place = { state: "unknown", reason: "Not placed." };
    const now = written(putAt(project, "servo", { at: [0, 0, 9], turn: [0, 0, 0, 1] }));
    expect(now).toEqual({ servo: { state: "known", at_mm: [0, 0, 9], turn: [0, 0, 0, 1] } });
  });
});
