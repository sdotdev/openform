// What was picked, so that the 3D view can light it: the pieces of a problem in
// the Run panel, and one piece in the model. One of each for each open project.
import { useSyncExternalStore } from "react";

interface Chosen {
  ids: readonly string[];
  listeners: Set<() => void>;
}

const problems = new WeakMap<object, Chosen>();
const pieces = new WeakMap<object, Chosen>();
const of = (all: WeakMap<object, Chosen>, project: object) => {
  let found = all.get(project);
  if (!found) {
    found = { ids: [], listeners: new Set() };
    all.set(project, found);
  }
  return found;
};

/** The pieces of the problem that was picked in the Run panel. */
export const useChosen = (project: object) => useList(problems, project);

/** The one piece that was picked in the model or its list. */
export function usePicked(project: object) {
  const [ids, choose] = useList(pieces, project);
  return [ids[0], (id: string | undefined) => choose(id === undefined ? [] : [id])] as const;
}

function useList(all: WeakMap<object, Chosen>, project: object) {
  const chosen = of(all, project);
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
