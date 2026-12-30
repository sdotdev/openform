// Reads the unified diff that an adapter makes into numbered lines to draw.

import { diff as matchLines } from "../../files/diff";

export interface DiffLine {
  mark: " " | "+" | "-" | "…";
  text: string;
  /** Its line in the new file, or in the old one for a line that was taken out. */
  at?: number;
}

/** Lines of context around a change. */
const AROUND = 3;

export function diffLines(diff: string): DiffLine[] {
  const hunks: { old: number; now: number; was: string[]; is: string[] }[] = [];
  let hunk = { old: 1, now: 1, was: [] as string[], is: [] as string[] };
  hunks.push(hunk);
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (head) {
      hunk = { old: Number(head[1]), now: Number(head[2]), was: [], is: [] };
      hunks.push(hunk);
      continue;
    }
    // Head lines of a diff that names its files, and the note about a last line's end.
    if (line.startsWith("\\") || (/^(diff |index |--- |\+\+\+ )/.test(line) && !hunk.was.length && !hunk.is.length))
      continue;
    if (!line.startsWith("+")) hunk.was.push(line.slice(1));
    if (!line.startsWith("-")) hunk.is.push(line.slice(1));
  }
  const lines: DiffLine[] = [];
  for (let { old, now, was, is } of hunks) {
    if (!was.length && !is.length) continue;
    // Matched line by line again: a file written anew says all of it went and came.
    const matched: DiffLine[] =
      was.length && is.length
        ? matchLines(was.join("\n"), is.join("\n"), Number.POSITIVE_INFINITY)
        : [...was.map((text) => ({ mark: "-" as const, text })), ...is.map((text) => ({ mark: "+" as const, text }))];
    // The same on both sides, as a whole, leaves nothing marked.
    const changes = matched.flatMap((l, i) => (l.mark === " " ? [] : [i]));
    let gap = lines.length > 0;
    matched.forEach((line, i) => {
      const at = line.mark === "-" ? old : now;
      if (line.mark !== "+") old++;
      if (line.mark !== "-") now++;
      if (!changes.some((c) => Math.abs(c - i) <= AROUND)) {
        gap = lines.length > 0;
        return;
      }
      if (gap) lines.push({ mark: "…", text: "" });
      gap = false;
      lines.push({ ...line, at });
    });
  }
  return lines;
}

export const counted = (lines: DiffLine[]) => ({
  added: lines.filter((l) => l.mark === "+").length,
  removed: lines.filter((l) => l.mark === "-").length,
});
