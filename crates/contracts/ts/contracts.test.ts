import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { type Batch, type Event, KIND_NEEDS, type Reply, type StreamId, StreamReader, send } from "./index";
import { batch, events, replies, requests } from "./samples";

const project: StreamId = { stream: "project", project_id: "desk-arm" };
const part = (from: number, to: number, head = batch.head): Batch => ({
  ...batch,
  head,
  events: batch.events.filter((e) => e.sequence >= from && e.sequence <= to),
});
const sequences = (list: Event[]) => list.map((e) => e.sequence);

describe("samples from Rust", () => {
  it("carry the ids that their kind needs", () => {
    for (const event of events) {
      for (const field of KIND_NEEDS[event.kind]) expect(event, event.kind).toHaveProperty(field);
    }
  });
  it("narrow by kind", () => {
    const event = events.find((e) => e.kind === "tool.ended");
    if (event?.kind !== "tool.ended") throw new Error("no sample");
    expectTypeOf(event.payload.outcome).toEqualTypeOf<"completed" | "refused" | "stopped" | "withdrawn" | "failed">();
  });
});

describe("StreamReader", () => {
  it("takes batches in order", () => {
    const reader = new StreamReader(project);
    expect(sequences(reader.take(part(1, 3, 3)).events)).toEqual([1, 2, 3]);
    expect(reader.take(part(4, 5, 5))).toMatchObject({ events: [{ sequence: 4 }, { sequence: 5 }] });
    expect(reader.last).toBe(5);
  });

  it("ignores what it already has", () => {
    const reader = new StreamReader(project);
    reader.take(part(1, 3, 3));
    expect(sequences(reader.take(part(2, 4, 4)).events)).toEqual([4]);
  });

  it("stops at a gap, asks, and carries on with the answer", () => {
    const reader = new StreamReader(project);
    reader.take(part(1, 2, 2));
    const late = reader.take(part(5, 6, 6));
    expect(late).toMatchObject({ events: [], askAfter: 2 });
    const answer = reader.take(part(3, 6, 6));
    expect(sequences(answer.events)).toEqual([3, 4, 5, 6]);
    expect(answer.askAfter).toBeUndefined();
  });

  it("notices that the newest events went missing", () => {
    const reader = new StreamReader(project);
    expect(reader.take(part(1, 2, 4)).askAfter).toBe(2);
    expect(reader.take({ ...batch, events: [], previews: [], head: 4 }).askAfter).toBe(2);
  });

  it("leaves other streams alone", () => {
    const reader = new StreamReader({ stream: "project", project_id: "other" });
    expect(reader.take(batch)).toEqual({ events: [], previews: [] });
    expect(new StreamReader({ stream: "app" }).take(batch).events).toEqual([]);
  });
});

describe("send", () => {
  const about = { command: "about" } as const;
  const done = (id: string): Reply => ({ ...(replies[0] as Reply), command_id: id });

  it("passes on the reply", async () => {
    await expect(send(async (r) => done(r.command_id), about, 1000, "c9")).resolves.toEqual(done("c9"));
  });

  it("settles with an error when the reply is lost", async () => {
    vi.useFakeTimers();
    try {
      const reply = send(() => new Promise(() => {}), about, 5000);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(reply).resolves.toMatchObject({ result: "failed", error: { code: "no_reply" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles with an error when the shell throws", async () => {
    const reply = send(() => Promise.reject(new Error("closed")), about, 1000);
    await expect(reply).resolves.toMatchObject({ result: "failed", error: { code: "internal" } });
  });

  it("gives each command its own id, and keeps one that is passed in", async () => {
    const seen: string[] = [];
    const via = async (r: { command_id: string }) => {
      seen.push(r.command_id);
      return done(r.command_id);
    };
    await send(via, about, 1000);
    await send(via, about, 1000);
    await send(via, about, 1000, "again");
    expect(new Set(seen).size).toBe(3);
    expect(seen[2]).toBe("again");
  });
});

it("every sample request has its own id", () => {
  expect(new Set(requests.map((r) => r.command_id)).size).toBe(requests.length);
});
