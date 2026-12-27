// Stands in for a core that starts agents. A test sends the events itself, with
// `window.openformAgent.send`.
import type { Batch } from "@openform/contracts";
import type { SessionLink } from "../../src/sessions/link";

declare global {
  interface Window {
    openformAgent?: { send?: (batch: Batch) => void; refuse?: string };
  }
}

const takers = new Set<(batch: Batch) => void>();

export const link: SessionLink = {
  get runs() {
    return window.openformAgent !== undefined;
  },
  batches(take) {
    takers.add(take);
    if (window.openformAgent) {
      window.openformAgent.send = (batch) => {
        for (const each of takers) each(batch);
      };
    }
    return () => takers.delete(take);
  },
};
