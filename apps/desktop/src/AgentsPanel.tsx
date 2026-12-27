// The agents of the open project. This file and the map's parts load when the
// panel is first shown.
import "@openform/crew/crew.css";
import "@openform/crew/map.css";
import type { AgentId, PartId, SessionId } from "@openform/contracts";
import {
  AgentDetails,
  type CrewFeed,
  CrewList,
  CrewNews,
  CrewNotes,
  CrewTimeline,
  partOfFileIn,
  useCrewFeed,
} from "@openform/crew";
import { CrewMap } from "@openform/crew/map";
import { Button } from "@openform/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "./context";
import { ToBrief } from "./NextStep";

/** Below this width the whole crew fits only as small print. */
const MAP_NEEDS_PX = 760;
const views = { map: "Map", list: "List", timeline: "Timeline" } as const;
type ViewName = keyof typeof views;

export function AgentsView({ feed }: { feed: CrewFeed }) {
  const { opened, session } = useProject();
  const state = useCrewFeed(feed);
  /** Undefined until the user picks. A narrow panel then gets the list, whose text does not shrink. */
  const [picked, setView] = useState<ViewName>();
  const [narrow, setNarrow] = useState<boolean>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => entry && setNarrow(entry.contentRect.width < MAP_NEEDS_PX));
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const view = picked ?? (narrow === undefined ? undefined : narrow ? "list" : "map");
  const [chosen, setChosen] = useState<AgentId>();
  /** Whether the timeline shows only the chosen agent. */
  const [only, setOnly] = useState(false);
  const { artifacts, manifest } = opened.project;
  const partOfFile = useMemo(() => partOfFileIn(artifacts), [artifacts]);
  // Events hold only ids. The names are in the project's records.
  const artifactName = (id: string) => artifacts.find((a) => a.id === id)?.name;
  const partName = (id: PartId) => opened.project.parts.find((p) => p.id === id)?.name ?? "a part";
  const select = (id: string) => setChosen(id as AgentId);
  // One after the other, so that the first problem is the one that is told.
  const stop = async (sessions: readonly SessionId[]) => {
    for (const session_id of sessions) {
      const reply = await session.ask({ command: "stop", args: { project_id: manifest.id, session_id } });
      if (reply.result === "failed") return reply.error;
    }
    return undefined;
  };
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
            {(Object.keys(views) as ViewName[]).map((v) => (
              <Button
                key={v}
                size="sm"
                variant={view === v ? "secondary" : "ghost"}
                aria-pressed={view === v}
                onClick={() => setView(v)}
              >
                {views[v]}
              </Button>
            ))}
          </fieldset>
          <div className="min-h-64 flex-1">
            {view === "map" && <CrewMap {...shown} />}
            {view === "list" && <CrewList {...shown} />}
            {view === "timeline" && (
              <CrewTimeline
                crew={state.crew}
                agentId={only ? chosen : undefined}
                onAgent={(id) => {
                  setOnly(id !== undefined);
                  if (id) select(id);
                }}
                artifactName={artifactName}
              />
            )}
          </div>
          <AgentDetails
            crew={state.crew}
            agentId={chosen}
            artifactName={artifactName}
            partName={partName}
            partOfFile={partOfFile}
            onStop={stop}
            readChange={(sequence, path) => feed.readChange(sequence, path)}
          />
          <CrewNews crew={state.crew} artifactName={artifactName} />
        </>
      )}
    </div>
  );
}
