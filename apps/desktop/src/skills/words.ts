// What the screen says about a skill before the user's yes.
import type { SkillNote, SkillText } from "@openform/contracts";

export const NOTES: [kind: SkillNote["kind"], heading: string][] = [
  ["delicate", "Lines about keys, passwords, settings, or running what was downloaded"],
  ["program", "Programs in it. openform runs none of them, and an agent has to ask first"],
  ["web_address", "Web addresses in it"],
  ["unusual", "Other than the format says"],
];

export interface FileChange {
  path: string;
  /** Undefined when nothing was there before to compare it with, or nothing changed. */
  is?: "new" | "changed" | "gone";
  lines: { text: string; isNew: boolean }[];
  /** Lines of the earlier one that are not in it any more. */
  gone: string[];
}

/** Every file with what is new in it. A line that only moved is not new. */
export function changes(skill: SkillText, earlier: SkillText | undefined): FileChange[] {
  const before = new Map(earlier?.files.map((f) => [f.path, f.text]));
  const all = skill.files.map(({ path, text }): FileChange => {
    const lines = text.split("\n");
    const old = before.get(path);
    before.delete(path);
    if (!earlier || old === text) return { path, lines: lines.map((text) => ({ text, isNew: false })), gone: [] };
    const had = count(old?.split("\n") ?? []);
    return {
      path,
      is: old === undefined ? "new" : "changed",
      lines: lines.map((text) => {
        const left = had.get(text) ?? 0;
        had.set(text, left - 1);
        return { text, isNew: left <= 0 && text.trim() !== "" };
      }),
      gone: [...had].filter(([text, left]) => left > 0 && text.trim()).map(([text]) => text),
    };
  });
  const gone = [...before].map(([path, text]): FileChange => ({ path, is: "gone", lines: [], gone: text.split("\n") }));
  return [...all, ...gone];
}

function count(lines: string[]) {
  const all = new Map<string, number>();
  for (const line of lines) all.set(line, (all.get(line) ?? 0) + 1);
  return all;
}
