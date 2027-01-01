import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { inTurn } from "./apply";
import { type DesignJoint, read } from "./blocks";
import { withThere } from "./there";

const project = {
  parts: [{ id: "chassis", name: "Pot and stem", pins: [] }],
  instances: [{ id: "chassis", part_id: "chassis", place: { state: "known" } }],
} as unknown as Project;

test("a petal at 45 degrees hangs on a part that is there and follows another", () => {
  const petal = (id: string) => ({ id, shape: "function main() {}", at: [[0, 0, 0]] });
  const hinge = { on: { part: "Pot and stem" }, how: "turns", at: [0, 0, 80] };
  const design = {
    summary: "Two more petals.",
    parts: [petal("a"), petal("b")].map((p) => ({ ...p, name: p.id })),
    joints: [
      { piece: { part: "a" }, ...hinge, axis: [1, 1, 0] },
      { piece: { part: "b" }, ...hinge, along: "x", follows: { part: "a", ratio: 1 } },
    ],
  };
  const block = read(JSON.stringify({ kind: "design", ...withThere(design, project) }));
  expect(block).toMatchObject({
    joints: [{ axis: [1, 1, 0], on: { part: "chassis" } }, { follows: { part: "a", piece: 1, ratio: 1 } }],
  });
});

test("a chain of followers is held from its start, however it is written", () => {
  const joint = (part: string, follows?: string) =>
    ({ piece: { part, piece: 1 }, ...(follows && { follows: { part: follows, piece: 1, ratio: 1 } }) }) as DesignJoint;
  expect(inTurn([joint("c", "b"), joint("b", "a"), joint("a")]).map((j) => j.piece.part)).toEqual(["a", "b", "c"]);
});
