import type { Event, ReceivedEvent } from "@openform/contracts";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AgentDetails,
  activityOf,
  applyChat,
  CHATS,
  type Crew,
  CrewList,
  CrewNotes,
  emptyCrew,
  lastChats,
  lineText,
  openSessions,
  partAt,
  replay,
  withChats,
} from "../src/index";
import { run } from "./run";

type Payload<K extends Event["kind"]> = Extract<Event, { kind: K }>["payload"];

/** What a chat really sends: a session and a turn, and neither a run nor an agent. */
class Chat {
  events: ReceivedEvent[] = [];
  add<K extends Event["kind"]>(kind: K, payload: Payload<K>, more: Partial<Event> = {}) {
    const sequence = this.events.length + 1;
    this.events.push({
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
      ...more,
    } as Event);
    return this;
  }
  open = (session = "one", model?: string, resumed = false) =>
    this.add("session.ready", { provider: "codex", resumed, ...(model && { model }) }, { session_id: session });
  ask = (prompt = "Make the arm longer", more: Partial<Event> = {}) =>
    this.add("turn.started", { prompt, asked_by: { who: "user" } }, more);
  start = (label: string, part?: string) =>
    this.add("tool.started", { call: label, tool: "edit", label, ...(part && { part_id: part }) });
  end = (label: string, path?: string) =>
    this.add("tool.ended", {
      call: label,
      outcome: "completed",
      interrupted: false,
      ...(path && { files: [{ path, diff: "+1" }] }),
    } as Payload<"tool.ended">);
  over = (outcome: Payload<"turn.ended">["outcome"] = "completed", more: Partial<Payload<"turn.ended">> = {}) =>
    this.add("turn.ended", { outcome, interrupted: false, ...more });
  crew = (rest: Crew = emptyCrew(), program = (p: string) => (p === "codex" ? "Codex" : p)) =>
    this.events.reduce((all, e) => applyChat(all, e, rest, program), emptyCrew(CHATS));
}
const chat = () => new Chat().open();
const one = (c: Crew, id = "one") => {
  const a = c.agents.get(id);
  if (!a) throw new Error(`no ${id}`);
  return a;
};
const now = (c: Crew, id = "one") => [one(c, id).status, activityOf(c, one(c, id))];
const text = (node: ReactElement) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("a chat", () => {
  it("is there once its program has opened it, and never before", () => {
    const early = new Chat().ask().start("x").crew();
    expect([early.agents.size, early.unmatched]).toEqual([0, 0]);
    const c = new Chat().open("one", "gpt").crew();
    expect(one(c)).toMatchObject({ name: "Chat 1", provider: "Codex", model: "gpt", discipline: "chat" });
    expect(now(c)).toEqual(["ready", "Nothing asked yet"]);
    expect(c.unmatched).toBe(0);
  });

  it("shows what it was asked and what it does, and that it answered", () => {
    const c = chat().ask("Make the arm longer\nand thinner");
    expect(now(c.crew())).toEqual(["working", "Make the arm longer"]);
    expect(now(c.start("Editing arm.step").crew())).toEqual(["working", "Editing arm.step"]);
    c.end("Editing arm.step", "arm.step").over();
    expect(now(c.crew())).toEqual(["ready", "Answered in the chat"]);
    expect(one(c.crew()).files.newest(5)).toEqual(["arm.step"]);
    expect(c.crew().log.map((l) => lineText(l))).toEqual([
      "Chat 1 opened with Codex",
      "You asked Chat 1: Make the arm longer",
      "Chat 1: Editing arm.step",
      "Chat 1 finished",
      "Chat 1 answered",
    ]);
  });

  it("cuts a long request without breaking a letter", () => {
    const title = one(chat().ask("\u{1F527}".repeat(200)).crew()).task?.title;
    expect(title).toBe(`${"\u{1F527}".repeat(119)}\u2026`);
  });

  it("says how a request ended when it was not answered", () => {
    const problem = { kind: "other", message: "The program broke." } as unknown as NonNullable<
      Payload<"turn.ended">["problem"]
    >;
    const limit = { ...problem, kind: "usage_limit", message: "Used up." } as typeof problem;
    const ended = (...how: Parameters<Chat["over"]>) =>
      now(
        chat()
          .ask()
          .start("x")
          .over(...how)
          .crew(),
      );
    expect(ended("failed", { problem })).toEqual(["failed", "The program broke."]);
    expect(ended("failed", { interrupted: true })).toEqual(["interrupted", "Cut off before it finished"]);
    expect(ended("stopped")).toEqual(["ready", "Stopped by you"]);
    expect(ended("model_refused")).toEqual(["failed", "The model declined to go on"]);
    expect(ended("failed", { problem: limit })).toEqual(["failed", "Usage limit. Used up."]);
    // The next request starts clean.
    expect(now(chat().ask().over("failed", { problem: limit }).ask("Again").crew())).toEqual(["working", "Again"]);
  });

  it("waits for the user while it asks, and can be stopped", () => {
    const c = chat().ask();
    c.add("approval.requested", {
      approval_id: "q",
      asked_by: "agent",
      title: "Run make?",
      details: {},
      choices: ["allow_once", "refuse"],
    } as unknown as Payload<"approval.requested">);
    expect(now(c.crew())).toEqual(["waiting", "Run make?"]);
    expect(openSessions(one(c.crew()))).toEqual(["one"]);
    expect(openSessions(one(c.over().crew()))).toEqual([]);
  });

  it("keeps its name and its work when it is opened again", () => {
    const c = chat().ask().end("x", "a.txt").over().open("two").open("one", "other", true);
    expect(one(c.crew())).toMatchObject({ name: "Chat 1", model: "other" });
    expect(one(c.crew()).files.size).toBe(1);
    expect(one(c.crew(), "two").name).toBe("Chat 2");
  });

  it("points at the part that its action names, until the request is over", () => {
    const c = chat().ask().start("Turning the arm", "arm");
    expect(partAt(one(c.crew()))).toBe("arm");
    expect(partAt(one(c.over().crew()))).toBeUndefined();
  });
});

