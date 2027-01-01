import type { Joint } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { loadContact, Twin } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const degrees = (radians: number) => (radians * 180) / Math.PI;

/** The desk arm of trial 0.3: an arm of 120 × 12 × 16 mm that turns under a lid. */
const LENGTH = 120;
const HALF = 6;
const CLEARANCE = 70;
/** Its upper corner meets the lid when L sin(a) + h cos(a) is the clearance. */
const MEETS = degrees(Math.asin(CLEARANCE / Math.hypot(LENGTH, HALF)) - Math.atan2(HALF, LENGTH));

const desk = (more: Partial<b.Plan> = {}) =>
  b.twin({
    pieces: { base: b.plain("base"), arm: b.plain("arm"), lid: b.plain("lid") },
    at: { base: [0, 0, 0], arm: [0, 60, 0], lid: [140, 60 + CLEARANCE, 0] },
    held: ["base"],
    joints: [b.turns("shoulder", "base", "arm", [0, 60, 0]), b.turns("hinge", "base", "lid", [140, 130, 0], down())],
    shapes: { arm: b.box(LENGTH, 2 * HALF, 16, [LENGTH / 2, 0, 0]), lid: b.box(100, 4, 70, [-50, 2, 0]) },
    ...more,
  });
/** The lid opens the other way round. */
const down = (): Partial<Joint> => ({
  moves: {
    motion: "turns",
    about_mm: [140, 130, 0],
    axis: [0, 0, -1],
    lowest: b.is(0, "deg"),
    highest: b.is(110, "deg"),
    friction: b.nobodyKnows,
    to_start: b.nobodyKnows,
  },
});
const turn = (joint_id: string, position: number) => ({ input: "move_joint" as const, joint: { joint_id, position } });

describe("the clash of trial 0.3", () => {
  it("is at 32.77 degrees by trigonometry, and is found within 0.1", () => {
    expect(MEETS).toBeCloseTo(32.77, 2);
    const twin = desk();
    twin.give(turn("shoulder", 60));
    const [touch] = twin.frame().touches;
    expect(touch).toMatchObject({ pieces: ["arm", "lid"], now: true, times: 1 });
    const found = touch?.first.joint?.position ?? 0;
    expect(found).toBeGreaterThanOrEqual(MEETS - 0.001);
    expect(found - MEETS).toBeLessThan(0.1);
    expect(touch?.first.at_mm[1]).toBeCloseTo(130, 1);
  });
  it("is not there just below that angle, and is just above it", () => {
    for (const [by, count] of [
      [-0.05, 0],
      [0.05, 1],
    ] as const) {
      const twin = desk();
      twin.give(turn("shoulder", MEETS + by));
      expect(twin.frame().touches).toHaveLength(count);
    }
  });
  it("is not there with the lid open", () => {
    const twin = desk();
    twin.give(turn("hinge", 90));
    twin.give(turn("shoulder", 180));
    expect(twin.frame().touches).toEqual([]);
  });
  it("goes away again, and counts how often it came back", () => {
    const twin = desk();
    for (const to of [40, 10, 40, 10]) twin.give(turn("shoulder", to));
    expect(twin.frame().touches).toMatchObject([{ now: false, times: 2 }]);
  });
  it("is found when the lid moves instead of the arm", () => {
    const twin = desk();
    twin.give(turn("hinge", 90));
    twin.give(turn("shoulder", 40));
    twin.give(turn("hinge", 0));
    expect(twin.frame().touches).toMatchObject([{ now: true, first: { joint: { joint_id: "hinge" } } }]);
  });
});

