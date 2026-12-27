import type { Artifact, PartId } from "@openform/contracts";
import type { PartOfFile } from "./crew";

/**
 * Finds the part that a file belongs to, from the project's records and nothing
 * else: the file must be one of the current files of a result that is about
 * that part. The name of a file or a folder is never a reason to guess. A path
 * that the project does not hold, or that two parts share, belongs to no part.
 */
export function partOfFileIn(artifacts: readonly Pick<Artifact, "about" | "versions">[]): PartOfFile {
  const parts = new Map<string, PartId | undefined>();
  for (const { about, versions } of artifacts)
    if (about?.record === "part")
      for (const { path } of versions.at(-1)?.files ?? [])
        parts.set(path, parts.has(path) && parts.get(path) !== about.id ? undefined : about.id);
  return (path) => parts.get(path.replaceAll("\\", "/").replace(/^(\.\/)+/, ""));
}
