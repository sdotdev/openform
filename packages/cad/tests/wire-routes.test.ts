// In every example, no wire goes through a part and no part floats. A new example is held to it as well.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { adrift, through } from "./wire-routes.ts";

const examples = fileURLToPath(new URL("../../../crates/core/src/example", import.meta.url));
// Only those that are whole and have wires. `desk-arm-fixed` lies over `desk-arm`, which has y up: the app
// leads those round its parts as it draws them.
const keys = readdirSync(examples).filter(
  (key) => !key.startsWith("desk-arm") && existsSync(`${examples}/${key}/wires`),
);
// What stands apart on purpose, on its cable.
const apart: Record<string, string[]> = { "robot-arm": ["Right stick and Left stick and Hand remote"] };

test.each(keys)("no wire of the %s goes through a part", (key) => {
  expect(through(`${examples}/${key}`)).toEqual([]);
});

test.each([...keys, "desk-arm"])("no part of the %s floats", (key) => {
  expect(adrift(`${examples}/${key}`)).toEqual(apart[key] ?? []);
});
