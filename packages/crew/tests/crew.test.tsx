import type { Cost, Event } from "@openform/contracts";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AgentDetails,
  activityOf,
  applyEvent,
  artifactWords,
  type Crew,
  CrewList,
  CrewNotes,
  emptyCrew,
  indented,
  lineText,
  oneLine,
  replay,
  waitingFirst,
} from "../src/index";
import { artifactName, lid, type Run, run } from "./run";

const text = (node: ReactElement) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const details = (crew: Crew) => text(<AgentDetails crew={crew} agentId="ann" artifactName={artifactName} />);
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
    ["submitted", "Waiting for review", "review", "Cut the lid"],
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
          .add("handoff.sent", { to: "bo", artifact: lid(), summary: "" })
          .add("artifact.published", { artifact: lid() }),
    ],
  ])("an agent with no task that %s shows Ready", (_, more) => {
    expect(shown(more(run()).crew())).toEqual(["Ready", "ready", "No task yet"]);
  });
  it("an agent with no task shows its action only while it runs", () => {
    expect(shown(run().start("x").crew())).toEqual(["Working", "working", "Doing x"]);
  });

  it.each([
    ["accepted", "Done"],
    ["submitted", "Waiting for review"],
    ["failed", "Failed"],
    ["cancelled", "Ready"],
  ] as const)("%s leaves open questions and actions open until they close", (state, after) => {
    const asked = run().task().state("running").start("x").ask().state(state);
    expect(shown(asked.crew())).toEqual(["Needs you", "waiting", "Allow it?"]);
    asked.add("approval.closed", { approval_id: "q", asked_by: "agent", outcome: "allowed", interrupted: false });
    expect(shown(asked.crew())).toEqual(["Working", "working", "Doing x"]);
    expect(shown(asked.end("x").crew())[0]).toBe(after);
  });
  it("closes what a turn left open when the turn ends", () => {
    const a = run().task().start("x").ask().state("accepted").turnEnds("completed").agent();
    expect([a.status, a.tools, a.questions]).toEqual(["done", [], []]);
  });
  it("does not call an agent Working between two turns", () => {
    const r = run().task().state("running").start("x").end("x").turnEnds("completed");
    expect(shown(r.crew())).toEqual(["Between turns", "between", "Cut the lid"]);
    r.add("turn.started", { prompt: "Go on", asked_by: { who: "user" } }, { turn_id: "u2" });
    expect(shown(r.crew())).toEqual(["Working", "working", "Cut the lid"]);
    expect(shown(r.turnEnds("completed").crew())[0], "the first turn is already over").toBe("Working");
  });
  it("still asks when a question comes after the work ended", () => {
    expect(run().task().state("accepted").ask().agent().status).toBe("waiting");
  });
  it("does not show an old result, or a failed action's result, as the outcome of a task", () => {
    const again = run().task().start("x").end("x").state("accepted").task("Second", { task_id: "t2" });
    expect(shown(again.state("accepted", [], { task_id: "t2" }).crew())[2]).toBe("Second");
    expect(shown(run().task().start("x").end("x", "failed").state("accepted").crew())[2]).toBe("Cut the lid");
  });
  it("ignores late news about an earlier task or an earlier try", () => {
    const first = { attempt_id: "try-1" };
    const second = run()
      .task("Cut", first)
      .task("Cut", { attempt_id: "try-2" })
      .state("running", [], { attempt_id: "try-2" });
    expect(second.state("failed", [], first).agent().status).toBe("working");
    expect(run().task().task("New", { task_id: "t2" }).state("failed").agent().status).toBe("working");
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
    expect(shown(over().crew())).toEqual(["Blocked", "blocked", "Usage limit. The usage limit is reached."]);
    expect(shown(working().turnEnds("stopped").crew())).toEqual(["Blocked", "blocked", "Stopped by you"]);
    expect(shown(working().turnEnds("model_refused").crew())).toEqual([
      "Blocked",
      "blocked",
      "The model declined to go on",
    ]);
    const again = over().add("turn.started", { prompt: "Go on", asked_by: { who: "user" } });
    expect(shown(again.crew())).toEqual(["Working", "working", "Cut the lid"]);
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
    const r = run().join("bo", "Bo").task("Wire it", { agent_id: "bo", task_id: "t2" }).task("Test it");
    expect(shown(r.state("blocked", ["t2"]).crew())[2]).toBe("Waiting for Bo");
    expect(shown(r.state("blocked", ["t2", "t3"]).crew())[2]).toBe("Waiting for Bo and a task nobody has yet");
    r.tried("failed", undefined, { agent_id: "bo", task_id: "t2" });
    expect(shown(r.crew())[2], "Bo gave up on it").toBe("Waiting for a task nobody has yet");
  });
});

