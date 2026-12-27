import type { AgentId, Batch, Command, Event, Reply } from "@openform/contracts";
import { useEffect, useState } from "react";
import { CrewMap } from "../src/CrewMap";
import { AgentDetails, CrewFeed, CrewList, CrewNews, CrewNotes, CrewTimeline, useCrewFeed } from "../src/index";
import { crowdEvents, crowdProject } from "./crowd-events";

const query = new URLSearchParams(location.search);
/** The browser tests check the Stop button, which only a live crew has. The page itself says what it is. */
const source = query.get("as") === "live" ? "live" : "test";

/** Stands in for the core, with written test events. */
export class CrowdCore {
  saved: Event[] = [];
  stopped: string[] = [];
  refuseStop = false;
  feed: CrewFeed;
  constructor(events: Event[]) {
    this.saved = events;
    this.feed = new CrewFeed(crowdProject, this.send);
  }
  send = async (command: Command): Promise<Reply> => {
    const command_id = crypto.randomUUID();
    if (command.command === "stop") {
      if (this.refuseStop)
        return {
          command_id,
          result: "failed",
          error: { code: "no_reply", message: "openform did not answer.", next_step: "Try again." },
        };
      this.stopped.push(command.args.session_id);
      return { command_id, result: "done", answer: { answer: "done" } } as Reply;
    }
    if (command.command !== "read_events") throw new Error(command.command);
    const { after } = command.args;
    return { command_id, result: "done", answer: { answer: "events", value: this.batch(this.saved.slice(after)) } };
  };
  batch = (events: Event[]): Batch => ({
    stream: { stream: "project", project_id: crowdProject },
    events,
    previews: [],
    head: this.saved.length,
  });
  /** One more event, as the core sends it. */
  give(event: Event) {
    this.saved.push(event);
    this.feed.take(this.batch([event]));
  }
}

const views = ["map", "list", "timeline"] as const;

export function Crowd() {
  const [core] = useState(() => new CrowdCore(crowdEvents(Number(query.get("events") ?? 300), { source })));
  const [view, setView] = useState<(typeof views)[number]>("map");
  const [agent, setAgent] = useState<AgentId | undefined>(query.get("agent") ?? "mechanical");
  const state = useCrewFeed(core.feed);
  useEffect(() => {
    Object.assign(window, { crowd: { core, make: crowdEvents, source } });
  }, [core]);
  const { crew } = state;
  return (
    <>
      <main className="work catch-up" aria-label="A crew of 20">
        <div className="catch-up-bar">
          {views.map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {v[0]?.toUpperCase() + v.slice(1)}
            </button>
          ))}
          <span>Written test events. No agent did any of this.</span>
          <CrewNotes {...state} onRetry={() => core.feed.retry()} />
        </div>
        {view === "map" && <CrewMap crew={crew} selectedId={agent} onSelect={setAgent} />}
        {view === "list" && <CrewList crew={crew} selectedId={agent} onSelect={setAgent} />}
        {view === "timeline" && <CrewTimeline crew={crew} agentId={agent} onAgent={setAgent} />}
        <CrewNews crew={crew} />
      </main>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it. */}
      <aside aria-label="Details" tabIndex={0}>
        <AgentDetails
          crew={crew}
          agentId={agent}
          readChange={(sequence, path) => core.feed.readChange(sequence, path)}
          onStop={async (sessions) => {
            for (const session_id of sessions) {
              const reply = await core.send({ command: "stop", args: { project_id: crowdProject, session_id } });
              if (reply.result === "failed") return reply.error;
            }
            return undefined;
          }}
        />
      </aside>
    </>
  );
}
