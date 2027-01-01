// What the twin says of a clash, and the changes that it offers against it.
import type { InstanceId, Project } from "@openform/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { clashes } from "../src/clash.ts";
import {
  type Fixes,
  findFixes as fixesOf,
  lookAtSize,
  type Resized,
  search,
  trySize,
  withRecords,
} from "../src/fixes.ts";
import { loadContact, type Setup, type Shapes, Twin } from "../src/index.ts";
import * as b from "./build.ts";

beforeAll(loadContact);

const DAY = "2026-12-27";
const findFixes = (setup: Setup, pieces: [InstanceId, InstanceId], day: string) => fixesOf(search(setup, pieces), day);
const exact = (shapes: Shapes) => Object.fromEntries(Object.keys(shapes).map((id) => [id, { past_mm: 0, mesh_mm: 0 }]));
const run = (setup: Setup) => {
  const twin = new Twin(setup);
  twin.runTo(setup.simulation.seconds);
  return clashes(setup.project, twin.frame());
};
const slides = (id: string, parent: string, child: string, axis: [number, number, number] = [1, 0, 0]) =>
  b.turns(id, parent, child, [0, 0, 0], {
    moves: {
      motion: "slides",
      axis,
      lowest: b.is(0, "mm"),
      highest: b.is(100, "mm"),
      friction: b.nobodyKnows,
      to_start: b.nobodyKnows,
    },
  });
const works = ({ fixes }: Fixes) => fixes.filter((f) => f.works);

/** The arm turns about x 0, y 34, and its near end is 40 mm from there. The lid lies above it. */
const ARM = { arm: b.box(120, 12, 16, [60, 0, 0]), base: b.box(40, 20, 40) };
const desk = (lid: Shapes[string], more: Partial<Setup> = {}) => {
  const shapes = { ...ARM, lid };
  return b.exampleSetup({ shapes, closeness: exact(shapes), ...more });
};

