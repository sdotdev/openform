// The crew of one open project, as far as the core can tell it.

import type { Batch, ProjectId } from "@openform/contracts";
import { CrewFeed } from "@openform/crew";
import { createContext, useEffect, useState } from "react";
import type { Ask } from "./session";
import { providerName } from "./sessions/words";

export const CrewContext = createContext<CrewFeed | undefined>(undefined);

/** Hears of every batch of events, until the function it gives back is called. */
export type OnBatch = (take: (batch: Batch) => void) => () => void;

/**
 * `known` stays false until the core has answered once. `feed` stays undefined
 * when this core keeps no events, and then the app shows nothing of the crew.
 */
export function useCrew(projectId: ProjectId | undefined, ask: Ask, onBatch: OnBatch) {
  const [crew, setCrew] = useState<{ known: boolean; feed: CrewFeed | undefined }>({ known: false, feed: undefined });
  useEffect(() => {
    if (!projectId) return;
    const feed = new CrewFeed(projectId, ask, undefined, providerName);
    const deafen = onBatch((batch) => feed.take(batch));
    const decide = () => {
      const { catchingUp, problem } = feed.getState();
      if (catchingUp && !problem) return;
      stop();
      setCrew({ known: true, feed: problem?.code === "not_supported" ? undefined : feed });
    };
    const stop = feed.subscribe(decide);
    decide();
    return () => {
      deafen();
      feed.close();
    };
  }, [projectId, ask, onBatch]);
  return crew;
}
