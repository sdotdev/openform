import { afterAll, expect, test } from "vitest";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());

test("code names the points that other pieces are fixed to, from its sizes", async () => {
  const code = `const sizes = { length: { label: "Length", value: 40, min: 10, max: 90 } };
const mates = (sizes) => ({ end: [0, 0, sizes.length] });
const main = (cad, sizes) => cad.makeBox([0, 0, 0], [5, 5, sizes.length]);`;
  const built = await client.run({ job: "build", code, sizes: { length: 60 }, date: "2026-12-30" });
  expect(built.mates).toEqual({ end: [0, 0, 60] });
});
