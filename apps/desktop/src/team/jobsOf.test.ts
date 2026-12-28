import type { TurnWork } from "@openform/crew";
import { describe, expect, it } from "vitest";
import type { TurnChange } from "../guide/changes";
import { jobOfFile, jobsOf } from "./jobsOf";

const turn = (id: string, more: Partial<TurnWork>): TurnWork => ({
  turn: id,
  chat: "chat-1",
  at: `2026-12-28T10:00:0${id}Z`,
  tools: [],
  files: [],
  running: {},
  outcome: "answered",
  ...more,
});
const none = { artifacts: [] };

describe("the jobs of the chats", () => {
  it("knows a file's job from where it is kept", () => {
    expect(jobOfFile("C:\\Users\\a\\lamp\\firmware\\desk_lamp\\desk_lamp.ino")).toBe("program");
    expect(jobOfFile("instances/head.json")).toBe("model");
    expect(jobOfFile("wires/one.json")).toBe("circuit");
    expect(jobOfFile("notes.txt")).toBeUndefined();
  });

  it("shows only work that happened", () => {
    expect(jobsOf([turn("1", { tools: ["overview", "skill"] })], () => undefined, none)).toEqual([]);
  });

  it("counts records once, and takes the state from the newest turn", () => {
    const changes: Record<string, TurnChange> = {
      1: {
        added: [{ target: { record: "instance", id: "head" }, name: "piece Head" }],
        changed: [],
        removed: [],
        now: {},
      },
      2: {
        added: [],
        changed: [
          { target: { record: "instance", id: "head" }, name: "piece Head", was: { record: "name", value: "" } },
        ],
        removed: [],
        now: {},
      },
    };
    const jobs = jobsOf(
      [turn("1", { tools: ["fit"] }), turn("2", { tools: ["fit"], outcome: "failed" })],
      (id) => changes[id],
      none,
    );
    expect(jobs.map((j) => [j.kind, j.did, j.state])).toEqual([
      ["model", ["1 piece added"], "failed"],
      ["checks", ["checked the fit 2 times"], "failed"],
    ]);
  });

  it("leaves out what was undone, but not the files that were written", () => {
    const undone: TurnChange = {
      added: [{ target: { record: "wire", id: "w" }, name: "wire" }],
      changed: [],
      removed: [],
      now: {},
      undone: true,
    };
    const jobs = jobsOf([turn("1", { files: ["desk_lamp.ino"] })], () => undone, none);
    expect(jobs.map((j) => [j.kind, j.did])).toEqual([["program", ["1 file written"]]]);
  });

  it("credits a sketch to the program, and no chat with what two made at once", () => {
    const added: TurnChange = {
      added: [{ target: { record: "artifact", id: "s" }, name: "Sketch" }],
      changed: [],
      removed: [],
      now: {},
    };
    const project = { artifacts: [{ id: "s", kind: "sketch" }] } as Parameters<typeof jobsOf>[2];
    expect(jobsOf([turn("1", {})], () => added, project).map((j) => j.kind)).toEqual(["program"]);
    expect(jobsOf([turn("1", {})], () => ({ ...added, together: ["2"] }), project)).toEqual([]);
  });
});
