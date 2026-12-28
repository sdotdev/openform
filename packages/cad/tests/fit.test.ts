import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type Engine, loadEngine, loadManifold } from "../src/engine.ts";
import { fit } from "../src/fit.ts";
import { CadClient, type FitPair, type Point } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
let engine: Engine;
let cad: Engine["cad"];
beforeAll(async () => {
  engine = await loadEngine(1024, readFileSync(createRequire(import.meta.url).resolve("replicad-opencascadejs/wasm")));
  ({ cad } = engine);
}, 60_000);
type Shape = InstanceType<typeof cad.Solid>;
type Unit = "MM" | "INCH";
const stepOf = async (shape: Shape | Shape[], unit: Unit = "MM") =>
  new Uint8Array(
    await cad
      .exportSTEP(
        [shape].flat().map((shape, i) => ({ shape, name: `Part ${i}` })),
        { unit },
      )
      .arrayBuffer(),
  );
interface At {
  at?: Point;
  turn?: number[];
}
const STILL = [0, 0, 0, 1];
/** Two pieces: the first stands still, the second is placed. */
async function two(a: Shape | Shape[], b: Shape | Shape[], { at = [0, 0, 0], turn = STILL }: At = {}, still: At = {}) {
  const parts = [{ bytes: await stepOf(a) }, { bytes: await stepOf(b) }];
  const place = [
    { id: "a", part: 0, at_mm: still.at ?? ([0, 0, 0] as Point), turn: still.turn ?? STILL },
    { id: "b", part: 1, at_mm: at, turn },
  ];
  const one = await client.run({ job: "fit", parts, pieces: place });
  // Which of the two comes first makes no difference.
  const other = await client.run({ job: "fit", parts, pieces: [...place].reverse() });
  expect(other.pairs.map((p) => p.fit)).toEqual(one.pairs.map((p) => p.fit));
  return one;
}
const only = ({ pairs }: { pairs: FitPair[] }) => {
  expect(pairs).toHaveLength(1);
  return pairs[0] as FitPair;
};
/** A tenth of what counts as touching. The answers have to be right to this. */
const RIGHT = 4; // digits, so 0.00005

const box = (x: number, y: number, z: number) => cad.makeBaseBox(x, y, z) as Shape; // stands on z = 0
const rod = (r: number, h: number) => cad.makeCylinder(r, h) as Shape;
const plate = (hole: number) => box(40, 40, 10).cut(rod(hole, 10)) as Shape;
/** A turn around z. */
const around = (degrees: number) => [0, 0, Math.sin((degrees * Math.PI) / 360), Math.cos((degrees * Math.PI) / 360)];

test("a pin in a hole has the gap that their radii leave", async () => {
  const pair = only(await two(plate(5.05), rod(5, 10)));
  if (pair.fit !== "apart") return expect.fail(pair.fit);
  expect(pair.gap_mm).toBeCloseTo(0.05, RIGHT);
  const [on_plate, on_pin] = pair.at_mm.map(([x, y]) => Math.hypot(x, y));
  expect(on_plate).toBeCloseTo(5.05, RIGHT);
  expect(on_pin).toBeCloseTo(5, RIGHT);
  // To one side, the gap on that side is smaller by as much.
  const aside = only(await two(plate(5.05), rod(5, 10), { at: [0.03, 0, 0] }));
  expect(aside).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(0.02, RIGHT) });
});

test("a pin that is too thick overlaps by a known volume, and it is said where", async () => {
  const pair = only(await two(plate(5), rod(5.05, 30), { at: [0, 0, -10] }));
  if (pair.fit !== "overlap") return expect.fail(pair.fit);
  expect(pair.shared_mm3).toBeCloseTo(Math.PI * (5.05 ** 2 - 5 ** 2) * 10, 3);
  expect(pair.thick_mm).toBeCloseTo(0.05, 2);
  expect(pair.box_mm.min[2]).toBeCloseTo(0, 3);
  expect(pair.box_mm.max[2]).toBeCloseTo(10, 3);
  expect(pair.box_mm.max[0]).toBeCloseTo(5.05, 3);
});

test("pieces whose faces meet touch, and do not overlap", async () => {
  expect(only(await two(box(10, 10, 10), box(6, 6, 6), { at: [0, 0, 10] })).fit).toBe("touch");
  // Also where the same surface is on both, all around.
  expect(only(await two(plate(5), rod(5, 10))).fit).toBe("touch");
  // Along an edge.
  expect(only(await two(box(10, 10, 10), box(10, 10, 10), { at: [10, 0, 10] })).fit).toBe("touch");
});

