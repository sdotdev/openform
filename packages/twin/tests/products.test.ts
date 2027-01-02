// The examples of "Surprise me" that are products of their own: each does what it is for.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import { Mechanism } from "../src/motion.ts";
import { Problems } from "../src/problems.ts";
import { Snags } from "../src/snag.ts";
import { add, turnBy } from "../src/space.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

// `under` is the folder that an example of only some files lies over.
function setup(key: string, under?: string): Setup {
  const roots = [key, ...(under ? [under] : [])].map(
    (folder) => new URL(`../../../crates/core/src/example/${folder}/`, import.meta.url),
  );
  const found = (path: string) => roots.map((root) => new URL(path, root)).find((url) => existsSync(url))!;
  const read = (path: string) => JSON.parse(readFileSync(found(path), "utf8"));
  const all = (folder: string) => {
    const names = roots.flatMap((root) => {
      const url = new URL(folder, root);
      return existsSync(url) ? readdirSync(url) : [];
    });
    return [...new Set(names)].map((file) => read(`${folder}/${file}`));
  };
  const bytes = (sha: string) => readFileSync(found(`artifacts/files/${sha}`), "utf8");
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

// A part that is fixed or turns on another has to reach it: nothing hangs in the air.
it.each(["calculator", "car", "desk-arm", "desk-lamp", "desk-robot", "drawing-robot", "flower", "robot-arm", "rocket", "waving-cat"])(
  "every part of the %s touches what holds it",
  (key) => {
    const { project, shapes } = setup(key);
    // The box round each convex piece of a part, where the part stands.
    const boxes = (id: string) => {
      const piece = project.instances.find((i) => i.id === id);
      if (piece?.place.state !== "known") return [];
      const { at_mm, turn } = piece.place;
      return (shapes![piece.part_id] as { points_mm: [number, number, number][] }[]).map(({ points_mm }) => {
        const points = points_mm.map((p) => add(at_mm, turnBy(turn, p)));
        return [0, 1, 2].map((k) => [Math.min(...points.map((p) => p[k]!)), Math.max(...points.map((p) => p[k]!))]);
      });
    };
    for (const { parent, child } of project.joints) {
      const held = boxes(parent);
      const gaps = boxes(child).flatMap((a) =>
        held.map((b) => Math.max(0, ...[0, 1, 2].map((k) => Math.max(a[k]![0]! - b[k]![1]!, b[k]![0]! - a[k]![1]!)))),
      );
      expect(Math.min(...gaps), `${child} on ${parent}`).toBeLessThan(0.6);
    }
  },
);

it("the desk arm turns all the way up with nothing wrong", () => {
  const made = setup("desk-arm-fixed", "desk-arm");
  const twin = new Twin(made);
  let top = 0;
  for (let at = 0.1; at <= made.simulation.seconds; at += 0.1) {
    twin.runTo(at);
    const frame = twin.frame();
    top = Math.max(top, frame.joints["shoulder-turn"]?.position ?? 0);
    expect(clashes(made.project, frame)).toEqual([]);
    expect(frame.problems).toEqual([]);
  }
  expect(top).toBeGreaterThan(100);
});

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

it("the car drives itself away from walls, and its switch cuts the power", () => {
  const made = setup("car");
  const twin = new Twin(made);
  const where = () => twin.frame().places.chassis!.at_mm;
  const heading = () => {
    const { turn } = twin.frame().places.chassis!;
    return (2 * Math.atan2(turn[2], turn[3]) * 180) / Math.PI;
  };
  twin.give({ input: "serial", instance_id: "board", text: "A" });
  let turned = 0;
  for (let seconds = 1; seconds <= 20; seconds++) {
    twin.runTo(seconds);
    turned = Math.max(turned, Math.abs(heading()));
    expect(Math.max(Math.abs(where()[0]), Math.abs(where()[1]))).toBeLessThan(745);
  }
  expect(turned).toBeGreaterThan(45);
  expect(clashes(made.project, twin.frame())).toEqual([]);

  twin.give({ input: "let_go", instance_id: "switch" });
  twin.runTo(21);
  const off = [...where()];
  twin.runTo(23);
  expect(where()[0]).toBeCloseTo(off[0]!, 0);
  expect(twin.frame().readings.switch).toEqual({ kind: "power", closed: false });
  expect(twin.frame().problems).toEqual([]);
  // Switched on again, the program starts afresh, so it waits to be told.
  twin.give({ input: "press", instance_id: "switch" });
  twin.runTo(25);
  expect(where()[0]).toBeCloseTo(off[0]!, 0);
  twin.give({ input: "serial", instance_id: "board", text: "B" });
  twin.runTo(26);
  expect(Math.hypot(where()[0] - off[0]!, where()[1] - off[1]!)).toBeGreaterThan(50);
}, 240_000);

it("the car's switch stops the neck where it is", () => {
  const twin = new Twin(setup("car"));
  const neck = () => twin.frame().joints["neck-turn"]!.position;
  twin.give({ input: "serial", instance_id: "board", text: "A" });
  let seconds = 0;
  while (Math.abs(neck()) < 10 && seconds < 20) {
    seconds += 0.05;
    twin.runTo(seconds);
  }
  expect(Math.abs(neck())).toBeGreaterThanOrEqual(10);
  twin.give({ input: "let_go", instance_id: "switch" });
  twin.runTo(seconds + 0.05);
  const held = neck();
  twin.runTo(seconds + 1);
  expect(neck()).toBeCloseTo(held, 1);
  expect(twin.frame().problems).toEqual([]);
}, 240_000);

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

it("the desk robot's button asks to talk, and the computer moves its head with nothing in the way", () => {
  const made = setup("desk-robot");
  const twin = new Twin(made);
  twin.runTo(1);
  expect(twin.frame().problems).toEqual([]);
  twin.give({ input: "press", instance_id: "button" });
  twin.runTo(1.5);
  twin.give({ input: "let_go", instance_id: "button" });
  twin.runTo(2);
  expect(twin.frame().serial.text).toContain("TALK");
  // Turned as far as it goes each way, tipped each way, nodding and shaking.
  let seconds = 2;
  for (const letters of ["aw", "ax", "dw", "dx", "cy", "co", "c"]) {
    twin.give({ input: "serial", instance_id: "board", text: letters });
    for (let step = 0; step < 6; step++) {
      seconds += 0.25;
      twin.runTo(seconds);
      const frame = twin.frame();
      expect(clashes(made.project, frame)).toEqual([]);
      expect(frame.problems).toEqual([]);
    }
    if (letters === "dx") {
      expect(Math.abs(twin.frame().joints.pan!.position)).toBeCloseTo(30, 0);
      expect(Math.abs(twin.frame().joints.tilt!.position)).toBeCloseTo(15, 0);
    }
  }
}, 240_000);

it.each([
  ["desk-lamp", { "neck-tilt": [0, 35] }],
  ["desk-robot", { pan: [-45, 0, 45], tilt: [-25, 0, 25] }],
  ["robot-arm", { waist: [0, 45, 90], shoulder: [0, 15, 35], elbow: [0, 15, 30], grip: [0, 30] }],
  ["drawing-robot", { shoulder: [-135, -90, -45, 0, 45], elbow: [0, 30, 60, 90, 120, 150], lift: [0, 60] }],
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

it("the robot arm follows its sticks and its app, picks up and touches nothing", () => {
  const made = setup("robot-arm");
  const twin = new Twin(made);
  const angle = (id: string) => twin.frame().joints[id]?.position ?? Number.NaN;
  const run = (seconds: number) => {
    for (let left = seconds; left > 1e-9; left -= 0.1) {
      twin.runTo(twin.seconds + 0.1);
      const frame = twin.frame();
      expect(clashes(made.project, frame)).toEqual([]);
      expect(frame.problems).toEqual([]);
    }
  };
  const push = (instance_id: string, axis: "x" | "y", share: number) =>
    twin.give({ input: "dial", instance_id, axis, share });
  const say = (text: string) => twin.give({ input: "serial", instance_id: "board", text });
  // At rest it stands at its middle, so that every joint can go both ways.
  run(1.5);
  expect([angle("waist"), angle("shoulder"), angle("elbow"), angle("grip")].map(Math.round)).toEqual([45, 15, 15, 30]);
  // A stick of the remote moves its joint the way the app's stick does, and letting it go leaves it
  // there. The elbow goes first.
  for (const [stick, axis, joint, full] of [
    ["stick-right", "y", "elbow", 0],
    ["stick-left", "x", "waist", 0],
    ["stick-left", "y", "shoulder", 1],
  ] as const) {
    const before = angle(joint);
    push(stick, axis, full);
    run(0.3);
    push(stick, axis, 0.5);
    run(0.3);
    expect(angle(joint), joint).toBeGreaterThan(before + 8);
  }
  // The app's sticks say when they are pushed over and let go.
  const waist = angle("waist");
  say("l");
  run(0.5);
  say("x");
  run(0.3);
  const after = angle("waist");
  expect(after).toBeLessThan(waist - 8);
  run(0.3);
  expect(angle("waist")).toBe(after);
  say("o");
  run(1);
  say("w");
  expect(angle("grip")).toBeCloseTo(0, 0);
  say("c");
  run(1);
  say("w");
  expect(angle("grip")).toBeCloseTo(30, 0);
  // The button ends in the pose that picks up.
  twin.give({ input: "press", instance_id: "button" });
  run(0.3);
  twin.give({ input: "let_go", instance_id: "button" });
  run(2);
  expect(["waist", "shoulder", "elbow", "grip"].map((id) => Math.round(angle(id)))).toEqual([75, 28, 30, 0]);
}, 60_000);

// Its weight has to stay over the waist, or its servo is strained and the base tips.
it("the robot arm's weight stays over its base's middle", () => {
  const made = setup("robot-arm");
  const y = (id: string) => {
    const piece = made.project.instances.find((i) => i.id === id);
    return piece?.place.state === "known" ? piece.place.at_mm[1] : Number.NaN;
  };
  // The arm used to step out 87 mm to one side. Each part of it is now within 30 mm of the waist's axis.
  for (const id of ["shoulder-servo", "elbow-servo", "gripper-servo", "battery"]) {
    expect(Math.abs(y(id)), id).toBeLessThanOrEqual(30);
  }
});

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

it("the calculator takes keys and works the sum out, with nothing inside anything else", () => {
  const made = setup("calculator");
  const twin = new Twin(made);
  let seconds = 1;
  twin.runTo(seconds);
  // 7 × 6 = then √ 81 ) = then sin 30 = then sin .00001 =, which is small but not 0
  const typed = ["3-1", "4-4", "4-3", "6-5", "2-3", "3-2", "5-1", "2-2", "6-5", "1-2", "5-3", "6-1", "6-5"];
  typed.push("1-2", "6-2", "6-1", "6-1", "6-1", "6-1", "5-1", "6-5");
  for (const key of typed.map((k) => `key-${k}`)) {
    twin.give({ input: "press", instance_id: key });
    seconds += 0.15;
    twin.runTo(seconds);
    twin.give({ input: "let_go", instance_id: key });
    seconds += 0.15;
    twin.runTo(seconds);
  }
  expect(twin.frame().serial.text).toBe("42\r\n9\r\n0.5\r\n1.745e-07\r\n");
  expect(twin.frame().problems).toEqual([]);
  expect(clashes(made.project, twin.frame())).toEqual([]);
}, 120_000);
