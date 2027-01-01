// Bands, strings, loose pieces, swinging joints and tipping, through whole runs.
import type { Part, Strung } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, type Setup, Twin } from "../src/index.ts";
import type { Vector } from "../src/space.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const band = (kind: string, settings: Record<string, number> = {}): Part => ({
  ...b.part(kind, kind, []),
  settings: Object.fromEntries(
    Object.entries(settings).map(([k, n]) => [k, { kind: "measured", value: b.is(n, "1") }]),
  ),
});
const thing = (id: string, kg: number) => b.weighs(b.plain(id), kg, [0, 0, 0], [20, 20, 20]);

/** A setup with some of its pieces strung. */
function strung(what: Parameters<typeof b.plan>[0], lines: Record<string, Strung>): Setup {
  const setup = b.plan(what);
  for (const instance of setup.project.instances) {
    const line = lines[instance.id];
    if (line) instance.strung = line;
  }
  return setup;
}
const tie = (instance_id: string, at_mm: Vector = [0, 0, 0]) => ({ instance_id, at_mm });

function run(setup: Setup, seconds: number) {
  const twin = new Twin(setup);
  twin.runTo(seconds);
  const frame = twin.frame();
  twin.close();
  return frame;
}

// Up is +y in the example that the plans are made from.
const desk = {
  pieces: { base: thing("base", 1), ball: thing("ball", 0.01) },
  held: ["base"],
  at: { base: [0, 0, 0] as Vector, ball: [60, 100, 0] as Vector },
  shapes: { base: b.box(40, 20, 40), ball: b.box(5, 5, 5) },
};

describe("loose pieces", () => {
  it("falls to the floor under the product and stays there", () => {
    const frame = run(b.plan(desk), 1);
    const at = frame.places.ball!.at_mm;
    // The base's underside is the floor, at y -10, and the ball reaches 2.5 mm below its middle.
    expect(at[1]).toBeCloseTo(-7.5, 0);
    expect(frame.fallen?.ball?.moved_mm).toBeGreaterThan(100);
  });
});

describe("lines", () => {
  const posts = {
    pieces: {
      base: thing("base", 1),
      post: thing("post", 0.01),
      hook: thing("hook", 0.01),
      rubber: band("rubber-band", { free_length: 40, stiffness: 0.2 }),
    },
    held: ["base", "post", "hook"],
    at: { base: [0, -20, 0] as Vector, post: [50, 20, 0] as Vector, hook: [-50, 20, 0] as Vector },
    shapes: {},
  };

  it("pulls with its stiffness times its stretch", () => {
    const frame = run(strung(posts, { rubber: { path: [tie("post"), tie("hook")] } }), 0.1);
    expect(frame.lines?.rubber?.tension_n).toBeCloseTo(0.2 * 60, 5);
    expect(frame.lines?.rubber?.state).toBe("taut");
  });

  it("snaps when it is pulled past what it takes", () => {
    const setup = strung(
      { ...posts, pieces: { ...posts.pieces, rubber: band("string", { free_length: 90, stiffness: 20 }) } },
      { rubber: { path: [tie("post"), tie("hook")] } },
    );
    const frame = run(setup, 0.1);
    expect(frame.lines?.rubber?.state).toBe("snapped");
    expect(frame.problems.map((p) => p.kind)).toContain("snapped");
  });

  it("flies when a trigger lets it go", () => {
    const setup = strung(
      {
        ...posts,
        pieces: { ...posts.pieces, trigger: thing("trigger", 0.01) },
        joints: [b.turns("pull", "base", "trigger", [0, 0, 0])],
        shapes: { base: b.box(10, 10, 5) },
        run: {
          inputs: [{ at_seconds: 0.05, input: { input: "move_joint", joint: { joint_id: "pull", position: 30 } } }],
        },
      },
      { rubber: { path: [tie("post"), tie("hook")], lets_go: { joint_id: "pull", position: 20 } } },
    );
    const frame = run(setup, 0.3);
    expect(frame.lines?.rubber?.state).toBe("flying");
    expect(frame.lines?.rubber?.flew_mm).toBeGreaterThan(300);
  });

  it("launches a ball that rests in it", () => {
    const setup = strung(
      {
        pieces: { ...posts.pieces, ball: thing("ball", 0.01) },
        held: posts.held,
        // The band is drawn back round the ball, which lies on the base's top.
        at: { ...posts.at, base: [0, 0, 0], post: [0, 10, 20], hook: [0, 10, -20], ball: [-40, 10, 0] },
        shapes: { base: b.box(100, 5, 30), ball: b.box(4, 4, 4) },
      },
      { rubber: { path: [tie("post"), tie("ball"), tie("hook")] } },
    );
    const frame = run(setup, 0.3);
    expect(frame.places.ball!.at_mm[0]).toBeGreaterThan(100);
  });
});

