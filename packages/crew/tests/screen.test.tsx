import type { Batch, Command, Event, ReceivedEvent, Reply } from "@openform/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { crowdEvents, crowdProject, crowdRun } from "../demo/crowd-events";
import {
  type Agent,
  AgentDetails,
  type Crew,
  CrewFeed,
  CrewList,
  CrewNews,
  CrewNotes,
  CrewTimeline,
  openSessions,
  partAt,
  partOfFileIn,
  replay,
  waitingOn,
  waitingWords,
} from "../src/index";
import { type Run, run } from "./run";

const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** Everything a person can read about a crew, without the hour, which depends on nothing here. */
const screen = (crew: Crew) =>
  [
    <CrewList key="l" crew={crew} onSelect={() => {}} />,
    <CrewTimeline key="t" crew={crew} onAgent={() => {}} />,
    ...[...crew.agents.keys()].map((id) => <AgentDetails key={id} crew={crew} agentId={id} />),
  ].map((view) => renderToStaticMarkup(view));

/** A core that holds events, and a stream to the screen that loses, repeats and mixes up batches. */
async function live(events: Event[], seed: number) {
  let x = seed;
  const random = () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
  let saved = 0;
  const batch = (from: number, to: number): Batch => ({
    stream: { stream: "project", project_id: crowdProject },
    events: events.slice(from, to),
    previews: [],
    head: saved,
  });
  const send = async (command: Command): Promise<Reply> => {
    if (command.command !== "read_events") throw new Error(command.command);
    if (random() < 0.2) await new Promise((done) => setTimeout(done));
    const { after } = command.args;
    // The core may give only a part.
    const value = batch(after, Math.min(saved, after + 700));
    return { command_id: "c", result: "done", answer: { answer: "events", value } };
  };
  const feed = new CrewFeed(crowdProject, send);
  while (saved < events.length) {
    const from = saved;
    saved = Math.min(events.length, saved + 1 + Math.floor(random() * 40));
    const dice = random();
    if (dice < 0.1) continue; // lost
    if (dice < 0.2) feed.take(batch(Math.max(0, from - 5), saved)); // some of it twice
    if (dice < 0.3)
      feed.take(batch(from + 1, saved)); // its start is lost
    else feed.take(batch(from, saved));
    if (random() < 0.3) await new Promise((done) => setTimeout(done));
  }
  feed.take(batch(saved, saved));
  for (let i = 0; i < 50 && feed.getState().catchingUp; i++) await new Promise((done) => setTimeout(done));
  return feed;
}

describe("a replay and the live run end on the same screen", () => {
  it.each([1, 2, 3, 4, 5, 6])("however the events came in, %i", async (seed) => {
    const events = crowdEvents(2000, { seed, source: "live" });
    const feed = await live(events, seed);
    const state = feed.getState();
    expect(state.catchingUp).toBeUndefined();
    expect(state.noticed.skipped).toBeGreaterThan(0);
    expect(state.noticed).toMatchObject({ reused: 0, repeated: 0 });
    const again = replay(
      events.map((e) => ({ ...e, source: "replay" })),
      crowdRun,
    );
    expect(state.crew.agents.size).toBe(20);
    // Only the note that says where the events come from, and the Stop button, may differ.
    expect(screen({ ...state.crew, source: "replay" })).toEqual(screen(again));
    expect({ ...state.crew, history: 0, source: "replay" }).toEqual(again);
    expect(words(renderToStaticMarkup(<CrewNotes {...state} />))).toBe("");
    expect(words(renderToStaticMarkup(<CrewNotes crew={again} />))).toBe("Replay of recorded events");
  });
});

