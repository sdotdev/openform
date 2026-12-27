// The crew of one open project, as far as the core can tell it.

import type { ProjectId } from "@openform/contracts";
import { CrewFeed } from "@openform/crew";
import { createContext, useEffect, useState } from "react";
import type { Ask } from "./session";

export const CrewContext = createContext<CrewFeed | undefined>(undefined);

/**
 * `known` stays false until the core has answered once. `feed` stays undefined
 * when this core keeps no events, and then the app shows nothing of the crew.
 */
export function useCrew(projectId: ProjectId | undefined, ask: Ask) {
  const [crew, setCrew] = useState<{ known: boolean; feed: CrewFeed | undefined }>({ known: false, feed: undefined });
  useEffect(() => {
    if (!projectId) return;
    const feed = new CrewFeed(projectId, ask);
    const decide = () => {
      const { catchingUp, problem } = feed.getState();
      if (catchingUp && !problem) return;
      stop();
      setCrew({ known: true, feed: problem?.code === "not_supported" ? undefined : feed });
    };
    const stop = feed.subscribe(decide);
    decide();
    return () => feed.close();
  }, [projectId, ask]);
  return crew;
}
