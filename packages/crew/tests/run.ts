import type { Event, ReceivedEvent } from "@openform/contracts";
import { type Agent, type Crew, replay } from "../src/crew";

type Payload<K extends Event["kind"]> = Extract<Event, { kind: K }>["payload"];

export const lid = (version = 1) => ({ artifact_id: "a1", version });
export const artifactName = (id: string) => ({ a1: "lid" })[id];

/** Builds a short stream by hand, about one agent called Ann unless told otherwise. */
export class Run {
  events: ReceivedEvent[] = [];

  add<K extends Event["kind"]>(kind: K, payload: Payload<K>, more: Partial<Event> = {}) {
    const sequence = this.events.length + 1;
    this.events.push({
      event_id: `e${sequence}`,
      sequence,
      timestamp: "2026-12-27T09:00:00Z",
      source: "live",
      schema_version: 1,
      project_id: "p",
      run_id: "r",
      agent_id: "ann",
      task_id: "t",
      // A session belongs to one agent in one run.
      session_id: `s-${more.run_id ?? "r"}-${more.agent_id ?? "ann"}`,
      turn_id: "u",
      ...(/^(attempt|merge)/.test(kind) && { attempt_id: `try-${more.task_id ?? "t"}` }),
      kind,
      payload,
      ...more,
    } as Event);
    return this;
  }
  /** What Rust sends for an event it could not read. */
  unreadable(kind: string, more: object = {}) {
    this.add("cursor.left", {});
    this.events.push({
      ...this.events.pop(),
      kind,
      payload: { state: "accepted" },
      unreadable: true,
      ...more,
    } as never);
    return this;
  }
  join = (id = "ann", name = "Ann", more: Partial<Event> = {}) =>
    this.add(
      "agent.joined",
      { name, discipline: "firmware", tier: "discipline", provider: "Codex" },
      { agent_id: id, ...more },
    );
  task = (title = "Cut the lid", more: Partial<Event> = {}) =>
    this.add("attempt.started", { title, from: { who: "user" } }, more);
  tried = (state: Payload<"attempt.ended">["state"], reason?: string, more: Partial<Event> = {}) =>
    this.add(
      "attempt.ended",
      { state, ...(reason && { reason }), cost: { state: "included" }, tokens: { input: 1200 } },
      more,
    );
  state = (state: Payload<"task.state">["state"], waits_for: string[] = [], more: Partial<Event> = {}) =>
    this.add("task.state", { state, waits_for }, more);
  start = (call: string, more: Partial<Event> = {}) =>
    this.add("tool.started", { call, tool: "edit", label: `Doing ${call}` }, more);
  published = (more: Partial<Event> = {}) => this.add("artifact.published", { artifact: lid() }, more);
  /** Rust says so when openform closed in the middle. */
  cutOff = () => {
    for (const e of this.events.slice(-1)) Object.assign(e.payload as object, { interrupted: true });
    return this;
  };
  end = (call: string, outcome: Payload<"tool.ended">["outcome"] = "completed", more: Partial<Event> = {}) =>
    this.add("tool.ended", { call, outcome, summary: `Did ${call}`, interrupted: false }, more);
  ask = (id = "q", title = "Allow it?") =>
    this.add("approval.requested", {
      approval_id: id,
      asked_by: "agent",
      title,
      details: { reason: "It costs money", raw: null },
      choices: ["allow_once", "refuse"],
    });
  say = (text = "Hello", more: Partial<Event> = {}) => this.add("message.public", { text }, more);
  turnEnds = (outcome: Payload<"turn.ended">["outcome"], message?: string) =>
    this.add("turn.ended", {
      outcome,
      interrupted: false,
      ...(message && { problem: { kind: "usage_limit", message } }),
    });

  crew = (runId = "r"): Crew => replay(this.events, runId);
  agent = (id = "ann"): Agent => this.crew().agents.get(id) as Agent;
}

export const run = () => new Run().join();
