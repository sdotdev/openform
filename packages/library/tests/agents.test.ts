// The tool "known_parts" (crates/tools) is Rust and cannot read the library, so it
// takes in a file that is written from it. This fails when the two differ.
import { expect, it } from "vitest";
import { LIBRARY, listForAgents, nameFor, recordOf } from "../src/index.ts";

it("the file for openform's tool holds what the library holds", async () => {
  const records = Object.fromEntries(LIBRARY.map((e) => [e.id, recordOf(e, e.id, nameFor(e))]));
  const file = `${JSON.stringify({ list: listForAgents(), records })}\n`;
  // Written again with: pnpm exec vitest run packages/library/tests/agents.test.ts -u
  await expect(file).toMatchFileSnapshot("../../../crates/tools/known-parts.json");
});
