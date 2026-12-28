import type { Batch, Command, ReceivedEvent, Reply } from "@openform/contracts";
import { events as contractSamples } from "@openform/contracts/samples";
import { describe, expect, it } from "vitest";
import { CrewFeed, replay } from "../src/index";
import { type Run, run } from "./run";

const batch = (events: readonly ReceivedEvent[], head = events.at(-1)?.sequence ?? 0, project = "p"): Batch => ({
  stream: { stream: "project", project_id: project },
  events: [...events],
  previews: [],
  head,
});
const failed: Reply = {
  command_id: "c",
  result: "failed",
  error: { code: "no_reply", message: "No answer.", next_step: "Try again." },
};

/** A core whose answers the test gives by hand. */
function core(runId?: string) {
  const asked: number[] = [];
  const waiting: ((reply: Reply) => void)[] = [];
  const send = (command: Command) => {
    if (command.command !== "read_events") throw new Error(command.command);
    expect(command.args.stream).toEqual({ stream: "project", project_id: "p" });
    asked.push(command.args.after);
    return new Promise<Reply>((resolve) => waiting.push(resolve));
  };
  const feed = new CrewFeed("p", send, runId);
  const reply = async (r: Reply) => {
    waiting.shift()?.(r);
    await new Promise((done) => setTimeout(done));
  };
  const give = (events: readonly ReceivedEvent[], head?: number) =>
    reply({ command_id: "c", result: "done", answer: { answer: "events", value: batch(events, head) } });
  return { feed, asked, give, fail: () => reply(failed), state: feed.getState };
}
const story = () => run().task().state("running").ask().start("x");
const isWhole = (s: ReturnType<CrewFeed["getState"]>, r: Run, id = "r") => {
  expect({ ...s.crew, history: 0 }).toEqual(replay(r.events, id));
  expect([s.catchingUp, s.problem]).toEqual([undefined, undefined]);
};

