import { createContext } from "react";

/** Holds the open project's twin once a panel has made one. Its code loads only then. */
export interface TwinHolder {
  store?: unknown;
  dispose?: () => void;
}

export const TwinContext = createContext<TwinHolder | undefined>(undefined);