describe("what is wrong with a stream is noticed", () => {
  const open = async (r: Run) => {
    const held: ReceivedEvent[] = [...r.events];
    const batch = (events: readonly ReceivedEvent[]): Batch => ({
      stream: { stream: "project", project_id: "p" },
      events: [...events],
      previews: [],
      head: held.length,
    });
    const feed = new CrewFeed("p", async (c) => ({
      command_id: "c",
      result: "done",
      answer: { answer: "events", value: batch(c.command === "read_events" ? held.slice(c.args.after) : []) },
    }));
    const settle = () => new Promise((done) => setTimeout(done, 5));
    await settle();
    return { feed, held, batch, settle, note: () => words(renderToStaticMarkup(<CrewNotes {...feed.getState()} />)) };
  };
  it("a skipped sequence", async () => {
    const r = run().task();
    const c = await open(r);
    r.say("one").say("two");
    c.held.push(...r.events.slice(2));
    c.feed.take(c.batch(r.events.slice(3)));
    expect(c.feed.getState().noticed.skipped).toBe(1);
    expect(c.note()).toContain("Catching up");
    await c.settle();
    expect(c.feed.getState().crew.log.at(-2)?.text).toContain("one");
    expect(c.note()).toBe("");
  });
  it("a reused sequence", async () => {
    const r = run().task().say("old");
    const c = await open(r);
    const other = { ...run().task().say("new").events[2], event_id: "another" } as ReceivedEvent;
    c.held[2] = other;
    c.feed.take(c.batch([other]));
    await c.settle();
    expect(c.feed.getState().noticed.reused).toBe(1);
    expect(c.feed.getState().crew.message?.text).toBe("new");
    expect(c.note()).toContain("The history was changed while it was open");
  });
  it("a repeated event_id, which counts once, also after everything was read again", async () => {
    const r = run().task().start("x");
    const c = await open(r);
    const twice = { ...r.events[2], sequence: 4 } as ReceivedEvent;
    c.held.push(twice);
    c.feed.take(c.batch([twice]));
    expect(c.feed.getState().noticed.repeated).toBe(1);
    expect(c.feed.getState().crew.log.filter((l) => l.text.includes("Doing x"))).toHaveLength(1);
    expect(c.note()).toContain("1 event is in the history twice, and counted once");
    c.feed.show("nobody");
    await c.settle();
    c.feed.show("r");
    await c.settle();
    expect(c.feed.getState().noticed.repeated).toBe(1);
  });
});

