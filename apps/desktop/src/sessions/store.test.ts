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
