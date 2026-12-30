import { expect, test } from "vitest";
import { fieldsChanged } from "./changes";

test("says which values differ, with both where they are short", () => {
  const was = { name: "Arm", size: { length: { value: 180, source: "a" } }, code: "x".repeat(40) };
  const now = { name: "Arm", size: { length: { value: 240, source: "b" } }, code: "y".repeat(40) };
  expect(fieldsChanged(was, now)).toEqual(["size length: 180 → 240", "code"]);
});
