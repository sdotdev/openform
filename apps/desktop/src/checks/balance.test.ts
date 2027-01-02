import type { Project } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { balance, solid } from "./balance";

/** A box from the origin to `size`, drawn with z up. */
function box([x, y, z]: [number, number, number]) {
  const positions = new Float32Array(
    [0, 1, 2, 3, 4, 5, 6, 7].flatMap((n) => [n & 1 ? x : 0, n & 2 ? y : 0, n & 4 ? z : 0]),
  );
  const faces = [
    0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5,
  ];
  return { positions, triangles: new Uint32Array(faces), edges: new Float32Array() };
}

const known = (number: number) => ({ state: "known", number });
const project = (friction: number) =>
  ({
    manifest: { up: [0, 0, 1] },
    parts: ["base", "arm"].map((id) => ({
      id,
      mass: {
        from: "supplied",
        mass: {
          ...known(0.1),
          unit: "kg",
          evidence: { supplied_by: "user", obtained: "measured", date: "2026-12-30" },
        },
        centre_of_gravity: { state: "unknown" },
      },
    })),
    instances: ["base", "arm"].map((id) => ({
      id,
      part_id: id,
      name: id,
      held: id === "base",
      place: { state: "known", at_mm: [0, 0, id === "arm" ? 10 : 0], turn: [0, 0, 0, 1] },
    })),
    joints: [
      {
        id: "elbow",
        name: "Elbow",
        parent: "base",
        child: "arm",
        moves: {
          motion: "turns",
          about_mm: [0, 0, 10],
          axis: [0, 1, 0],
          lowest: known(0),
          highest: known(0.001),
          friction: known(friction),
        },
      },
    ],
  }) as unknown as Project;

describe("balance", () => {
  it("measures a box", () => {
    const found = solid(box([10, 20, 30]));
    expect(found?.volume).toBeCloseTo(6000);
    expect(found?.middle.map(Math.round)).toEqual([5, 10, 15]);
  });

  it("says when a long arm tips its foot and falls through its friction", () => {
    const meshes = { base: box([20, 20, 10]), arm: box([200, 20, 5]) };
    const { failures, warnings } = balance(project(10), meshes as never);
    // 0.1 kg, 100 mm out: 98 N·mm.
    expect(failures).toEqual([
      "Elbow takes 98.1 N·mm to hold its own weight, more than its friction of 10 N·mm, so it falls.",
    ]);
    expect(warnings[0]).toContain("35 mm past its foot");
    expect(balance(project(200), meshes as never).failures).toEqual([]);
  });

  it("stands on a foot that is fixed to the held piece", () => {
    const made = project(200);
    made.parts.push({ ...made.parts[0], id: "foot" } as never);
    made.instances.push({
      ...made.instances[0],
      id: "foot",
      part_id: "foot",
      held: false,
      place: { state: "known", at_mm: [0, 0, -5], turn: [0, 0, 0, 1] },
    } as never);
    made.joints.push({
      id: "screw",
      name: "Screw",
      parent: "base",
      child: "foot",
      moves: { motion: "fixed" },
    } as never);
    const meshes = { base: box([20, 20, 10]), arm: box([200, 20, 5]), foot: box([150, 20, 5]) };
    expect(balance(made, meshes as never).warnings).toEqual([]);
  });

  it("fails an arm that hangs on its motor's shaft, and passes one that rests on a foot", () => {
    const made = project(200);
    made.parts.push({
      id: "servo",
      mass: { from: "supplied", mass: known(0.009), centre_of_gravity: { state: "unknown" } },
      actuator: { ratings: [{ stall_strength: known(176.5) }] },
    } as never);
    made.instances.push({ ...made.instances[0], id: "servo", part_id: "servo" } as never);
    Object.assign(made.joints[0]!, { parent: "servo", driven_by: { motor: "servo", ratio: 1, offset: 0 } });
    Object.assign(made.joints[0]!.moves, { axis: [0, 0, 1] });
    const meshes = { base: box([20, 20, 10]), arm: box([200, 20, 5]), servo: box([20, 10, 10]) };
    const hung = balance(made, meshes as never);
    expect(hung.failures).toEqual([expect.stringContaining("shaft alone")]);
    expect(hung.loads.join(" ")).toContain("sideways");
    // A leg down to the floor at the far end.
    const leg = box([4, 4, 10]);
    const legged = {
      ...meshes,
      arm: {
        positions: Float32Array.from([
          ...meshes.arm.positions,
          ...leg.positions.map((v, n) => v + (n % 3 === 0 ? 180 : n % 3 === 2 ? -10 : 0)),
        ]),
        triangles: Uint32Array.from([
          ...meshes.arm.triangles,
          ...leg.triangles.map((i) => i + meshes.arm.positions.length / 3),
        ]),
      },
    };
    expect(balance(made, legged as never).failures).toEqual([]);
  });

  it("counts what it is given to carry", () => {
    const meshes = { base: box([20, 20, 10]), arm: box([200, 20, 5]) };
    const { failures, loads } = balance(project(200), meshes as never, [{ piece: "arm", grams: 200 }]);
    expect(failures).toEqual([expect.stringContaining("294.2 N·mm")]);
    expect(loads[0]).toContain("carries 200 g more");
  });
});