describe("attempts, merges and the end of a run", () => {
  const working = () =>
    run()
      .add("run.started", { name: "Build", started_by: { who: "user" } })
      .task()
      .state("running");
  it.each([
    ["submitted", "Waiting for review", "Cut the lid"],
    ["merged", "Done", "Cut the lid"],
    ["rejected", "Sent back", "Cut the lid"],
    ["failed", "Failed", "Cut the lid"],
    ["stopped", "Ready", "Stopped by you"],
    ["interrupted", "Interrupted", "Cut off before it finished"],
  ] as const)("an attempt that ended as %s shows %s", (state, status, doing) => {
    const crew = working().tried(state).crew();
    expect([shown(crew)[0], shown(crew)[2]]).toEqual([status, doing]);
  });
  it("never calls work that was cut off finished or failed, whatever comes around it", () => {
    const cut = working().start("x").end("x", "failed").cutOff().turnEnds("failed").cutOff();
    cut.state("interrupted").tried("interrupted", "The program ended").state("failed").state("queued");
    cut.add("run.ended", {
      outcome: "failed",
      interrupted: true,
      problem: { kind: "other", message: "openform was closed." },
    });
    const crew = cut.crew();
    expect(shown(crew)).toEqual(["Interrupted", "interrupted", "The program ended"]);
    expect(text(<CrewNotes crew={crew} />)).toBe("This run was interrupted. openform was closed.");
    const log = crew.log.map((l) => l.text);
    expect(log.filter((l) => /^(Ann|The run)\b.*(failed|(?<!it) finished)$/.test(l))).toEqual([]);
    expect(log.at(-1)).toBe("The run was interrupted: openform was closed.");
  });
  it.each([
    ["completed", ""],
    ["stopped", "You stopped this run."],
    ["failed", "This run failed."],
  ] as const)("says how a run ended when it %s, and leaves nobody at work", (outcome, note) => {
    const crew = working().start("x").ask().add("run.ended", { outcome, interrupted: false }).crew();
    expect(text(<CrewNotes crew={crew} />)).toBe(note);
    expect(shown(crew)[0]).toBe("Interrupted");
    const done = working().tried("merged").add("run.ended", { outcome, interrupted: false });
    expect(shown(done.crew())[0]).toBe("Done");
  });
  it("follows the task after the work was handed in, and not after the attempt came to nothing", () => {
    expect(shown(working().tried("submitted").state("failed", []).crew())[0]).toBe("Failed");
    expect(shown(working().tried("submitted").state("accepted").crew())[0]).toBe("Done");
    const back = working().tried("submitted").tried("rejected", "The lid touches").crew();
    expect([shown(back)[0], shown(back)[2]]).toEqual(["Sent back", "The lid touches"]);
    expect(shown(working().tried("interrupted").state("accepted").crew())[0]).toBe("Interrupted");
  });
  it("ends the wait for a review when someone else starts on the task again", () => {
    const r = working().tried("submitted").join("bo", "Bo");
    r.task("Other", { agent_id: "bo", task_id: "t2" });
    expect(r.agent().status, "another task changes nothing").toBe("review");
    r.task("Cut the lid", { agent_id: "bo", attempt_id: "try-2" });
    expect([shown(r.crew()), r.agent("bo").status]).toEqual([["Ready", "ready", "No task yet"], "working"]);
  });
  it("finds who has a task from an event that names no agent", () => {
    const r = working().state("blocked");
    delete r.events.at(-1)?.agent_id;
    expect(shown(r.crew())[0]).toBe("Blocked");
    r.state("queued", [], { task_id: "t9" });
    delete r.events.at(-1)?.agent_id;
    expect([r.crew().unmatched, r.crew().log.at(-1)?.text]).toEqual([0, "A task is queued"]);
  });
  it("asks about a clash until it is settled, even after the turn and the run", () => {
    const r = working()
      .tried("submitted")
      .add("merge.conflicted", {
        id: "k",
        attempt_id: "try-t",
        at: { at: "text", path: "arm.ino", first_line: 4, last_line: 6 },
        base: { side: "gone" },
        project: { side: "text", text: "a" },
        attempt: { side: "text", text: "b" },
      });
    r.turnEnds("completed").add("run.ended", { outcome: "completed", interrupted: false });
    expect(shown(r.crew())).toEqual(["Needs you", "waiting", "Two changes to arm.ino, line 4. Which one stays?"]);
    r.add("merge.resolved", { conflict_id: "k", resolution: { kept: "attempt", by: { who: "user" } } });
    expect(shown(r.crew())[0]).toBe("Waiting for review");
    expect(r.crew().log.at(-1)?.text).toBe("You settled a clash and kept Ann\u2019s change");
  });
  it("shows merged work as done", () => {
    expect(shown(working().add("merge.finished", { files: [], changes: [] }).crew())[0]).toBe("Done");
  });
  it("does not show what was done for the last task as the result of this one", () => {
    const late = working().start("x").task("New", { task_id: "t2" }).end("x");
    expect(shown(late.tried("merged", undefined, { task_id: "t2" }).crew())[2]).toBe("New");
    const named = working().start("x", { attempt_id: "try-old" }).end("x").tried("merged");
    expect(shown(named.crew())[2]).toBe("Cut the lid");
    expect(shown(working().start("x").end("x").tried("merged").crew())[2]).toBe("Did x");
  });
  it("is still at work when one of two turns ends", () => {
    const r = working().start("x").start("y", { turn_id: "u2" }).turnEnds("failed", "Lost the line");
    expect(shown(r.crew())).toEqual(["Working", "working", "Doing y"]);
  });
  it("gives the cost as it was reported, and says when it is not known", () => {
    expect(details(working().crew())).toContain("This attempt Unknown until the attempt ends");
    expect(details(working().tried("merged").crew())).toContain("Last attempt Included in the plan, 1,200 tokens in");
    const cost = (c: Cost) => details(working().add("attempt.ended", { state: "merged", cost: c, tokens: {} }).crew());
    expect(cost({ state: "known", money: { millionths: 420_500, currency: "USD" } })).toContain("0.4205 USD");
    expect(cost({ state: "unknown", reason: "it does not say" })).toContain("Cost unknown: it does not say");
  });
  it("uses the name the app gives an artifact, and does not show a bare id", () => {
    const crew = run().published().crew();
    expect(details(crew)).toContain("Published lid v1");
    expect(details(crew)).toContain("Ann published lid v1");
    expect(text(<AgentDetails crew={crew} agentId="ann" />)).toContain("Ann published a result v1");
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
    const r = two().add("reply.text", { block: "a", first_piece: 0, last_piece: 0, text: "Hi" });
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
    const give = (r: Run, to: string, version: number) =>
      r.add("handoff.sent", { to, artifact: lid(version), summary: "" });
    const crew = give(give(give(run().join("bo", "Bo").join("cy", "Cy"), "bo", 1), "cy", 1), "bo", 2).crew();
    expect(crew.handoffs.map((h) => `${artifactWords(h.artifact, artifactName)} to ${h.to}`)).toEqual([
      "lid v1 to cy",
      "lid v2 to bo",
    ]);
  });
  it("keeps the log to 400 lines", () => {
    const r = run();
    for (let i = 0; i < 500; i++) r.say(`${i}`);
    expect(r.crew().log).toHaveLength(400);
    expect(replay(r.events, "r").log.at(-1)?.text).toBe("Ann: 499");
  });
});

