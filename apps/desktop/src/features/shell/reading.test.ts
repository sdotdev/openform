import { describe, expect, it } from "vitest";
import { sweep, within } from "./reading";

describe("reading through a view", () => {
  it("waits, then moves down, and scrolls only once the line would leave its place", () => {
    expect(sweep(0, 0, 2000, 400, 2000)).toEqual({ at: 8, scroll: 0, done: false });
    expect(sweep(1700, 0, 2000, 400, 2000)).toMatchObject({ at: 98, scroll: 0 });
    expect(sweep(10_700, 0, 2000, 400, 2000)).toMatchObject({ at: 908, scroll: 748 });
  });

  it("stops at the end, and never scrolls past the content", () => {
    expect(sweep(60_000, 0, 2000, 400, 2000)).toEqual({ at: 1992, scroll: 1600, done: true });
    expect(sweep(60_000, 0, 300, 400, 300)).toEqual({ at: 292, scroll: 0, done: true });
  });

  it("starts a little above the lines it was told of", () => {
    expect(sweep(0, 1000, 1100, 400, 3000)).toMatchObject({ at: 1008, scroll: 940 });
  });

  it("cuts a box to what can be seen", () => {
    const view = { left: 0, top: 0, width: 100, height: 100 };
    expect(within({ left: 10, top: -50, width: 200, height: 80 }, view)).toEqual({
      left: 10,
      top: 0,
      width: 90,
      height: 30,
    });
    expect(within({ left: 10, top: 200, width: 20, height: 20 }, view)).toBeUndefined();
  });
});
