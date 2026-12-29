// The chat's account of a request that agents share: what was asked, who does
// what, what each is doing and said, and what needs the user. openform writes
// it from what happened, so it costs no prompt.

import type { ProjectId, Task, TaskState } from "@openform/contracts";
import { type Agent, AgentCharacter, type AgentStatus, type CrewFeed, type Try, useCrewFeed } from "@openform/crew";
import { Button } from "@openform/ui";
import { stepName } from "@openform/ui/readable";
import { useContext } from "react";
import { CrewContext } from "../crew";
import { AGENTS, type Role } from "../features/shell/activity";
import { ShowTab } from "../guide/context";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { Reply } from "../sessions/Reply";
import { visible } from "../sessions/visible";
import { providerName } from "../sessions/words";
import { ASKED } from "./splitting";
import { useRun } from "./useRun";
import { usedText } from "./words";

const SAID: Record<TaskState, string> = {
  queued: "waiting",
  running: "working",
  blocked: "blocked",
  awaiting_approval: "needs your answer",
  interrupted: "stopped",
  submitted: "being checked",
  accepted: "done",
  failed: "failed",
  cancelled: "left out",
};
/** How its face moves. */
const FACE: Record<TaskState, AgentStatus> = {
  queued: "queued",
  running: "working",
  blocked: "blocked",
  awaiting_approval: "waiting",
  interrupted: "interrupted",
  submitted: "review",
  accepted: "done",
  failed: "failed",
  cancelled: "ready",
};
/** States that only the user can move on from. */
const STUCK: readonly TaskState[] = ["blocked", "awaiting_approval", "interrupted", "failed"];

interface Props {
  tasks: readonly Task[];
  ask: Ask;
  projectId: ProjectId;
}

export function SplitStory(props: Props) {
  const feed = useContext(CrewContext);
  return feed ? <Live {...props} feed={feed} /> : <Story {...props} />;
}

function Live({ feed, ...props }: Props & { feed: CrewFeed }) {
  const { crew, tries } = useCrewFeed(feed);
  const agent = (task: Task) => crew.agents.get(crew.tasks.get(task.id)?.agentId ?? ("" as Agent["id"]));
  return <Story {...props} agent={agent} tries={tries} />;
}

/** What it is doing, or what it said when it ended, or why it cannot go on. */
function now(task: Task, agent: Agent | undefined, last: Try | undefined) {
  const question = agent?.questions[0];
  if (question) return `Asks you: ${question.title}`;
  if (agent?.trouble) return agent.trouble.message;
  if (task.state === "running") {
    const tool = agent?.tools.at(-1)?.label ?? agent?.lastTool?.label;
    if (tool) return stepName(tool).name;
  }
  // What it said, once its turn is over.
  if (agent?.turns?.length === 0 && agent.words?.text) return agent.words.text;
  return task.state === "queued" || task.state === "running" ? undefined : last?.reason;
}

function Story({
  tasks,
  ask,
  projectId,
  agent,
  tries,
}: Props & { agent?: (task: Task) => Agent | undefined; tries?: ReadonlyMap<Task["id"], Try> }) {
  const show = useContext(ShowTab);
  // A task that changes state is when there is something new to read of the run.
  const held = useRun(ask, projectId, tasks.map((t) => t.state).join());
  const going = held.run?.state === "going" || held.run?.state === "paused";
  const done = tasks.filter((t) => t.state === "accepted").length;
  const stuck = tasks.some((t) => STUCK.includes(t.state));
  const wish = tasks[0]?.detail.split(ASKED)[1]?.trim();
  return (
    <section aria-label="Agents on your request" className="grid gap-2 px-1">
      {wish && <p className="ml-auto max-w-[85%] rounded-xl bg-muted px-3 py-2 whitespace-pre-wrap">{wish}</p>}
      <p role="status">
        {done === tasks.length
          ? "All done. Look through the tabs, then ask for a change here."
          : `Agents share your request. ${done} of ${tasks.length} done.`}
      </p>
      <ul className="grid gap-2">
        {tasks.map((task) => {
          const who = agent?.(task);
          const says = now(task, who, tries?.get(task.id));
          const role = (task.discipline ?? "lead") as Role;
          return (
            <li key={task.id} className="flex gap-2 rounded-xl border px-3 py-2">
              <span className="shrink-0">
                <AgentCharacter discipline={role} status={FACE[task.state]} size={28} />
              </span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <p className="flex justify-between gap-3">
                  <span className="font-medium">{task.title}</span>
                  <span className="text-muted-foreground">{SAID[task.state]}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {AGENTS[role]}
                  {who && ` · ${providerName(who.provider)}`}
                  {who?.model && `, ${visible(who.model)}`}
                </p>
                {says && (
                  <div className="text-xs">
                    <Reply text={says} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {held.run && <p className="text-xs text-muted-foreground">{usedText(held.run)}</p>}
      {held.run === null && done < tasks.length && (
        <p className="text-xs">No agent works now. Go on or drop the rest in Team.</p>
      )}
      <Problem error={held.problem} />
      <div className="flex flex-wrap gap-2">
        {show && (
          <Button size="sm" variant="outline" onClick={() => show("agents")}>
            {stuck ? "Decide in Team" : "Open Team"}
          </Button>
        )}
        {going && held.run && (
          <Button
            size="sm"
            variant="outline"
            disabled={held.asking}
            onClick={() => {
              if (held.run)
                void held.act({ command: "stop_run", args: { project_id: projectId, run_id: held.run.run_id } });
            }}
          >
            Stop all agents
          </Button>
        )}
      </div>
    </section>
  );
}
