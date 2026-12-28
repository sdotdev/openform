import type { Part, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { BOARDS, type Frame, MODELS, type Touch } from "@openform/twin";
import { expect, it } from "vitest";
import { check, goalOf, type Ran } from "./check";
import { factsOf } from "./facts";
import { ABILITY, JOINT, PAGES, PART, PROBLEM, ROLE } from "./texts";

const frame = (more: Partial<Frame> = {}): Frame => ({
  simulated: true,
  seconds: 3,
  moving: false,
  places: {},
  joints: { "shoulder-turn": { position: 36.12 } },
  readings: {},
  serial: { text: "", dropped: 0 },
  problems: [],
  touches: [],
  contact_unsure: [],
  limits: [],
  estimates: [],
  ...more,
});
const touch = (a: string, b: string, more: Partial<Touch> = {}): Touch => ({
  pieces: [a, b],
  now: true,
  times: 1,
  deepest_mm: 3,
  first: { seconds: 0.54, joint: { joint_id: "shoulder-turn", position: 36.1 }, at_mm: [0, 70, 0] },
  ...more,
});
const facts = (id: string, more?: Partial<Frame>, project = example, shaped = true) => {
  const found = factsOf(project, id, shaped, more && frame(more));
  if (!found) throw new Error("No such piece.");
  return found;
};
const withPart = (id: string, change: (part: Part) => Part): Project => ({
  ...example,
  parts: example.parts.map((p) => (p.id === id ? change(p) : p)),
});

it("has a text for every part that the twin can run, and no figure in any", () => {
  expect(Object.keys(PART).sort()).toEqual([...MODELS.keys(), ...BOARDS.keys()].sort());
  const all = [ROLE, ABILITY, PART, JOINT, PROBLEM].flatMap((texts) => Object.values(texts));
  for (const { text, checked } of all) {
    // The names I2C and the like are not figures.
    expect(text.replaceAll("I2C", "")).not.toMatch(/\d/);
    expect(checked === "openform" || checked in PAGES).toBe(true);
  }
  const used = new Set(all.map((t) => t.checked));
  expect(Object.keys(PAGES).filter((page) => !used.has(page as keyof typeof PAGES))).toEqual([]);
});

it("says how a piece is held and what moves it", () => {
  expect(facts("arm").here).toEqual(["It turns on Shoulder servo, at the joint Shoulder. Shoulder servo moves it."]);
  expect(facts("shoulder").here).toEqual([
    "It is fixed to Base.",
    "Moving on it: Arm.",
    "It moves Arm, at the joint Shoulder.",
  ]);
  expect(facts("base").here[0]).toContain("held still from outside");
  const loose = { ...example, joints: example.joints.map(({ driven_by: _, ...joint }) => joint) };
  expect(facts("arm", undefined, loose).here[0]).toContain("No motor moves it.");
});

it("names each wired pin, where its wire goes, and no pin without one", () => {
  const { wires } = facts("shoulder");
  expect(wires.map(({ pin, to }) => [pin, to])).toEqual([
    ["GND", [{ colour: "brown", other: "Uno GND" }]],
    ["5V", [{ colour: "red", other: "Uno 5V" }]],
    ["Signal", [{ colour: "orange", other: "Uno ~9" }]],
  ]);
  expect(wires[0]?.role).toBe(ROLE.ground);
  // The wire is the same one, seen from its other end.
  expect(facts("board").wires.find((w) => w.pin === "~9")?.to).toEqual([
    { colour: "orange", other: "Shoulder servo Signal" },
  ]);
  expect(facts("board").wires.map((w) => w.pin)).not.toContain("A4");
  expect(facts("button").wires).toHaveLength(2);
});

it("says what a run shows of this piece alone, and nothing before a run", () => {
  expect(facts("arm").run).toBeUndefined();
  const problem = (instance_id: string, text: string, now = true) => ({
    kind: "stalled" as const,
    text,
    pins: [{ instance_id, pin_id: "power" }],
    first_seconds: 1,
    last_seconds: 1,
    times: 1,
    now,
  });
  const more = {
    touches: [touch("arm", "lid"), touch("arm", "base", { now: false }), touch("base", "lid")],
    problems: [
      problem("shoulder", "It stalls."),
      problem("shoulder", "It stalled.", false),
      problem("board", "Other."),
    ],
    readings: { shoulder: { kind: "servo" as const, position: 36.12, signal: "present" as const } },
  };
  expect(facts("arm", more).run).toEqual(["Shoulder is at 36.1°.", "It touches Lid.", "It touched Base before."]);
  expect(facts("shoulder", more).run).toEqual(["At 36.1°.", "Shoulder is at 36.1°.", "It stalls."]);
  expect(facts("light", more).run).toEqual([]);
});

it("says what is not known, with the reason on record, and what is only estimated", () => {
  const arm = facts("arm").unknown;
  expect(arm).toContain("The friction of Shoulder: not measured yet.");
  expect(arm.find((text) => text.startsWith("Only estimated"))).toContain("the highest position of Shoulder");
  expect(arm).not.toContain("Its 3D shape.");
  // Its motor feels the same friction.
  expect(facts("shoulder").unknown).toContain("The friction of Shoulder: not measured yet.");
  expect(facts("board").unknown.join()).not.toContain("A4");
  const light = facts("light", {}, example, false).unknown;
  expect(light).toContain("Where it goes: not placed yet.");
  expect(light).toContain("Its 3D shape.");
  expect(light).toContain("Its weight: not weighed yet.");
  expect(light).toContain("Where Short leg and Long leg are on it. Look for the printed name.");
  expect(facts("arm", { contact_unsure: ["arm"] }).unknown.join()).toContain("too rough to tell");
  expect(facts("arm", {}).unknown.join()).not.toContain("too rough to tell");
});

it("says so when it has no explanation, and does not for the user's own parts", () => {
  const strange = withPart("light", ({ twin_model: _, ...part }) => part);
  expect(facts("light", undefined, strange).unknown[0]).toContain("no explanation");
  expect(facts("light", undefined, strange).general).toEqual([]);
  const other = withPart("light", (part) => ({ ...part, twin_model: "a-newer-model" }));
  expect(facts("light", undefined, other).unknown[0]).toContain("no explanation");
  expect(facts("lid").unknown.join()).not.toContain("no explanation");
  expect(facts("light").general).toEqual([PART.light]);
  expect(facts("light").unknown.join()).not.toContain("no explanation");
});

const [press] = example.simulations;
if (!press) throw new Error("The example has no run.");
const ran = (more: Partial<Frame>, project = example): Ran => ({
  project,
  simulation: press,
  frame: frame(more),
});
const first = ran({ touches: [touch("arm", "lid")] });
const goal = goalOf(first, { pieces: ["arm", "lid"], joint: { joint_id: "shoulder-turn", position: 36 } });

it("calls a step done only after a whole run in which nothing new is wrong", () => {
  expect(check(goal, undefined)).toEqual({ is: "run_it" });
  expect(check(goal, { ...ran({}), simulation: { ...press, id: "other" } })).toEqual({ is: "run_it" });
  expect(check(goal, first)).toEqual({
    is: "not_yet",
    why: "Arm hits Lid after 0.54 s, when Shoulder is at 36.1 degrees.",
  });
  expect(check({ ...goal, pieces: ["lid", "arm"] }, first)).toMatchObject({ is: "not_yet" });
  expect(check(goal, ran({}))).toEqual({ is: "done" });
  expect(check(goal, ran({ touches: [touch("arm", "base")] }))).toMatchObject({
    is: "not_yet",
    why: expect.stringContaining("They stay apart, but now Arm hits Base"),
  });
  const problem = {
    kind: "stalled" as const,
    text: "It stalls at 5 A.",
    pins: [],
    first_seconds: 1,
    last_seconds: 1,
    times: 1,
    now: false,
  };
  expect(check(goal, ran({ problems: [problem] }))).toMatchObject({
    is: "not_yet",
    why: expect.stringContaining("It stalls"),
  });
  // What was wrong before is not the user's doing, also with other figures.
  const old = goalOf(ran({ touches: [touch("arm", "lid"), touch("arm", "base")], problems: [problem] }), {
    pieces: ["arm", "lid"],
  });
  expect(
    check(old, ran({ touches: [touch("arm", "base")], problems: [{ ...problem, text: "It stalls at 6 A." }] })),
  ).toEqual({ is: "done" });
});

it("does not take a changed test for a step that was done", () => {
  const [board] = press.boards;
  if (!board) throw new Error("The run has no board.");
  for (const change of [
    { seconds: 0.1 },
    { inputs: [] },
    { start: [{ joint_id: "shoulder-turn", position: 90 }] },
    { contact: "blocks" as const },
  ])
    expect(check(goal, { ...ran({}), simulation: { ...press, ...change } })).toMatchObject({
      is: "cannot_tell",
      why: expect.stringContaining("The run itself was changed"),
    });
  // Another program is a way to do it, and a name says nothing.
  const other = { name: "Other", boards: [{ ...board, firmware: { ...board.firmware, version: 2 } }] };
  expect(check(goal, { ...ran({}), simulation: { ...press, ...other } })).toEqual({ is: "done" });
});

it("says that it cannot tell, rather than done", () => {
  expect(check(goal, ran({ contact_unsure: ["lid"] }))).toMatchObject({
    is: "cannot_tell",
    why: expect.stringContaining("Lid has no shape"),
  });
  expect(check(goal, ran({ contact_unsure: ["board"] }))).toEqual({ is: "done" });
  const without = { ...example, instances: example.instances.filter((i) => i.id !== "lid") };
  expect(check(goal, ran({}, without))).toMatchObject({ is: "cannot_tell" });
  const stuck = {
    ...example,
    joints: example.joints.map((j) => (j.id === "shoulder-turn" ? { ...j, moves: { motion: "fixed" as const } } : j)),
  };
  expect(check(goal, ran({}, stuck))).toMatchObject({
    is: "cannot_tell",
    why: expect.stringContaining("no longer moves"),
  });
});
