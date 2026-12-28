// What the settings say of a project's history in Git.
import type { GitCommit, GitNow } from "@openform/contracts";
import { visible } from "../sessions/visible";

/** A name from a repository, which anyone can have made. */
export function shown(text: string, most = 200): string {
  const letters = [...text];
  return visible(letters.length > most ? `${letters.slice(0, most).join("")}…` : text);
}

export function newestText(newest: GitCommit | undefined, locale?: string): string {
  if (!newest) return "There is no commit yet.";
  const at = new Date(newest.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return `The newest commit: “${shown(newest.subject)}”, ${at}.`;
}

/** What came of a press on "Save this state". */
export function savedText(before: GitNow | undefined, now: GitNow): string {
  if (!now.newest || now.newest.id === before?.newest?.id)
    return now.left_out.length
      ? "There is nothing new to commit, apart from what was left out. See the list."
      : "Nothing has changed since the newest commit, so there is no new one.";
  return `Saved as “${shown(now.newest.subject)}”.`;
}