describe("events that leave out their run or their agent", () => {
  const strip = (r: Run, ...ids: ("run_id" | "agent_id")[]) => {
    for (const id of ids) delete r.events.at(-1)?.[id];
    return r;
  };
  const start = () => run().task().state("running").start("x");
  it.each<[string, ("run_id" | "agent_id")[]]>([
    ["run", ["run_id"]],
    ["agent", ["agent_id"]],
    ["run and agent", ["run_id", "agent_id"]],
  ])("finds the %s from the session", (_, ids) => {
    const ended = strip(start().end("x"), ...ids).crew();
    expect([shown(ended), ended.log.at(-1)?.text]).toEqual([["Working", "working", "Cut the lid"], "Ann: Doing x"]);
    const asked = strip(start().ask(), ...ids);
    expect(shown(asked.crew())[0]).toBe("Needs you");
    asked.add("approval.closed", { approval_id: "q", asked_by: "agent", outcome: "refused", interrupted: false });
    expect(shown(strip(asked, ...ids).crew())).toEqual(["Working", "working", "Doing x"]);
    expect(shown(strip(start().turnEnds("completed"), ...ids).crew())[0]).toBe("Between turns");
    expect([ended.unmatched, asked.crew().unmatched]).toEqual([0, 0]);
  });
  it("learns a session from an event of its run before the crew looks at that run", () => {
    const r = run().start("x", { session_id: "s9" });
    strip(r.start("y", { session_id: "s9" }), "run_id", "agent_id");
    expect(r.agent().tools.map((t) => t.label)).toEqual(["Doing x", "Doing y"]);
  });
  it("does not guess when several agents share a session, except for what one of them has open", () => {
    const shared = { session_id: "s9" };
    const r = run()
      .join("bo", "Bo")
      .start("x", shared)
      .start("y", { ...shared, agent_id: "bo" });
    strip(r.start("z", shared), "agent_id");
    expect(r.crew().unmatched).toBe(1);
    strip(r.end("y", "completed", shared), "agent_id", "run_id");
    expect([r.agent("bo").tools, r.agent().tools.length, r.crew().unmatched]).toEqual([[], 1, 1]);
  });
  it("never credits openform with what it did not do", () => {
    const r = run().published({ session_id: "new" });
    expect(
      strip(r, "agent_id")
        .crew()
        .log.map((l) => lineText(l, artifactName))
        .at(-1),
    ).toBe("Unknown published lid v1");
    const asks = run().ask();
    Object.assign(asks.events.at(-1)?.payload as object, { asked_by: "openform" });
    expect(asks.crew().log.at(-1)?.text, "inside Ann's session").toBe("openform asks you: Allow it?");
  });
});

