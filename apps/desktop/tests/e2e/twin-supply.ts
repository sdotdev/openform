// Stands in for the firmware and shapes that the core will supply. A test that
// gives none gets the app as it is today.
import type { Shapes } from "@openform/twin";
import type { TwinSupply } from "../../src/twin/supply";

declare global {
  interface Window {
    openformSupply?: { firmware?: Record<string, string>; shapes: Shapes; broken?: string };
  }
}

export const supply: TwinSupply = {
  get runs() {
    return window.openformSupply?.firmware !== undefined;
  },
  firmware: async () => {
    const broken = window.openformSupply?.broken;
    if (broken) throw new Error(broken);
    return window.openformSupply?.firmware ?? {};
  },
  shapes: async () => window.openformSupply?.shapes ?? {},
};
