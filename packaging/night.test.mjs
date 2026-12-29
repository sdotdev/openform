import assert from "node:assert/strict";
import { test } from "node:test";
import { due } from "./night.mjs";

const at = (day, hour) => new Date(Date.UTC(2026, 11, day, hour));

test("one run a night, in the quiet hours, and a missed night is made up", () => {
  assert.equal(due(at(29, 3), at(28, 3)), true);
  assert.equal(due(at(29, 5), at(29, 3)), false, "already ran tonight");
  assert.equal(due(at(29, 14), at(28, 3)), false, "busy hours");
  assert.equal(due(at(29, 16), at(28, 3)), true, "last night was missed");
  assert.equal(due(at(29, 14), null), true);
});
