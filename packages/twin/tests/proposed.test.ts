// A change that somebody else thought of: worded by openform, and judged in a whole run.
import type { InstanceId, ProjectRecord } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { search, withRecords } from "../src/fixes.ts";
import { type Change, loadContact, proposed, type Setup, Twin, type Wish } from "../src/index.ts";
import { tryChange } from "../src/proposed.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const PIECES: [InstanceId, InstanceId] = ["arm", "lid"];
const AI = { supplied_by: "agent", obtained: "estimate", source: "An AI", date: "2026-12-28" } as const;
const shapes = { arm: b.box(120, 12, 16, [60, 0, 0]), base: b.box(40, 20, 40), lid: b.box(100, 4, 70, [0, 20, 0]) };
const closeness = Object.fromEntries(Object.keys(shapes).map((id) => [id, { past_mm: 0, mesh_mm: 0 }]));
const setup = (): Setup => b.exampleSetup({ shapes, closeness });
const wish = (more: Partial<Wish>): Wish => ({ moves: [], stops: [], ...more });
const change = (from: Setup, more: Partial<Wish>) => {
  const made = proposed(from.project, wish(more), AI);
  if ("wrong" in made) throw new Error(made.wrong);
  return made;
};
const wrong = (more: Partial<Wish>) => {
  const made = proposed(setup().project, wish(more), AI);
  return "wrong" in made ? made.wrong : undefined;
};
const tried = (more: Partial<Wish>) => tryChange(search(setup(), PIECES), change(setup(), more));

