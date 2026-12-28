import type { Command, Reply } from "@openform/contracts";
import { example } from "@openform/contracts/example";
import { expect, it } from "vitest";
import { versionOf } from "./versions";

const latest = example.artifacts.find((a) => a.id === "sketch")?.latest;
const older = { ...latest, version: 1 };

function core(reply: Partial<Reply>) {
  const asked: Command[] = [];
  const ask = async (command: Command) => {
    asked.push(command);
    return { command_id: "c", ...reply } as Reply;
  };
  return { ask, asked };
}

const at = (version: number, artifact_id = "sketch") => ({ artifact_id, version });

it("takes the newest version from the project, and asks for older ones", async () => {
  const { ask, asked } = core({ result: "done", answer: { answer: "versions", value: [older] } } as Partial<Reply>);
  expect(await versionOf(ask, example, at(2))).toBe(latest);
  expect(await versionOf(ask, example, at(3))).toBeUndefined();
  expect(await versionOf(ask, example, at(1, "gone"))).toBeUndefined();
  expect(asked).toEqual([]);
  expect(await versionOf(ask, example, at(1))).toEqual(older);
  expect(asked).toMatchObject([{ command: "read_versions", args: { artifact_id: "sketch", before: 2, most: 1 } }]);
});

it("says why an older version cannot be read", async () => {
  const error = { code: "damaged", message: "Version 1 is missing.", next_step: "Take it from a backup." };
  const { ask } = core({ result: "failed", error } as Partial<Reply>);
  await expect(versionOf(ask, example, at(1))).rejects.toThrow("Version 1 is missing. Take it from a backup.");
});
