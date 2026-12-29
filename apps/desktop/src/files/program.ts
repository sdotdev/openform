// Which files of a project are the user's own to look at first, and which are openform's records.

import type { Artifact, FileEntry, ProjectPath } from "@openform/contracts";

/** openform's record folders, as `RECORD_FOLDERS` in the contracts has them. */
const RECORDS = new Set([
  "parts",
  "materials",
  "requirements",
  "tasks",
  "instances",
  "joints",
  "wires",
  "friction",
  "simulations",
  "artifacts",
]);

export const isRecords = (entry: FileEntry) => entry.kind === "folder" && RECORDS.has(entry.name);

/** The folder a program is in by custom, looked into when no result names one. */
export const FIRMWARE = "firmware";

const SOURCE = [/\.ino$/i, /(^|\/)main\.(c|cc|cpp|py)$/i, /\.(c|cc|cpp|py)$/i];

const best = (paths: ProjectPath[]) => {
  for (const kind of SOURCE) {
    const found = paths.find((path) => kind.test(path));
    if (found) return found;
  }
  return undefined;
};

/** The program among the results: a sketch or firmware kept as source. */
export const programOf = (artifacts: Artifact[]) =>
  best(
    artifacts
      .filter((a) => a.kind === "sketch" || a.kind === "firmware")
      .flatMap((a) => a.latest.files.map((f) => f.path)),
  );

/** The program among the files listed in one folder. */
export const programIn = (entries: FileEntry[]) =>
  best(entries.flatMap((e) => (e.kind === "file" && e.path ? [e.path] : [])));

/** `a/b/c.ino` is inside `a` and `a/b`. */
export const foldersAbove = (path: ProjectPath) => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/") as ProjectPath);
};

/** Projects in which the user has picked a file, so that the program is no longer opened for them. */
export const picked = new Set<string>();
