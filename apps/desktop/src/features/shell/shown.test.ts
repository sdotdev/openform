import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stopsOf } from "./AgentCursor";
import { Shown, viewOf } from "./shown";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function made() {
  const went: string[] = [];
  return { went, shown: new Shown({ go: (view) => void went.push(view) }) };
}
const shows = (shown: Shown, view: "view3d" | "wiring") => shown.take(view, view).map((a) => a.show);

test("a request goes to the view that it is about", () => {
  expect(viewOf({ view: "circuit" })).toBe("wiring");
  expect(viewOf({ turn_degrees: 90 })).toBe("view3d");
  expect(viewOf({ view: "model", wire: "w1" })).toBe("wiring");
  expect(viewOf({ material: "pla" })).toBe("materials");
});

test("each panel gets what is for it once, two close together both, and not an old one", () => {
  const { went, shown } = made();
  shown.ask({ explode: 80 });
  shown.ask({ turn_degrees: 90 });
  expect(went).toEqual(["view3d", "view3d"]);
  expect(shows(shown, "view3d")).toEqual([{ explode: 80 }, { turn_degrees: 90 }]);
  expect(shows(shown, "view3d")).toEqual([]);
  shown.ask({ wire: "w1", turn_degrees: 90 });
  expect(shows(shown, "view3d")).toEqual([]);
  vi.advanceTimersByTime(20_000);
  expect(shows(shown, "wiring")).toEqual([]);
});

test("a touch ends the whole request", () => {
  const { shown } = made();
  shown.ask({ wire: "w1" });
  const interrupted = shown.interrupted();
  shown.moved();
  expect(interrupted()).toBe(false);
  shown.touched();
  expect(interrupted()).toBe(true);
  expect(shows(shown, "wiring")).toEqual([]);
});

test("nothing is moved while the user is busy, and what waits ends after a while", () => {
  const { went, shown } = made();
  shown.moved();
  shown.ask({ view: "buy" });
  expect(went).toEqual([]);
  shown.showHeld();
  expect(went).toEqual(["buy"]);
  expect(shown.guarded()).toBe(false);
  expect(stopsOf(shown.state().asked)).toEqual(["tab-build"]);

  vi.advanceTimersByTime(10_000);
  shown.atWork = () => true;
  shown.ask({ view: "team" });
  expect(went).toEqual(["buy"]);
  vi.advanceTimersByTime(60_000);
  expect(shown.state().held).toEqual([]);

  shown.atWork = () => false;
  shown.ask({ view: "team" });
  expect(shown.guarded()).toBe(true);
  shown.ask({ explode: 255 });
  expect(went).toEqual(["buy", "agents"]);
});
