// What the settings say of a project's history in Git.
import type { GitCommit, GitNow } from "@openform/contracts";

export function newestText(newest: GitCommit | undefined, locale?: string): string {
  if (!newest) return "There is no commit yet.";
  const at = new Date(newest.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return `The newest commit: “${newest.subject}”, ${at}.`;
}

/** What came of a press on "Save this state". */
export function savedText(before: GitNow | undefined, now: GitNow): string {
  if (!now.newest || now.newest.id === before?.newest?.id)
    return "Nothing has changed since the newest commit, so there is no new one.";
  return `Saved as “${now.newest.subject}”.`;
}
