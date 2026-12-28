import type { ProjectId } from "@openform/contracts";
import { createContext, useEffect, useState, useSyncExternalStore } from "react";
import type { OnBatch } from "../crew";
import type { Ask } from "../session";
import { link } from "./link";
import { SessionStore } from "./store";

const NOTHING = () => () => {};

export const SessionsContext = createContext<SessionStore | undefined>(undefined);

/** Undefined while there is no project, or when the core starts no agent. */
export function useSessionStore(projectId: ProjectId | undefined, ask: Ask, onBatch: OnBatch) {
  const [store, setStore] = useState<SessionStore>();
  useEffect(() => {
    if (!projectId || !link.runs) return;
    const made = new SessionStore(projectId, ask, onBatch);
    setStore(made);
    return () => {
      made.close();
      setStore(undefined);
    };
  }, [projectId, ask, onBatch]);
  return store;
}

/** Whether an agent waits for the user's answer. */
export const useAsks = (store: SessionStore | undefined) =>
  useSyncExternalStore(store?.subscribe ?? NOTHING, () => (store?.getState().approvals.length ?? 0) > 0);

export const useSessions = (store: SessionStore) =>
  useSyncExternalStore(store.subscribe, store.getState, store.getState);
