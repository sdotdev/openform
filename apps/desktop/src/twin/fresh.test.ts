import { describe, expect, it } from "vitest";
import { example } from "../../../../crates/contracts/ts/example";
import type { TurnChange } from "../guide/changes";
import { freshPieces } from "./fresh";

const [first, second] = example.instances;
if (!first || !second) throw new Error("the example needs two pieces");
const none: TurnChange = { added: [], changed: [], removed: [], now: {} };
const target = (id: string) => ({ record: "instance", id }) as const;

describe("what the last answer did to the pieces", () => {
  it("tells a new piece from a moved one", () => {
    const elsewhere = { ...first, place: { state: "unknown" } } as typeof first;
    const change: TurnChange = {
      ...none,
      added: [{ target: target(second.id), name: "piece" }],
      changed: [{ target: target(first.id), name: "piece", was: { record: "instance", value: elsewhere } }],
    };
    expect(Object.fromEntries(freshPieces(change, example))).toEqual({ [second.id]: "new", [first.id]: "moved" });
  });

  it("marks nothing for a change that was undone", () => {
    const change: TurnChange = { ...none, added: [{ target: target(first.id), name: "piece" }], undone: true };
    expect(freshPieces(change, example).size).toBe(0);
  });
});
