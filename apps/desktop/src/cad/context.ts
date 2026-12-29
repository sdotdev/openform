import type { CadWorker } from "@openform/cad";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Session } from "../session";
import { opened } from "./open";
import type { Cad } from "./store";

/** Holds the open project's CAD work once something has asked for it. Its code loads only then. */
export interface CadHolder {
  readonly cad: Cad | undefined;
  /** The same one each time. Undefined when the project was closed meanwhile. */
  get(): Promise<Cad | undefined>;
  subscribe(listener: () => void): () => void;
  /** Ends the work and its worker. */
  close(): void;
}

const worker = () =>
  new Worker(new URL("@openform/cad/worker", import.meta.url), { type: "module" }) as unknown as CadWorker;

export function holdCad(session: Session): CadHolder {
  const listeners = new Set<() => void>();
  let made: Cad | undefined;
  let coming: Promise<Cad | undefined> | undefined;
  let closed = false;
  const holder: CadHolder = {
    get cad() {
      return made;
    },
    get() {
      coming ??= import("./store").then(({ Cad }) => {
        if (closed) return undefined;
        made = new Cad(session, worker);
        for (const listener of listeners) listener();
        return made;
      });
      return coming;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      closed = true;
      forget();
      made?.close();
      made = undefined;
    },
  };
  const forget = opened(session, holder);
  return holder;
}

export const CadContext = createContext<CadHolder | undefined>(undefined);

/** One for as long as the project is on screen. */
export function useCadHolder(session: Session): CadHolder {
  const [holder, setHolder] = useState(() => holdCad(session));
  const ended = useRef(false);
  useEffect(() => {
    // React runs effects twice while developing, and a closed one cannot be used again.
    if (ended.current) setHolder(holdCad(session));
    ended.current = false;
    return () => {
      ended.current = true;
    };
  }, [session]);
  useEffect(() => () => holder.close(), [holder]);
  return holder;
}

export function useCad(): Cad | undefined {
  const holder = useContext(CadContext);
  if (!holder) throw new Error("a CAD panel was shown outside a project");
  const cad = useSyncExternalStore(holder.subscribe, () => holder.cad);
  useEffect(() => void holder.get(), [holder]);
  return cad;
}

/** What it holds now, and again after every change. */
export function useCadState(cad: Cad | undefined) {
  const subscribe = useCallback((listener: () => void) => cad?.subscribe(listener) ?? (() => {}), [cad]);
  return useSyncExternalStore(subscribe, () => cad?.getState());
}
