import { describe, expect, it } from "vitest";
import { frameStats, judge, Ledger, percentile } from "./stats";

describe("percentile", () => {
  it("uses the nearest rank", () => {
    const v = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(v, 0.5)).toBe(50);
    expect(percentile(v, 0.95)).toBe(95);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.5)).toBeNull();
  });
});

describe("Ledger", () => {
  const fill = (seqs: number[]) => {
    const l = new Ledger();
    seqs.forEach((s) => l.add(s, 1));
    return l;
  };
  it("accepts a clean run", () => {
    const l = fill([0, 1, 2, 3]);
    expect([l.missing(4), l.reordered, l.duplicates]).toEqual([0, 0, 0]);
  });
  it("catches loss, including at the end", () => {
    expect(fill([0, 2]).missing(4)).toBe(2);
  });
  it("catches a late event and a repeat", () => {
    const l = fill([0, 2, 1, 1]);
    expect([l.missing(3), l.reordered, l.duplicates]).toEqual([0, 1, 1]);
  });
});

describe("judge", () => {
  const good = { targetRate: 1000, sent: 1000, elapsedMs: 1000, missing: 0, reordered: 0, duplicates: 0, delays: Array(1000).fill(2) };
  it("passes a steady run", () => expect(judge(good).steady).toBe(true));
  it.each([
    ["sender fell behind", { elapsedMs: 1100 }],
    ["events missing", { missing: 1 }],
    ["events out of order or repeated", { reordered: 1 }],
    ["95th percentile delay over 50 ms", { delays: Array(1000).fill(60) }],
    ["delay kept growing", { delays: Array.from({ length: 1000 }, (_, i) => i / 25) }],
  ])("fails when %s", (reason, change) => {
    expect(judge({ ...good, ...change }).reasons).toEqual([reason]);
  });
});

it("frameStats reports rate and missed frames", () => {
  const s = frameStats([...Array(99).fill(16), 100]);
  expect([s.frames, s.medianMs, s.over25Ms]).toEqual([100, 16, 1]);
  expect(s.fps).toBeCloseTo(59.4, 0);
});