describe("chats and runs", () => {
  it("never takes what a run did for a chat, also when an event leaves out the run", () => {
    const story = run().start("x");
    const crew = replay(story.events, "r");
    const bare = story.events.map(
      (e) => ({ ...e, run_id: undefined, agent_id: undefined }) as unknown as ReceivedEvent,
    );
    const ready = { ...chat().events[0], session_id: "s-r-ann" } as ReceivedEvent;
    const chats = [ready, ...story.events, ...bare].reduce((all, e) => applyChat(all, e, crew), emptyCrew(CHATS));
    expect(chats).toEqual(emptyCrew(CHATS));
    // Also before anything was learned of that run.
    const named = { ...ready, run_id: "r", agent_id: "ann" } as ReceivedEvent;
    expect(applyChat(emptyCrew(CHATS), named, emptyCrew())).toEqual(emptyCrew(CHATS));
  });

  it("puts both beside the parts, and says when one of them is not real", () => {
    const crew = run().start("x").crew();
    const chats = chat().ask().crew();
    expect([...withChats(crew, chats).agents.keys()]).toEqual(["ann", "one"]);
    expect(withChats(crew, emptyCrew(CHATS))).toBe(crew);
    const sample = { ...chats, source: "sample" as const };
    expect(text(<CrewNotes crew={withChats(crew, sample)} />)).toContain("Sample data");
    expect(text(<CrewNotes crew={withChats(emptyCrew(), chats)} />)).toBe("");
  });

  it("keeps the chats that were asked last, each at its place by when it was opened", () => {
    const c = new Chat().open("one").open("two").open("three");
    c.ask("a", { session_id: "one", turn_id: "x" });
    expect([...lastChats(c.crew(), 2).agents.keys()]).toEqual(["three", "one"]);
    expect([...lastChats(c.ask("b", { session_id: "one", turn_id: "y" }).crew(), 9).agents.keys()]).toEqual([
      "three",
      "two",
      "one",
    ]);
  });
});

it("reads as a chat, and claims no cost", () => {
  const c = chat().ask().crew();
  const words = text(<AgentDetails crew={c} agentId="one" />);
  expect(words).toContain("Asked last");
  expect(words).toContain("From you");
  expect(words).toContain("openform does not record what a chat costs");
  expect(words).not.toMatch(/attempt|task/i);
  expect(text(<CrewList crew={c} onSelect={() => {}} />)).toContain("Chat 1 Codex");
});
