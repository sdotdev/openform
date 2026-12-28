// What an agent may hand openform in a reply: questions for the user, or a first
// design. The text is untrusted, so everything is checked, and anything that is
// not exactly right is shown as the plain text that it is (record 0034).

import type { PinRole, Priority } from "@openform/contracts";

export interface Question {
  id: string;
  ask: string;
  why?: string;
  options: string[];
  /** The one the agent would pick, as a place in `options`. */
  suggest?: number;
}

export interface Questions {
  kind: "questions";
  intro?: string;
  questions: Question[];
}

export interface DesignPin {
  id: string;
  label: string;
  role: PinRole;
}

export interface DesignPart {
  id: string;
  name: string;
  count: number;
  pins: DesignPin[];
  /** The code of its shape, in openform's form. */
  shape?: string;
  /** Where each piece stands, in mm. Only as many as are given. */
  at: [number, number, number][];
}

/** `piece` counts from 1. */
export interface End {
  part: string;
  piece: number;
  pin: string;
}

export interface Design {
  kind: "design";
  summary: string;
  requirements: { text: string; priority: Priority }[];
  parts: DesignPart[];
  wires: { from: End; to: End }[];
  /** What the user should look at or decide next. */
  next?: string;
}

export type Block = Questions | Design;

export interface Reply {
  before: string;
  block?: Block;
  after: string;
  /** A block has begun and has not ended yet. */
  unfinished?: true;
}

export const FENCE = "openform";

const ROLES: readonly string[] = ["ground", "source", "supply", "output", "input", "input_or_output", "passive"];
const PRIORITIES: readonly string[] = ["must", "should", "could"];
/** An id of a part or a pin, as it is written in the block. */
const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

type Json = Record<string, unknown>;

class Wrong extends Error {}
const must = (ok: unknown): void => {
  if (!ok) throw new Wrong();
};
const object = (value: unknown): Json => {
  must(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Json;
};
const text = (value: unknown, most: number): string => {
  must(typeof value === "string" && value.trim() && value.length <= most);
  return (value as string).trim();
};
const list = (value: unknown, least: number, most: number): unknown[] => {
  must(Array.isArray(value) && value.length >= least && value.length <= most);
  return value as unknown[];
};
const whole = (value: unknown, least: number, most: number): number => {
  must(Number.isInteger(value) && (value as number) >= least && (value as number) <= most);
  return value as number;
};
const id = (value: unknown): string => {
  must(typeof value === "string" && ID.test(value));
  return value as string;
};
const once = (ids: string[]) => must(new Set(ids).size === ids.length);

function questions(raw: Json): Questions {
  const all = list(raw.questions, 1, 7).map((entry): Question => {
    const q = object(entry);
    const options = list(q.options, 2, 6).map((o) => text(o, 80));
    once(options);
    return {
      id: id(q.id),
      ask: text(q.ask, 160),
      options,
      ...(q.why !== undefined && { why: text(q.why, 200) }),
      ...(q.suggest !== undefined && { suggest: whole(q.suggest, 0, options.length - 1) }),
    };
  });
  once(all.map((q) => q.id));
  return { kind: "questions", questions: all, ...(raw.intro !== undefined && { intro: text(raw.intro, 300) }) };
}

function design(raw: Json): Design {
  const parts = list(raw.parts, 1, 40).map((entry): DesignPart => {
    const p = object(entry);
    const count = p.count === undefined ? 1 : whole(p.count, 1, 64);
    const pins = list(p.pins ?? [], 0, 64).map((each): DesignPin => {
      const pin = object(each);
      must(ROLES.includes(pin.role as string));
      return { id: id(pin.id), label: text(pin.label, 20), role: pin.role as PinRole };
    });
    once(pins.map((pin) => pin.id));
    const at = list(p.at ?? [], 0, count).map((each) => {
      const point = list(each, 3, 3);
      must(point.every((n) => typeof n === "number" && Math.abs(n) <= 100_000));
      return point as [number, number, number];
    });
    return {
      id: id(p.id),
      name: text(p.name, 60),
      count,
      pins,
      at,
      ...(p.shape !== undefined && { shape: text(p.shape, 20_000) }),
    };
  });
  once(parts.map((p) => p.id));
  once(parts.map((p) => p.name.toLowerCase()));
  const end = (value: unknown): End => {
    const e = object(value);
    const part = parts.find((p) => p.id === e.part);
    must(part?.pins.some((pin) => pin.id === e.pin));
    return { part: e.part as string, pin: e.pin as string, piece: whole(e.piece ?? 1, 1, part?.count ?? 0) };
  };
  const wires = list(raw.wires ?? [], 0, 200).map((entry) => {
    const w = object(entry);
    const from = end(w.from);
    const to = end(w.to);
    must(from.part !== to.part || from.piece !== to.piece || from.pin !== to.pin);
    return { from, to };
  });
  const requirements = list(raw.requirements, 1, 20).map((entry) => {
    const r = object(entry);
    must(PRIORITIES.includes(r.priority as string));
    return { text: text(r.text, 200), priority: r.priority as Priority };
  });
  return {
    kind: "design",
    summary: text(raw.summary, 800),
    requirements,
    parts,
    wires,
    ...(raw.next !== undefined && { next: text(raw.next, 200) }),
  };
}

function read(source: string): Block | undefined {
  try {
    const raw = object(JSON.parse(source));
    if (raw.kind === "questions") return questions(raw);
    if (raw.kind === "design") return design(raw);
    return undefined;
  } catch (error) {
    if (error instanceof Wrong || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

const OPENS = new RegExp(`(^|\\n)\`\`\`${FENCE}[ \\t]*\\r?\\n`);
const CLOSES = /\n```[ \t]*(?=\r?\n|$)/;

/** The first block of a reply, with the words around it. */
export function readReply(reply: string): Reply {
  const open = OPENS.exec(reply);
  if (!open) return { before: reply, after: "" };
  const before = reply.slice(0, open.index).trim();
  const rest = reply.slice(open.index + open[0].length);
  const close = CLOSES.exec(rest);
  if (!close) return { before, after: "", unfinished: true };
  const block = read(rest.slice(0, close.index));
  // Broken: all of it stays as the agent wrote it.
  if (!block) return { before: reply, after: "" };
  return { before, block, after: rest.slice(close.index + close[0].length).trim() };
}

/**
 * The same reply with every text that goes on screen, or into a record, passed
 * through `safe`. Code is left as it is: it is only run, in a box of its own.
 */
export function shownReply(reply: Reply, safe: (text: string) => string): Reply {
  const walk = (value: unknown, key: string): unknown => {
    if (typeof value === "string") return key === "shape" ? value : safe(value);
    if (Array.isArray(value)) return value.map((each) => walk(each, key));
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, walk(each, name)]));
  };
  return walk(reply, "") as Reply;
}
