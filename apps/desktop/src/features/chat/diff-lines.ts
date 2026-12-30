// Reads the unified diff that an adapter makes into numbered lines to draw.

export interface DiffLine {
  mark: " " | "+" | "-" | "…";
  text: string;
  /** Its line in the new file, or in the old one for a line that was taken out. */
  at?: number;
}

export function diffLines(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let old = 1;
  let now = 1;
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      old = Number(hunk[1]);
      now = Number(hunk[2]);
      if (lines.length) lines.push({ mark: "…", text: "" });
      continue;
    }
    // Head lines of a diff that names its files, and the note about a last line's end.
    if (/^(diff |index |--- |\+\+\+ |\\ )/.test(line) && (lines.length === 0 || line.startsWith("\\"))) continue;
    const mark = line.startsWith("+") ? "+" : line.startsWith("-") ? "-" : " ";
    lines.push({ mark, text: line.slice(1), at: mark === "-" ? old : now });
    if (mark !== "+") old++;
    if (mark !== "-") now++;
  }
  return lines;
}

export const counted = (lines: DiffLine[]) => ({
  added: lines.filter((l) => l.mark === "+").length,
  removed: lines.filter((l) => l.mark === "-").length,
});
