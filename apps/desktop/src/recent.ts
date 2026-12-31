// The folders opened lately. Only a shortcut: losing it loses nothing.
import { keepPicturesOf } from "./twin/picture";

const KEY = "openform.recent";
const KEPT = 5;

/** One from before the id was kept has none. */
type Recent = { folder: string; name: string; id?: string; theirs?: boolean };

export function readRecent(): Recent[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(found)) return [];
    return found.filter((x) => typeof x?.folder === "string" && typeof x?.name === "string").slice(0, KEPT);
  } catch {
    return [];
  }
}

/** Takes a folder off this list only. */
export function forgetRecent(folder: string) {
  try {
    const kept = readRecent().filter((x) => x.folder !== folder);
    localStorage.setItem(KEY, JSON.stringify(kept));
    keepPicturesOf(kept.map((x) => x.folder));
  } catch {
    // As below.
  }
}

export function noteRecent(folder: string, name: string, id: string, theirs?: boolean) {
  const rest = readRecent().filter((x) => x.folder !== folder);
  try {
    const kept = [{ folder, name, id, ...(theirs && { theirs }) }, ...rest].slice(0, KEPT);
    localStorage.setItem(KEY, JSON.stringify(kept));
    keepPicturesOf(kept.map((x) => x.folder));
  } catch {
    // Full or refused storage loses only this shortcut.
  }
}
