// The pieces that the last answer added, moved or changed, so that the 3D view
// and the list can point them out until the user has seen them.

import type { Project } from "@openform/contracts";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { TurnChange } from "../guide/changes";
import { changeAt, changeText, latestChange, listenChanges } from "../guide/kept-changes";

export type Fresh = "new" | "moved" | "changed";

export function freshPieces(change: TurnChange | undefined, project: Pick<Project, "instances" | "artifacts">) {
  const found = new Map<string, Fresh>();
  if (!change || change.undone) return found;
  const byPart = (part: string) => {
    for (const i of project.instances) if (i.part_id === part && !found.has(i.id)) found.set(i.id, "changed");
  };
  for (const { target } of change.added) {
    if (target.record === "instance" && project.instances.some((i) => i.id === target.id)) found.set(target.id, "new");
  }
  for (const { target, was } of change.changed) {
    if (target.record !== "instance" || was.record !== "instance") continue;
    const now = project.instances.find((i) => i.id === target.id);
    if (now) found.set(now.id, JSON.stringify(now.place) === JSON.stringify(was.value.place) ? "changed" : "moved");
  }
  // A part that is new or different shows on each of its pieces.
  for (const { target } of [...change.added, ...change.changed]) {
    if (target.record === "part") byPart(target.id);
    if (target.record !== "artifact") continue;
    const shape = project.artifacts.find((a) => a.id === target.id && a.kind === "shape");
    if (shape?.about?.record === "part") byPart(shape.about.id);
  }
  return found;
}

/** Those that the user has put away, for as long as the app runs. */
const seen = new Set<string>();

export function useFresh(project: Project) {
  const id = project.manifest.id;
  const key = useSyncExternalStore(listenChanges, () => latestChange(id) ?? "");
  const text = useSyncExternalStore(listenChanges, () => (key ? changeText(key) : ""));
  const [, setAway] = useState(0);
  const away = seen.has(key);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `text` says when the noted change is another one.
  const pieces = useMemo(
    () => freshPieces(key && !away ? changeAt(key) : undefined, project),
    [key, text, away, project],
  );
  const putAway = useCallback(() => {
    seen.add(key);
    setAway((n) => n + 1);
  }, [key]);
  return { pieces, putAway };
}

/** Such as "2 pieces new, 1 moved". */
export function freshText(pieces: ReadonlyMap<string, Fresh>): string {
  const counts = (["new", "moved", "changed"] as const).flatMap((kind) => {
    const count = [...pieces.values()].filter((v) => v === kind).length;
    return count ? [{ kind, count }] : [];
  });
  return counts
    .map(({ kind, count }, at) => `${count}${at ? "" : count === 1 ? " piece" : " pieces"} ${kind}`)
    .join(", ");
}
