// The little that the screen itself keeps on this computer, and can forget at once.
import { viewWindow } from "./view-window";

export const CHAT_WIDTH = "openform.chat";
/** What was written in the start box, until a project is made from it. */
export const IDEA = "openform.idea";

/** The tab of a project that was open last. */
export const TAB = "openform.tab";
/** The AI program that a session starts with, unless the user picks another. */
export const PROVIDER = "openform.provider";
/** Set once the first screen, which asks who helps, is done with. */
export const AI_PICKED = "openform.ai-picked";

/** "yes" when the last project is to open with openform. */
export const REOPEN = "openform.reopen";
/** The version that ran last, to say when it has changed. */
export const RAN = "openform.ran";

const listeners = new Set<(key: string) => void>();

export function read(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function keep(key: string, value: string) {
  // A view's window leaves what is kept to the main window.
  if (viewWindow) return;
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Full or refused storage: what was typed is still on screen.
  }
}

/** Removes it, and tells whoever shows it. */
export function forget(key: string) {
  keep(key, "");
  for (const listener of listeners) listener(key);
}

export function onForgotten(key: string, listener: () => void) {
  const heard = (gone: string) => {
    if (gone === key) listener();
  };
  listeners.add(heard);
  return () => void listeners.delete(heard);
}
