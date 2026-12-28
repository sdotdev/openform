import type { Project } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { deepest, depths } from "./arrows";
import { layout, type Tip } from "./layout";
import { missingWords, targetsOf } from "./targets";

const all = () => true;
const keys = (project: Project, id: string, drawn: (id: string) => boolean = all) =>
  targetsOf(project, id, drawn).map((t) => t.key);

/** The example, with places for some pins. */
const known = (places: Record<string, [number, number, number]>): Project => ({
  ...example,
  parts: example.parts.map((part) => ({
    ...part,
    pins: part.pins.map((pin) => {
      const at_mm = places[`${part.id} ${pin.id}`];
      const evidence = { supplied_by: "user", obtained: "measured", date: "2026-12-27" } as const;
      return at_mm ? { ...pin, place: { state: "known", at_mm, evidence } } : pin;
    }),
  })),
});
const pinOf = (part: string, label: string) =>
  example.parts.find((p) => p.id === part)?.pins.find((p) => p.label === label)?.id ?? "";

it("points at the picked piece and at what it is joined to, and says how", () => {
  expect(targetsOf(example, "arm", all)).toEqual([
    { key: "arm", piece: "arm", label: "Arm" },
    { key: "shoulder", piece: "shoulder", label: "Shoulder servo, holds it, moves it" },
  ]);
  expect(targetsOf(example, "shoulder", all).map((t) => t.label)).toEqual([
    "Shoulder servo",
    "Base, holds it",
    "Arm, held by it, moved by it",
  ]);
});

it("points at a piece that touches it, only while it does", () => {
  const first = { seconds: 0.5, at_mm: [0, 0, 0] as [number, number, number] };
  const touch = { pieces: ["lid", "arm"] as [string, string], now: true, times: 1, deepest_mm: 1, first };
  const labels = (now: boolean) => targetsOf(example, "arm", all, [{ ...touch, now }]).map((t) => t.label);
  expect(labels(true)).toContain("Lid, touches it");
  expect(labels(false).join()).not.toContain("Lid");
});

it("points at nothing that is not drawn, and at no pin whose place is not known", () => {
  expect(keys(example, "arm", (id) => id !== "arm")).toEqual(["shoulder"]);
  // All its pins are wired, and none has a place.
  expect(keys(example, "shoulder")).toEqual(["shoulder", "base", "arm"]);
});

it("points at a wired pin with a known place, and at the other end of its wire", () => {
  const [signal, nine] = [pinOf("servo", "Signal"), pinOf("board", "~9")];
  expect(signal && nine).toBeTruthy();
  const project = known({ [`servo ${signal}`]: [1, 2, 3], [`board ${nine}`]: [4, 5, 6] });
  expect(targetsOf(project, "shoulder", all).slice(0, 3)).toEqual([
    { key: "shoulder", piece: "shoulder", label: "Shoulder servo" },
    { key: `shoulder ${signal}`, piece: "shoulder", label: "Signal", at_mm: [1, 2, 3] },
    { key: `board ${nine}`, piece: "board", label: "Uno ~9", at_mm: [4, 5, 6] },
  ]);
  expect(keys(project, "shoulder", (id) => id !== "board")).not.toContain(`board ${nine}`);
});

it("says why an arrow is missing", () => {
  const targets = targetsOf(example, "shoulder", all);
  expect(missingWords(targets, new Map())).toEqual([]);
  expect(missingWords(targets, new Map([["arm", "out_of_sight"]]))).toEqual([
    "No arrow to Arm: not in sight from here. Turn the picture to see more.",
  ]);
  expect(missingWords(targets, new Map([["arm", "out_of_sight"]]), true)).toEqual([
    "No arrow to Arm: not in sight from here. Turn the picture, or move the cut, to see more.",
  ]);
  expect(
    missingWords(
      targets,
      new Map([
        ["base", "behind"],
        ["arm", "no_room"],
      ]),
    ),
  ).toEqual(["Dashed arrow to Base: something is in front of it.", "No room in the picture for an arrow to Arm."]);
});

/** A picture in letters: "a" is piece 1, "b" piece 2. */
function picture(rows: string[]) {
  const w = rows[0]?.length ?? 0;
  const pixels = new Uint8Array(4 * w * rows.length);
  for (const [i, c] of [...rows.join("")].entries()) if (c !== ".") pixels.set([c === "a" ? 1 : 2, 0, 0, 255], 4 * i);
  return { pixels, w, h: rows.length };
}
const spot = (rows: string[], id = 1) => {
  const { pixels, w, h } = picture(rows);
  return deepest(depths(pixels, id, w, h), w);
};

it("ends an arrow where most of the piece is around it, and not on another piece", () => {
  // The middle of this one is a hole with another piece in it.
  expect(spot(["aaaaaaa....", "abbbaaaaa..", "abbbaaaaa..", "abbbaaaaa..", "aaaaaaa...."])).toEqual({ x: 6, y: 2 });
  expect(spot(["...........", ".aaa.aaaaa.", ".aaa.aaaaa.", ".aaa.aaaaa.", ".....aaaaa.", ".....aaaaa."])).toEqual({
    x: 7,
    y: 3,
  });
  expect(spot(["bbbb", "bbbb"])).toBeUndefined();
});

it("does not end an arrow at the edge of the picture when the piece goes on past it", () => {
  expect(spot(["aaaaa", "aaaaa", "aaaaa", "aaaaa", "aaaaa"])).toEqual({ x: 2, y: 2 });
});

const tip = (key: string, x: number, y: number): Tip => ({ key, x, y, width: 80, height: 22 });
const place = (tips: Tip[], width = 600, height = 300) => layout(tips, { left: 200, right: 400 }, width, height);

it("puts labels beside the product, none over another or past an edge", () => {
  const tips = [tip("a", 210, 150), tip("b", 220, 152), tip("c", 230, 295), tip("d", 390, 2), tip("e", 390, 299)];
  const placed = place(tips);
  expect(placed).toHaveLength(5);
  for (const { left, top } of placed) {
    expect(left + 80 <= 200 || left >= 400).toBe(true);
    expect(left >= 0 && left + 80 <= 600 && top >= 0 && top + 22 <= 300).toBe(true);
  }
  for (const [i, a] of placed.entries())
    for (const b of placed.slice(i + 1))
      expect((a.left !== b.left && Math.abs(a.left - b.left) >= 80) || Math.abs(a.top - b.top) >= 22).toBe(true);
  // In the order of their ends, so that arrows do not cross.
  const top = (key: string) => placed.find((p) => p.key === key)?.top ?? 0;
  expect(top("a") < top("b") && top("b") < top("c")).toBe(true);
});

it("leaves out the last ones when there is no room", () => {
  const tips = ["a", "b", "c", "d", "e", "f"].map((key, i) => tip(key, 210, 10 * i));
  expect(
    place(tips, 600, 70)
      .map((p) => p.key)
      .sort(),
  ).toEqual(["a", "b", "c", "d"]);
  expect(place(tips, 90)).toEqual([]);
});
