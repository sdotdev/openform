// The shape that openform gives agents as an example has to work.
import { afterAll, expect, test } from "vitest";
import { SHAPE_EXAMPLE } from "../../../apps/desktop/src/guide/briefing.ts";
import { CadClient } from "../src/index.ts";
import { thread } from "./thread.ts";

const client = new CadClient(() => thread());
afterAll(() => client.close());

test("the example shape in the agent's briefing builds", async () => {
  const { opened } = await client.run({ job: "build", code: SHAPE_EXAMPLE, date: "2026-12-27" });
  expect(opened.bodies).toHaveLength(1);
}, 60_000);
