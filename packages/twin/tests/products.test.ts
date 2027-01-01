// The examples of "Surprise me" that are products of their own: each does what it is for.
import { readdirSync, readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import { Mechanism } from "../src/motion.ts";
import { Problems } from "../src/problems.ts";
import { Snags } from "../src/snag.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

function setup(key: string): Setup {
  const root = new URL(`../../../crates/core/src/example/${key}/`, import.meta.url);
  const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
  const all = (folder: string) => readdirSync(new URL(folder, root)).map((file) => read(`${folder}/${file}`));
  const bytes = (sha: string) => readFileSync(new URL(`artifacts/files/${sha}`, root), "utf8");
  const project = {
    manifest: read("openform.json"),
    parts: all("parts"),
    instances: all("instances"),
    joints: all("joints"),
    wires: all("wires"),
    materials: all("materials"),
    requirements: [],
    frictions: [],
    simulations: all("simulations"),
  } as unknown as Setup["project"] & { simulations: Setup["simulation"][] };
  const shapes: NonNullable<Setup["shapes"]> = {};
  const closeness: NonNullable<Setup["closeness"]> = {};
  for (const { id } of project.parts) {
    const files: { path: string; sha256: string }[] = read(`artifacts/${id}-shape.json`).latest.files;
    const made = JSON.parse(bytes(files.find((f) => f.path.endsWith("part.solids.json"))!.sha256));
    shapes[id] = made.solids;
    closeness[id] = { past_mm: made.past_mm, mesh_mm: made.mesh_mm };
  }
  const hex = bytes(read("artifacts/firmware.json").latest.files[0].sha256);
  return {
    ...b.exampleSetup({ project, shapes, closeness }),
    simulation: project.simulations[0]!,
    firmware: { board: hex },
  };
}

it("the car is driven from its app and its remote, steers, and touches nothing", () => {
  const made = setup("car");
  const twin = new Twin(made);
  const say = (text: string) => twin.give({ input: "serial", instance_id: "board", text });
  const at = (seconds: number) => {
    twin.runTo(seconds);
    const { at_mm, turn } = twin.frame().places.chassis!;
    return { x: at_mm[0], y: at_mm[1], heading: (2 * Math.atan2(turn[2], turn[3]) * 180) / Math.PI };
  };
  // Nothing moves until it is told to.
  expect(at(1).x).toBeCloseTo(0, 0);
  expect(clashes(made.project, twin.frame())).toEqual([]);
  say("F");
  const ahead = at(2);
  expect(ahead.x).toBeGreaterThan(100);
  expect(Math.abs(ahead.y)).toBeLessThan(5);
  say("L");
  expect(at(2.6).heading).toBeGreaterThan(20);
  say("CX");
  const stopped = at(3.6);
  expect(at(4).x).toBeCloseTo(stopped.x, 0);
  // Held on the remote, it drives, and letting go stops it.
  twin.give({ input: "press", instance_id: "receiver", key: "8" });
  const back = at(5);
  expect(Math.hypot(back.x - stopped.x, back.y - stopped.y)).toBeGreaterThan(100);
  twin.give({ input: "let_go", instance_id: "receiver" });
  const rest = at(6);
  expect(at(6.5).x).toBeCloseTo(rest.x, 0);
  // Held ahead for long, it stays inside the walls.
  say("F");
  const far = at(14);
  expect(Math.max(Math.abs(far.x), Math.abs(far.y))).toBeLessThan(750);
  expect(twin.frame().problems).toEqual([]);
}, 120_000);

it("the lamp bends over and lights up, and its app switches it off", () => {
  const made = setup("desk-lamp");
  const twin = new Twin(made);
  twin.runTo(3);
  const lit = twin.frame();
  expect(lit.problems).toEqual([]);
  expect(clashes(made.project, lit)).toEqual([]);
  expect(lit.joints["neck-tilt"]?.position).toBeCloseTo(35, 0);
  twin.give({ input: "serial", instance_id: "board", text: "0" });
  twin.runTo(5);
  expect(twin.frame().joints["neck-tilt"]?.position).toBeCloseTo(0, 0);
});

it.each([
  ["desk-lamp", { "neck-tilt": [0, 35] }],
  ["robot-arm", { waist: [0, 45, 90], shoulder: [0, 35], elbow: [0, 30] }],
])("no wire of the %s is pulled tight or caught in any pose", (key, joints) => {
  const made = setup(key);
  const mechanism = new Mechanism(made.project, [], new Set());
  const problems = new Problems();
  const snags = new Snags(made.project, mechanism, made.shapes!, problems, [0, 1, 0]);
  let poses: [string, number][][] = [[]];
  for (const [id, at] of Object.entries(joints))
    poses = poses.flatMap((pose) => (at as number[]).map((n) => [...pose, [id, n] as [string, number]]));
  poses.forEach((pose, seconds) => {
    for (const [id, position] of pose) mechanism.move(id as never, position);
    snags.check(seconds);
  });
  expect(problems.list().map((p) => p.text)).toEqual([]);
});

it("the rocket counts down, climbs its rail and its app launches it again", () => {
  const made = setup("rocket");
  const twin = new Twin(made);
  let top = 0;
  for (let at = 1; at <= 10; at += 0.5) {
    twin.runTo(at);
    const frame = twin.frame();
    top = Math.max(top, frame.joints.lift?.position ?? 0);
    expect(clashes(made.project, frame)).toEqual([]);
    expect(frame.problems).toEqual([]);
  }
  expect(top).toBeGreaterThan(50);
  twin.give({ input: "serial", instance_id: "board", text: "L" });
  twin.runTo(14);
  expect(twin.frame().joints.lift?.position).toBeGreaterThan(10);
});

it("the flower opens all four petals and its app closes them", () => {
  const made = setup("flower");
  const twin = new Twin(made);
  twin.runTo(4);
  const open = twin.frame();
  expect(open.problems).toEqual([]);
  expect(clashes(made.project, open)).toEqual([]);
  for (const id of ["bloom", "petal-1-turn", "petal-2-turn", "petal-3-turn", "petal-4-turn"])
    expect(open.joints[id]?.position).toBeCloseTo(65, 0);
  twin.give({ input: "serial", instance_id: "board", text: "0" });
  twin.runTo(8);
  expect(twin.frame().joints.bloom?.position).toBeCloseTo(0, 0);
});

it("the robot arm follows its sticks, picks up, touches nothing and its app turns a joint back", () => {
  const made = setup("robot-arm");
  const twin = new Twin(made);
  const seen: Record<string, number[]> = {};
  for (let at = 0.5; at <= made.simulation.seconds; at += 0.1) {
    twin.runTo(at);
    const frame = twin.frame();
    for (const [id, joint] of Object.entries(frame.joints)) seen[id] = [...(seen[id] ?? []), joint.position];
    expect(clashes(made.project, frame)).toEqual([]);
    expect(frame.problems).toEqual([]);
  }
  // Each push moved its joint, out and for the waist and the jaws back again.
  for (const id of ["waist", "shoulder", "elbow", "grip"]) {
    expect(Math.max(...(seen[id] ?? [])), id).toBeGreaterThan(20);
    expect(Math.min(...(seen[id] ?? [])), id).toBeLessThan(5);
  }
  // The button, pressed last, ends in the pose that picks up.
  for (const [id, deg] of [
    ["waist", 45],
    ["shoulder", 35],
    ["elbow", 30],
    ["grip", 0],
  ] as const)
    expect(twin.frame().joints[id]?.position).toBeCloseTo(deg, 0);
  twin.give({ input: "serial", instance_id: "board", text: "l" });
  twin.runTo(made.simulation.seconds + 1);
  expect(twin.frame().joints.waist?.position).toBeCloseTo(15, 0);
}, 60_000);

it("the lucky cat waves by itself, touches nothing and its app stops it", () => {
  const made = setup("waving-cat");
  const twin = new Twin(made);
  let furthest = 0;
  for (let at = 0.25; at <= 3; at += 0.25) {
    twin.runTo(at);
    const frame = twin.frame();
    furthest = Math.max(furthest, frame.joints.wave?.position ?? 0);
    expect(clashes(made.project, frame)).toEqual([]);
    expect(frame.problems).toEqual([]);
  }
  expect(furthest).toBeGreaterThan(30);
  twin.give({ input: "serial", instance_id: "board", text: "0" });
  twin.runTo(5);
  expect(twin.frame().joints.wave?.position).toBeCloseTo(0, 0);
});
