import { useContext, useEffect, useSyncExternalStore } from "react";
import { CadContext } from "../cad/context";
import { useProject } from "../context";
import type { TwinStore } from "../twin/store";
import { fixesOf } from "./store";

export function useFixes(twin: TwinStore) {
  const { session, opened } = useProject();
  const holder = useContext(CadContext);
  const store = fixesOf(
    twin,
    {
      read: () => session.getState().opened?.project,
      write: (records) => session.write(records),
    },
    async () => {
      const cad = await holder?.get();
      return (
        cad && {
          sized: (partId) => cad.sized(partId),
          save: (partId, sizes) => cad.setSizes(partId, sizes),
          saved: async (partId) => (await cad.sized(partId))?.changed,
        }
      );
    },
  );
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.changed(opened.project), [store, opened.project]);
  return { store, state, writable: opened.access.mode === "read_write" };
}