it("stays quick as drawings pile up, and takes them away again", () => {
  const r = run();
  const drawing = { part_id: "lid", shape: { type: "outline" }, tone: "agent" } as const;
  for (let i = 0; i < 20_000; i++) r.add("drawing.added", { drawing_id: `d${i}`, drawing });
  for (let i = 0; i < 19_998; i++) r.add("drawing.removed", { drawing_ids: [`d${i}`] });
  const began = performance.now();
  const crew = r.crew();
  expect(performance.now() - began).toBeLessThan(3000);
  expect(crew.drawings.values().map((d) => d.id)).toEqual(["d19998", "d19999"]);
}, 20_000);

it("stays quick as files and tasks pile up", () => {
  const r = run();
  for (let i = 0; i < 20_000; i++)
    r.add("tool.ended", {
      call: "x",
      outcome: "completed",
      files: [{ path: `f${i % 19_000}` }],
      interrupted: false,
    }).task(`Task ${i}`, { task_id: `t${i}` });
  const began = performance.now();
  const crew = r.crew();
  expect(performance.now() - began).toBeLessThan(3000);
  expect(crew.agents.get("ann")?.files.size).toBe(19_000);
  expect(crew.agents.get("ann")?.files.newest(2)).toEqual(["f18998", "f18999"]);
  expect([crew.tasks.get("t0")?.title, crew.tasks.get("t19999")?.title]).toEqual(["Task 0", "Task 19999"]);
}, 20_000);

