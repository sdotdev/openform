// The agents of the open project. This file and the map's parts load when the
// panel is first shown.
import "@openform/crew/crew.css";
import "@openform/crew/map.css";
import type { AgentId, PartId, SessionId } from "@openform/contracts";
import {
  AgentDetails,
  type Crew,
  type CrewFeed,
  CrewList,
  CrewNews,
  CrewNotes,
  CrewTimeline,
  lastChats,
  partOfFileIn,
  useCrewFeed,
} from "@openform/crew";
import { CrewMap } from "@openform/crew/map";
import { Button } from "@openform/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "./context";
import { ToBrief } from "./NextStep";
import { DRAW } from "./sessions/Reply";
import { Jobs, useJobs } from "./team/Jobs";

/** Below this width the whole crew fits only as small print. */
const MAP_NEEDS_PX = 760;
const views = { jobs: "Jobs", map: "Map", list: "List", timeline: "Timeline" } as const;
type ViewName = keyof typeof views;
/** More chats than these are only small print, and each is still in the chat itself. */
const CHATS_SHOWN = 12;

/** So that nobody who waits or works is out of sight behind the other button. */
function busy(crew: Crew): string {
  const all = [...crew.agents.values()];
  const waiting = all.filter((a) => a.status === "waiting").length;
  const working = all.filter((a) => a.status === "working").length;
  return waiting ? ` (${waiting} for you)` : working ? ` (${working} at work)` : "";
}

/** `toBrief` is whether the Brief is what comes next. Otherwise the run above says it. */
export function AgentsView({ feed, toBrief }: { feed: CrewFeed; toBrief: boolean }) {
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
  const [chosen, setChosen] = useState<AgentId>();
  /** Whether the timeline shows only the chosen agent. */
  const [only, setOnly] = useState(false);
  /** Undefined until the user picks. The crew's own work then goes before the chats. */
  const [whose, setWhose] = useState<"crew" | "chats">();
  const chats = useMemo(() => lastChats(state.chats, CHATS_SHOWN), [state.chats]);
  const both = state.crew.agents.size > 0 && chats.agents.size > 0;
  const inChats = both ? whose === "chats" : chats.agents.size > 0;
  const crew = inChats ? chats : state.crew;
  // What the chats did, job by job. A run of agents has its tasks for that.
  const jobs = useJobs(state.chats);
  const byJob = inChats && jobs.length > 0;
  const usual = byJob ? "jobs" : narrow === undefined ? undefined : narrow ? "list" : "map";
  const view = picked && (picked !== "jobs" || byJob) ? picked : usual;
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
  const shown = { crew, selectedId: chosen, onSelect: select, artifactName };

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col gap-2">
      <CrewNotes {...state} crew={crew} onRetry={() => feed.retry()} />
      {crew.agents.size === 0 ? (
        !state.catchingUp && (
          <div>
            <p className="text-muted-foreground">No agent has worked on this project yet.</p>
            {toBrief && (
              <>
                <p className="text-muted-foreground">Say what the product must be, so that it is ready for them.</p>
                <ToBrief />
              </>
            )}
          </div>
        )
      ) : (
        <>
          {both && (
            <fieldset className="flex gap-1">
              <legend className="sr-only">Whose work</legend>
              {(["crew", "chats"] as const).map((w) => (
                <Button
                  key={w}
                  size="sm"
                  variant={(w === "chats") === inChats ? "secondary" : "ghost"}
                  aria-pressed={(w === "chats") === inChats}
                  onClick={() => setWhose(w)}
                >
                  {w === "crew" ? `The crew${busy(state.crew)}` : `Your chats${busy(chats)}`}
                </Button>
              ))}
            </fieldset>
          )}
          <fieldset className="flex gap-1">
            <legend className="sr-only">View</legend>
            {(Object.keys(views) as ViewName[])
              .filter((v) => v !== "jobs" || byJob)
              .map((v) => (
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
            {view === "jobs" && <Jobs jobs={jobs} chats={state.chats} />}
            {view === "map" && <CrewMap key={inChats ? "chats" : "crew"} {...shown} />}
            {view === "list" && <CrewList {...shown} />}
            {view === "timeline" && (
              <CrewTimeline
                crew={crew}
                agentId={only ? chosen : undefined}
                onAgent={(id) => {
                  setOnly(id !== undefined);
                  if (id) select(id);
                }}
                artifactName={artifactName}
                draw={DRAW}
              />
            )}
          </div>
          {inChats && state.chats.agents.size > CHATS_SHOWN && (
            <p className="text-muted-foreground">
              These are the {CHATS_SHOWN} chats that you used last. The others are in the chat.
            </p>
          )}
          {view !== "jobs" && (
            <AgentDetails
              crew={crew}
              agentId={chosen}
              artifactName={artifactName}
              partName={partName}
              draw={DRAW}
              partOfFile={partOfFile}
              onStop={stop}
              readChange={(sequence, path) => feed.readChange(sequence, path)}
            />
          )}
          <CrewNews crew={crew} artifactName={artifactName} />
        </>
      )}
    </div>
  );
}
