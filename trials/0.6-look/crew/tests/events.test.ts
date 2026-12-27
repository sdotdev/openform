import { describe, expect, it } from "vitest";
import { activityOf, applyEvent, emptyCrew, replay, type CrewEvent } from "../src/events.ts";
import { arm, clashAngle, clearance } from "../demo/arm-geometry.ts";
import { moments, poseAt, sampleEvents } from "../demo/sample-events.ts";

const upTo = (n: number) => replay(sampleEvents.slice(0, n + 1));
const make = (e: Partial<CrewEvent>) => ({ ...sampleEvents[0]!, ...e }) as CrewEvent;

describe("the crew follows its events", () => {
  it("gives the same result in any order and with repeats", () => {
    const shuffled = [...sampleEvents, ...sampleEvents.slice(10, 30)].sort((a, b) => a.event_id.localeCompare(b.event_id));
    expect(replay(shuffled)).toEqual(replay(sampleEvents));
  });
  it("returns the very same object for an old event, so nothing redraws", () => {
    const crew = upTo(20);
    expect(applyEvent(crew, sampleEvents[5]!)).toBe(crew);
  });
  it("does not invent an agent from an event about one it has not met", () => {
    const crew = applyEvent(emptyCrew, make({ agent_id: "ghost", kind: "message.public", payload: { text: "hi" } }));
    expect(crew.agents.size).toBe(0);
    expect(crew.message).toBeUndefined();
  });
  it("shows an action only between its start and its end", () => {
    const started = sampleEvents.findIndex((e) => e.kind === "tool.started" && e.agent_id === "elec");
    const ended = sampleEvents.findIndex((e) => e.kind === "tool.ended" && e.agent_id === "elec");
    expect(upTo(started - 1).agents.get("elec")!.tool).toBeUndefined();
    expect(upTo(started).agents.get("elec")!.tool?.label).toBe("Tracing the servo wire");
    expect(upTo(ended).agents.get("elec")!.tool).toBeUndefined();
  });
  it("asks for the person until the answer event arrives", () => {
    expect(upTo(moments.approval).agents.get("mech")!.status).toBe("waiting");
    expect(upTo(moments.approval + 1).agents.get("mech")!.status).toBe("working");
  });
  it("does not show an old result on a new task", () => {
    const done = upTo(sampleEvents.length - 1);
    const next = [
      make({ event_id: "n1", sequence: 1000, agent_id: "elec", task_id: "t2", kind: "task.assigned", payload: { title: "Review the new part", from: "lead" } }),
      make({ event_id: "n2", sequence: 1001, agent_id: "elec", task_id: "t2", kind: "task.state", payload: { state: "accepted" } }),
    ].reduce(applyEvent, done);
    expect(activityOf(next.agents.get("elec")!, String)).toBe("Review the new part");
  });
  it("ends an old message after eight seconds of event time", () => {
    const said = sampleEvents.find((e) => e.kind === "message.public")!;
    const later = (s: number) => make({ event_id: "x", sequence: said.sequence + 1, timestamp: new Date(Date.parse(said.timestamp) + s * 1000).toISOString(), kind: "cursor.left", payload: {}, agent_id: "lead" });
    expect(applyEvent(upTo(said.sequence), later(7)).message).toBeDefined();
    expect(applyEvent(upTo(said.sequence), later(9)).message).toBeUndefined();
  });
  it("stays marked as sample once one sample event is in", () => {
    const live = make({ event_id: "l", sequence: 0, source: "live" });
    const both = replay([live, make({ event_id: "s", sequence: 1, source: "sample" }), make({ event_id: "l2", sequence: 2, source: "live" })]);
    expect(replay([live]).source).toBe("live");
    expect(both.source).toBe("sample");
  });
});

describe("the sample is honest and adds up", () => {
  it("labels every event as sample", () => expect(sampleEvents.every((e) => e.source === "sample")).toBe(true));
  it("only names agents and parts that exist", () => {
    const agents = new Set(sampleEvents.map((e) => e.agent_id));
    for (const e of sampleEvents)
      if (e.kind === "handoff.sent") expect(agents.has(e.payload.to)).toBe(true);
  });
  it("ends every action it starts, and has no gap", () => {
    const ids = (kind: string) => sampleEvents.filter((e) => e.kind === kind).map((e) => (e.payload as { call_id: string }).call_id);
    expect(ids("tool.ended").sort()).toEqual(ids("tool.started").sort());
    expect(replay(sampleEvents).resync).toBeUndefined();
  });
  it("quotes numbers that match the arm's real sizes", () => {
    expect(Math.floor(clashAngle(arm.before)!)).toBe(29);
    expect(clashAngle(arm.after)).toBeUndefined();
    expect(clearance(arm.after).toFixed(1)).toBe("7.6");
    expect(poseAt(moments.clash)).toEqual({ angle: 29, lid: arm.before });
    expect(poseAt(moments.fixed)).toEqual({ angle: 90, lid: arm.after });
  });
});
