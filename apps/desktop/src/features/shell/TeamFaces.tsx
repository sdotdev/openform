// The little agents on the Team tab. One moves only while an agent of its kind
// is at work, by the run's own events.

import { AgentCharacter, type CrewFeed, useCrewFeed } from "@openform/crew";
import "@openform/crew/crew.css";
import { useContext } from "react";
import { CrewContext } from "../../crew";
import { useActivity } from "./AgentCursor";

const FACES = ["mechanical", "electronics", "firmware"] as const;

export function TeamFaces() {
  const feed = useContext(CrewContext);
  return feed ? <Live feed={feed} /> : <Faces working={new Set()} />;
}

function Live({ feed }: { feed: CrewFeed }) {
  const { crew, catchingUp, problem } = useCrewFeed(feed);
  // While events are missing, what was true may not be any more.
  const live = !catchingUp && !problem;
  const agents = live && !crew.runEnded ? [...crew.agents.values()] : [];
  const working = new Set<string>(agents.filter((a) => a.status === "working").map((a) => a.discipline));
  return <Faces working={working} />;
}

function Faces({ working }: { working: ReadonlySet<string> }) {
  // The chat's own AI is at work too, as whoever its step is for.
  const chat = useActivity()?.agent;
  const busy = new Set(working).add(chat ?? "");
  const faces = chat && !(FACES as readonly string[]).includes(chat) ? [chat, ...FACES] : FACES;
  return (
    <span aria-hidden="true" className="flex -space-x-1">
      {faces.map((face) => (
        <span key={face} data-face={face} className={busy.has(face) ? "at-work" : undefined}>
          <AgentCharacter discipline={face} status={busy.has(face) ? "working" : "ready"} size={18} />
        </span>
      ))}
    </span>
  );
}