describe("the desk arm and its lid", () => {
  const setup = () => desk(b.box(100, 4, 70, [0, 20, 0]));
  // The lid's underside is at y 78 and its far edge at x 50. The arm's upper side is 6 mm above its middle.
  // It meets the edge when 50 sin(a) + 6 = 44 cos(a), as seen from the axis.
  const meets = (Math.atan2(44, 50) - Math.asin(6 / Math.hypot(44, 50))) * (180 / Math.PI);

  it("says what hits what, when, where and how far", () => {
    const [clash, ...others] = run(setup());
    expect(others).toEqual([]);
    expect(clash?.joint?.joint_id).toBe("shoulder-turn");
    expect(Math.abs((clash?.joint?.position ?? 0) - meets)).toBeLessThan(0.1);
    expect(clash?.text).toMatch(/^Arm hits Lid after 0\.5\d* s, when Shoulder is at 36\.\d degrees\.$/);
    expect(clash?.at_mm[0]).toBeCloseTo(50, 0);
    expect(clash?.at_mm[1]).toBeCloseTo(78, 0);
    expect(clash?.more).toMatch(/^They meet at x .*, y .*, z .* mm\. They go at least .* mm into each other\./);
    expect(clash).not.toHaveProperty("unsure");
  });

  it("offers a move that a new run finds clean, and says what nobody checked", () => {
    const before = setup();
    const kept = JSON.stringify(before);
    const [fix, ...more] = works(findFixes(before, ["arm", "lid"], DAY));
    // Looking for a fix changes nothing.
    expect(JSON.stringify(before)).toBe(kept);
    expect(more).toEqual([]);
    // Sideways is the shortest: half of 70 mm and half of 16, and 1 mm of room.
    expect(fix).toMatchObject({
      kind: "move_piece",
      text: "Move Lid 44 mm in the +z direction.",
      changes: [{ what: "Place of Lid", before: "x 0, y 60, z 0 mm", after: "x 0, y 60, z 44 mm" }],
      tried: { clashes: [], new_problems: [], contact_unsure: expect.not.arrayContaining(["arm", "lid"]) },
    });
    expect(fix?.look_at.join()).toContain("does not check whether it still fits there");
    const after = { ...before, project: withRecords(before.project, fix?.records ?? []) };
    expect(run(after)).toEqual([]);
    // No further than it has to: 1.5 mm less and they are closer than the room, 2 mm less and they touch.
    const less = structuredClone(after);
    const lid = less.project.instances.find((i) => i.id === "lid");
    if (lid?.place.state === "known") lid.place.at_mm[2] -= 2;
    expect(run(less)).toHaveLength(1);
  });

  it("does not call a stop a fix while the sketch pushes the servo against it", () => {
    const stop = findFixes(setup(), ["lid", "arm"], DAY).fixes.find((f) => f.kind === "stop_joint");
    expect(stop?.works).toBe(false);
    expect(stop?.why_not).toContain("Shoulder is at its stop");
    expect(stop?.tried.clashes).toEqual([]);
    const [change] = stop?.changes ?? [];
    expect(change?.before).toBe("135 degrees");
    const at = Number.parseFloat(change?.after ?? "");
    // 1 mm of room at 66 mm from the axis is about 0.9 degrees.
    expect(at).toBeGreaterThan(meets - 2);
    expect(at).toBeLessThan(meets - 0.8);
    expect(stop?.look_at[0]).toContain(`change the sketch so that Shoulder servo goes no further than ${at} degrees`);
    expect(stop?.records).toMatchObject([
      { record: "joint", value: { moves: { highest: { evidence: { supplied_by: "openform", date: DAY } } } } },
    ]);
  });

  it("says how far the motor may go, and not the joint, where a gear is between them", () => {
    const first = setup();
    const joints = first.project.joints.map((j) => ({
      ...j,
      ...(j.driven_by && { driven_by: { ...j.driven_by, ratio: 0.5, offset: 10 } }),
    }));
    const { fixes } = findFixes({ ...first, project: { ...first.project, joints } }, ["arm", "lid"], DAY);
    const stop = fixes.find((f) => f.kind === "stop_joint");
    const at = Number.parseFloat(stop?.changes[0]?.after ?? "");
    expect(stop?.look_at[0]).toContain(`Shoulder servo goes no further than ${(at - 10) * 2} degrees`);
  });

  it("gives the motor's limit in degrees, also where it slides the arm", () => {
    const first = setup();
    const joints = first.project.joints.map((j) => {
      if (!j.driven_by) return j;
      // Half a millimetre up for each degree.
      const { moves } = slides(j.id, j.parent, j.child, [0, 1, 0]);
      return { ...j, moves, driven_by: { ...j.driven_by, ratio: 0.5, offset: 0 } };
    });
    const { fixes } = findFixes({ ...first, project: { ...first.project, joints } }, ["arm", "lid"], DAY);
    const stop = fixes.find((f) => f.kind === "stop_joint");
    // The arm's upper side is at y 40, and the lid's underside at y 78. The last place
    // that the run saw with 1 mm of room is a little under 37 mm.
    expect(stop?.text).toBe("Stop Shoulder at 36.5 mm.");
    expect(stop?.look_at[0]).toContain("Shoulder servo goes no further than 73 degrees");
  });

  it("is judged the same where the lid blocks the arm, though the servo stalls there too", () => {
    const first = setup();
    const blocks = { ...first, simulation: { ...first.simulation, contact: "blocks" as const } };
    const { fixes } = findFixes(blocks, ["arm", "lid"], DAY);
    expect(fixes.map((f) => [f.text, f.works])).toEqual([
      ["Move Lid 44 mm in the +z direction.", true],
      [expect.stringMatching(/^Stop Shoulder at 3\d(\.5)? degrees\.$/), false],
    ]);
  });

  it("is worked out from where the arm would go, and not from where the lid holds it", () => {
    // A lid too deep to push aside and too thick to go under the arm, so it goes up, past the arm's end.
    const first = desk(b.box(100, 80, 400, [0, 58, 0]));
    const blocks = { ...first, simulation: { ...first.simulation, contact: "blocks" as const } };
    const [move] = findFixes(blocks, ["arm", "lid"], DAY).fixes;
    // The far corner of the arm goes round at 160.1 mm from the axis, at y 34. The lid begins at y 78.
    expect(move).toMatchObject({ text: "Move Lid 117.5 mm in the +y direction.", works: true });
  });

  it("leaves more room for a shape that is less exact, and says when it is too rough to trust", () => {
    const first = setup();
    const lid = { past_mm: 0, mesh_mm: 0.6 };
    const { fixes } = findFixes({ ...first, closeness: { ...first.closeness, lid } }, ["arm", "lid"], DAY);
    expect(fixes[0]?.text).toBe("Move Lid 45 mm in the +z direction.");
    expect(fixes[0]?.look_at.join()).toContain("This may be wrong, because the shape that openform uses for Lid");
  });
});