test("half of the tolerance is still a touch, and twice of it is not, on both sides", async () => {
  const at = (z: number) => two(box(10, 10, 10), box(6, 6, 6), { at: [0, 0, 10 + z] }).then((f) => only(f).fit);
  expect(await at(0.0005)).toBe("touch");
  expect(await at(-0.0005)).toBe("touch");
  expect(await at(0.002)).toBe("apart");
  expect(await at(-0.002)).toBe("overlap");
});

test("turned and moved pieces are compared where they stand", async () => {
  // A square of 10 with a corner ahead reaches 7.0711, so 0.0289 is left to a wall at 7.1.
  const pair = only(await two(box(10, 10, 10), box(2, 20, 10), { at: [8.1, 0, 0] }, { turn: around(45) }));
  expect(pair).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(7.1 - Math.SQRT2 * 5, RIGHT) });
  // The same two, taken together to somewhere else and turned: the answer stays.
  const [c, s] = [Math.cos(0.7), Math.sin(0.7)];
  const spin = [0, 0, Math.sin(0.35), Math.cos(0.35)];
  const both = 45 + (0.7 * 180) / Math.PI;
  const moved = only(
    await two(
      box(10, 10, 10),
      box(2, 20, 10),
      { at: [300 + 8.1 * c, -70 + 8.1 * s, 12], turn: spin },
      { at: [300, -70, 12], turn: around(both) },
    ),
  );
  expect(moved).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(7.1 - Math.SQRT2 * 5, RIGHT) });
});

test("a piece that is wholly inside another is an overlap, and one in a hollow is not", async () => {
  const inside = only(await two(box(20, 20, 20), box(4, 4, 4), { at: [0, 0, 8] }));
  expect(inside).toMatchObject({ fit: "overlap", shared_mm3: expect.closeTo(64, 3) });
  const hollow = box(20, 20, 20).cut(box(10, 10, 10).translate([0, 0, 5]) as Shape) as Shape;
  const loose = only(await two(hollow, box(4, 4, 4), { at: [0, 0, 6] }));
  expect(loose).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(1, RIGHT) });
});

test("every body of a part counts, and a part in inches has its true size", async () => {
  const pair = only(
    await two([box(2, 2, 2), box(2, 2, 2).translate([10, 0, 0]) as Shape], box(2, 2, 2), { at: [10, 0, 1] }),
  );
  expect(pair).toMatchObject({ fit: "overlap", shared_mm3: expect.closeTo(4, 4) });
  // Two bodies that are both in the other piece by 1 mm, and two that are clear of it by 1 and by 3.
  const legs = [box(2, 2, 2), box(2, 2, 2).translate([10, 0, 0]) as Shape];
  const sunk = only(await two(legs, box(40, 40, 3), { at: [0, 0, -2] }));
  expect(sunk).toMatchObject({ fit: "overlap", shared_mm3: expect.closeTo(8, 4) });
  const uneven = [box(2, 2, 2), box(2, 2, 2).translate([10, 0, 2]) as Shape];
  const clear = only(await two(uneven, box(40, 40, 3), { at: [0, 0, -4] }));
  expect(clear).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(1, RIGHT) });
  const pieces = [0, 25.5].map((x, i) => ({ id: `${i}`, part: 0, at_mm: [x, 0, 0] as Point, turn: STILL }));
  const near = { fit: "apart", gap_mm: expect.closeTo(0.1, RIGHT) };
  const inch = await stepOf(box(1, 1, 1), "INCH");
  expect(only(await client.run({ job: "fit", parts: [{ bytes: inch }], pieces }))).toMatchObject(near);
  // A file that names no unit, and a person who did.
  const none = new TextDecoder()
    .decode(await stepOf(box(1, 1, 1)))
    .replace(
      /LENGTH_UNIT\(\)\s*NAMED_UNIT\(\*\)\s*SI_UNIT\(\.MILLI\.,\.METRE\.\)/g,
      "NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.)",
    );
  const bytes = new TextEncoder().encode(none);
  expect(only(await client.run({ job: "fit", parts: [{ bytes, unit_mm: 25.4 }], pieces }))).toMatchObject(near);
  const unsaid = await client.run({ job: "fit", parts: [{ bytes }], pieces });
  expect(unsaid.not_checked.map((n) => n.why)).toEqual(Array(2).fill(expect.stringContaining("which unit")));
});