describe("what an agent waits for", () => {
  const on = (r: Run, id = "ann") => {
    const crew = r.crew();
    const w = waitingOn(crew, crew.agents.get(id) as Agent);
    return w && [w.on, waitingWords(crew, w)];
  };
  const limit = { problem: { kind: "usage_limit", message: "Limit reached." }, retrying: false } as const;
  it("the user, another agent, nobody yet, a limit or a tool", () => {
    expect(on(run().task().start("x").ask())).toEqual(["you", "You"]);
    const bob = run().join("bob", "Bob").task("Bob's", { agent_id: "bob", task_id: "t2" }).task();
    expect(on(bob.state("blocked", ["t2"]))).toEqual(["agent", "Bob"]);
    expect(on(run().task().state("blocked", ["t9"]))).toEqual(["task", "A task that nobody has yet"]);
    expect(on(run().task().add("problem.reported", limit))).toEqual(["limit", "A usage limit"]);
    expect(on(run().task().start("x"))).toEqual(["tool", "Doing x"]);
    expect([on(run()), on(run().task()), on(run().task().start("x").end("x"))]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
  it("a limit goes on after the attempt it cut off, and ends when work starts again", () => {
    const r = () => run().task().add("problem.reported", limit).turnEnds("failed").tried("interrupted", "Limit");
    expect(on(r())).toEqual(["limit", "A usage limit"]);
    expect(on(r().task("Again"))).toBeUndefined();
    const other = { problem: { kind: "network", message: "No line." }, retrying: false } as const;
    expect(on(run().task().add("problem.reported", other).turnEnds("failed").tried("interrupted"))).toBeUndefined();
  });
  it("says that it is a usage limit where the agent is shown", () => {
    const crew = run().task().add("problem.reported", limit).crew();
    expect(words(renderToStaticMarkup(<CrewList crew={crew} onSelect={() => {}} />))).toContain(
      "Usage limit. Limit reached.",
    );
  });
  it("is in the list and in the details", () => {
    const crew = run()
      .join("bob", "Bob")
      .task("Bob's", { agent_id: "bob", task_id: "t2" })
      .task()
      .state("blocked", ["t2"]);
    expect(words(screen(crew.crew()).join())).toContain("Waiting for Bob");
  });
});

describe("where a cursor goes", () => {
  const artifact = (id: string, ...files: string[][]) => ({
    about: { record: "part", id } as const,
    versions: files.map((paths, i) => ({
      version: i + 1,
      made_at: "2026-12-27T09:00:00Z",
      made_by: { who: "user" } as const,
      sources: [],
      files: paths.map((path) => ({ path, bytes: 1, sha256: "0" })),
    })),
  });
  const find = partOfFileIn([
    artifact("lid", ["parts/old.step"], ["parts/lid.step"]),
    artifact("arm", ["parts/arm.step", "parts/both.step"]),
    artifact("base", ["parts/both.step"]),
    { versions: artifact("x", ["notes.md"]).versions },
  ]);
  const at = (r: Run) => partAt(r.agent(), find);
  const wrote =
    (path: string, call = "x") =>
    (r: Run) =>
      r.add("tool.ended", { call, outcome: "completed", interrupted: false, files: [{ path }] });

  it("finds a part only for a current file that belongs to one part", () => {
    expect(["parts/lid.step", "./parts/lid.step", "parts\\lid.step"].map(find)).toEqual(["lid", "lid", "lid"]);
    expect(["parts/old.step", "parts/both.step", "notes.md", "lid.step", "/tmp/parts/lid.step"].map(find)).toEqual(
      Array(5).fill(undefined),
    );
  });
  it("goes to the part a tool names, and back to its task with the next tool that names none", () => {
    const r = run().task().start("x");
    expect(at(r)).toBeUndefined();
    r.add("tool.started", { call: "y", tool: "edit", label: "Cut", part_id: "lid" });
    expect(at(r)).toBe("lid");
    // The one that named it still runs.
    expect(at(r.start("z"))).toBe("lid");
    expect(at(r.end("y"))).toBe("lid");
    expect(at(r.start("w"))).toBeUndefined();
  });
  it("goes to the part whose file was changed, and nowhere for a file that no record names", () => {
    expect(at(wrote("parts/lid.step")(run().task().start("x")))).toBe("lid");
    expect(at(wrote("src/main.ts")(run().task().start("x")))).toBeUndefined();
    expect(partAt(wrote("parts/lid.step")(run().task().start("x")).agent())).toBeUndefined();
  });
  it("leaves a place that the agent pointed at until the agent leaves it", () => {
    const r = run().task().add("cursor.pointed", { part_id: "arm" }).start("x");
    expect(at(wrote("parts/lid.step")(r))).toBe("arm");
    expect(at(r.turnEnds("completed"))).toBe("arm");
    expect(at(r.add("cursor.left", {}))).toBeUndefined();
  });
  it("does not stay where work ended, or where none was done", () => {
    const cut = () => run().task().add("tool.started", { call: "y", tool: "edit", label: "Cut", part_id: "lid" });
    expect(at(cut().turnEnds("completed"))).toBeUndefined();
    expect(at(cut().tried("merged"))).toBeUndefined();
    expect(at(cut().add("run.ended", { outcome: "stopped", interrupted: false }))).toBeUndefined();
    expect(at(cut().end("y", "refused"))).toBeUndefined();
    expect(at(cut().end("y", "failed"))).toBe("lid");
  });
});

describe("one agent up close", () => {
  const details = (r: Run, more: Partial<Parameters<typeof AgentDetails>[0]> = {}) =>
    words(renderToStaticMarkup(<AgentDetails crew={r.crew()} agentId="ann" {...more} />));
  it("adds up every attempt, and never counts an unknown cost as nothing", () => {
    const paid = (n: number) => ({ state: "known", money: { millionths: n, currency: "USD" } }) as const;
    const r = run();
    const costs = [paid(100_000), paid(250_000), { state: "included" }, { state: "unknown", reason: "?" }] as const;
    for (const [i, cost] of costs.entries())
      r.task("Go", { attempt_id: `n${i}` }).add(
        "attempt.ended",
        { state: "merged", cost, tokens: {} },
        { attempt_id: `n${i}` },
      );
    // The end of an earlier attempt can come late, and it did cost something.
    r.task("Go", { attempt_id: "n9" });
    r.add("attempt.ended", { state: "stopped", cost: paid(50_000), tokens: {} }, { attempt_id: "n8" });
    expect(details(r)).toContain(
      "This run 0.40 USD, 1 attempt included in a plan and 1 attempt at a cost nobody reported",
    );
    expect(details(r)).toContain("This attempt Unknown until the attempt ends");
  });
  it("lists its questions, and who answered", () => {
    const close = (id: string, outcome: "allowed" | "refused" | "withdrawn", byYou: boolean) =>
      [
        "approval.closed",
        {
          approval_id: id,
          asked_by: "agent",
          outcome,
          interrupted: false,
          ...(byYou && { decision: outcome === "allowed" ? ("allow_once" as const) : ("refuse" as const) }),
        },
      ] as const;
    const r = run()
      .task()
      .ask("a", "Cut it?")
      .add(...close("a", "allowed", true));
    r.ask("b", "Print it?").add(...close("b", "allowed", false));
    r.ask("c", "Burn it?")
      .add(...close("c", "withdrawn", false))
      .ask("d", "Buy it?");
    const shown = details(r);
    for (const line of [
      "Cut it? You allowed it",
      "Print it? openform allowed it",
      "Burn it? No longer needed",
      "Buy it? Waiting for you",
    ])
      expect(shown).toContain(line);
  });
  it("offers Stop only for a live run that goes on, and only for sessions with an open turn", () => {
    const onStop = async () => undefined;
    const r = () =>
      run()
        .task()
        .add("turn.started", {} as never);
    expect(details(r(), { onStop })).toContain("Stop Ann");
    expect(details(r())).not.toContain("Stop Ann");
    expect(details(r().add("run.ended", { outcome: "stopped", interrupted: false }), { onStop })).not.toContain(
      "Stop Ann",
    );
    for (const source of ["replay", "sample", "test"] as const)
      expect(details(r().say("x", { source }), { onStop })).not.toContain("Stop Ann");
    expect(openSessions(r().agent())).toEqual(["s-r-ann"]);
    expect(openSessions(r().turnEnds("completed").agent())).toEqual([]);
    expect(details(r().turnEnds("completed"), { onStop })).toContain("Nothing is running.");
  });
  it("reads one change from the core, and says so when it is not there", async () => {
    const r = run().task().start("x");
    r.add("tool.ended", { call: "x", outcome: "completed", interrupted: false, files: [{ path: "a.ts", diff: "+1" }] });
    const asked: number[] = [];
    const feed = new CrewFeed("p", async (c) => {
      if (c.command !== "read_events") throw new Error();
      asked.push(c.args.after);
      const events = r.events.slice(c.args.after);
      const value: Batch = { stream: c.args.stream, events, previews: [], head: r.events.length };
      return { command_id: "c", result: "done", answer: { answer: "events", value } };
    });
    const sequence = r.agent().changes.get("a.ts") as number;
    expect(await feed.readChange(sequence, "a.ts")).toEqual({ path: "a.ts", diff: "+1" });
    expect(asked.at(-1)).toBe(sequence - 1);
    expect(await feed.readChange(sequence, "b.ts")).toMatchObject({ code: "not_found" });
    expect(await feed.readChange(2, "a.ts")).toMatchObject({ code: "not_found" });
  });
});

it("reads out news as it comes, and nothing from before", () => {
  const news = (crew: Crew) => words(renderToStaticMarkup(<CrewNews crew={crew} />));
  const crew = run().task().ask("a", "Cut it?").say("Hello").crew();
  expect(news(crew)).toBe("Ann asks you: Cut it?");
  expect(news({ ...crew, history: crew.sequence })).toBe("");
});

it("shows an agent that joined with no task and then spoke as ready", () => {
  const crew = replay(crowdEvents(60), crowdRun);
  const late = crew.agents.get("late") as Agent;
  expect([late.status, late.task, waitingOn(crew, late)]).toEqual(["ready", undefined, undefined]);
  expect(crew.log.some((l) => l.agentId === "late" && l.text.includes("have no task yet"))).toBe(true);
});

it("lists the files that changed last, also those that had changed before", () => {
  const r = run().task();
  const change = (n: number) =>
    r.add("tool.ended", { call: "x", outcome: "completed", interrupted: false, files: [{ path: `file-${n}.ts` }] });
  for (let n = 0; n < 60; n++) change(n);
  change(0);
  const html = renderToStaticMarkup(<AgentDetails crew={r.crew()} agentId={r.agent().id} />);
  const named = [...html.matchAll(/<li>(?:<!-- -->)?file-(\d+)\.ts/g)].map((m) => Number(m[1]));
  expect(named).toEqual([0, ...Array.from({ length: 49 }, (_, i) => 59 - i)]);
  expect(words(html)).toContain("And 10 more, changed earlier");
});