describe("a fix", () => {
  const fixed = (parent: string, child: string) =>
    b.turns(`${child}-on-${parent}`, parent, child, [0, 0, 0], { moves: { motion: "fixed" } });
  /** A box slides 50 mm along x, into a wall that is 4 mm thick and 20 mm high. */
  const rail = (more: Partial<b.Plan> = {}) => {
    const shapes = { box: b.box(10, 10, 10), wall: b.box(4, 20, 60), ...more.shapes };
    return b.plan({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [40, 0, 0] },
      held: ["base"],
      joints: [slides("rail", "base", "box"), fixed("base", "wall")],
      closeness: exact(shapes),
      run: {
        seconds: 1,
        inputs: [{ at_seconds: 0.5, input: { input: "move_joint", joint: { joint_id: "rail", position: 50 } } }],
      },
      ...more,
      shapes,
    });
  };

  it("goes the shortest way that has room for the whole run, not only for the clash", () => {
    // Up and down take 16 mm. To more x it takes 18 (the box ends at 55, and the wall begins at 38), and to less x more.
    const { fixes } = findFixes(rail(), ["box", "wall"], DAY);
    expect(fixes.map((f) => f.text)).toEqual(["Move wall 16 mm in the +y direction.", "Stop rail at 32 mm."]);
    // No motor pushes against this stop, so it is a fix too.
    expect(fixes.every((f) => f.works)).toBe(true);
  });

  it("does not bring them together again where they were apart", () => {
    // The box starts 40 mm above the wall and goes through it to 60 mm below. A wall just above
    // where they first met would be in the way of the start.
    const down = slides("rail", "base", "box");
    if (down.moves.motion === "slides") {
      down.moves.axis = [0, -1, 0];
      down.moves.highest = b.is(100, "mm");
    }
    const setup = rail({
      at: { base: [0, 0, 0], box: [0, 40, 0], wall: [0, 0, 0] },
      joints: [down, fixed("base", "wall")],
      shapes: { box: b.box(10, 10, 10), wall: b.box(200, 10, 200) },
      run: {
        seconds: 1,
        inputs: [{ at_seconds: 0.5, input: { input: "move_joint", joint: { joint_id: "rail", position: 100 } } }],
      },
    });
    expect(findFixes(setup, ["box", "wall"], DAY).fixes[0]).toMatchObject({
      text: "Move wall 51 mm in the +y direction.",
      works: true,
    });
  });

  it("says first which one moves, whatever their ids are", () => {
    const setup = rail({
      pieces: { base: b.plain("base"), truck: b.plain("truck"), pole: b.plain("pole") },
      at: { base: [0, 0, 0], truck: [0, 0, 0], pole: [40, 0, 0] },
      joints: [slides("rail", "base", "truck"), fixed("base", "pole")],
      shapes: { truck: b.box(10, 10, 10), pole: b.box(4, 20, 60) },
    });
    expect(run(setup)[0]?.text).toBe("truck hits pole after 0.5 s, when rail is at 33 mm.");
  });

  it("is not one while the two still meet later in the run", () => {
    // First the box goes to the wall, and then the wall comes to the box.
    const back = slides("push", "base", "wall");
    if (back.moves.motion === "slides") back.moves.axis = [-1, 0, 0];
    const hand = (at_seconds: number, joint_id: string, position: number) => ({
      at_seconds,
      input: { input: "move_joint" as const, joint: { joint_id, position } },
    });
    const setup = rail({
      joints: [slides("rail", "base", "box"), back],
      run: { seconds: 1, inputs: [hand(0.2, "rail", 50), hand(0.6, "push", 20)] },
    });
    const { fixes, none } = findFixes(setup, ["box", "wall"], DAY);
    expect(fixes).toMatchObject([{ text: "Stop rail at 32 mm.", works: false }]);
    expect(fixes[0]?.why_not).toMatch(/^wall hits box after 0\.6 s/);
    expect(none).toContain("found no change that fixes this by itself");
  });

  it("is not one that makes another clash", () => {
    // Above the wall is a part that the box does not touch, and the wall would.
    const shapes = { post: b.box(4, 4, 60) };
    const crowded = rail({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall"), post: b.plain("post") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [40, 0, 0], post: [40, 26, 0] },
      joints: [slides("rail", "base", "box"), fixed("base", "wall"), slides("other", "base", "post")],
      shapes,
    });
    expect(works(findFixes(crowded, ["box", "wall"], DAY))[0]?.text).toBe("Move wall 16 mm in the -y direction.");
  });

  it("does not put it inside a piece that stands still too, which no run can see", () => {
    // Above the wall is a post, and below it a beam that touches it already. The wall is let 2 mm into
    // a long plate, which is how it is meant to be. All are fixed.
    const crowded = (post: number) =>
      rail({
        pieces: Object.fromEntries(["base", "box", "wall", "post", "beam", "plate"].map((id) => [id, b.plain(id)])),
        at: {
          base: [0, 0, 0],
          box: [0, 0, 0],
          wall: [40, 0, 0],
          post: [40, post, 0],
          beam: [40, -12, 0],
          plate: [40, 0, -30],
        },
        joints: [
          slides("rail", "base", "box"),
          fixed("base", "wall"),
          fixed("base", "post"),
          fixed("base", "beam"),
          fixed("base", "plate"),
        ],
        shapes: { post: b.box(4, 4, 60), beam: b.box(4, 4, 60), plate: b.box(200, 200, 4) },
      });
    const first = (post: number) => works(findFixes(crowded(post), ["box", "wall"], DAY))[0]?.text;
    expect(first(26)).toBe("Move wall 18 mm in the +x direction.");
    // Just touching where it ends is no clash.
    expect(first(28)).toBe("Move wall 16 mm in the +y direction.");
  });

  it("takes along what hangs on the piece, and the line that it turns about", () => {
    const setup = rail({
      pieces: { base: b.plain("base"), box: b.plain("box"), wall: b.plain("wall"), flap: b.plain("flap") },
      at: { base: [0, 0, 0], box: [0, 0, 0], wall: [40, 0, 0], flap: [40, 10, 0] },
      joints: [slides("rail", "base", "box"), fixed("base", "wall"), b.turns("hinge", "wall", "flap", [40, 10, 0])],
    });
    const [fix] = works(findFixes(setup, ["box", "wall"], DAY));
    const after: Project = withRecords(setup.project, fix?.records ?? []);
    expect(after.instances.find((i) => i.id === "flap")?.place).toMatchObject({ at_mm: [40, 26, 0] });
    expect(after.joints.find((j) => j.id === "hinge")?.moves).toMatchObject({ about_mm: [40, 26, 0] });
    expect(after.instances.find((i) => i.id === "box")).toEqual(setup.project.instances.find((i) => i.id === "box"));
    expect(fix?.changes.map((c) => c.what)).toEqual(["Place of wall", "Place of flap"]);
  });

  it("never moves what is held or what a joint moves, and says when there is none", () => {
    // The box begins inside the wall, so there is nowhere to stop it before that either.
    const setup = rail({
      at: { base: [0, 0, 0], box: [36, 0, 0], wall: [40, 0, 0] },
      held: ["base", "wall"],
      joints: [slides("rail", "base", "box")],
    });
    const { fixes, none } = findFixes(setup, ["box", "wall"], DAY);
    expect(fixes).toEqual([]);
    expect(none).toContain("found no change that fixes this by itself");
  });

  it("is not looked for where nothing touches", () => {
    const { fixes, none } = findFixes(rail(), ["base", "box"], DAY);
    expect(fixes).toEqual([]);
    expect(none).toBe("base and box do not touch in this run, so there is nothing to fix.");
  });
});