describe("catching up", () => {
  it("asks for everything so far, and says so until it is there", async () => {
    const c = core();
    expect([c.asked, c.state().catchingUp]).toEqual([[0], { have: 0, of: 0 }]);
    await c.give(story().events);
    isWhole(c.state(), story());
  });
  it("is done at once for a project with no events", async () => {
    const c = core();
    await c.give([], 0);
    expect([c.state().catchingUp, c.asked]).toEqual([undefined, [0]]);
  });
  it("reads a long history in parts, and does not play it on screen", async () => {
    const c = core();
    const { events } = story();
    await c.give(events.slice(0, 2), 5);
    expect([c.asked, c.state().crew.agents.size, c.state().catchingUp]).toEqual([[0, 2], 0, { have: 2, of: 5 }]);
    await c.give(events.slice(2), 5);
    isWhole(c.state(), story());
  });
  it("holds back what follows a gap, says so, and is whole after the answer", async () => {
    const c = core();
    const { events } = story();
    await c.give(events.slice(0, 2));
    c.feed.take(batch(events.slice(3)));
    expect({ ...c.state().crew, history: 0 }).toEqual(replay(events.slice(0, 2), "r"));
    expect([c.asked, c.state().catchingUp]).toEqual([[0, 2], { have: 2, of: 5 }]);
    await c.give(events.slice(2));
    isWhole(c.state(), story());
  });
  it("shows no part of what was missing until all of it is there, and marks it as history", async () => {
    const c = core();
    const { events } = story();
    await c.give(events.slice(0, 2));
    const before = c.state().crew;
    c.feed.take(batch([], 5));
    await c.give(events.slice(2, 3), 5);
    expect([c.state().crew, c.state().catchingUp]).toEqual([before, { have: 3, of: 5 }]);
    await c.give(events.slice(3), 5);
    isWhole(c.state(), story());
    expect(c.state().crew.history).toBe(5);
    c.feed.take(batch(story().say().events.slice(5)));
    expect([c.state().crew.sequence, c.state().crew.history]).toEqual([6, 5]);
  });
  it("notices when the newest events went missing", async () => {
    const c = core();
    await c.give(story().events.slice(0, 4));
    c.feed.take(batch([], 5));
    expect([c.asked, c.state().catchingUp]).toEqual([[0, 4], { have: 4, of: 5 }]);
  });
  it("takes events that come while it waits", async () => {
    const c = core();
    const { events } = story();
    c.feed.take(batch(events.slice(4)));
    expect(c.asked).toEqual([0]);
    await c.give(events.slice(0, 4));
    expect(c.asked).toEqual([0, 4]);
    await c.give(events.slice(4));
    isWhole(c.state(), story());
  });
  it("says what went wrong, keeps saying it is behind, and can try again", async () => {
    const c = core();
    await c.fail();
    expect(c.state().problem?.message).toBe("No answer.");
    expect(c.state().catchingUp).toBeDefined();
    c.feed.retry();
    expect([c.asked, c.state().problem]).toEqual([[0, 0], undefined]);
    await c.give(story().events);
    isWhole(c.state(), story());
  });
  it("asks again by itself when the next batch comes after a failure", async () => {
    const c = core();
    await c.give(story().events.slice(0, 2));
    c.feed.take(batch(story().events.slice(3, 4)));
    await c.fail();
    c.feed.take(batch(story().events.slice(4)));
    expect(c.asked).toEqual([0, 2, 2]);
  });
  it("does not ask for ever when the core has nothing to give", async () => {
    const c = core();
    await c.give([], 5);
    expect([c.asked, c.state().problem?.code]).toEqual([[0], "internal"]);
  });
  it("starts again when the core's events are not the ones on screen", async () => {
    const c = core();
    await c.give(story().events);
    const real = run().task("Another story").state("blocked");
    for (const e of real.events) e.event_id = `new-${e.event_id}`;
    c.feed.take(batch(real.events.slice(2)));
    expect([c.asked, c.state().catchingUp === undefined]).toEqual([[0, 0], false]);
    await c.give(real.events);
    isWhole(c.state(), real);
  });
  it("starts again after a rollback too large for the ids it remembers", async () => {
    const c = core();
    const old = run();
    for (let i = 0; i < 999; i++) old.say(`old ${i}`);
    await c.give(old.events);
    const now = run();
    for (let i = 0; i < 499; i++) now.say(`old ${i}`);
    c.feed.take(batch(now.say("new").events.slice(-1)));
    expect(c.asked).toEqual([0, 1000]);
    expect(c.state().catchingUp).toBeDefined();
    await c.give([], 501);
    expect(c.asked).toEqual([0, 1000, 0]);
    await c.give(now.events);
    isWhole(c.state(), now);
  });
  it.each(["during", "after"])("is not stuck when a batch from before a rollback comes %s the answer", async (when) => {
    const c = core();
    const old = run();
    for (let i = 0; i < 9; i++) old.say(`old ${i}`);
    const now = run().say("old 0").say("new");
    const late = () => c.feed.take(batch(old.events.slice(-1)));
    if (when === "during") late();
    await c.give(now.events);
    if (when === "after") late();
    expect([c.asked, c.state().catchingUp]).toEqual([[0, 3], { have: 3, of: 10 }]);
    await c.give([], 3);
    isWhole(c.state(), now);
    c.feed.take(batch(now.say("newer").events.slice(-1)));
    expect(c.asked).toEqual([0, 3]);
    isWhole(c.state(), now);
    // It must still notice a real gap.
    c.feed.take(batch([], 6));
    expect(c.asked).toEqual([0, 3, 4]);
  });
  it("does not start again for a batch that was only late", async () => {
    const c = core();
    await c.give(story().events);
    c.feed.take(batch(story().events.slice(3, 4)));
    await c.give([], 5);
    expect(c.asked).toEqual([0, 5]);
    isWhole(c.state(), story());
  });
  it("counts a repeated event once, under its own number or a new one", async () => {
    const c = core();
    const r = run().task().start("x");
    await c.give(r.events);
    const before = c.state().crew;
    c.feed.take(batch(r.events));
    c.feed.take(batch([{ ...(r.events[2] as ReceivedEvent), sequence: 4 }]));
    expect(c.state().crew).toBe(before);
    expect([c.asked, c.state().catchingUp]).toEqual([[0], undefined]);
  });
  it("does nothing after it is closed", async () => {
    const c = core();
    c.feed.close();
    await c.give(story().events);
    expect(c.state().crew.agents.size).toBe(0);
  });
});

