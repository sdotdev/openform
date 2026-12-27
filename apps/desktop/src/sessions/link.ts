// What the session screens need from the app. The core starts no agent yet, so
// the panel is not offered. The browser tests put a stand-in here.
import type { Batch } from "@openform/contracts";

export interface SessionLink {
  /** The core can start agent sessions. */
  runs: boolean;
  /** Hears of every batch of events, until the function it gives back is called. */
  batches(take: (batch: Batch) => void): () => void;
}

export const link: SessionLink = { runs: false, batches: () => () => {} };
