// What openform's skill "records" tells an agent to write has to run here.
import { readFileSync } from "node:fs";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { firstRun } from "../src/first-run.ts";
import { BOARDS, MODELS } from "../src/parts/index.ts";

const skill = readFileSync(new URL("../../../crates/tools/skills/records.md", import.meta.url), "utf8");
const written = (folder: string) =>
  [...skill.matchAll(new RegExp(`\`\`\`json file=${folder}/[^\\n]+\\n([\\s\\S]*?)\\n\`\`\``, "g"))].map(([, text]) =>
    JSON.parse(text as string),
  );

it("names every simulation that openform has, and no other", () => {
  const rows = [...skill.matchAll(/^\| `([a-z0-9-]+)`(?: \(board\))? \|/gm)].map(([, name]) => name);
  expect(rows.sort()).toEqual([...BOARDS.keys(), ...MODELS.keys()].sort());
});

it("makes a project that can run once its program is built", () => {
  const records = {
    ...example,
    parts: written("parts"),
    instances: written("instances"),
    wires: written("wires"),
    joints: [],
    simulations: [],
  };
  const firmware = {
    id: "program",
    name: "program",
    kind: "firmware" as const,
    latest: {
      version: 1,
      made_at: "2026-12-28T10:00:00Z",
      made_by: { who: "openform" as const },
      sources: [],
      files: [{ path: "program.hex", bytes: 1, sha256: "0".repeat(64) }],
    },
  };
  expect(firstRun({ ...records, artifacts: [] })).toMatchObject({ missing: [{ what: "firmware" }] });
  expect(firstRun({ ...records, artifacts: [firmware] })).toMatchObject({
    ready: true,
    does: ['Uno runs "program", version 1.', "It holds Key 1 for 1 s."],
  });
});
