import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stopsOf } from "./AgentCursor";
import { Shown, viewOf } from "./shown";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function made() {
  const went: string[] = [];
  const go = (view: string) => {
    const changed = went.at(-1) !== view;
    went.push(view);
    return changed;
  };
  return { went, shown: new Shown({ go }) };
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
  expect(shown.takePress()).toBe(false);
  expect(stopsOf(shown.state().asked)).toEqual(["tab-build"]);

  vi.advanceTimersByTime(10_000);
  shown.atWork = () => true;
  shown.ask({ view: "team" });
  expect(went).toEqual(["buy"]);
  vi.advanceTimersByTime(60_000);
  expect(shown.state().held).toEqual([]);

  shown.atWork = () => false;
  shown.ask({ view: "team" });
  // One press after a change is not acted on, and never the one after it.
  expect(shown.takePress()).toBe(true);
  expect(shown.takePress()).toBe(false);
  // A request that changes no view guards nothing.
  shown.ask({ view: "team" });
  expect(shown.takePress()).toBe(false);
  shown.ask({ explode: 255 });
  expect(went).toEqual(["buy", "agents", "agents"]);
});

test("another chat or a new request ends what has not acted yet", () => {
  const { shown } = made();
  shown.ask({ run: "play" });
  const interrupted = shown.interrupted();
  shown.moved();
  shown.ask({ view: "team" });
  shown.end();
  expect(interrupted()).toBe(true);
  expect(shows(shown, "view3d")).toEqual([]);
  expect(shown.state().held).toEqual([]);
});

test("a file that the user asks for is not overwritten by the one the agent last wrote", () => {
  const { shown } = made();
  shown.follow("view3d", "firmware/arm.ino");
  expect(shown.state().file?.path).toBe("firmware/arm.ino");
  shown.dropFile();
  expect(shown.state().file).toBeUndefined();
});
