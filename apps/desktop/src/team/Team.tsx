// The inside of the tab "Team": the run, the tasks and the agents.

import type { NewRun, Task } from "@openform/contracts";
import { AgentCharacter, type CrewFeed, useCrewFeed } from "@openform/crew";
import { AgentsView } from "../AgentsPanel";
import { useProject } from "../context";
import { useActivity } from "../features/shell/AgentCursor";
import { AGENTS } from "../features/shell/activity";
import { useJobs } from "./Jobs";
import { RunBar } from "./RunBar";
import { Tasks } from "./Tasks";
import { useRun } from "./useRun";

/** How the ids of planning tasks begin that "Plan the work" made. */
const PLANNING = "plan-";

export function Team({ feed }: { feed: CrewFeed }) {
  const { session, opened } = useProject();
  const { crew, chats, runs, tries } = useCrewFeed(feed);
  const now = useActivity();
  /** The chats did the work so far, so an empty task list is not the news. */
  const byChats = useJobs(chats).length > 0;
  const { manifest, tasks } = opened.project;
  // The bookkeeping of a task moves on without the crew of the newest run, so both count.
  const seen = crew.sequence + [...tries.values()].reduce((most, t) => Math.max(most, t.sequence), 0);
  const held = useRun(session.ask, manifest.id, seen);
  const toDo = tasks.filter((t) => !["accepted", "cancelled"].includes(t.state)).length;
  /** Nobody has said yet what the product must be. */
  const bare = !opened.project.brief.trim() && opened.project.requirements.length === 0;
  /** One of this button's that was sent back, or whose run could not start, is taken up again. No other. */
  const waiting = tasks.find((t) => t.id.startsWith(PLANNING) && t.state === "queued");
  /** Planning is a task of its own, with a run that does nothing else. */
  const planWork = async (run: NewRun, detail: string) => {
    const task: Task = {
      id: waiting?.id ?? `${PLANNING}${crypto.randomUUID()}`,
      title: "Plan the work",
      state: "queued",
      waits_for: [],
      requirements: [],
      discipline: "lead",
      done_when: [],
      detail,
    };
    const unsaved = await session.write([{ record: "task", value: task }]);
    if (unsaved) return unsaved;
    const args = { project_id: manifest.id, run: { ...run, only: [task.id] } };
    const refused = await held.act({ command: "start_run", args });
    // A task that nobody asked for must not stay behind.
    if (refused && !waiting) await session.remove([{ record: "task", id: task.id }]);
    return refused;
  };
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
          bare={bare}
          onPlan={planWork}
          planned={waiting?.detail}
          writable={opened.access.mode === "read_write"}
          byChats={byChats}
        />
      )}
      {now?.agent && (
        <p role="status" className="flex items-center gap-2 rounded-2xl bg-card p-3">
          <AgentCharacter discipline={now.agent} status="working" size={28} />
          <span className="min-w-0 truncate">
            <span className="font-medium">{AGENTS[now.agent]}</span> · {now.words}
          </span>
        </p>
      )}
      <Tasks tries={tries} going={held.run?.state === "going"} can={held.can} byChats={byChats} />
      <div className="min-h-[28rem] flex-1">
        <AgentsView feed={feed} toBrief={!held.can} />
      </div>
    </div>
  );
}