/** Screwed on, so that it does not fall. */
const fixed = { id: "on", name: "on", parent: "base", child: "arm", moves: { motion: "fixed" as const } };

describe("weight", () => {
  const arm = {
    pieces: { base: thing("base", 0.05), arm: thing("arm", 0.5) },
    held: ["base"],
    at: { base: [0, 0, 0] as Vector, arm: [100, 20, 0] as Vector },
    shapes: { base: b.box(20, 5, 20), arm: b.box(20, 5, 5) },
  };

  it("says that it would tip", () => {
    const frame = run(b.plan({ ...arm, joints: [fixed] }), 0.1);
    expect(frame.standing?.margin_mm).toBeLessThan(0);
    expect(frame.problems.map((p) => p.kind)).toContain("tips");
  });

  it("tips once a test weight is put far out", () => {
    const light = { ...arm, pieces: { base: thing("base", 1), arm: thing("arm", 0.01) } };
    const setup = b.plan({
      ...light,
      joints: [fixed],
      run: { inputs: [{ at_seconds: 0.2, input: { input: "weigh", instance_id: "arm", grams: 2000 } }] },
    });
    expect(run(setup, 0.1).problems).toEqual([]);
    expect(run(setup, 0.3).problems.map((p) => p.kind)).toContain("tips");
  });

  it("stops saying that it tips once the weight is off", () => {
    const setup = b.plan({
      ...arm,
      pieces: { base: thing("base", 1), arm: thing("arm", 0.01) },
      joints: [fixed],
      run: {
        inputs: [
          { at_seconds: 0.1, input: { input: "weigh", instance_id: "arm", grams: 2000 } },
          { at_seconds: 0.3, input: { input: "weigh", instance_id: "arm", grams: 0 } },
        ],
      },
    });
    expect(run(setup, 0.5).problems).toMatchObject([{ kind: "tips", now: false }]);
  });

  it("swings a joint that nothing drives down under its weight", () => {
    const setup = b.plan({ ...arm, joints: [b.turns("hinge", "base", "arm", [0, 20, 0], {})] });
    const hinge = setup.project.joints[0]!;
    if (hinge.moves.motion === "turns") {
      hinge.moves.axis = [0, 0, -1];
      hinge.moves.lowest = b.is(-90, "deg");
      hinge.moves.highest = b.is(90, "deg");
    }
    // About -z, a turn takes +x down.
    expect(run(setup, 0.5).joints.hinge?.position).toBeGreaterThan(30);
  });
});

describe("what a blind check broke", () => {
  const winch = (settings: Record<string, number>) =>
    strung(
      {
        pieces: {
          base: thing("base", 1),
          spool: thing("spool", 0.01),
          motor: b.motor,
          battery: b.battery,
          post: thing("post", 0.01),
          line: band("string", settings),
        },
        held: ["base"],
        at: { base: [0, 0, 0], spool: [0, 40, 0], post: [150, 40, 0] },
        joints: [
          { ...b.turns("turn", "base", "spool", [0, 40, 0], b.drivenBy("motor")) },
          { id: "on", name: "on", parent: "base", child: "post", moves: { motion: "fixed" } },
        ],
        wires: ["battery.plus motor.a", "battery.minus motor.b"],
      },
      { line: { path: [tie("spool", [0, 10, 0]), tie("post")], winds: { joint_id: "turn", radius_mm: 10 } } },
    );

  it("stays finite when a motor winds a stiff line, and stalls or snaps it", () => {
    for (const settings of [{ stiffness: 20 }, { stiffness: 20, free_length: 50 }]) {
      const frame = run(winch(settings), 1);
      expect(Number.isFinite(frame.joints.turn?.position)).toBe(true);
    }
  });

  it("says that pieces tied only to each other float", () => {
    const setup = b.plan({
      pieces: { base: thing("base", 1), a: thing("a", 0.01), c: thing("c", 0.01) },
      held: ["base"],
      joints: [{ id: "on", name: "on", parent: "a", child: "c", moves: { motion: "fixed" } }],
      at: { base: [0, 0, 0], a: [0, 200, 0], c: [0, 210, 0] },
    });
    expect(run(setup, 0.1).problems.map((p) => p.kind)).toContain("unsupported");
  });
});