describe("faces that lie on each other from the start, as at a bearing", () => {
  // The lid lies on the arm, and both turn about the same line, so neither goes into the other.
  const resting = (gap: number, contact: "blocks" | "is_reported" = "is_reported") =>
    desk({
      run: { contact },
      at: { base: [0, 0, 0], arm: [0, 60, 0], lid: [100, 60 + HALF + gap, 0] },
      joints: [b.turns("shoulder", "base", "arm", [0, 60, 0]), b.turns("hinge", "base", "lid", [140, 130, 0], down())],
    });
  it("are no hit, and one that then goes in is", () => {
    const twin = resting(0);
    expect(twin.frame().touches).toEqual([]);
    twin.give(turn("shoulder", 10));
    expect(twin.frame().touches).toMatchObject([
      { pieces: ["arm", "lid"], first: { joint: { joint_id: "shoulder" } } },
    ]);
  });
  it("are named when they stop the joint", () => {
    const twin = resting(0, "blocks");
    twin.give(turn("shoulder", 10));
    expect(twin.frame().joints.shoulder?.held_by).toEqual({ by: "contact", with: ["arm", "lid"] });
    expect(twin.frame().touches).toMatchObject([{ pieces: ["arm", "lid"] }]);
  });
  it("still say so when they overlap", () => {
    expect(resting(-1).frame().touches[0]?.first).not.toHaveProperty("joint");
  });
});

describe("pieces that block", () => {
  const blocking = () => desk({ run: { contact: "blocks" } });
  it("stop the arm where they meet, and let it go back", () => {
    const twin = blocking();
    twin.give(turn("shoulder", 60));
    twin.give(turn("shoulder", 60));
    const { shoulder } = twin.frame().joints;
    expect(Math.abs((shoulder?.position ?? 0) - MEETS)).toBeLessThan(0.1);
    expect(shoulder?.held_by).toEqual({ by: "contact", with: ["arm", "lid"] });
    expect(twin.frame().touches[0]?.deepest_mm).toBeLessThan(0.05);
    twin.give(turn("shoulder", 20));
    expect(twin.frame().joints.shoulder).toEqual({ position: 20 });
    expect(twin.frame().touches).toMatchObject([{ now: false, times: 1 }]);
  });
  it("that overlap from the start can move apart, but no closer", () => {
    const twin = desk({ run: { contact: "blocks", start: [{ joint_id: "shoulder", position: 40 }] } });
    expect(twin.frame().touches[0]?.first).not.toHaveProperty("joint");
    twin.give(turn("shoulder", 50));
    expect(twin.frame().joints.shoulder?.position).toBe(40);
    twin.give(turn("shoulder", 38));
    expect(twin.frame().joints.shoulder?.position).toBe(38);
    twin.give(turn("shoulder", 0));
    expect(twin.frame().joints.shoulder?.position).toBe(0);
  });
  it("hold a servo back too, which then reaches no further", () => {
    const servoWires = ["uno.d9 servo.signal", "uno.5v servo.power", "uno.gnd-1 servo.ground"];
    const twin = desk({
      pieces: {
        base: b.plain("base"),
        arm: b.plain("arm"),
        lid: b.plain("lid"),
        uno: b.uno,
        servo: b.servo,
        button: b.button,
      },
      joints: [
        b.turns("shoulder", "base", "arm", [0, 60, 0], b.drivenBy("servo")),
        // Screwed to the base, so that it stays up in the arm's way and does not fall.
        { id: "lid-on", name: "lid-on", parent: "base", child: "lid", moves: { motion: "fixed" } },
      ],
      wires: [...servoWires, "uno.d2 button.a1", "button.b1 uno.gnd-1"],
      hex: b.armHex,
      run: { contact: "blocks", inputs: [{ at_seconds: 0, input: { input: "press", instance_id: "button" } }] },
    });
    twin.runTo(0.6);
    const { joints, readings } = twin.frame();
    expect(Math.abs((joints.shoulder?.position ?? 0) - MEETS)).toBeLessThan(0.1);
    expect(readings.servo).toMatchObject({ target: expect.closeTo(135, 0), position: joints.shoulder?.position });
  });
});

const slides = (id: string, parent: string, child: string, more: Partial<Joint> = {}): Joint => ({
  id,
  name: id,
  parent,
  child,
  moves: {
    motion: "slides",
    axis: [1, 0, 0],
    lowest: b.is(-1000, "mm"),
    highest: b.is(1000, "mm"),
    friction: b.nobodyKnows,
    to_start: b.nobodyKnows,
  },
  ...more,
});

