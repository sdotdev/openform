// The agents of the open project. This file and the map's parts load when the
// panel is first shown.
import "@openform/crew/crew.css";
import "@openform/crew/map.css";
import type { AgentId, PartId } from "@openform/contracts";
import { AgentDetails, type CrewFeed, CrewList, CrewNotes, useCrewFeed } from "@openform/crew";
import { CrewMap } from "@openform/crew/map";
import { Button } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { useProject } from "./context";
import { ToBrief } from "./NextStep";

/** Below this width the whole crew fits only as small print. */
const MAP_NEEDS_PX = 760;

export function AgentsView({ feed }: { feed: CrewFeed }) {
  const { opened } = useProject();
  const state = useCrewFeed(feed);
  /** Undefined until the user picks. A narrow panel then gets the list, whose text does not shrink. */
  const [picked, setView] = useState<"map" | "list">();
  const [narrow, setNarrow] = useState<boolean>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => entry && setNarrow(entry.contentRect.width < MAP_NEEDS_PX));
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const view = picked ?? (narrow === undefined ? undefined : narrow ? "list" : "map");
  const [chosen, setChosen] = useState<AgentId>();
  // Events hold only ids. The names are in the project's records.
  const artifactName = (id: string) => opened.project.artifacts.find((a) => a.id === id)?.name;
  const partName = (id: PartId) => opened.project.parts.find((p) => p.id === id)?.name ?? "a part";
  const select = (id: string) => setChosen(id as AgentId);
  const shown = { crew: state.crew, selectedId: chosen, onSelect: select, artifactName };

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col gap-2">
      <CrewNotes {...state} onRetry={() => feed.retry()} />
      {state.crew.agents.size === 0 ? (
        !state.catchingUp && (
          <div>
            <p className="text-muted-foreground">No agent has worked on this project yet.</p>
            <p className="text-muted-foreground">Say what the product must be, so that it is ready for them.</p>
            <ToBrief />
          </div>
        )
      ) : (
        <>
          <fieldset className="flex gap-1">
            <legend className="sr-only">View</legend>
            {(["map", "list"] as const).map((v) => (
              <Button
                key={v}
                size="sm"
                variant={view === v ? "secondary" : "ghost"}
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {v === "map" ? "Map" : "List"}
              </Button>
            ))}
          </fieldset>
          <div className="min-h-64 flex-1">
            {view === "map" && <CrewMap {...shown} />}
            {view === "list" && <CrewList {...shown} />}
          </div>
          <AgentDetails crew={state.crew} agentId={chosen} artifactName={artifactName} partName={partName} />
        </>
      )}
    </div>
  );
}
