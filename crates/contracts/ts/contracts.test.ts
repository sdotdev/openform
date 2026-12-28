import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { example } from "./example";
import {
  type Batch,
  isKnown,
  KIND_NEEDS,
  newCommandId,
  type ReceivedEvent,
  type Reply,
  type StreamId,
  StreamReader,
  send,
} from "./index";
import { batch, events, replies, requests } from "./samples";

const project: StreamId = { stream: "project", project_id: "desk-arm" };
const part = (from: number, to: number, head = batch.head): Batch => ({
  ...batch,
  head,
  events: batch.events.filter((e) => e.sequence >= from && e.sequence <= to),
});
const sequences = (list: ReceivedEvent[]) => list.map((e) => e.sequence);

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

/** `tsc` checks the types. This checks that the numbers survive JavaScript too. */
it("the example project comes back the same as its files", () => {
  // @ts-expect-error: Vitest puts the files in here, and TypeScript does not know.
  const files: Record<string, unknown> = import.meta.glob("../../../tests/fixtures/projects/v3/*/*.json", {
    eager: true,
    import: "default",
  });
  const saved: Record<string, unknown> = {};
  for (const [list, items] of Object.entries(JSON.parse(JSON.stringify(example)))) {
    if (!Array.isArray(items)) continue;
    for (const item of items) saved[`../../../tests/fixtures/projects/v3/${list}/${item.id}.json`] = item;
  }
  expect(Object.keys(saved).length).toBeGreaterThan(30);
  expect(saved).toEqual(files);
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

  it("stops at a gap, asks once, and carries on with the answer", () => {
    const reader = new StreamReader(project);
    reader.take(part(1, 2, 2));
    expect(reader.take(part(5, 6, 6))).toMatchObject({ events: [], askAfter: 2 });
    // More batches come 125 times a second while the answer is on its way.
    expect(reader.take(part(7, 7, 7)).askAfter).toBeUndefined();
    const answer = reader.answer(part(3, 6, 6));
    expect(sequences(answer.events)).toEqual([3, 4, 5, 6]);
    // Event 7 came and was held back after the answer was put together.
    expect(answer.askAfter).toBe(6);
    expect(reader.answer(part(7, 7, 7))).not.toHaveProperty("askAfter");
  });

  it("asks again after a request that failed", () => {
    const reader = new StreamReader(project);
    expect(reader.take(part(2, 2, 2)).askAfter).toBe(0);
    expect(reader.answer().askAfter).toBeUndefined();
    expect(reader.take(part(3, 3, 3)).askAfter).toBe(0);
  });

  it("notices that the newest events went missing", () => {
    const reader = new StreamReader(project);
    expect(reader.take(part(1, 2, 4)).askAfter).toBe(2);
  });

  it("counts an unknown kind, so that it is not a gap", () => {
    const reader = new StreamReader(project);
    const [first, second, third] = part(1, 3).events as [ReceivedEvent, ReceivedEvent, ReceivedEvent];
    const strange = { ...second, kind: "engine.warmed", payload: { heat: 3 }, unreadable: true as const };
    const newer = { ...third, payload: { tool: "new" }, unreadable: true as const };
    const taken = reader.take({ ...batch, head: 3, events: [first, strange, newer] });
    expect(taken.askAfter).toBeUndefined();
    expect(taken.events.map(isKnown)).toEqual([true, false, false]);
    expect(taken.events[1]).toMatchObject({ kind: "engine.warmed", payload: { heat: 3 } });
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
    await expect(send(async (r) => done(r.command_id), about, "c9")).resolves.toEqual(done("c9"));
  });

  it("settles with an error when the reply is lost", async () => {
    vi.useFakeTimers();
    try {
      const reply = send(() => new Promise(() => {}), about);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(reply).resolves.toMatchObject({ result: "failed", error: { code: "no_reply" } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("settles with an error when the shell throws", async () => {
    const reply = send(() => Promise.reject(new Error("closed")), about);
    await expect(reply).resolves.toMatchObject({ result: "failed", error: { code: "internal" } });
  });

  it("gives each command its own id, and keeps one that is passed in", async () => {
    const seen: string[] = [];
    const via = async (r: { command_id: string }) => {
      seen.push(r.command_id);
      return done(r.command_id);
    };
    await send(via, about);
    await send(via, about);
    await send(via, about, "again");
    expect(new Set(seen).size).toBe(3);
    expect(seen[2]).toBe("again");
  });
});

it("a command id starts with the time it was made", () => {
  const id = newCommandId(0x0198_7654_3210);
  expect(id).toMatch(/^01987654-3210-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(newCommandId(0x0198_7654_3210)).not.toBe(id);
  expect(newCommandId() > id).toBe(true);
});

it("every sample request has its own id", () => {
  expect(new Set(requests.map((r) => r.command_id)).size).toBe(requests.length);
});
