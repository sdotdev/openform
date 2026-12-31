// What was typed into a file and is not saved yet. It is kept on this computer, so
// that another tab, another file or a closed window loses nothing.

export type Draft = {
  text: string;
  /** The file's text that the typing started from. */
  base: string;
  /** The revision of that text. A save is refused when the file has another by then. */
  revision: string;
  /** How that file ended its lines, and whether it began with a byte order mark. */
  crlf: boolean;
  bom: boolean;
};

const PREFIX = "openform.file-draft.";
/**
 * The most letters that all drafts may take together in what the computer keeps.
 * That store is small, and the chat's box and the settings lie in it too.
 */
export const MOST_KEPT = 1_000_000;
// Also held here, for when the computer refuses to keep it.
const held = new Map<string, Draft>();
const key = (project: string, path: string) => `${PREFIX}${project}\n${path}`;

export function readDraft(project: string, path: string): Draft | undefined {
  const at = key(project, path);
  const here = held.get(at);
  if (here) return here;
  try {
    const found: unknown = JSON.parse(localStorage.getItem(at) ?? "null");
    const draft = found as Partial<Draft> | null;
    if (
      typeof draft?.text === "string" &&
      typeof draft.base === "string" &&
      typeof draft.revision === "string" &&
      typeof draft.crlf === "boolean" &&
      typeof draft.bom === "boolean"
    ) {
      return draft as Draft;
    }
  } catch {
    // What cannot be read is as if it were not there.
  }
  return undefined;
}

/** How many letters the drafts of all other files take in the store. */
function others(at: string) {
  let letters = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const other = localStorage.key(i);
    if (other && other !== at && other.startsWith(PREFIX)) letters += localStorage.getItem(other)?.length ?? 0;
  }
  return letters;
}

/** Says whether it is kept for after a restart too, and not only while the window is open. */
export function keepDraft(project: string, path: string, draft: Draft | undefined): boolean {
  const at = key(project, path);
  if (draft) held.set(at, draft);
  else held.delete(at);
  try {
    const words = draft && JSON.stringify(draft);
    if (words && others(at) + words.length <= MOST_KEPT) {
      localStorage.setItem(at, words);
      return true;
    }
    // Also an older one of this file, which must not come back in its place.
    localStorage.removeItem(at);
  } catch {
    // It stays in `held` while the window is open.
  }
  return draft === undefined;
}

/** Whether the draft of a file is kept for after a restart. */
export function draftLasts(project: string, path: string): boolean {
  try {
    return localStorage.getItem(key(project, path)) !== null;
  } catch {
    return false;
  }
}

/** The files of a project that have unsaved text. */
export function unsavedFiles(project: string): Set<string> {
  const start = key(project, "");
  const found = new Set<string>();
  for (const at of held.keys()) if (at.startsWith(start)) found.add(at.slice(start.length));
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const at = localStorage.key(i);
      if (at?.startsWith(start)) found.add(at.slice(start.length));
    }
  } catch {
    // Only those in `held` are known then.
  }
  return found;
}

/** Whether every unsaved file would still be there, as it is now, after a restart. */
export function draftsLast(): boolean {
  try {
    // An older draft may be left behind where a newer one did not fit, so compare.
    return [...held].every(([at, draft]) => localStorage.getItem(at) === JSON.stringify(draft));
  } catch {
    return held.size === 0;
  }
}
