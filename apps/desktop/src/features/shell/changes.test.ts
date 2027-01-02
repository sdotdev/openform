import { expect, test } from "vitest";
import { CHANGES, type Change, latest } from "./changes";

const many = (n: number, major: boolean) =>
  Array.from({ length: n }, (_, i): Change => ({ id: `${i}`, day: "", major, title: "", points: [] }));

test("keeps five major changes or ten minor ones", () => {
  expect(latest(many(20, true))).toHaveLength(5);
  expect(latest(many(20, false))).toHaveLength(10);
});

test("every change has its own id", () => {
  expect(new Set(CHANGES.map((c) => c.id)).size).toBe(CHANGES.length);
});
