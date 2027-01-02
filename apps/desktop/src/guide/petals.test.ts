import type { Project } from "@openform/contracts";
import { expect, test } from "vitest";
import { inTurn, planned } from "./apply";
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

test("a new petal follows the drive that is there, which the design does not list", () => {
  const flower = {
    manifest: { up: [0, 0, 1] },
    requirements: [],
    wires: [],
    artifacts: [],
    parts: [
      { id: "chassis", name: "Pot and stem", pins: [], count: 1, settings: {} },
      { id: "post", name: "Post", pins: [], count: 1, settings: {} },
    ],
    instances: ["chassis", "post"].map((id) => ({
      id,
      part_id: id,
      name: id,
      place: { state: "known", at_mm: [0, 0, 0], turn: [0, 0, 0, 1] },
    })),
    joints: [
      {
        id: "rise",
        name: "Post",
        parent: "chassis",
        child: "post",
        moves: { motion: "slides", axis: [0, 0, 1], lowest: { state: "unknown" }, highest: { state: "unknown" } },
      },
    ],
  } as unknown as Project;
  const design = {
    summary: "One more petal.",
    parts: [{ id: "petal-5", name: "Petal 5", shape: "function main() {}", at: [[0, 0, 0]] }],
    joints: [
      {
        piece: { part: "petal-5" },
        on: { part: "Pot and stem" },
        how: "turns",
        along: "y",
        at: [30, 0, 80],
        follows: { part: "Post", ratio: 3.6 },
      },
    ],
  };
  const block = read(JSON.stringify({ kind: "design", ...withThere(design, flower) }));
  if (!("kind" in block) || block.kind !== "design") throw new Error(JSON.stringify(block));
  let n = 0;
  const { records } = planned(block, "AI", flower, () => `new-${n++}`);
  expect(records.find((r) => r.record === "joint")).toMatchObject({
    value: { follows: { joint: "rise", ratio: 3.6 } },
  });
});

test("a block with a bracket too many is still read", () => {
  const block = '{"kind":"build","artifact":"Lid","note":"n"}';
  expect(read(`${block}}]`)).toEqual(read(block));
  expect(read(`${block} more`)).toHaveProperty("wrong");
});
