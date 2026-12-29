import { describe, expect, it } from "vitest";
import { further, Pace } from "./reveal";

const run = (text: string, past: number) => {
  const seen: number[] = [];
  for (let at = 0; at < text.length; ) {
    at = further(text, at, past);
    seen.push(at);
  }
  return seen;
};

describe("showing an answer as it comes", () => {
  it("spreads a burst over many steps, and soon shows all of it", () => {
    const text = "a word ".repeat(300);
    const seen = run(text, 33);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.length * 33).toBeLessThan(2000);
    expect(seen.at(-1)).toBe(text.length);
  });

  it("stops behind a whole word", () => {
    expect(further("hello there world", 0, 33)).toBe(5);
  });

  it("does not wait for a run with no space", () => {
    expect(further("x".repeat(100), 0, 33)).toBeLessThanOrEqual(100);
    expect(run("x".repeat(100), 33).at(-1)).toBe(100);
  });

  it("never cuts a sign in two", () => {
    const text = "🙂".repeat(40);
    for (const at of run(text, 33)) expect(at % 2).toBe(0);
  });

  it("keeps moving while words arrive more often than it steps", () => {
    const pace = new Pace(0);
    let text = "";
    for (let now = 1000; now < 3000; now += 20) {
      text += "word ";
      pace.step(text, now);
    }
    expect(pace.at).toBeGreaterThan(text.length - 150);
  });

  it("starts anew after a pause, and does not show what comes next all at once", () => {
    const pace = new Pace(0);
    for (let now = 1000; now < 2000; now += 40) pace.step("hello", now);
    const text = `hello ${"word ".repeat(100)}`;
    pace.step(text, 60_000);
    expect(pace.at).toBe(5);
    expect(pace.step(text, 60_040)).toBeLessThan(text.length / 2);
  });
});
