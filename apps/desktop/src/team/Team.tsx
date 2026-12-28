// The inside of the tab "Team": the run, the tasks and the agents.

import { type CrewFeed, useCrewFeed } from "@openform/crew";
import { AgentsView } from "../AgentsPanel";
import { useProject } from "../context";
import { RunBar } from "./RunBar";
import { Tasks } from "./Tasks";
import { useRun } from "./useRun";

export function Team({ feed }: { feed: CrewFeed }) {
  const { session, opened } = useProject();
  const { crew, runs, tries } = useCrewFeed(feed);
  const { manifest, tasks } = opened.project;
  // The bookkeeping of a task moves on without the crew of the newest run, so both count.
  const seen = crew.sequence + [...tries.values()].reduce((most, t) => Math.max(most, t.sequence), 0);
  const held = useRun(session.ask, manifest.id, seen);
  const toDo = tasks.filter((t) => !["accepted", "cancelled"].includes(t.state)).length;
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {held.can && (
        <RunBar
          held={held}
          ask={session.ask}
          projectId={manifest.id}
          projectName={manifest.name}
          runs={runs}
          toDo={toDo}
          writable={opened.access.mode === "read_write"}
        />
      )}
      <Tasks tries={tries} going={held.run?.state === "going"} can={held.can} />
      <div className="min-h-[28rem] flex-1">
        <AgentsView feed={feed} />
      </div>
    </div>
  );
}
