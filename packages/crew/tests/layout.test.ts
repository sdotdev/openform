import { describe, expect, it } from "vitest";
import type { Agent } from "../src/crew";
import { layoutCrew, NODE, neighbour } from "../src/map-layout";
import { type Box, circleOutline, edgeAlong, hull, placeAround } from "../src/parts/geometry";

const crewOf = (leads: number, helpersEach: number) => {
  const a = (id: string, tier: Agent["tier"], reportsTo?: string) => ({ id, tier, reportsTo }) as Agent;
  return [
    a("lead", "lead"),
    ...Array.from({ length: leads }, (_, i) => [
      a(`d${i}`, "discipline", "lead"),
      ...Array.from({ length: helpersEach }, (_, h) => a(`d${i}h${h}`, "helper", `d${i}`)),
    ]).flat(),
  ];
};
const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

describe("agent map layout", () => {
  it.each([
    [1, 0],
    [2, 1],
    [5, 0],
    [5, 1],
    [7, 2],
    [8, 3],
  ])("%i leads with %i helpers each never overlap", (leads, helpers) => {
    const boxes = [...layoutCrew(crewOf(leads, helpers)).values()].map((p) => ({
      x: p.x,
      y: p.y,
      w: NODE.width,
      h: NODE.height,
    }));
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) expect(hits(a, b)).toBe(false);
    });
  });
  it.each([1, 2, 5, 12])("%i chats stand close, and never overlap", (count) => {
    const chats = Array.from(
      { length: count },
      (_, i) => ({ id: `c${i}`, tier: "discipline", discipline: "chat" }) as Agent,
    );
    const boxes = [...layoutCrew(chats).values()].map((p) => ({ ...p, w: NODE.width, h: NODE.height }));
    expect(boxes).toHaveLength(count);
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) expect(hits(a, b)).toBe(false);
    });
    const xs = boxes.map((b) => b.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(NODE.width * 4);
  });
  it("puts the same crew in the same places every time", () => {
    expect([...layoutCrew(crewOf(6, 1))]).toEqual([...layoutCrew(crewOf(6, 1))]);
  });
  it.each([
    [5, 1],
    [7, 2],
  ])("arrow keys can reach everyone (%i, %i)", (leads, helpers) => {
    const places = layoutCrew(crewOf(leads, helpers));
    const seen = new Set(["lead"]);
    for (const id of seen)
      for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
        const n = neighbour(places, id, k);
        if (n) seen.add(n);
      }
    expect(seen.size).toBe(places.size);
  });
  it("copes with an empty crew and a helper whose lead has not joined", () => {
    expect(layoutCrew([]).size).toBe(0);
    expect(layoutCrew([{ id: "h", tier: "helper", reportsTo: "nobody" } as Agent]).size).toBe(1);
  });
});

describe("drawing on parts", () => {
  it("wraps points in their outer outline", () => {
    expect(
      hull([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ]),
    ).toHaveLength(4);
  });
  it("finds the edge of an outline in a direction", () => {
    expect(
      edgeAlong(
        hull([
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 20, y: 10 },
          { x: 0, y: 10 },
        ]),
        { x: 10, y: 5 },
        { x: 1, y: 0 },
      ),
    ).toBeCloseTo(10);
  });
  it("keeps six agents on one part apart and on screen", () => {
    const area = { x: 0, y: 0, w: 900, h: 560 };
    const outline = circleOutline({ x: 450, y: 280 }, 70);
    const boxes = [
      ...placeAround(
        Array.from({ length: 6 }, (_, i) => ({ id: `${i}`, outline, w: 156, h: 114, gap: 22 })),
        area,
        [],
      ).values(),
    ].map((p) => p.box);
    boxes.forEach((a, i) => {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= area.w && a.y + a.h <= area.h).toBe(true);
      for (const b of boxes.slice(i + 1)) expect(hits(a, b)).toBe(false);
    });
  });
  it("does not put a label over another drawing", () => {
    const area = { x: 0, y: 0, w: 900, h: 560 };
    const [a, b] = [circleOutline({ x: 400, y: 280 }, 24), circleOutline({ x: 470, y: 280 }, 24)];
    const label = placeAround([{ id: "a", outline: a, w: 150, h: 30, gap: 14 }], area, [], new Map([["a", 6]]), [
      a,
      b,
    ]).get("a")!.box;
    expect(hits(label, { x: 446, y: 256, w: 48, h: 48 })).toBe(false);
  });
  it("keeps a side when the view turns a little", () => {
    const at = (x: number) =>
      placeAround(
        [{ id: "a", outline: circleOutline({ x, y: 200 }, 40), w: 156, h: 114, gap: 22 }],
        { x: 0, y: 0, w: 900, h: 560 },
        [],
        slots,
      );
    let slots = new Map<string, number>();
    const first = at(400).get("a")!.slot;
    slots = new Map([["a", first]]);
    for (let x = 401; x < 430; x++) expect(at(x).get("a")!.slot).toBe(first);
  });
});
