// What each request in a chat did, step by step, as far as its events say.

import type { Event } from "@openform/contracts";
import { openformTool } from "@openform/ui/readable";
import { Grow } from "./grow";

export interface TurnWork {
  turn: string;
  /** The chat that was asked. */
  chat: string;
  /** ISO time of the newest thing it did. */
  at: string;
  /** openform's own tools that completed, one entry for each call. */
  tools: readonly string[];
  /** The files that completed steps changed, each once. */
  files: readonly string[];
  /** Calls that are running, by their id, and the openform tool of each. */
  running: Readonly<Record<string, string>>;
  outcome: "working" | "answered" | "stopped" | "failed";
}

export type Turns = Grow<string, TurnWork>;

export function takeTurn(turns: Turns, e: Event): Turns {
  const { turn_id: turn, session_id: chat, timestamp: at } = e;
  if (turn === undefined || chat === undefined) return turns;
  const fresh: TurnWork = { turn, chat, at, tools: [], files: [], running: {}, outcome: "working" };
  if (e.kind === "turn.started") return turns.with(turn, fresh);
  const old = turns.get(turn) ?? fresh;
  if (e.kind === "tool.started") {
    const running = { ...old.running, [e.payload.call]: openformTool(e.payload.label) ?? "" };
    return turns.with(turn, { ...old, at, running });
  }
  if (e.kind === "tool.ended") {
    const { [e.payload.call]: tool, ...running } = old.running;
    const done = e.payload.outcome === "completed";
    const tools = done && tool ? [...old.tools, tool] : old.tools;
    const changed = done ? (e.payload.files ?? []).map((f) => f.path) : [];
    const files = changed.length ? [...new Set([...old.files, ...changed])] : old.files;
    return turns.with(turn, { ...old, at, tools, files, running });
  }
  if (e.kind === "turn.ended") {
    const { outcome, interrupted } = e.payload;
    const ended = interrupted || outcome === "stopped" ? "stopped" : outcome === "completed" ? "answered" : "failed";
    return turns.with(turn, { ...old, at, running: {}, outcome: ended });
  }
  return turns;
}

export const noTurns = (): Turns => new Grow();
