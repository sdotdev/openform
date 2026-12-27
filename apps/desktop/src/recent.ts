// The folders opened lately. Only a shortcut: losing it loses nothing.
const KEY = "openform.recent";
const KEPT = 5;

export function readRecent(): { folder: string; name: string }[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(found)) return [];
    return found.filter((x) => typeof x?.folder === "string" && typeof x?.name === "string").slice(0, KEPT);
  } catch {
    return [];
  }
}

export function noteRecent(folder: string, name: string) {
  const rest = readRecent().filter((x) => x.folder !== folder);
  try {
    localStorage.setItem(KEY, JSON.stringify([{ folder, name }, ...rest].slice(0, KEPT)));
  } catch {
    // Full or refused storage loses only this shortcut.
  }
}
