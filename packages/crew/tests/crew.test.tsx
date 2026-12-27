import type { Event } from "@openform/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyEvent, type Crew, CrewList, emptyCrew, replay } from "../src/index";
import { type Run, run } from "./run";

const shown = (crew: Crew) => {
  const html = renderToStaticMarkup(<CrewList crew={crew} onSelect={() => {}} />);
  const [status, doing] = [...html.matchAll(/<td>(.*?)<\/td>/g)].map((m) =>
    m[1]?.replace(/<small>.*/, "").replace(/<[^>]+>/g, ""),
  );
  return [status, html.match(/data-status="(\w+)" data-tier/)?.[1], doing];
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
  ] as const)("%s shows %s", (state, status, face, doing) => {
    expect(shown(run().task().state(state).crew())).toEqual([status, face, doing]);
  });

  it.each<[string, (r: Run) => Run]>([
    ["only joined", (r) => r],
    ["sent a message", (r) => r.say()],
    ["finished an action", (r) => r.start("x").end("x")],
    ["failed an action", (r) => r.start("x").end("x", "failed")],
    ["ended a turn", (r) => r.turnEnds("completed")],
    ["was stopped by the user", (r) => r.start("x").turnEnds("stopped")],
    [
      "pointed, drew and handed something over",
      (r) =>
        r
          .add("cursor.pointed", { part_id: "lid" })
          .add("drawing.added", {
            drawing_id: "d",
            drawing: { part_id: "lid", shape: { type: "outline" }, tone: "agent" },
          })
          .add("handoff.sent", { to: "bo", artifact: { name: "lid", revision: 1 }, summary: "" })
          .add("artifact.published", { artifact: { name: "lid", revision: 1 } }),
    ],
  ])("an agent with no task that %s shows Ready", (_, more) => {
    expect(shown(more(run()).crew())).toEqual(["Ready", "ready", "No task yet"]);
  });
  it("an agent with no task shows its action only while it runs", () => {
    expect(shown(run().start("x").crew())).toEqual(["Working", "working", "Doing x"]);
  });

  it.each([
    ["accepted", "done"],
    ["submitted", "done"],
    ["failed", "failed"],
    ["cancelled", "ready"],
  ] as const)("%s wins over an action and a question left open", (state, status) => {
    const a = run().task().state("running").start("x").ask().state(state).agent();
    expect([a.status, a.tools, a.questions]).toEqual([status, [], []]);
  });
  it("still asks when a question comes after the work ended", () => {
    expect(run().task().state("accepted").ask().agent().status).toBe("waiting");
  });
  it("does not show an old result, or a failed action's result, as the outcome of a task", () => {
    const again = run().task().start("x").end("x").state("accepted").task("Second", [], { task_id: "t2" });
    expect(shown(again.state("accepted", [], { task_id: "t2" }).crew())[2]).toBe("Second");
    expect(shown(run().task().start("x").end("x", "failed").state("accepted").crew())[2]).toBe("Cut the lid");
  });
  it("ignores late news about an earlier task or an earlier try", () => {
    const first = { attempt_id: "try-1" };
    const second = run()
      .task("Cut", [], first)
      .task("Cut", [], { attempt_id: "try-2" })
      .state("running", [], { attempt_id: "try-2" });
    expect(second.state("failed", [], first).agent().status).toBe("working");
    expect(run().task().task("New", [], { task_id: "t2" }).state("failed").agent().status).toBe("queued");
  });
});

