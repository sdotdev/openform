import { createContext } from "react";
import type { Ask } from "../session";

/** Holds the open project's twin once a panel has made one. Its code loads only then. */
export interface TwinHolder {
  ask: Ask;
  store?: unknown;
  dispose?: () => void;
}

export const TwinContext = createContext<TwinHolder | undefined>(undefined);
