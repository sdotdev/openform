import { readFileSync } from "node:fs";
import { afterAll, expect, test } from "vitest";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());
const read = (path: string) =>
  readFileSync(new URL(`../../../tests/fixtures/projects/v3-shapes/cad/${path}`, import.meta.url), "utf8");

// When this fails after a change to the engine, the example's shapes have to be made again.
test.each(["Arm", "Base", "Lid"])("the example's %s is what its code gives", async (name) => {
  const { step, sizes } = await client.run({ job: "build", code: read(`${name}/${name}.js`), date: "2026-12-27" });
  const made = await client.run({ job: "make", bytes: step, date: "2026-12-27" });
  const saved = JSON.parse(read(`${name}/made/shape.json`));
  expect(sizes).toEqual(saved.sizes);
  expect(made.from).toEqual(saved.from);
  expect(made.geometry).toEqual(saved.geometry);
  expect(made.contact).toEqual(JSON.parse(read(`${name}/made/part.solids.json`)));
});
