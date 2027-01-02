// No wire of an example goes through a part.
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { through } from "./wire-routes.ts";

test.each(["calculator", "desk-lamp", "flower", "rocket"])("no wire of the %s goes through a part", (key) => {
  expect(through(fileURLToPath(new URL(`../../../crates/core/src/example/${key}`, import.meta.url)))).toEqual([]);
});
