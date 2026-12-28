import type { Made, Size } from "@openform/cad";
import { example } from "@openform/contracts/example";
import type { Fix, Resized } from "@openform/twin";
import { expect, it } from "vitest";
import { askedSizes, type Changed, findSizes, type Shaper } from "./sizes";

const size = (id: string, value: number, min: number, max: number, unit: Size["unit"] = "mm"): Size => ({
  id,
  label: id,
  value,
  min,
  max,
  unit,
});
const refused = () => Object.assign(new Error("No such part."), { kind: "refused" });

/** Parts that are only their sizes, and a twin that a test decides for. */
function make(
  parts: Record<string, { sizes: Size[]; changed?: Changed }>,
  enough: (part: string, sizes: Changed) => boolean,
  more: {
    inside?: (sizes: Changed) => boolean;
    works?: (sizes: Changed) => boolean;
    build?: (s: Changed) => void;
  } = {},
) {
  const built: Changed[] = [];
  const runs: string[] = [];
  const shapeOf = (sizes: Changed) =>
    ({ contact: { solids: [sizes], past_mm: 0, mesh_mm: 0 }, geometry: {}, view: {} }) as unknown as Made;
  const sizesOf = (resized: Resized) => resized.solids[0] as unknown as Changed;
  const shaper: Shaper = {
    sized: async (id) => {
      const part = parts[id];
      return (
        part && {
          sizes: part.sizes,
          changed: part.changed ?? {},
          make: async (changed) => {
            more.build?.(changed);
            built.push(changed);
            return shapeOf(changed);
          },
        }
      );
    },
    save: async () => undefined,
    saved: async () => ({}),
  };
  const client = {
    lookAtSize: async (_: unknown, one: Resized) => ({
      enough: enough(one.part.id, sizesOf(one)),
      inside: more.inside?.(sizesOf(one)) ?? false,
    }),
    trySize: async (_: unknown, one: Resized) => {
      runs.push(`${one.part.id} ${one.size} ${one.before} ${one.after}`);
      return { text: one.after, works: more.works?.(sizesOf(one)) ?? true } as Fix;
    },
  };
  const stop = new AbortController();
  const find = () => findSizes(example, ["arm", "lid"], shaper, client, () => {}, stop.signal);
  return { find, built, shaper, runs, stop };
}

it("finds the smallest step that is enough, up and down, and keeps the sizes that were changed before", async () => {
  const up = make(
    { lid: { sizes: [size("height", 60, 40, 150)], changed: { width: 7 } } },
    (_, s) => (s.height ?? 0) > 107.1,
  );
  const { offers, tried } = await up.find();
  expect(up.runs).toEqual(["lid height 60 mm 107.5 mm"]);
  expect(offers).toMatchObject([
    { works: true, size: { part_id: "lid", before: { width: 7 }, after: { width: 7, height: 107.5 } } },
  ]);
  expect(tried).toEqual(["Lid"]);
  expect(up.built.every((s) => s.width === 7)).toBe(true);
  // Halving 180 steps takes 8 looks, and one at each end.
  expect(up.built.length).toBeLessThanOrEqual(10);

  // A size that lies between two steps, and limits that do too.
  const down = make({ lid: { sizes: [size("depth", 10.3, 0.2, 10.4)] } }, (_, s) => (s.depth ?? 99) <= 8.2);
  await down.find();
  expect(down.runs).toEqual(["lid depth 10.3 mm 8 mm"]);
  expect(Math.min(...down.built.map((s) => s.depth ?? 99))).toBe(0.5);
  expect(Math.max(...down.built.map((s) => s.depth ?? 0))).toBeLessThan(10.3);
});

it("tries what stands still first, and the smaller change first", async () => {
  const sizes = [size("far", 10, 0, 100), size("near", 10, 0, 100), size("holes", 2, 1, 9, "count")];
  const all = make(
    { arm: { sizes }, lid: { sizes } },
    (_, s) => (s.far ?? 0) >= 50 || (s.near ?? 0) >= 12 || !!s.holes,
  );
  const { offers } = await all.find();
  expect(all.runs).toEqual(["lid near 10 mm 12 mm", "arm near 10 mm 12 mm"]);
  expect(offers.map((o) => o.size?.part_id)).toEqual(["lid", "arm"]);
  expect(all.built.some((s) => "holes" in s)).toBe(false);
});

