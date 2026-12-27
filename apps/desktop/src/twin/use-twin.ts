import type { WorkerLike } from "@openform/twin";
import { useContext, useEffect, useSyncExternalStore } from "react";
import { stopFixes } from "../clash/store";
import { useProject } from "../context";
import { TwinContext } from "./context";
import { TwinStore } from "./store";
import { coreSupply } from "./supply";

const worker = () =>
  // The twin's WorkerLike is narrower than the DOM's type, though a Worker fits it.
  new Worker(new URL("@openform/twin/worker", import.meta.url), { type: "module" }) as unknown as WorkerLike;

export function useTwin() {
  const holder = useContext(TwinContext);
  const { session, opened } = useProject();
  if (!holder) throw new Error("a twin panel was shown outside a project");
  let store = holder.store as TwinStore | undefined;
  if (!store) {
    const made = new TwinStore(
      coreSupply(holder.ask, () => session.getState().opened),
      worker,
    );
    store = made;
    holder.store = made;
    holder.dispose = () => {
      stopFixes(made);
      made.dispose();
      holder.store = undefined;
    };
  }
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => store.use(opened.project), [store, opened.project]);
  useEffect(() => store.watch(), [store]);
  return { store, state, project: opened.project };
}
