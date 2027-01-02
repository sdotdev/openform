import { createContext } from "react";

/** Brings a tab of the product to the front, and moves the keyboard to it or to a part of it. */
export const ShowTab = createContext<((panel: string, part?: string) => void) | undefined>(undefined);

/** Where a card that waits for the user floats: just over the foot of the chat. */
export const Dock = createContext<HTMLElement | null>(null);
