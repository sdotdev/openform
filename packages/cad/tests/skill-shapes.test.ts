// The part code that openform's skill shows to agents has to make a shape.
import { readFileSync } from "node:fs";
import { afterAll, expect, test } from "vitest";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

const skill = readFileSync(new URL("../../../crates/tools/skills/shapes.md", import.meta.url), "utf8");
const examples = [...skill.matchAll(/^```js\r?\n([\s\S]*?)^```/gm)].map(([, code]) => code as string);

const client = new CadClient(() => thread());
afterAll(() => client.close());

test("the skill shows part code", () => expect(examples.length).toBe(4));

test.each(examples)("an example of the skill makes one body", async (code) => {
  const { opened } = await client.run({ job: "build", code, date: "2026-12-28" });
  expect(opened.bodies.length).toBe(1);
});
