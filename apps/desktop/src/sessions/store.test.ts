import type { Batch, Command, ProjectId, Reply } from "@openform/contracts";
import { expect, test } from "vitest";
import { SessionStore } from "./store";

const project = "p" as ProjectId;
const stream = { stream: "project", project_id: project } as const;

const event = (sequence: number) => ({
  event_id: `e${sequence}`,
  sequence,
  timestamp: "2026-01-01T00:00:00Z",
  source: "test",
  schema_version: 1,
  project_id: project,
  session_id: "s",
  turn_id: `t${sequence}`,
  kind: "turn.started",
  payload: { prompt: `Request ${sequence}`, asked_by: { who: "user" } },
});

const batch = (sequences: number[], head: number) =>
  ({ stream, events: sequences.map(event), previews: [], head }) as unknown as Batch;

const settle = () => new Promise((done) => setTimeout(done, 0));

test("an event told of while the history is read is asked for too", async () => {
  const asked: { after: number; give: (reply: Batch) => void }[] = [];
  let live: (b: Batch) => void = () => {};
  const ask = (command: Command) =>
    new Promise<Reply>((resolve) => {
      if (command.command !== "read_events") return;
      asked.push({
        after: command.args.after,
        give: (value) => resolve({ command_id: "c", result: "done", answer: { answer: "events", value } } as Reply),
      });
    });
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  live(batch([4], 4));
  asked[0]?.give(batch([1, 2], 2));
  await settle();
  expect(asked.map((a) => a.after)).toEqual([0, 2]);
  asked[1]?.give(batch([3, 4], 4));
  await settle();
  expect(store.getState().sessions[0]?.turns.map((t) => t.prompt)).toEqual([
    "Request 1",
    "Request 2",
    "Request 3",
    "Request 4",
  ]);
});

test("a whole batch is told of once", async () => {
  let live: (b: Batch) => void = () => {};
  const ask = async () =>
    ({ command_id: "c", result: "done", answer: { answer: "events", value: batch([], 0) } }) as unknown as Reply;
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let told = 0;
  store.subscribe(() => told++);
  live(batch([1, 2, 3, 4, 5], 5));
  expect(told).toBe(1);
  expect(store.getState().sessions[0]?.turns).toHaveLength(5);
});

test("a session is starting until it opens or cannot", async () => {
  let live: (b: Batch) => void = () => {};
  let before: (() => void) | undefined;
  const ask = async ({ command }: Command) => {
    before?.();
    const answer =
      command === "read_events" ? { answer: "events", value: batch([], 0) } : { answer: "session", value: "s" };
    return { command_id: "c", result: "done", answer } as unknown as Reply;
  };
  const store = new SessionStore(project, ask, (take) => {
    live = take;
    return () => {};
  });
  await settle();
  let sequence = 0;
  const tell = (kind: string, payload: object) => {
    const told = { ...event(++sequence), turn_id: undefined, kind, payload };
    live({ stream, events: [told], previews: [], head: sequence } as unknown as Batch);
  };
  const ready = () => tell("session.ready", { provider: "opencode", resumed: false });
  const starting = () => store.getState().starting.size > 0;

  await store.start("opencode");
  expect(starting()).toBe(true);
  tell("problem.reported", { problem: { kind: "network", message: "No answer yet." }, retrying: true });
  expect(starting()).toBe(true);
  tell("problem.reported", { problem: { kind: "other", message: "You said no." }, retrying: false });
  expect(starting()).toBe(false);
  expect(store.current()?.trouble).toBe("You said no.");

  await store.resume();
  expect(starting()).toBe(true);
  ready();
  expect(starting()).toBe(false);
  expect(store.current()?.trouble).toBeUndefined();

  // Told of before the command itself was answered.
  before = ready;
  await store.resume();
  expect(starting()).toBe(false);
});

test("a page that was loaded again sees which session is starting", async () => {
  const now = Date.now();
  const asked = { asked_by: "openform", approval_id: "a" };
  const closed = (outcome: string) => ["approval.closed", { ...asked, outcome }] as const;
  const requested = ["approval.requested", { ...asked, title: "Start", details: {}, choices: [] }] as const;
  const ready = ["session.ready", { provider: "opencode", resumed: false }] as const;
  const of = async (ago: number, ...events: (readonly [string, object])[]) => {
    const all = events.map(([kind, payload], i) => ({
      ...event(i + 1),
      turn_id: undefined,
      timestamp: new Date(now - ago).toISOString(),
      kind,
      payload,
    }));
    const value = { stream, events: all, previews: [], head: all.length };
    const ask = async () => ({ command_id: "c", result: "done", answer: { answer: "events", value } });
    const store = new SessionStore(project, ask as unknown as (command: Command) => Promise<Reply>, () => () => {});
    await settle();
    return store.getState().starting.has("s");
  };
  expect(await of(0, requested)).toBe(true);
  expect(await of(0, requested, closed("allowed"))).toBe(true);
  expect(await of(0, requested, closed("allowed"), ready)).toBe(false);
  expect(await of(0, requested, closed("refused"))).toBe(false);
  // openform crashed right after the yes.
  expect(await of(600_000, requested, closed("allowed"))).toBe(false);
});
