// The example with the shapes that it is shipped with, as tests/fixtures/projects/v3-shapes has them.
import { readFileSync } from "node:fs";
import type { Part } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { beforeAll, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { body, measure, outline } from "../src/contact.ts";
import { findFixes, search } from "../src/fixes.ts";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import { Mechanism } from "../src/motion.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(`../../../tests/fixtures/projects/v3-shapes/${path}`, import.meta.url), "utf8"));
const FOLDERS = {
  arm: "Arm",
  base: "Base",
  lid: "Lid",
  board: "Uno",
  servo: "Servo",
  button: "Button",
  light: "Light",
  resistor: "Resistor",
};
const PLACED = ["button", "light", "resistor"].map((id) =>
  read<Setup["project"]["instances"][number]>(`instances/${id}.json`),
);
const OWN = ["base", "lid", "board", "servo"].map((id) => read<Part>(`parts/${id}.json`));

function setup(): Setup {
  const shapes: NonNullable<Setup["shapes"]> = {};
  const closeness: NonNullable<Setup["closeness"]> = {};
  for (const [part, folder] of Object.entries(FOLDERS)) {
    const { solids, ...close } = read<{
      solids: (typeof shapes)[string];
      past_mm: number;
      mesh_mm: number;
    }>(`cad/${folder}/made/part.solids.json`);
    shapes[part] = solids;
    closeness[part] = close;
  }
  const parts = example.parts.map((part) => OWN.find(({ id }) => id === part.id) ?? part);
  const instances = example.instances.map((i) => PLACED.find(({ id }) => id === i.id) ?? i);
  return b.exampleSetup({
    project: { ...example, parts, instances },
    shapes,
    closeness,
  });
}

it("has one clash, and one other problem that has nothing to do with shapes", () => {
  const desk = setup();
  const twin = new Twin(desk);
  twin.runTo(desk.simulation.seconds);
  const frame = twin.frame();
  const [clash, ...others] = clashes(desk.project, frame);
  expect(others).toEqual([]);
  expect(frame.limits).toContainEqual(expect.stringContaining("one that stands inside the other is not noticed"));
  expect(clash?.text).toMatch(/^Arm hits Lid after 0\.58\d* s, when Shoulder is at 41(\.0)? degrees\.$/);
  // The far edge of the lid is at x 30, and its underside 34 mm above the shaft. The arm is 6 mm above it.
  const meets = (Math.atan2(34, 30) - Math.asin(6 / Math.hypot(34, 30))) * (180 / Math.PI);
  expect(Math.abs((clash?.joint?.position ?? 0) - meets)).toBeLessThan(0.1);
  expect(frame.touches).toHaveLength(1);
  expect(frame.problems.map(({ kind }) => kind)).toEqual(["too_much_current"]);
  // Every piece has a shape, so whether it touches anything is known.
  expect(frame.contact_unsure).toEqual([]);
});

// A run leaves out pieces that never move against each other, and those that meet at a joint.
it("has no piece that stands in another from the start", () => {
  const { project, simulation, shapes } = setup();
  const mechanism = new Mechanism(project, simulation.start, new Set());
  const pieces = project.instances.flatMap(({ id, part_id }) => {
    const [pose, made] = [mechanism.pose(id), outline((shapes?.[part_id] ?? []).map((solid) => body(solid, part_id)))];
    return pose && made.bodies.length ? [{ id, pose, outline: made }] : [];
  });
  expect(pieces.map(({ id }) => id).sort()).toEqual([
    "arm",
    "base",
    "board",
    "button",
    "lid",
    "light",
    "resistor",
    "shoulder",
  ]);
  const deep = pieces.flatMap((a, n) =>
    pieces.slice(n + 1).flatMap((c) => {
      const { distance } = measure(a.outline, a.pose, c.outline, c.pose, undefined, true);
      return distance < -0.01 ? [`${a.id} ${c.id} ${distance.toFixed(2)}`] : [];
    }),
  );
  expect(deep).toEqual([]);
});

it("offers to lift the lid by as much as the arm needs", () => {
  const { fixes } = findFixes(search(setup(), ["arm", "lid"]), "2026-12-28");
  expect(fixes.filter((f) => f.works).map((f) => f.text)).toEqual(["Move Lid 47.5 mm in the +y direction."]);
});