it("a thin sheet is not jumped over, however far one move goes", () => {
  const twin = b.twin({
    pieces: { base: b.plain("base"), block: b.plain("block"), sheet: b.plain("sheet") },
    at: { base: [0, 0, 0], block: [0, 0, 0], sheet: [300, 0, 0] },
    joints: [slides("rail", "base", "block")],
    shapes: { block: b.box(10, 10, 10), sheet: b.box(0.1, 50, 50) },
  });
  twin.give(turn("rail", 900));
  const [touch] = twin.frame().touches;
  // 300 less half the block and half the sheet.
  expect(Math.abs((touch?.first.joint?.position ?? 0) - 294.95)).toBeLessThan(0.02);
  expect(touch).toMatchObject({ now: false, times: 1 });
});

describe("boxes that overlap by 6 mm from the start", () => {
  const overlapping = (contact: "blocks" | "is_reported") =>
    b.twin({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [4, 0, 0] },
      joints: [slides("rail", "base", "box")],
      shapes: { box: b.box(10, 10, 10), wall: b.box(10, 10, 10) },
      run: { contact },
    });
  it.each([0.5, 1, 6, 20])("do not go %d mm closer when contact blocks, or jump to the other side", (to) => {
    const twin = overlapping("blocks");
    twin.give(turn("rail", to));
    expect(twin.frame().joints.rail?.position).toBe(0);
    twin.give(turn("rail", -7));
    expect(twin.frame().joints.rail?.position).toBe(-7);
  });
  it("can slide along each other", () => {
    const twin = b.twin({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [0, 9, 0] },
      joints: [slides("rail", "base", "box")],
      shapes: { box: b.box(10, 10, 10), wall: b.box(100, 10, 10) },
      run: { contact: "blocks" },
    });
    twin.give(turn("rail", 20));
    expect(twin.frame().joints.rail?.position).toBe(20);
  });
  it("do not creep deeper by less than a ten thousandth of a mm", () => {
    const twin = b.twin({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [0, 9, 0] },
      joints: [slides("rail", "base", "box")],
      // The second half of the wall stands out by 0.00005 mm.
      shapes: { box: b.box(10, 10, 10), wall: [...b.box(40, 10, 10), ...b.box(40, 10, 10, [40, -5e-5, 0])] },
      run: { contact: "blocks" },
    });
    twin.give(turn("rail", 40));
    // The box is 1 mm deep in the first half, and the second starts at 20 mm.
    expect(Math.abs((twin.frame().joints.rail?.position ?? 0) - 16)).toBeLessThan(0.02);
  });
  it("have the new depth reported otherwise", () => {
    const twin = overlapping("is_reported");
    twin.give(turn("rail", 1));
    expect(twin.frame().touches[0]?.deepest_mm).toBeCloseTo(7, 3);
  });
});

it("a hull is measured at its corners, and a part can have several solids", () => {
  const wedge = {
    solid: "hull" as const,
    points_mm: [
      [0, 0, 0],
      [20, 0, 0],
      [0, 20, 0],
      [0, 0, 20],
    ] as [number, number, number][],
  };
  const twin = b.twin({
    pieces: { base: b.plain("base"), wedge: b.plain("wedge"), wall: b.plain("wall") },
    at: { base: [0, 0, 0], wedge: [0, 0, 0], wall: [100, 0, 0] },
    joints: [slides("rail", "base", "wedge")],
    shapes: { wedge: [wedge], wall: [...b.box(2, 2, 2, [50, 0, 0]), ...b.box(2, 2, 2)] },
  });
  twin.give(turn("rail", 90));
  expect(Math.abs((twin.frame().touches[0]?.first.joint?.position ?? 0) - 79)).toBeLessThan(0.02);
});

