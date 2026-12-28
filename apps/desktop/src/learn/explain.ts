// Whether learning mode is on. It is off until the user turns it on, and one
// switch counts for the model and the run of an open project.
import { useSyncExternalStore } from "react";

interface Switch {
  on: boolean;
  listeners: Set<() => void>;
}

const all = new WeakMap<object, Switch>();

export function useExplain(project: object) {
  let found = all.get(project);
  if (!found) {
    found = { on: false, listeners: new Set() };
    all.set(project, found);
  }
  const it = found;
  const on = useSyncExternalStore(
    (listener) => {
      it.listeners.add(listener);
      return () => void it.listeners.delete(listener);
    },
    () => it.on,
  );
  const set = (next: boolean) => {
    it.on = next;
    for (const listener of it.listeners) listener();
  };
  return [on, set] as const;
}
