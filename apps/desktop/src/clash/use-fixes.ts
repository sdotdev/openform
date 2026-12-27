import { useEffect, useSyncExternalStore } from "react";
import { useProject } from "../context";
import type { TwinStore } from "../twin/store";
import { fixesOf } from "./store";

export function useFixes(twin: TwinStore) {
  const { session, opened } = useProject();
  const store = fixesOf(twin, {
    read: () => session.getState().opened?.project,
    write: (records) => session.write(records),
  });
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.changed(opened.project), [store, opened.project]);
  return { store, state, writable: opened.access.mode === "read_write" };
}