it("a chain of joints carries everything after it", () => {
  const twin = b.twin({
    pieces: { base: b.plain("base"), upper: b.plain("upper"), lower: b.plain("lower") },
    at: { base: [0, 0, 0], upper: [0, 0, 0], lower: [100, 0, 0] },
    joints: [b.turns("one", "base", "upper", [0, 0, 0]), b.turns("two", "upper", "lower", [100, 0, 0])],
  });
  twin.give(turn("one", 90));
  twin.give(turn("two", 90));
  const { lower } = twin.frame().places;
  expect(lower?.at_mm).toEqual([expect.closeTo(0, 9), expect.closeTo(100, 9), 0]);
  // Two quarter turns about z.
  expect(lower?.turn).toEqual([0, 0, expect.closeTo(1, 9), expect.closeTo(0, 9)]);
});

it("a joint stops at its limit, and says so", () => {
  const twin = desk();
  twin.give(turn("hinge", 500));
  expect(twin.frame().joints.hinge).toEqual({ position: 110, held_by: { by: "its_stop" } });
});

it("says which pieces were not checked", () => {
  const { limits } = desk().frame();
  expect(limits).toContain("base has no shape, so whether anything touches it is not checked.");
  const twin = desk({ shapes: { arm: b.box(10, 10, 10), base: b.box(10, 10, 10) } });
  expect(twin.frame().limits).toContain("base and arm meet at a joint, so touching each other is not reported.");
});

it("still measures two boxes that Rapier gives no distance for", () => {
  // The arm meets the lid at 1.533 s, in a place where it once ended the run.
  const touch = (nearer: number) => {
    const twin = b.fromExample({
      shapes: {
        arm: [{ solid: "box", half_mm: [60, 6, 8], at_mm: [60, 0, 0] }],
        lid: [{ solid: "box", half_mm: [50, 2, 35], at_mm: [-50, 2 - nearer, 0] }],
      },
    });
    twin.runTo(3);
    const [first, second] = twin.frame().touches;
    expect(second).toBeUndefined();
    return first?.first.joint?.position ?? Number.NaN;
  };
  expect(Math.abs(touch(0) - touch(0.01))).toBeLessThan(0.05);
});