it("offers the next one when a run says no, and else shows why the first was not enough", async () => {
  const sizes = [size("a", 10, 10, 20), size("b", 10, 10, 40)];
  const enough = (_: string, s: Changed) => (s.a ?? 0) >= 15 || (s.b ?? 0) >= 30;
  const second = make({ lid: { sizes } }, enough, { works: (s) => s.b !== undefined });
  expect((await second.find()).offers).toMatchObject([{ text: "30 mm", works: true }]);
  expect(second.runs).toHaveLength(2);
  const none = make({ lid: { sizes } }, enough, { works: () => false });
  expect((await none.find()).offers).toMatchObject([{ text: "15 mm", works: false }]);
});

it("leaves out what grows into another part, and sizes that make no part", async () => {
  const sizes = [size("a", 10, 10, 20), size("b", 10, 10, 40)];
  const only = make({ lid: { sizes } }, () => true, {
    inside: (s) => s.a !== undefined,
    build: (s) => {
      if (s.b !== undefined) throw refused();
    },
  });
  expect(await only.find()).toEqual({ offers: [], tried: ["Lid"] });
  expect(only.runs).toEqual([]);
});

it("tells of an engine that breaks, tries no part that is not code, and ends when it is stopped", async () => {
  const broken = make({ lid: { sizes: [size("a", 10, 10, 20)] } }, () => true, {
    build: () => {
      throw Object.assign(new Error("The CAD engine stopped by itself."), { kind: "crashed" });
    },
  });
  await expect(broken.find()).rejects.toThrow("stopped by itself");
  expect(await make({}, () => true).find()).toEqual({ offers: [], tried: [] });
  const stopped = make({ lid: { sizes: [size("a", 10, 10, 20)] } }, () => true, { build: () => stopped.stop.abort() });
  await expect(stopped.find()).rejects.toThrow();
  expect(stopped.built).toHaveLength(1);
});

const never = new AbortController().signal;
const ofLid = { sizes: [size("height", 60, 40, 150), size("holes", 4, 1, 9, "count")], changed: { width: 7 } };
const ask = (sizes: { part: string; size: string; to: number }[], build?: (s: Changed) => void) =>
  askedSizes(
    example,
    { pieces: ["arm", "lid"], sizes },
    make({ lid: ofLid }, () => true, build && { build }).shaper,
    never,
  );

it("makes a part with all the sizes that an AI asks for, and keeps those that were changed before", async () => {
  const both = [
    { part: "lid", size: "height", to: 100 },
    { part: "lid", size: "holes", to: 5 },
  ];
  expect(await ask(both)).toMatchObject({
    size: { part_id: "lid", before: { width: 7 }, after: { width: 7, height: 100, holes: 5 } },
    change: {
      text: 'Change "height" of Lid from 60 mm to 100 mm. Change "holes" of Lid from 4 to 5.',
      changes: [
        { what: "height of Lid", before: "60 mm", after: "100 mm" },
        { what: "holes of Lid", before: "4", after: "5" },
      ],
    },
  });
});

it.each([
  ["another part", "base", "height", 50, "is not one of the two that touch"],
  ["no part at all", "roof", "height", 50, 'There is no part "roof".'],
  ["a part without code", "arm", "height", 50, "is not made by code"],
  ["a size that is not there", "lid", "depth", 50, 'has no size "depth". It has "height" and "holes".'],
  ["more than it may be", "lid", "height", 151, "goes from 40 to 150 mm, not to 151"],
  ["half a hole", "lid", "holes", 4.5, "is a whole number"],
  ["what it is already", "lid", "height", 60, "is 60 mm already"],
])("refuses %s in words that an AI can act on", async (_, part, size, to, why) => {
  const got = await ask([{ part, size, to }]);
  expect("wrong" in got && got.wrong).toContain(why);
});

it("says when the code cannot make the part, and does not hide an engine that broke", async () => {
  const one = [{ part: "lid", size: "height", to: 100 }];
  const got = await ask(one, () => {
    throw refused();
  });
  expect(got).toEqual({ wrong: "Lid cannot be made with that. No such part." });
  const broken = ask(one, () => {
    throw new Error("The engine broke.");
  });
  await expect(broken).rejects.toThrow("The engine broke.");
});
