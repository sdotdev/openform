// The one question before agents share a first request, and how far they are.

import type { Task, TaskState } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext } from "react";
import { ShowTab } from "../guide/context";

export function AskSplit({
  agents,
  busy,
  onSplit,
  onAlone,
}: {
  agents: string;
  busy: boolean;
  onSplit: () => void;
  onAlone: () => void;
}) {
  return (
    <section aria-labelledby="split-title" className="grid gap-2 rounded-xl border px-3 py-2.5">
      <h2 id="split-title" className="font-medium">
        Split this between agents?
      </h2>
      <p>The brief and the circuit come first. Then the 3D model and the program are made side by side.</p>
      <p className="text-xs text-muted-foreground">{agents}, on your plan. It uses more of your plan than one chat.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={onSplit}>
          Split between agents
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onAlone}>
          Just this chat
        </Button>
      </div>
    </section>
  );
}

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

export function SplitProgress({ tasks }: { tasks: readonly Task[] }) {
  const show = useContext(ShowTab);
  return (
    <section aria-label="Agents on your request" className="m-auto grid w-full max-w-sm gap-2">
      <ul className="grid gap-1">
        {tasks.map((task) => (
          <li key={task.id} className="flex justify-between gap-3">
            <span>{task.title}</span>
            <span className="text-muted-foreground">{SAID[task.state]}</span>
          </li>
        ))}
      </ul>
      {show && (
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => show("agents")}>
          Open Team
        </Button>
      )}
    </section>
  );
}
