import assert from "node:assert/strict";
import { test } from "vitest";
import { Vehicle } from "../src/drive.ts";
import { Mechanism } from "../src/motion.ts";
import * as b from "./build.ts";

const wheel = b.part("wheel", undefined, [], {
  settings: { wheel_radius: { kind: "measured", value: b.is(30, "mm") } },
});
const body = b.part("body", undefined, []);

/** A body with a wheel at each side, both axles along y. */
function car(geared = false) {
  const piece = (id: string, part_id: string, y: number) => ({
    id,
    part_id,
    name: id,
    held: false,
    place: { state: "known" as const, at_mm: [0, y, 30] as [number, number, number], turn: [0, 0, 0, 1] as const },
  });
  const axle = (id: string, y: number) => ({
    id,
    name: id,
    parent: "body",
    child: id,
    moves: {
      motion: "turns" as const,
      about_mm: [0, y, 30],
      axis: [0, 1, 0],
      lowest: b.nobodyKnows,
      highest: b.nobodyKnows,
      friction: b.nobodyKnows,
      to_start: b.nobodyKnows,
    },
    driven_by: { motor: "m", ratio: 1, offset: 0, efficiency: b.nobodyKnows },
  });
  const project = {
    parts: [wheel, body],
    instances: [piece("body", "body", 0), piece("left", "wheel", 60), piece("right", "wheel", -60)],
    joints: [
      axle("left", 60),
      geared
        ? { ...axle("right", -60), driven_by: undefined, follows: { joint: "left", ratio: 1 } }
        : axle("right", -60),
    ],
  } as unknown as object;
  const limits = new Set<string>();
  const mechanism = new Mechanism(project as never, [], limits);
  return { mechanism, limits, vehicle: new Vehicle(project as never, mechanism, [0, 0, 1]) };
}

test("both wheels forward drive it straight along x", () => {
  const { mechanism, vehicle, limits } = car();
  mechanism.move("left", 360);
  mechanism.move("right", 360);
  assert.equal(vehicle.step(), true);
  assert.ok(Math.abs(vehicle.pose.at[0] - 2 * Math.PI * 30) < 0.01, String(vehicle.pose.at));
  assert.ok(Math.abs(vehicle.pose.at[1]) < 0.01);
  assert.equal(limits.size, 0);
});

test("wheels against each other turn it on the spot", () => {
  const { mechanism, vehicle } = car();
  // A quarter turn: each wheel rolls a quarter of the circle of 60 mm radius, so 180 degrees of its 30 mm one.
  mechanism.move("left", -180);
  mechanism.move("right", 180);
  vehicle.step();
  assert.ok(Math.abs(vehicle.pose.at[0]) < 0.01 && Math.abs(vehicle.pose.at[1]) < 0.01);
  const heading = 2 * Math.atan2(vehicle.pose.turn[2], vehicle.pose.turn[3]);
  assert.ok(Math.abs(heading - Math.PI / 2) < 0.01, String(heading));
  // Its nose, at 100 mm ahead, now looks at the wall to its side.
  assert.ok(Math.abs(vehicle.toWall([100, 0, 30], [1, 0, 0]) - 650) < 0.1);
});

test("a wheel geared to a driven one drives too", () => {
  const { mechanism, vehicle } = car(true);
  mechanism.move("left", 360);
  vehicle.step();
  assert.ok(Math.abs(vehicle.pose.at[0] - 2 * Math.PI * 30) < 0.01, String(vehicle.pose.at));
});

test("a wall stops it, and its wheels turn on against it", () => {
  const { mechanism, vehicle } = car();
  for (let turn = 360; turn <= 360 * 10; turn += 360) {
    mechanism.move("left", turn);
    mechanism.move("right", turn);
    vehicle.step();
  }
  // Its wheels reach 90 mm from its middle.
  assert.ok(Math.abs(vehicle.pose.at[0] - (750 - 90)) < 1, String(vehicle.pose.at));
});
