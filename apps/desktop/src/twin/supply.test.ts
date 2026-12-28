import type { Command, Reply } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { coreSupply } from "./supply";

const simulation = example.simulations[0] as (typeof example.simulations)[number];
const answers =
  (answer: unknown, asked: Command[] = []) =>
  async (command: Command) => {
    asked.push(command);
    return { command_id: "c", result: "done", answer } as Reply;
  };

it("asks for the board's .hex file, and reads it as text or base64", async () => {
  const asked: Command[] = [];
  const text = coreSupply(answers({ answer: "file", value: { as: "text", content: ":00" } }, asked));
  expect(await text.firmware(example, simulation)).toEqual({ board: ":00" });
  expect(asked[0]).toMatchObject({
    command: "read_result",
    args: { result: { artifact_id: "firmware", version: 1 }, path: "firmware/arm.hex" },
  });
  const bytes = coreSupply(answers({ answer: "file", value: { as: "base64", content: btoa(":01") } }));
  expect(await bytes.firmware(example, simulation)).toEqual({ board: ":01" });
});

it("gives the .bin of an ESP32-S3 as bytes, also those that are no letters", async () => {
  const artifacts = example.artifacts.map((artifact) => ({
    ...artifact,
    versions: artifact.versions.map((v) => ({
      ...v,
      files: v.files.map((f) => ({ ...f, path: f.path.replace(/\.hex$/, ".merged.bin") })),
    })),
  }));
  const supply = coreSupply(answers({ answer: "file", value: { as: "base64", content: "6QD/gA==" } }));
  expect(await supply.firmware({ ...example, artifacts }, simulation)).toEqual({
    board: new Uint8Array([0xe9, 0, 0xff, 0x80]),
  });
});

it("says which firmware has no file that a board can run", async () => {
  const supply = coreSupply(answers({ answer: "done" }));
  await expect(supply.firmware({ ...example, artifacts: [] }, simulation)).rejects.toThrow(
    'The firmware "firmware" has no built file in version 1.',
  );
});

it("says in plain words that the firmware is damaged", async () => {
  const supply = coreSupply(answers({ answer: "file", value: { as: "base64", content: "not base64!" } }));
  await expect(supply.firmware(example, simulation)).rejects.toThrow(
    /^The firmware ".+" is damaged\. Build it again\.$/,
  );
});

it("keeps why a shape failed, and calls nothing close that does not say how close", async () => {
  const done = { read: "done", result: { artifact_id: "s", version: 1 }, solids: [] };
  const supply = coreSupply(
    answers({
      answer: "shapes",
      value: [
        { part_id: "arm", shape: { ...done, past_mm: 0.1, mesh_mm: 0.02 } },
        { part_id: "base", shape: { ...done, past_mm: 0.1 } },
        { part_id: "lid", shape: { read: "failed", why: "Damaged." } },
      ],
    }),
  );
  expect(await supply.shapes(example)).toEqual({
    solids: { arm: [], base: [] },
    closeness: { arm: { past_mm: 0.1, mesh_mm: 0.02 } },
    failed: { lid: "Damaged." },
  });
});

it("names no sources when the project was read again and is another one", async () => {
  const asked: Command[] = [];
  const other = { ...example, wires: [] };
  const supply = (now: typeof example) =>
    coreSupply(answers({ answer: "sources", value: [] }, asked), () => ({ project: now, revisions: [] }) as never);
  expect(await supply(other).sources(example, simulation)).toMatchObject({ unknown: expect.stringContaining("again") });
  expect(asked).toEqual([]);
  // Words in the brief change no run.
  await supply({ ...example, brief: "Other words" }).sources(example, simulation);
  expect(asked).toMatchObject([{ command: "look_up_sources" }]);
});
