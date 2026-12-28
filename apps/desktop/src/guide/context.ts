import { createContext } from "react";

/** Brings a tab of the product to the front. */
export const ShowTab = createContext<((panel: string) => void) | undefined>(undefined);
