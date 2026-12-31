// What holds a piece: from the form to the record, back again, and into a run.
import { readFileSync } from "node:fs";
import type { Instance, Joint, Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { known, recordOf } from "@openform/library";
import { loadContact, posesAt, Twin } from "@openform/twin";
import { beforeAll, describe, expect, it } from "vitest";
import { changeOf, type Draft, draftOf, holders, limited, OUTSIDE, SHAFT, showable, withChoice } from "./holding";

beforeAll(loadContact);

type Four = [number, number, number, number];
const UP: Four = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const take = (id: string) => {
  const entry = known(id);
  if (!entry) throw new Error(`There is no ${id}.`);
  return recordOf(entry, id, id);
};
const flap = { ...take("resistor"), id: "flap", name: "flap", pins: [], settings: {} };
delete flap.twin_model;
const piece = (id: string, part_id: string, at_mm: [number, number, number], turn: Four = UP): Instance => ({
  id,
  part_id,
  name: id,
  place: { state: "known", at_mm, turn },
  held: false,
});
/** A servo that stands upright at x 100, and a flap beside it. y is up. */
const project: Project = {
  ...example,
  parts: [take("arduino-uno-r3"), take("push-button"), take("servo-sg90"), flap],
  instances: [
    piece("uno", "arduino-uno-r3", [0, 0, 0]),
    piece("go", "push-button", [50, 0, 0]),
    piece("servo", "servo-sg90", [100, 0, 0]),
    piece("flap", "flap", [120, 30, 0]),
  ],
  joints: [],
  wires: [],
  friction: [],
  simulations: [],
  artifacts: [],
};
const find = (id: string) => project.instances.find((i) => i.id === id) as Instance;
const start = (id: string) => draftOf(project, find(id), undefined);
function saved(id: string, draft: Draft, on = project): Joint {
  const made = changeOf(on, on.instances.find((i) => i.id === id) as Instance, draft);
  if ("wrong" in made) throw new Error(made.wrong);
  const joint = made.write.flatMap((r) => (r.record === "joint" ? [r.value] : []))[0];
  if (!joint) throw new Error("No joint was made.");
  return joint;
}
const wrong = (draft: Draft) => {
  const made = changeOf(project, find("flap"), draft);
  return "wrong" in made ? made.wrong : undefined;
};

describe("a flap on a servo", () => {
  const onServo = withChoice(project, start("flap"), { by: "servo" });

  it("needs one choice: it turns about the shaft, driven by the servo, which stands in its middle", () => {
    expect(onServo).toMatchObject({
      how: "turns",
      along: SHAFT,
      motor: "servo",
      stands: "90",
      lowest: "-90",
      highest: "90",
    });
    const joint = saved("flap", onServo);
    expect(joint).toMatchObject({
      name: "flap on servo",
      parent: "servo",
      child: "flap",
      driven_by: { motor: "servo", ratio: 1, offset: -90, efficiency: { state: "unknown" } },
    });
    // The servo stands upright, so its shaft goes up, 29.5 mm above its feet.
    if (joint.moves.motion !== "turns") throw new Error("It does not turn.");
    expect(joint.moves.about_mm).toEqual([100, 29.5, 0]);
    for (const [n, want] of [0, 1, 0].entries()) expect(joint.moves.axis[n]).toBeCloseTo(want, 9);
    expect(joint.moves.lowest).toMatchObject({ number: -90, unit: "deg", evidence: { supplied_by: "user" } });
    expect(showable(joint)).toEqual([-90, 90]);
  });

  it("has other ends when the servo stands somewhere else, or drives it over gears", () => {
    expect(withChoice(project, onServo, { stands: "0" })).toMatchObject({ lowest: "0", highest: "180" });
    expect(withChoice(project, onServo, { ratio: "-0.5" })).toMatchObject({ lowest: "-45", highest: "45" });
    const over = saved("flap", withChoice(project, { ...onServo, ratio: "0.5" }, { stands: "0" }));
    expect(over.driven_by).toMatchObject({ ratio: 0.5, offset: 0 });
    // An end that the user chose is not changed by another choice.
    const narrow = withChoice(project, onServo, { lowest: "-10" });
    expect(withChoice(project, narrow, { other: true })).toMatchObject({ lowest: "-10", highest: "90" });
  });

  // A run takes as long as the computer needs for it.
  it("follows the servo in a run with a real program", { timeout: 60_000 }, () => {
    const joint = saved("flap", onServo);
    const wires = [
      ["uno d2", "go a1"],
      ["go b1", "uno gnd-1"],
      ["uno d9", "servo signal"],
      ["uno 5v", "servo power"],
      ["servo ground", "uno gnd-2"],
    ].map((ends, n) => {
      const [from, to] = ends.map((end) => {
        const [instance_id = "", pin_id = ""] = end.split(" ");
        return { instance_id, pin_id };
      });
      if (!from || !to) throw new Error("A wire has two ends.");
      return { id: `w${n}`, from, to };
    });
    const twin = new Twin({
      project: { ...project, joints: [joint], wires },
      simulation: {
        id: "run",
        name: "Run",
        boards: [{ instance_id: "uno", firmware: { artifact_id: "arm", version: 1 } }],
        start: [],
        contact: "is_reported",
        inputs: [],
        seconds: 2,
      },
      firmware: {
        uno: readFileSync(new URL("../../../../tests/fixtures/projects/v2/firmware/arm.hex", import.meta.url), "utf8"),
      },
    });
    const now = () => ({
      flap: twin.frame().joints[joint.id]?.position,
      servo: twin.frame().readings.servo,
    });
    twin.give({ input: "press", instance_id: "go" });
    twin.runTo(1.6);
    const { flap: at, servo } = now();
    if (servo?.kind !== "servo") throw new Error("The servo says nothing.");
    // The sketch turns the servo from its middle to about 134 degrees.
    expect(servo.position).toBeGreaterThan(130);
    expect(at).toBeCloseTo((servo.position ?? 0) - 90, 1);
    expect(twin.frame().places.flap).not.toEqual(find("flap").place);
  });

  it("is the same form again when it is opened later, and saving it changes nothing", () => {
    const joint = saved("flap", { ...onServo, lowest: "-30.5", other: true });
    const later = { ...project, joints: [joint] };
    const again = draftOf(later, find("flap"), undefined);
    expect(again).toMatchObject({
      by: "servo",
      how: "turns",
      along: "y",
      other: true,
      at: ["100", "29.5", "0"],
      lowest: "-30.5",
      highest: "90",
      stands: "90",
      ratio: "1",
    });
    const twice = saved("flap", again, later);
    expect(twice).toMatchObject({ ...joint, moves: { ...joint.moves, axis: expect.anything() } });
    if (twice.moves.motion !== "turns" || joint.moves.motion !== "turns") throw new Error("It does not turn.");
    for (const [n, want] of joint.moves.axis.entries()) expect(twice.moves.axis[n]).toBeCloseTo(want, 9);
  });
});

describe("what holds a piece", () => {
  it("is shown moving before it is saved", () => {
    const joint = saved("flap", withChoice(project, start("flap"), { by: "servo" }));
    const places = posesAt({ ...project, joints: [joint] }, [{ joint_id: joint.id, position: 90 }]);
    // A quarter round the shaft at x 100: from its right to behind it.
    const [x, y, z] = places.flap?.at_mm ?? [];
    expect([x, y, z].map((n) => Number(n?.toFixed(6)) + 0)).toEqual([100, 30, -20]);
    expect(places.servo?.at_mm).toEqual([100, 0, 0]);
  });

  it("can be a slide with a line and ends of its own", () => {
    const draft = { ...start("flap"), by: "uno", how: "slides" as const, along: "z", lowest: "0", highest: "" };
    const joint = saved("flap", draft);
    expect(joint.moves).toMatchObject({
      motion: "slides",
      axis: [0, 0, 1],
      lowest: { number: 0, unit: "mm" },
      highest: { state: "unknown", reason: "It is not decided yet where it stops." },
    });
    expect(joint.driven_by).toBeUndefined();
  });

  it("keeps every digit of what is not changed in the form", () => {
    const joint = saved("flap", withChoice(project, start("flap"), { by: "servo" }));
    // 1 mm for each turn of the motor.
    const driven_by = {
      motor: "servo",
      ratio: 1 / 360,
      offset: -0.12345678,
      efficiency: { state: "unknown", reason: "Not measured yet." },
    } as const;
    const turns = { ...joint.moves, about_mm: [1.23456, 2, -3.98765] } as Joint["moves"];
    for (const moves of [turns, { ...turns, motion: "slides" } as Joint["moves"]]) {
      const old: Joint = { ...joint, moves, driven_by };
      const on = { ...project, joints: [old] };
      const change = changeOf(on, find("flap"), { ...draftOf(on, find("flap"), undefined), highest: "45" });
      const now = "write" in change ? change.write.find((r) => r.record === "joint")?.value : undefined;
      expect(now).toMatchObject({ driven_by, moves: { highest: { number: 45 } } });
      if (moves === turns) expect(now).toMatchObject({ moves: { about_mm: [1.23456, 2, -3.98765] } });
    }
  });

  it("is the desk or a piece, never both", () => {
    const held = { ...find("flap"), held: true };
    const on = { ...project, instances: project.instances.map((i) => (i.id === "flap" ? held : i)) };
    const now = draftOf(on, held, undefined);
    expect(now.by).toBe(OUTSIDE);
    const change = changeOf(on, held, withChoice(on, now, { by: "uno" }));
    expect(change).toMatchObject({
      write: [
        { record: "instance", value: { id: "flap", held: false } },
        { record: "joint", value: { parent: "uno", child: "flap", moves: { motion: "fixed" } } },
      ],
    });
    const joint = saved("flap", { ...start("flap"), by: "uno" });
    const back = changeOf({ ...project, joints: [joint] }, find("flap"), { ...start("flap"), by: OUTSIDE });
    expect(back).toEqual({
      write: [{ record: "instance", value: held }],
      gone: [{ record: "joint", id: joint.id }],
    });
  });

  it("is never the piece itself or what hangs on it", () => {
    const joint = saved("flap", withChoice(project, start("flap"), { by: "servo" }));
    const on = { ...project, joints: [joint] };
    expect(holders(on, "servo").map((i) => i.id)).toEqual(["uno", "go"]);
    expect(holders(on, "flap").map((i) => i.id)).toEqual(["uno", "go", "servo"]);
  });

  it("says what is wrong instead of saving it", () => {
    const good = withChoice(project, start("flap"), { by: "servo" });
    expect(wrong(good)).toBeUndefined();
    expect(wrong({ ...good, lowest: "91" })).toBe("The first end must not be higher than the second.");
    expect(wrong({ ...good, ratio: "0" })).toContain("It cannot be 0.");
    expect(wrong({ ...good, stands: "" })).toBe("Say where the motor stands, as drawn.");
    expect(wrong({ ...good, along: "x", at: ["1", "", "2"] })).toContain("all three figures");
    expect(wrong({ ...good, by: "nobody" })).toContain("no longer in the project");
  });
});

it("the ends typed in the Joints panel are saved as the user's, and in order", () => {
  const joint: Joint = {
    id: "j" as Joint["id"],
    name: "Elbow",
    parent: "a" as Joint["parent"],
    child: "b" as Joint["child"],
    moves: {
      motion: "turns",
      about_mm: [0, 0, 0],
      axis: [1, 0, 0],
      lowest: { state: "unknown", reason: "x" },
      highest: { state: "unknown", reason: "x" },
      friction: { state: "unknown", reason: "x" },
      to_start: { state: "unknown", reason: "x" },
    },
  };
  expect(limited(joint, "10", "-10")).toEqual({ wrong: "The first end must be lower than the second." });
  expect(limited(joint, "200", "")).toHaveProperty("wrong");
  const slide = { ...joint, moves: { ...joint.moves, motion: "slides" as const } } as Joint;
  expect(limited(slide, "", "")).toHaveProperty("wrong");
  expect(limited(joint, "-45", "")).toMatchObject({
    moves: { lowest: { number: -45, unit: "deg", evidence: { supplied_by: "user" } }, highest: { state: "unknown" } },
  });
});