describe("several runs in one stream", () => {
  const two = () =>
    run()
      .task()
      .join("zed", "Zed", { run_id: "r2" })
      .say("Between", { agent_id: "ann" })
      .say("Mine", { run_id: "r2", agent_id: "zed" });
  it("does not take another run's events for a gap, and follows the newest run", async () => {
    const c = core();
    await c.give(two().events.slice(0, 2));
    expect(c.state().crew.runId).toBe("r");
    c.feed.take(batch(two().events.slice(2)));
    expect(c.asked).toEqual([0]);
    expect(c.state().runs.map((x) => x.id)).toEqual(["r", "r2"]);
    isWhole(c.state(), two(), "r2");
  });
  it("shows the run that was asked for, from its beginning", async () => {
    const c = core();
    await c.give(two().events);
    c.feed.show("r");
    expect([c.state().crew.runId, c.state().crew.agents.size, c.state().runs.length]).toEqual(["r", 0, 2]);
    expect(c.state().catchingUp).toBeDefined();
    await c.give(two().events);
    isWhole(c.state(), two(), "r");
    c.feed.show("r");
    expect(c.asked).toEqual([0, 0]);
  });
  it("drops an answer that belongs to an earlier choice", async () => {
    const c = core("r");
    c.feed.show("r2");
    await c.give(two().events);
    expect(c.state().crew.agents.size).toBe(0);
    await c.give(two().events);
    isWhole(c.state(), two(), "r2");
  });
  it("lists each run with its name and how it ended", async () => {
    const c = core();
    const r = run().add("run.started", { name: "Build the arm", started_by: { who: "user" } });
    await c.give(r.events);
    expect(c.state().runs).toMatchObject([{ id: "r", name: "Build the arm", ended: undefined }]);
    c.feed.take(batch(r.add("run.ended", { outcome: "failed", interrupted: true }).events.slice(-1)));
    expect(c.state().runs).toMatchObject([{ name: "Build the arm", ended: { outcome: "interrupted" } }]);
  });
  it("leaves other streams alone", async () => {
    const c = core();
    await c.give(two().events);
    const before = c.state();
    c.feed.take({ stream: { stream: "app" }, events: [], previews: [], head: 90 });
    c.feed.take(batch(story().events, 90, "another project"));
    expect(c.state()).toBe(before);
  });
});

it("reads every kind that the Rust side writes", () => {
  const all = contractSamples.map((e, i) => ({ ...e, sequence: i + 1, run_id: "r" }));
  expect(new Set(all.map((e) => e.kind)).size).toBeGreaterThan(20);
  expect(() => replay(all, "r")).not.toThrow();
  expect(replay(all, "r").source).toBe("test");
});

describe("the last try at each task", () => {
  const tries = async (r: Run) => {
    const c = core();
    await c.give(r.events);
    return c;
  };
  it("is kept from an earlier run, with what became of it", async () => {
    const r = run()
      .task()
      .tried("submitted")
      .join("bob", "Bob", { run_id: "r2" })
      .task("Paint it", { task_id: "t2", run_id: "r2", agent_id: "bob" });
    const { state, feed } = await tries(r);
    const two = [...state().tries.values()].map((t) => [t.taskId, t.attemptId, t.title, t.state]);
    expect(two).toEqual([
      ["t", "try-t", "Cut the lid", "submitted"],
      ["t2", "try-t2", "Paint it", "running"],
    ]);
    const n = r.events.length;
    r.add("merge.finished", { files: [], changes: [] });
    feed.take(batch(r.events.slice(n)));
    expect(state().tries.get("t")).toMatchObject({ state: "merged", sequence: n + 1 });
  });
  it("is the newest one, says why it ended, and is not a helper's", async () => {
    const r = run().task().tried("interrupted", "openform was closed.");
    const other = { attempt_id: "try-2" };
    r.task("Cut the lid", other)
      .tried("failed", "Late news of the first.")
      .add("attempt.started", { title: "Help", from: { who: "user" }, helps: "try-2" }, { attempt_id: "try-3" })
      .tried("interrupted", "It ran out of memory.", other);
    const { state } = await tries(r);
    expect(state().tries.get("t")).toMatchObject({
      attemptId: "try-2",
      state: "interrupted",
      reason: "It ran out of memory.",
    });
  });
});

describe("the user’s own chats", () => {
  const said = (sequence: number, kind: string, payload: object) =>
    ({
      event_id: `c${sequence}`,
      sequence,
      timestamp: "2026-12-28T03:00:00Z",
      source: "live",
      schema_version: 1,
      project_id: "p",
      session_id: "one",
      turn_id: "t1",
      kind,
      payload,
    }) as unknown as ReceivedEvent;
  const events = [
    said(1, "session.ready", { provider: "codex", resumed: false }),
    said(2, "turn.started", { prompt: "Lift", asked_by: { who: "user" } }),
  ];

  it("are there without any run, and follow what comes in", async () => {
    const c = core();
    expect(c.state().chats.agents.size).toBe(0);
    await c.give(events.slice(0, 1));
    expect(c.state().chats.agents.get("one")?.status).toBe("ready");
    expect([c.state().crew.agents.size, c.state().runs.length]).toEqual([0, 0]);
    let told = 0;
    c.feed.subscribe(() => told++);
    c.feed.take(batch(events.slice(1)));
    expect(c.state().chats.agents.get("one")?.status).toBe("working");
    expect(told).toBe(1);
    // What was read as history is not news, and what came later is.
    expect([c.state().chats.history, c.state().chats.sequence]).toEqual([1, 2]);
  });

  it("are read again when the history was rolled back", async () => {
    const c = core();
    await c.give(events);
    c.feed.take(batch([{ ...events[0], event_id: "other" } as ReceivedEvent]));
    await c.give(events.slice(0, 1));
    expect(c.state().chats.agents.get("one")?.status).toBe("ready");
  });
});