it("a small piece that sits far from its joint, and lies turned, does not jump over a thin wall", () => {
  const setup = b.plan({
    pieces: { base: b.plain("base"), arm: b.plain("arm"), wall: b.plain("wall") },
    at: { base: [0, 0, 0], arm: [0, 0, 0], wall: [0, 0, 0] },
    joints: [b.turns("shoulder", "base", "arm", [0, 0, 0])],
    // The wall stands at 90 degrees, 0.02 mm thick. The arm's own z axis points along the product's x axis.
    shapes: { arm: b.box(2, 2, 2, [0, 0, 100]), wall: b.box(0.02, 10, 10, [0, 200, 0]) },
  });
  const arm = setup.project.instances.find((i) => i.id === "arm");
  if (!arm) throw new Error("There is no arm.");
  arm.place = { state: "known", at_mm: [100, 0, 0], turn: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
  const twin = new Twin(setup);
  twin.give(turn("shoulder", 170));
  const [touch] = twin.frame().touches;
  expect(touch).toMatchObject({ now: false, times: 1 });
  // Its front is 1.01 mm before the wall, 199 to 201 mm from the axis.
  const meets = 90 - degrees(Math.asin(1.01 / 201));
  expect(Math.abs((touch?.first.joint?.position ?? 0) - meets)).toBeLessThan(0.02);
});

// The rules are in crates/contracts/src/artifact.rs: any sheet, but nothing narrower than a thousandth of its length.
it.each([
  [30, 0.0001],
  [30, 0.01],
  [0.075, 0.075],
])("a solid %d mm wide and %d mm thick, 900 mm from the middle of its part, is found", (wide, thick) => {
  const points_mm = [0, thick].flatMap((x) =>
    [0, wide].flatMap((y) => [0, 50].map((z): [number, number, number] => [900 + x, 900 + y, 900 + z])),
  );
  const twin = b.twin({
    pieces: { base: b.plain("base"), block: b.plain("block"), sheet: b.plain("sheet") },
    at: { base: [0, 0, 0], block: [0, 0, 0], sheet: [300 - 900, -900, -900] },
    joints: [slides("rail", "base", "block")],
    shapes: { block: b.box(10, 10, 10), sheet: [{ solid: "hull", points_mm }] },
  });
  twin.give(turn("rail", 294.9));
  expect(twin.frame().touches).toEqual([]);
  twin.give(turn("rail", 300));
  const [touch] = twin.frame().touches;
  expect(Math.abs((touch?.first.joint?.position ?? 0) - 295)).toBeLessThan(0.05);
});

describe("a shape that is not close to the real part", () => {
  const exact = { past_mm: 0, mesh_mm: 0 };
  const with_ = (arm: { past_mm: number; mesh_mm: number } | undefined) =>
    desk({ closeness: { lid: { past_mm: 0.2, mesh_mm: 0.2 }, ...(arm && { arm }) } }).frame();
  const about = (limits: string[]) => limits.filter((text) => text.includes("arm") && text.includes("shape"));

  it("is trusted up to 0.2 mm either way", () => {
    const { contact_unsure, limits } = with_({ past_mm: 0.2, mesh_mm: 0.2 });
    // The base has no shape at all.
    expect(contact_unsure).toEqual(["base"]);
    expect(about(limits)).toEqual([]);
  });
  it("is named when it reaches too far past the part", () => {
    const { contact_unsure, limits } = with_({ ...exact, past_mm: 9.04 });
    expect(contact_unsure).toEqual(["base", "arm"]);
    expect(about(limits)).toEqual([
      "Do not trust the contacts of arm, or that it touches nothing. The shape that openform uses for it reaches up to 9 mm past the real one, so a touch can be false or too early. Check this by hand, or give the part a simpler shape.",
    ]);
  });
  it("is named when it leaves out too much of the part", () => {
    const { contact_unsure, limits } = with_({ ...exact, mesh_mm: 0.201 });
    expect(contact_unsure).toEqual(["base", "arm"]);
    expect(about(limits)[0]).toContain("leaves out up to 0.2 mm of the real one, so a touch can be missed or too late");
  });
  it("is not trusted when nobody knows how close it is", () => {
    const { contact_unsure, limits } = with_(undefined);
    expect(contact_unsure).toEqual(["base", "arm"]);
    expect(about(limits)[0]).toContain("Nobody knows how close the shape that openform uses for arm is");
  });
  it("refuses a figure that cannot be", () => {
    for (const past_mm of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => with_({ ...exact, past_mm })).toThrow("How far the shape of arm is off must be 0 mm or more");
    }
  });
  it("counts a piece without a place too", () => {
    const { contact_unsure } = desk({
      at: { base: [0, 0, 0], arm: [0, 60, 0] },
      joints: [b.turns("shoulder", "base", "arm", [0, 60, 0])],
      closeness: { arm: exact, lid: exact },
    }).frame();
    expect(contact_unsure).toEqual(["base", "lid"]);
  });
});

it("two pieces on one joint do not share how far they swing", () => {
  // The first is close to the joint and hardly moves. The second is far out, and passes a sheet 0.02 mm thick.
  const twin = b.twin({
    pieces: {
      base: b.plain("base"),
      arm: b.plain("arm"),
      inner: b.plain("small"),
      outer: b.plain("small"),
      sheet: b.plain("sheet"),
    },
    at: { base: [0, 0, 0], arm: [0, 0, 0], inner: [3, 0, 0], outer: [200, 0, 0], sheet: [0, 200, 0] },
    joints: [
      b.turns("shoulder", "base", "arm", [0, 0, 0]),
      ...["inner", "outer"].map((id) => ({
        id,
        name: id,
        parent: "arm",
        child: id,
        moves: { motion: "fixed" as const },
      })),
    ],
    shapes: { small: b.box(2, 0.02, 2), sheet: b.box(0.02, 10, 10) },
  });
  twin.give(turn("shoulder", 170));
  expect(twin.frame().touches).toMatchObject([{ pieces: ["outer", "sheet"], now: false, times: 1 }]);
});