it("lists the agent that waits for the user first", () => {
  const crew = run()
    .join("bo", "Bo")
    .task("Cut the lid", { agent_id: "bo" })
    .state("awaiting_approval", [], { agent_id: "bo" })
    .crew();
  const html = renderToStaticMarkup(<CrewList crew={crew} onSelect={() => {}} />);
  expect([...html.matchAll(/data-row="(\w+)"/g)].map((m) => m[1])).toEqual(["bo", "ann"]);
});

it("keeps who gave the task, and what was handed over, in the details", () => {
  const r = run().join("bo", "Bo").task().published();
  r.add("handoff.sent", { to: "bo", artifact: lid(), summary: "The lid" }, { agent_id: "ann" });
  for (let at = 0; at < 9; at++) r.say(`Note ${at}`);
  const shown = details(r.crew());
  expect(shown).toContain("From you");
  expect(shown).toMatch(/Handed over .+ to Bo/);
});

it("sets a row in only under its own lead, and names the lead of one that stands apart", () => {
  const under = { reports_to: "lena" };
  const r = run().join("lena", "Lena").join("bo", "Bo").join("cy", "Cy");
  for (const e of r.events) {
    if (e.kind === "agent.joined" && (e.agent_id === "bo" || e.agent_id === "cy"))
      Object.assign(e.payload as object, under);
  }
  const shown = (crew: Crew) => indented(waitingFirst(crew)).map((r) => [r.agent.id, r.depth, r.apart]);
  expect(shown(r.crew())).toEqual([
    ["ann", 0, false],
    ["lena", 0, false],
    ["bo", 1, false],
    ["cy", 1, false],
  ]);
  // The lead waits and moves up: those under it are not left set in below someone else.
  r.task("Cut the lid", { agent_id: "lena" }).state("awaiting_approval", [], { agent_id: "lena" });
  expect(shown(r.crew())).toEqual([
    ["lena", 0, false],
    ["ann", 0, false],
    ["bo", 0, true],
    ["cy", 0, true],
  ]);
  const html = renderToStaticMarkup(<CrewList crew={r.crew()} onSelect={() => {}} />);
  expect(html).toContain("1 waits for you");
  expect(html.match(/reports to Lena<\/em>/g)).toHaveLength(2);
});

it("shows an action once, and never the data or the written-out line breaks of an answer", () => {
  const r = run().task();
  r.add("tool.started", { call: "o", tool: "other", label: "openform_app: overview" });
  r.add("tool.ended", { call: "o", outcome: "completed", summary: '{"parts":3}', interrupted: false });
  r.say("## Done\nThe lid fits.");
  const crew = r.crew();
  const log = crew.log.map((l) => l.text);
  expect(log.slice(-2)).toEqual(["Ann: Read the project", "Ann: Done"]);
  expect(log.join()).not.toMatch(/[{}]|\\n|\n|##/);
  r.tried("submitted");
  expect(activityOf(r.crew(), r.agent())).toBe("Read the project");
});

it("keeps the whole of a reason that the sentence shortens", () => {
  const r = run().task();
  r.tried("failed", "Validation failed\nThe lid meets the hinge.");
  const line = r.crew().log.at(-1);
  expect([line?.text, line?.body]).toEqual([
    "Ann failed: Validation failed",
    "Validation failed\nThe lid meets the hinge.",
  ]);
});

it("leaves the backslashes of a Windows path alone, and keeps a name with a colon", () => {
  const r = run().join("bo", "Bo: tests").task();
  r.say("Saved to C:\\new\\arm.ino");
  expect(r.crew().log.at(-1)?.text).toBe("Ann: Saved to C:\\new\\arm.ino");
  expect(oneLine("The base is ready.\\nMore")).toBe("The base is ready.");
  r.start("x", { agent_id: "bo" });
  expect(r.crew().log.at(-1)?.step?.who).toBe("Bo: tests");
});