describe("actions, questions and turns", () => {
  const working = () => run().task().state("running");
  const label = (r: Run) => shown(r.crew())[2];
  it("keeps the other action when two overlap, whichever ends first", () => {
    const two = () => working().start("x").start("y");
    expect(label(two().end("x"))).toBe("Doing y");
    expect(label(two().end("y"))).toBe("Doing x");
    expect(label(two().end("x").end("y"))).toBe("Cut the lid");
  });
  it("tells apart the same call name in two turns", () => {
    expect(label(working().start("x").end("x", "completed", { turn_id: "another" }))).toBe("Doing x");
  });
  it("takes a better label", () => {
    expect(label(working().start("x").add("tool.renamed", { call: "x", label: "Sawing" }))).toBe("Sawing");
  });
  it("keeps asking until every question is closed, even by an answer that names no agent", () => {
    const close = (r: Run, id: string) => {
      r.add("approval.closed", { approval_id: id, asked_by: "agent", outcome: "refused", interrupted: false });
      delete r.events.at(-1)?.agent_id;
      return r;
    };
    const both = () => working().ask("q", "First?").ask("w", "Second?");
    expect(shown(both().crew())).toEqual(["Needs you", "waiting", "First?"]);
    expect(shown(close(both(), "q").crew())).toEqual(["Needs you", "waiting", "Second?"]);
    expect(shown(close(close(both(), "q"), "w").crew())).toEqual(["Working", "working", "Cut the lid"]);
  });
  it("does not call an agent Working after its turn broke off, until it starts again", () => {
    const over = () => working().start("x").turnEnds("failed", "The usage limit is reached.");
    expect(shown(over().crew())).toEqual(["Blocked", "blocked", "The usage limit is reached."]);
    expect(shown(working().turnEnds("stopped").crew())).toEqual(["Blocked", "blocked", "Stopped by you"]);
    expect(shown(working().turnEnds("model_refused").crew())).toEqual([
      "Blocked",
      "blocked",
      "The model declined to go on",
    ]);
    const again = over().add("turn.started", { prompt: "Go on", asked_by: { who: "user" } });
    expect(shown(again.crew())).toEqual(["Working", "working", "Cut the lid"]);
    expect(shown(working().turnEnds("completed").crew())[0]).toBe("Working");
  });
  it("shows a problem while the agent tries again", () => {
    const busy = working().add("problem.reported", {
      problem: { kind: "overloaded", message: "The model is busy." },
      retrying: true,
    });
    expect(shown(busy.crew())).toEqual(["Working", "working", "The model is busy. Trying again."]);
    expect(label(busy.add("reply.text", { block: "b", first_piece: 0, last_piece: 0, text: "Hi" }))).toBe(
      "Cut the lid",
    );
  });
});

describe("waiting for tasks", () => {
  it("names whoever has the task, and says when nobody has", () => {
    const r = run().join("bo", "Bo").task("Wire it", [], { agent_id: "bo", task_id: "t2" }).task("Test it", ["t2"]);
    expect(shown(r.crew())[2]).toBe("Waiting for Bo");
    expect(shown(r.state("blocked", ["t2", "t3"]).crew())[2]).toBe("Waiting for Bo and a task nobody has yet");
  });
});

describe("one run out of the whole stream", () => {
  const two = () =>
    run()
      .task()
      .join("zed", "Zed", { run_id: "other", source: "sample" })
      .say("Not yours", { run_id: "other", agent_id: "ann" })
      .state("running");
  it("shows only its own events, and does not mind the numbers between them", () => {
    const crew = two().crew();
    expect([...crew.agents.keys()]).toEqual(["ann"]);
    expect([crew.message, crew.source, crew.agents.get("ann")?.status]).toEqual([undefined, "live", "working"]);
    expect([...two().crew("other").agents.keys()]).toEqual(["zed"]);
  });
  it("returns the very same object for an event that changes nothing, so nothing redraws", () => {
    const r = two();
    const crew = r.crew();
    const next = r.say("Later", { run_id: "other" }).events.at(-1) as Event;
    expect(applyEvent(crew, next)).toBe(crew);
    expect(applyEvent(crew, r.events[1] as Event)).toBe(crew);
    const text = r.add("reply.text", { block: "b", first_piece: 0, last_piece: 0, text: "Hi" }).events.at(-1) as Event;
    expect(applyEvent(crew, text)).toBe(crew);
  });
  it("shows nothing before a run is chosen", () => {
    expect(run().events.reduce(applyEvent, emptyCrew()).agents.size).toBe(0);
  });
  it("does not invent an agent from an event about one it has not met", () => {
    const crew = run().say("Boo", { agent_id: "ghost" }).crew();
    expect([crew.agents.size, crew.message]).toEqual([1, undefined]);
  });
  it("ends an old message after eight seconds of event time", () => {
    const after = (s: string) =>
      run()
        .say()
        .add("cursor.left", {}, { timestamp: `2026-12-27T09:00:${s}Z` })
        .crew().message;
    expect(after("07")?.text).toBe("Hello");
    expect(after("09")).toBeUndefined();
  });
  it("keeps the newest handoff of each pair, newest last", () => {
    const give = (r: Run, to: string, revision: number) =>
      r.add("handoff.sent", { to, artifact: { name: "lid", revision }, summary: "" });
    const crew = give(give(give(run().join("bo", "Bo").join("cy", "Cy"), "bo", 1), "cy", 1), "bo", 2).crew();
    expect(crew.handoffs.map((h) => `${h.artifact} to ${h.to}`)).toEqual(["lid r1 to cy", "lid r2 to bo"]);
  });
  it("keeps the log to 400 lines", () => {
    const r = run();
    for (let i = 0; i < 500; i++) r.say(`${i}`);
    expect(r.crew().log).toHaveLength(400);
    expect(replay(r.events, "r").log.at(-1)?.text).toBe("Ann: 499");
  });
});
