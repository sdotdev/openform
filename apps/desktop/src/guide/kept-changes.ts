// The changes of the last answers, kept on this computer. They are bounded, so
// that they never fill the store that the rest of the screen keeps things in.

import { keep, read } from "../own";
import type { TurnChange } from "./changes";

const INDEX = "openform.changes";
export const MOST_KEPT = 30;
/** Characters of all of them together. */
export const MOST_ROOM = 1_000_000;

/** Those for which there was no room: listed while the app runs, without how it was. */
const unkept = new Map<string, string>();
const listeners = new Set<() => void>();

export const changeKey = (project: string, turn: string) => `${INDEX}.${project}.${turn}`;

export function listenChanges(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const changeText = (key: string) => unkept.get(key) ?? read(key);

export function changeAt(key: string): (TurnChange & { unkept?: true }) | undefined {
  try {
    return JSON.parse(changeText(key)) as TurnChange;
  } catch {
    return undefined;
  }
}

const index = (): string[] => {
  try {
    return JSON.parse(read(INDEX)) as string[];
  } catch {
    return [];
  }
};

/** The newest answer that changed this project, as far as it is kept. */
export function latestChange(project: string): string | undefined {
  const start = changeKey(project, "");
  return index().findLast((k) => k.startsWith(start));
}

/** Keeps it, and drops the oldest ones that are one too many. */
export function keepChange(key: string, change: TurnChange) {
  unkept.delete(key);
  keep(key, "");
  const value = JSON.stringify(change);
  const keys = index().filter((k) => k !== key);
  let room = keys.reduce((all, k) => all + read(k).length, value.length);
  while (keys.length && (keys.length >= MOST_KEPT || room > MOST_ROOM)) {
    const oldest = keys.shift() as string;
    room -= read(oldest).length;
    keep(oldest, "");
  }
  if (value.length <= MOST_ROOM) keep(key, value);
  if (read(key) === value) keys.push(key);
  else {
    const bare = (all: TurnChange["changed"]) => all.map(({ target, name }) => ({ target, name }));
    const listed = { ...change, changed: bare(change.changed), removed: bare(change.removed), unkept: true };
    unkept.set(key, JSON.stringify(listed));
  }
  keep(INDEX, JSON.stringify(keys));
  for (const listener of listeners) listener();
}
