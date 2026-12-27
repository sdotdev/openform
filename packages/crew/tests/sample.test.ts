import { KIND_NEEDS } from "@openform/contracts";
import { describe, expect, it } from "vitest";
import { arm, clashAngle, clearance } from "../demo/arm-geometry";
import { moments, poseAt, sampleEvents } from "../demo/sample-events";

describe("the sample is honest and adds up", () => {
  it("labels every event as sample", () => expect(sampleEvents.every((e) => e.source === "sample")).toBe(true));
  it("counts from 1 with no gap, and carries every id its kind needs", () => {
    expect(sampleEvents.map((e) => e.sequence)).toEqual(sampleEvents.map((_, i) => i + 1));
    for (const e of sampleEvents) for (const id of KIND_NEEDS[e.kind]) expect(e[id], `${e.kind} ${id}`).toBeTruthy();
  });
  it("only names agents that exist", () => {
    const agents = new Set(sampleEvents.map((e) => e.agent_id));
    for (const e of sampleEvents) if (e.kind === "handoff.sent") expect(agents.has(e.payload.to)).toBe(true);
  });
  it("ends every action it starts, once", () => {
    const calls = (kind: string) =>
      sampleEvents
        .flatMap((e) => (e.kind === kind && "call" in e.payload ? [`${e.agent_id} ${e.payload.call}`] : []))
        .sort();
    expect(calls("tool.ended")).toEqual(calls("tool.started"));
  });
  it("quotes numbers that match the arm's real sizes", () => {
    expect(Math.floor(clashAngle(arm.before) ?? 0)).toBe(29);
    expect(clashAngle(arm.after)).toBeUndefined();
    expect(clearance(arm.after).toFixed(1)).toBe("7.6");
    expect(poseAt(moments.clash)).toEqual({ angle: 29, lid: arm.before });
    expect(poseAt(moments.fixed)).toEqual({ angle: 90, lid: arm.after });
  });
});
