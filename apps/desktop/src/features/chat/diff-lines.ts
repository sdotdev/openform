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
  const fresh = (old: number, now: number) => ({
    old,
    now,
    was: [] as string[],
    is: [] as string[],
    raw: [] as DiffLine[],
  });
  const hunks: ReturnType<typeof fresh>[] = [];
  let hunk = fresh(1, 1);
  hunks.push(hunk);
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (head) {
      hunk = fresh(Number(head[1]), Number(head[2]));
      hunks.push(hunk);
      continue;
    }
    // Head lines of a diff that names its files, and the note about a last line's end.
    if (line.startsWith("\\") || (/^(diff |index |--- |\+\+\+ )/.test(line) && !hunk.was.length && !hunk.is.length))
      continue;
    const mark = line.startsWith("+") ? "+" : line.startsWith("-") ? "-" : " ";
    hunk.raw.push({ mark, text: line.slice(1) });
    if (!line.startsWith("+")) hunk.was.push(line.slice(1));
    if (!line.startsWith("-")) hunk.is.push(line.slice(1));
  }
  const lines: DiffLine[] = [];
  for (let { old, now, was, is, raw } of hunks) {
    if (!was.length && !is.length) continue;
    // Matched line by line again: a file written anew says all of it went and came.
    let matched: DiffLine[] =
      was.length && is.length ? matchLines(was.join("\n"), is.join("\n"), Number.POSITIVE_INFINITY) : raw;
    // Only a line's end differs, which the texts do not show: it is drawn as the adapter sent it.
    if (matched.every((l) => l.mark === " ")) matched = raw;
    // Which lines are near a change, marked in one pass, as a new file can be very long.
    const near = new Uint8Array(matched.length);
    let done = 0;
    matched.forEach((l, c) => {
      if (l.mark === " ") return;
      const end = Math.min(matched.length, c + AROUND + 1);
      for (let i = Math.max(done, c - AROUND, 0); i < end; i++) near[i] = 1;
      done = end;
    });
    let gap = lines.length > 0;
    matched.forEach((line, i) => {
      const at = line.mark === "-" ? old : now;
      if (line.mark !== "+") old++;
      if (line.mark !== "-") now++;
      if (!near[i]) {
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
