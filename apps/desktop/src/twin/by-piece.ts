import type { Project } from "@openform/contracts";

const GENERAL = "Every run";

/**
 * What a run leaves out, under the piece that each line is about, so that thirty
 * lines open as a few names. A line that names no piece is about every run.
 */
export function byPiece(limits: readonly string[], { instances, parts }: Pick<Project, "instances" | "parts">) {
  const names = instances
    .flatMap((piece) => {
      const part = parts.find((p) => p.id === piece.part_id);
      return [piece.name, ...(part ? [part.name] : [])].map((said) => ({ said, piece: piece.name }));
    })
    // The longest first, so that "Shoulder servo" is not taken for "Shoulder".
    .sort((a, b) => b.said.length - a.said.length)
    .map(({ said, piece }) => ({
      piece,
      found: new RegExp(`\\b${said.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"),
    }));
  const groups = new Map<string, string[]>();
  for (const limit of limits) {
    const about = names.find(({ found }) => found.test(limit))?.piece ?? GENERAL;
    groups.set(about, [...(groups.get(about) ?? []), limit]);
  }
  return [...groups];
}
