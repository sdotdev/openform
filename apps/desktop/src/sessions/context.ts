import type { ProjectId } from "@openform/contracts";
import { createContext, useEffect, useState, useSyncExternalStore } from "react";
import type { Ask } from "../session";
import { link } from "./link";
import { SessionStore } from "./store";

export const SessionsContext = createContext<SessionStore | undefined>(undefined);

/** Undefined while there is no project, or when the core starts no agent. */
export function useSessionStore(projectId: ProjectId | undefined, ask: Ask) {
  const [store, setStore] = useState<SessionStore>();
  useEffect(() => {
    if (!projectId || !link.runs) return;
    const made = new SessionStore(projectId, ask, link.batches);
    setStore(made);
    return () => {
      made.close();
      setStore(undefined);
    };
  }, [projectId, ask]);
  return store;
}

export const useSessions = (store: SessionStore) =>
  useSyncExternalStore(store.subscribe, store.getState, store.getState);
