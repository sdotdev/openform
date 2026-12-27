import { createContext } from "react";

/** Opens the settings, where the AI connections are set up. */
export const OpenConnections = createContext<() => void>(() => {});
