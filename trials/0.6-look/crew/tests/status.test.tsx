import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyEvent, CrewList, emptyCrew, replay, SourceNote, type Crew, type CrewEvent, type EventKind } from "../src/index.ts";

/** Builds a short run of events by hand. */
function run() {
  const events: CrewEvent[] = [];
  const add = (kind: EventKind, payload: object, more: object = {}) => {
    events.push({ event_id: `e${events.length}`, sequence: events.length, timestamp: "2026-12-27T09:00:00.000Z", run_id: "r", agent_id: "a", task_id: "t", kind, payload, source: "live", schema_version: 1, ...more } as CrewEvent);
    return api;
  };
  const api = {
    add, events,
    task: () => add("task.assigned", { title: "Cut the lid", from: "you" }),
    state: (state: string) => add("task.state", { state }),
    start: (id: string) => add("tool.started", { call_id: id, label: `Doing ${id}` }),
    end: (id: string) => add("tool.ended", { call_id: id, ok: true, summary: `Did ${id}` }),
    ask: () => add("approval.requested", { approval_id: "p", action: "Allow it?", reason: "It costs money" }),
    crew: () => replay(events),
    agent: () => replay(events).agents.get("a")!,
  };
  return add("agent.joined", { name: "Ann", discipline: "firmware", tier: "discipline", provider: "Codex" });
}
const shown = (crew: Crew) => {
  const html = renderToStaticMarkup(<CrewList crew={crew} onSelect={() => {}} />);
  const [status, doing] = [...html.matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
  return { status, doing, face: html.match(/data-status="(\w+)" data-tier/)![1] };
};

describe("task state to what is shown", () => {
  it.each([
    ["queued", "Queued", "queued", "Cut the lid"],
    ["running", "Working", "working", "Cut the lid"],
    ["blocked", "Blocked", "blocked", "Cut the lid"],
    ["awaiting_approval", "Needs you", "waiting", "Cut the lid"],
    ["submitted", "Done", "done", "Cut the lid"],
    ["accepted", "Done", "done", "Cut the lid"],
    ["failed", "Failed", "failed", "Cut the lid"],
    ["cancelled", "Ready", "ready", "Task cancelled"],
  ])("%s shows %s", (state, status, face, doing) => {
    expect(shown(run().task().state(state).crew())).toEqual({ status, face, doing });
  });
  it("no task shows Ready", () => expect(shown(run().crew())).toEqual({ status: "Ready", face: "ready", doing: "No task yet" }));

  it.each([["accepted", "done"], ["submitted", "done"], ["failed", "failed"], ["cancelled", "ready"]])("%s wins over an action and a question left open", (state, status) => {
    const a = run().task().state("running").start("x").ask().state(state).agent();
    expect([a.status, a.tool, a.approval]).toEqual([status, undefined, undefined]);
  });
  it("still asks when a question comes after the work ended", () => {
    expect(run().task().state("accepted").ask().agent().status).toBe("waiting");
  });
  it("keeps the other action when two overlap, whichever ends first", () => {
    const two = () => run().task().state("running").start("x").start("y");
    expect(two().end("x").agent().tool?.label).toBe("Doing y");
    expect(two().end("y").agent().tool?.label).toBe("Doing x");
    const none = two().end("x").end("y").agent();
    expect([none.tool, none.lastTool?.summary]).toEqual([undefined, "Did y"]);
  });
});

describe("missing and repeated events", () => {
  const all = () => run().task().state("running").ask().start("x").events;
  it("is quiet about a complete run", () => expect(replay(all()).resync).toBeUndefined());
  it("flags a gap, keeps the flag when the late event turns up, and is whole after a rebuild", () => {
    const e = all();
    const gap = [e[0]!, e[1]!, e[2]!, e[4]!].reduce(applyEvent, emptyCrew);
    expect(gap.resync).toEqual({ reason: "missing", expected: 3, got: 4, eventId: "e4" });
    const late = applyEvent(gap, e[3]!);
    expect(late.resync).toEqual(gap.resync);
    expect(late.agents.get("a")!.approval).toBeUndefined();
    const whole = replay(e);
    expect([whole.resync, whole.agents.get("a")!.status]).toEqual([undefined, "waiting"]);
  });
  it("flags a run whose beginning is missing", () => expect(applyEvent(emptyCrew, all()[1]!).resync?.reason).toBe("missing"));
  it("ignores a repeat, under its own sequence or a new one", () => {
    const e = all();
    const crew = replay(e);
    expect(applyEvent(crew, e[3]!)).toBe(crew);
    const again = applyEvent(crew, { ...e[3]!, sequence: 5 });
    expect({ ...again, sequence: 4 }).toEqual(crew);
    expect(again.resync).toBeUndefined();
  });
  it("flags two events that share a sequence", () => {
    const e = all();
    expect(applyEvent(replay(e), { ...e[3]!, event_id: "other" }).resync?.reason).toBe("conflict");
  });
  it("leaves out an event from another run, and says so", () => {
    const crew = replay(all());
    const other = applyEvent(crew, { ...all()[4]!, event_id: "z", sequence: 5, run_id: "r2" });
    expect(other.resync?.reason).toBe("other_run");
    expect([other.log, other.sequence]).toEqual([crew.log, crew.sequence]);
  });
});

it("says where events come from", () => {
  const text = (s: "live" | "replay" | "sample") => renderToStaticMarkup(<SourceNote source={s} />).replace(/<[^>]+>/g, "");
  expect([text("live"), text("replay"), text("sample")]).toEqual(["", "Replay of recorded events", "Sample data, no agents are running"]);
});
