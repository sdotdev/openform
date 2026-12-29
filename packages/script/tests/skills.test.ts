// The scripts that openform's skills show to agents have to work.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type GivenPiece, readCircuit } from "../src/circuit.ts";
import { read } from "../src/shapes.ts";
import { python } from "./python.ts";

const examples = (skill: string) => {
  const text = readFileSync(new URL(`../../../crates/tools/skills/${skill}.md`, import.meta.url), "utf8");
  const found = [...text.matchAll(/^```python\r?\n([\s\S]*?)^```/gm)].map(([, code]) => code as string);
  if (!found.length) throw new Error(`The skill "${skill}" shows no script.`);
  return found;
};

test("each script of the skill about shapes makes one body", async () => {
  const run = await python("shapes");
  const scripts = examples("shapes");
  expect(scripts.length).toBe(3);
  for (const code of scripts) expect(read(run(code, {})).shapes).toHaveLength(1);
}, 300_000);

test("the script of the skill about circuits joins the keys to the board", async () => {
  const run = await python("circuits");
  const piece = (name: string, ...pins: [id: string, label: string][]): GivenPiece => ({
    id: name.toLowerCase().replace(" ", "-"),
    name,
    pins: pins.map(([id, label]) => ({ id, label })),
  });
  const pieces = [
    piece("Uno", ["gnd-1", "GND"], ["d2", "2"], ["d3", "3"]),
    piece("Key 1", ["a", "A"], ["b", "B"]),
    piece("Key 2", ["a", "A"], ["b", "B"]),
  ];
  const { nets } = readCircuit(run(examples("circuits")[0] as string, pieces), pieces);
  expect(nets.map(({ pins }) => pins.length).sort()).toEqual([2, 2, 3]);
}, 300_000);