describe("a change from an AI", () => {
  it("that moves the lid out of the way is a fix, and a run with its records is clean", () => {
    const from = setup();
    const fix = tried({ moves: [{ id: "lid", to: [0, 60, 50] }] });
    expect(fix).toMatchObject({
      kind: "move_piece",
      text: "Move Lid to x 0, y 60, z 50 mm.",
      changes: [{ what: "Place of Lid", before: "x 0, y 60, z 0 mm", after: "x 0, y 60, z 50 mm" }],
      works: true,
      tried: { clashes: [], new_problems: [] },
    });
    expect(fix.look_at.join()).toContain("does not check whether it still fits there");
    expect(fix.look_at.join()).not.toContain("closer than");
    const twin = new Twin({ ...from, project: withRecords(from.project, fix.records) });
    twin.runTo(from.simulation.seconds);
    expect(clashes(from.project, twin.frame())).toEqual([]);
  });

  it("that is not enough is not called a fix, whatever the AI says of it", () => {
    const fix = tried({ moves: [{ id: "lid", to: [0, 62, 0] }] });
    expect(fix.works).toBe(false);
    expect(fix.why_not).toMatch(/^Arm hits Lid after/);
  });

  it("that leaves less than 1 mm says so", () => {
    // Half of 70 mm and half of 16 are 43.
    const fix = tried({ moves: [{ id: "lid", to: [0, 60, 43.5] }] });
    expect(fix.works).toBe(true);
    expect(fix.look_at.join()).toContain("closer than 1 mm");
  });

  it("that puts the lid into the base is refused, though a run does not look at the two", () => {
    const fix = tried({ moves: [{ id: "lid", to: [0, -20, 0] }] });
    expect(fix).toMatchObject({ works: false, why_not: expect.stringContaining("inside another one") });
  });

  it("for two that do not touch says so", () => {
    const fix = tryChange(
      search(setup(), ["base", "lid"]),
      change(setup(), { moves: [{ id: "lid", to: [0, 60, 50] }] }),
    );
    expect(fix).toMatchObject({ works: false, why_not: expect.stringContaining("do not touch in this run") });
  });

  it("that is another size is judged with that shape, and says what nobody looked at", () => {
    const from = setup();
    const part = from.project.parts.find((p) => p.id === "lid");
    if (!part) throw new Error("The example has no lid.");
    const size = { kind: "resize_part" as const, text: "Smaller.", changes: [], records: [], look_at: [] };
    const shape = (y: number, deep = 4) => ({
      part,
      solids: b.box(100, deep, 20, [0, 20, y]),
      closeness: { past_mm: 0, mesh_mm: 0 },
      size: "Height",
      before: "70 mm",
      after: "20 mm",
    });
    const away = tryChange(search(from, PIECES), size, shape(60));
    expect(away).toMatchObject({ works: true, kind: "resize_part" });
    expect(away.look_at.join()).toContain("Lid gets another shape");
    expect(tryChange(search(from, PIECES), size, shape(0)).works).toBe(false);
    // With half a millimetre of room to the arm it is no fix either when it reaches into the base.
    const near = tryChange(search(from, PIECES), size, shape(18.5));
    expect(near.works).toBe(true);
    expect(near.look_at.join()).toContain("closer than 1 mm");
    expect(tryChange(search(from, PIECES), size, shape(18.5, 150))).toMatchObject({
      works: false,
      why_not: expect.stringContaining("inside another one"),
    });
  });

  it("that stops the joint is judged by the run too, and keeps who said the figure", () => {
    const fix = tried({ stops: [{ id: "shoulder-turn", highest: 30 }] });
    expect(fix.text).toBe("Stop Shoulder at 30 degrees.");
    expect(fix).toMatchObject({ kind: "stop_joint", works: false, tried: { clashes: [] } });
    expect(fix.why_not).toContain("Shoulder is at its stop");
    expect(fix.records).toMatchObject([{ value: { moves: { highest: { number: 30, evidence: AI } } } }]);
  });

  it("writes each record once, also when two things change it", () => {
    const { project } = setup();
    const servo = project.instances.find((i) => i.id === "shoulder");
    if (servo?.place.state !== "known") throw new Error("The example's servo has no place.");
    const [sx, sy, sz] = servo.place.at_mm;
    const raised: [number, number, number] = [sx, sy, sz + 5];
    const both: Change = change(setup(), {
      moves: [{ id: "shoulder", to: raised }],
      stops: [{ id: "shoulder-turn", lowest: 1, highest: 30 }],
    });
    const ids = both.records.map((r: ProjectRecord) => `${r.record} ${(r.value as { id: string }).id}`);
    expect(new Set(ids).size).toBe(ids.length);
    const joint = both.records.find((r) => r.record === "joint" && r.value.id === "shoulder-turn");
    const old = project.joints.find((j) => j.id === "shoulder-turn");
    if (old?.moves.motion !== "turns") throw new Error("The example's shoulder does not turn.");
    const [x, y, z] = old.moves.about_mm;
    expect(joint).toMatchObject({
      value: { moves: { about_mm: [x, y, z + 5], lowest: { number: 1 }, highest: { number: 30 } } },
    });
  });
});

it.each<[string, Partial<Wish>, string]>([
  ["nothing at all", {}, "It changes nothing."],
  ["a piece that is not there", { moves: [{ id: "roof", to: [0, 0, 0] }] }, 'There is no piece "roof".'],
  ["a piece that moves", { moves: [{ id: "arm", to: [0, 0, 0] }] }, "Move what holds it."],
  ["a piece that the desk holds", { moves: [{ id: "base", to: [0, 0, 5] }] }, "Move another piece."],
  ["a piece where it is", { moves: [{ id: "lid", to: [0, 60, 0] }] }, "Lid is there already."],
  ["a move out of sight", { moves: [{ id: "lid", to: [0, 60, 9000] }] }, "The most is 500 mm."],
  ["a joint that is not there", { stops: [{ id: "elbow", highest: 3 }] }, 'There is no joint "elbow".'],
  ["a joint that is fixed", { stops: [{ id: "lid-on-base", highest: 3 }] }, "is fixed, so it has no ends"],
  ["an end further out", { stops: [{ id: "shoulder-turn", highest: 170 }] }, "has to be inside that"],
  ["ends the wrong way round", { stops: [{ id: "shoulder-turn", lowest: 90, highest: 40 }] }, "wrong way round"],
])("%s is refused in words", (_, more, why) => {
  expect(wrong(more)).toContain(why);
});
