import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { Mechanism, redrawn, refit } from "../src/index.ts";

const piece = (id: string, x: number) => ({
  id,
  part_id: id,
  name: id,
  held: id === "base",
  place: { state: "known", at_mm: [x, 0, 0], turn: [0, 0, 0, 1] },
});
const stop = (number: number) => ({ state: "known", number, unit: "degree", evidence: "decided" });
const gear = (id: string, child: string, x: number, more: object = {}) => ({
  id,
  name: id,
  parent: "base",
  child,
  moves: { motion: "turns", about_mm: [x, 0, 0], axis: [0, 0, 1], lowest: stop(-90), highest: stop(90) },
  ...more,
});
const project = {
  instances: [piece("base", 0), piece("a", 10), piece("b", 40)],
  joints: [gear("j1", "a", 10), gear("j2", "b", 40, { follows: { joint: "j1", ratio: -0.5 } })],
} as unknown as Project;

test("a geared joint moves with the one that it follows, either way, within both stops", () => {
  const mechanism = new Mechanism(project, [], new Set());
  mechanism.move("j1" as never, 60);
  expect(mechanism.position("j2" as never)).toBe(-30);
  mechanism.move("j2" as never, 20);
  expect(mechanism.position("j1" as never)).toBe(-40);
});

test("redrawing a joint turns what is geared to it and counts stops from there", () => {
  const records = redrawn(project, "j1" as never, 60);
  const joints = records.flatMap((r) => (r.record === "joint" ? [r.value] : []));
  expect(records.filter((r) => r.record === "instance").map((r) => r.value)).toHaveLength(2);
  expect(
    joints.map((j) => j.moves.motion === "turns" && j.moves.lowest.state === "known" && j.moves.lowest.number),
  ).toEqual([-150, -60]);
});

test("a joint on a named point goes where the name goes", () => {
  const hung = { ...project, joints: [gear("j1", "a", 10, { parent: "b" })] } as unknown as Project;
  const box = { min: [-100, -100, -100] as [number, number, number], max: [100, 100, 100] as [number, number, number] };
  // In b's own directions the joint is at x -30.
  const moved = refit(hung, "b" as never, box, box, undefined, { was: { p: [-30, 0, 5] }, is: { p: [-20, 0, 5] } });
  expect(moved.instances[0]?.place).toMatchObject({ at_mm: [20, 0, 0] });
});

test("a start outside the stops is brought to the stop", () => {
  const mechanism = new Mechanism(project, [{ joint_id: "j2" as never, position: 180 }], new Set());
  expect(mechanism.position("j2" as never)).toBe(45);
});
