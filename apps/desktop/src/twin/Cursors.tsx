// The agents beside the parts they work on. A cursor is there only while an
// event names the part, or a file that the records say belongs to it.
import "@openform/crew/crew.css";
import "@openform/crew/parts.css";
import type { Project } from "@openform/contracts";
import { type CrewFeed, CrewNotes, partAt, partOfFileIn, useCrewFeed, withChats } from "@openform/crew";
import { CrewOverlay, type PartsSurface } from "@openform/crew/parts";
import { useEffect, useMemo, useState } from "react";
import type { View } from "./scene";

export function Cursors({ feed, view, project }: { feed: CrewFeed; view: View; project: Project }) {
  const state = useCrewFeed(feed);
  // A chat works on the same parts as the crew, so its cursor stands beside theirs.
  const crew = useMemo(() => withChats(state.crew, state.chats), [state.crew, state.chats]);
  const partOfFile = useMemo(() => partOfFileIn(project.artifacts), [project.artifacts]);
  const [surface, setSurface] = useState<PartsSurface>();

  const named = new Set([
    ...[...crew.agents.values()].map((a) => partAt(a, partOfFile)),
    ...crew.drawings.values().map((d) => d.drawing.part_id),
  ]);
  const wanted = project.parts
    .filter((p) => named.has(p.id))
    .map((p) => p.id)
    .join(" ");
  useEffect(() => {
    // Outlines take work, so there are none while nobody points at anything.
    if (!wanted) return setSurface(undefined);
    const ids = wanted.split(" ");
    const parts = project.parts
      .filter((p) => ids.includes(p.id))
      .map((p) => ({
        id: p.id,
        label: p.name,
        pieces: project.instances.filter((i) => i.part_id === p.id).map((i) => i.id),
      }));
    const look = () => setSurface(view.surface(parts));
    look();
    return view.onDrawn(look);
  }, [view, wanted, project]);

  if (!surface) return null;
  return (
    <>
      <CrewOverlay crew={crew} surface={surface} partOfFile={partOfFile} />
      <div className="absolute bottom-2 left-2">
        <CrewNotes {...state} crew={crew} onRetry={() => feed.retry()} />
      </div>
    </>
  );
}
