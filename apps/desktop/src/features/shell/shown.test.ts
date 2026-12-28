import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stopsOf } from "./AgentCursor";
import { Shown, viewOf } from "./shown";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("a request goes to the view that it is about", () => {
  expect(viewOf({ view: "circuit" })).toBe("wiring");
  expect(viewOf({ turn_degrees: 90 })).toBe("view3d");
  expect(viewOf({ view: "model", wire: "w1" })).toBe("wiring");
  expect(viewOf({ material: "pla" })).toBe("materials");
});

test("each panel gets a request once, and not an old one", () => {
  const went: string[] = [];
  const shown = new Shown({ go: (view) => void went.push(view) });
  shown.ask({ piece: "servo-1" });
  expect(went).toEqual(["view3d"]);
  expect(shown.take("model")).toEqual({ piece: "servo-1" });
  expect(shown.take("model")).toBeUndefined();
  vi.advanceTimersByTime(20_000);
  expect(shown.take("circuit")).toBeUndefined();
});

test("the screen is not moved while the user is busy on it", () => {
  const went: string[] = [];
  const shown = new Shown({ go: (view) => void went.push(view) });
  shown.touched();
  shown.ask({ view: "buy" });
  expect(went).toEqual([]);
  expect(shown.state().held).toEqual({ view: "buy" });
  shown.now({ view: "buy" });
  expect(went).toEqual(["buy"]);
  expect(shown.state().held).toBeUndefined();
  expect(stopsOf(shown.state().asked)).toEqual(["tab-build"]);
});