describe("another size of a part", () => {
  const LID = (up: number): Shapes[string] => b.box(100, 4, 70, [0, up, 0]);
  const before = desk(LID(20));
  const sized = (solids: Shapes[string], id = "lid"): Resized => {
    const part = before.project.parts.find((p) => p.id === id);
    if (!part) throw new Error("The example has no such part.");
    return { part, solids, closeness: { past_mm: 0, mesh_mm: 0 }, size: "Height", before: "20 mm", after: "57.3 mm" };
  };
  let from: ReturnType<typeof search>;
  beforeAll(() => {
    from = search(before, ["arm", "lid"]);
  });

  // The arm turns about y 34 and reaches from 40 to 160 mm from there, and 6 mm to each side.
  // Straight up, it is under the lid, whose underside is at y 58 when it is not raised.
  const NEEDS = 34 + Math.hypot(160, 6) + 1 - 58;

  it("is enough once the arm's furthest corner passes with 1 mm of room", () => {
    expect(lookAtSize(from, sized(LID(NEEDS + 0.05)))).toEqual({ enough: true, inside: false });
    expect(lookAtSize(from, sized(LID(NEEDS - 0.05))).enough).toBe(false);
    // Where the surface lies further out than the solids, it needs that much more.
    const rough = { ...sized(LID(NEEDS + 0.05)), closeness: { past_mm: 0, mesh_mm: 0.1 } };
    expect(lookAtSize(from, rough).enough).toBe(false);
  });

  it("is only a fix when a whole run with it is clean", () => {
    const fix = trySize(from, sized(LID(140)));
    expect(fix).toMatchObject({
      kind: "resize_part",
      text: 'Change "Height" of Lid from 20 mm to 57.3 mm.',
      changes: [{ what: "Height of Lid", before: "20 mm", after: "57.3 mm" }],
      records: [],
      works: true,
      tried: { clashes: [], new_problems: [] },
    });
    expect(fix.look_at.join()).toContain("not at how it looks or how it is held");
    const less = trySize(from, sized(LID(40)));
    expect(less.works).toBe(false);
    expect(less.why_not).toMatch(/^Arm hits Lid after/);
  });

  it("runs with the new weight of a part that moves", () => {
    const small = sized(b.box(20, 12, 16, [10, 0, 0]), "arm");
    const heavy = { ...small, part: b.weighs(small.part, 40, [10, 0, 0], [1, 1, 1]) };
    expect(trySize(from, small).look_at.join()).toContain("check that it still reaches what it has to");
    expect(trySize(from, sized(LID(140))).look_at.join()).not.toContain("still reaches");
    expect(trySize(from, small).why_not ?? "").not.toContain("stalls");
    const fix = trySize(from, heavy);
    expect(fix.works).toBe(false);
    expect(fix.why_not).toMatch(/stalls|tip over/);
  });

  it("sees a part grow into one that it is joined to, and not one that was in it before", () => {
    // The base's top is at y 10, and the lid's place at y 60. The arm is 8 mm to each side, so it passes the leg.
    const legs = (down: number): Shapes[string] => [...LID(140), ...b.box(4, 100 + down, 4, [0, 0, 15])];
    expect(lookAtSize(from, sized(legs(0))).inside).toBe(false);
    expect(lookAtSize(from, sized(legs(4))).inside).toBe(true);
    const joined = search(desk(legs(4)), ["arm", "lid"]);
    expect(lookAtSize(joined, sized(legs(4))).inside).toBe(false);
    expect(lookAtSize(joined, sized(legs(8))).inside).toBe(true);
  });

  it("sees it also when they only meet while the joint between them moves", () => {
    // The servo's top is 20 mm under the line that the arm turns about. What sticks out
    // behind that line lies flat at first, and points down once the arm is up.
    const shapes = { ...ARM, lid: LID(20), servo: b.box(20, 8, 20) };
    const above = search(desk(LID(20), { shapes, closeness: exact(shapes) }), ["arm", "lid"]);
    const tail = (mm: number) => sized(b.box(20 + mm, 12, 16, [-30 - mm / 2, 0, 0]), "arm");
    expect(lookAtSize(above, tail(15))).toEqual({ enough: true, inside: false });
    expect(lookAtSize(above, tail(30))).toEqual({ enough: true, inside: true });
    // No run sees that, because it does not look at pieces that meet at a joint.
    expect(trySize(above, tail(30)).tried.clashes.map((c) => c.pieces)).not.toContainEqual(["arm", "shoulder"]);
  });
});