test("a ball beside a ball, where no face is flat", async () => {
  const ball = cad.makeSphere(10) as Shape;
  const at = (x: number) => two(ball, ball, { at: [x, 0, 0], turn: around(20) }).then(only);
  expect(await at(20.05)).toMatchObject({ fit: "apart", gap_mm: expect.closeTo(0.05, RIGHT) });
  const lens = (Math.PI * (4 * 10 + 19) * (2 * 10 - 19) ** 2) / 12;
  expect(await at(19)).toMatchObject({ fit: "overlap", shared_mm3: expect.closeTo(lens, 3) });
});

test("what is far is counted, and what was not checked is named with the reason", async () => {
  const stl = new Uint8Array(await box(5, 5, 5).blobSTL({ binary: true }).arrayBuffer());
  const parts = [
    { bytes: await stepOf(box(5, 5, 5)) },
    { bytes: stl },
    { bytes: new TextEncoder().encode("ISO-10303-21;") },
  ];
  const place = (id: string, part: number, x: number) => ({ id, part, at_mm: [x, 0, 0] as Point, turn: STILL });
  const pieces = [place("a", 0, 0), place("b", 0, 8), place("c", 0, 100), place("d", 1, 0), place("e", 2, 0)];
  const found = await client.run({ job: "fit", parts, pieces });
  expect(found.pairs).toMatchObject([{ pieces: ["a", "b"], fit: "apart", gap_mm: expect.closeTo(3, RIGHT) }]);
  expect(found.far).toBe(2);
  expect(found.not_checked).toEqual([
    { piece: "d", why: expect.stringContaining("Only triangles") },
    { piece: "e", why: expect.stringContaining("STEP") },
  ]);
  const near = await client.run({ job: "fit", parts, pieces: pieces.slice(0, 3), near_mm: 1000 });
  expect(near.pairs).toHaveLength(3);
});

test("a place that is not possible is refused", async () => {
  const parts = [{ bytes: await stepOf(box(5, 5, 5)) }];
  const with_turn = (turn: number[]) =>
    client.run({ job: "fit", parts, pieces: [{ id: "a", part: 0, at_mm: [0, 0, 0], turn }] });
  await expect(with_turn([0, 0, 0, Number.NaN])).rejects.toThrow("not possible");
  await expect(with_turn([0, 0, 0, 0])).rejects.toThrow("not possible");
});

test("when the engine finds nothing where two pieces are in each other, there is no answer", async () => {
  const parts = [{ bytes: await stepOf(box(10, 10, 10)) }];
  const wasm = await loadManifold();
  const asked = (changed: Partial<Engine["oc"]>, x = 4) => {
    const oc = new Proxy(engine.oc, { get: (oc, name) => Reflect.get(changed, name) ?? Reflect.get(oc, name) });
    const pieces = [0, x].map((x, i) => ({ id: `${i}`, part: 0, at_mm: [x, 0, 0] as Point, turn: STILL }));
    return only(fit({ ...engine, oc }, wasm, { parts, pieces })).fit;
  };
  expect(asked({})).toBe("overlap");
  // The way it fails: it hands back what it was given, as if the two were far from each other.
  let far = box(1, 1, 1).translate([900, 0, 0]).wrapped;
  const { BRepAlgoAPI_Common: Common, BRepAlgoAPI_Cut: Cut, BRepExtrema_DistShapeShape: Dist } = engine.oc;
  const blind = {
    BRepAlgoAPI_Common: class {
      constructor(a: Shape["wrapped"], _: unknown, range: never) {
        // biome-ignore lint/correctness/noConstructorReturn: it stands for a class of the engine
        return new Common(a, far, range);
      }
    },
    BRepAlgoAPI_Cut: class {
      constructor(a: Shape["wrapped"], _: unknown, range: never) {
        // biome-ignore lint/correctness/noConstructorReturn: it stands for a class of the engine
        return new Cut(a, far, range);
      }
    },
  } as unknown as Partial<Engine["oc"]>;
  expect(asked(blind)).toBe("not_checked");
  // Only one of the two is wrong.
  expect(asked({ BRepAlgoAPI_Cut: blind.BRepAlgoAPI_Cut as never })).toBe("not_checked");
  // More than there is, but the two agree with each other.
  const more = box(10, 10, 10).translate([1, 0, 0]).wrapped;
  far = more;
  expect(asked(blind)).toBe("not_checked");
  // A gap where there is another.
  class Wide {
    constructor() {
      // biome-ignore lint/correctness/noConstructorReturn: it stands for a class of the engine
      return Object.assign(new Dist(), { Value: () => 0.5 });
    }
  }
  expect(asked({ BRepExtrema_DistShapeShape: Wide as never }, 13)).toBe("not_checked");
});
