// The pieces of the problem picked in the Run panel, so that the 3D view can
// light them. One list for each open project.
import { useSyncExternalStore } from "react";

interface Chosen {
  ids: readonly string[];
  listeners: Set<() => void>;
}

const all = new WeakMap<object, Chosen>();
const of = (project: object) => {
  let found = all.get(project);
  if (!found) {
    found = { ids: [], listeners: new Set() };
    all.set(project, found);
  }
  return found;
};

export function useChosen(project: object) {
  const chosen = of(project);
  const ids = useSyncExternalStore(
    (listener) => {
      chosen.listeners.add(listener);
      return () => void chosen.listeners.delete(listener);
    },
    () => chosen.ids,
  );
  const choose = (next: readonly string[]) => {
    chosen.ids = next;
    for (const listener of chosen.listeners) listener();
  };
  return [ids, choose] as const;
}
