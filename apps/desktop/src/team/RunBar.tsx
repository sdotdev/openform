// The run of the open project: start, pause, go on, stop, and what it has used.

import type { CommandError, NewRun, ProjectId } from "@openform/contracts";
import type { CrewRun } from "@openform/crew";
import { Button, Status, type Tone } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { StartRun } from "./StartRun";
import type { RunHeld } from "./useRun";
import { runStateText, usedText } from "./words";

const tones: Record<string, Tone> = { going: "info", paused: "warn", stopping: "warn", ended: "idle" };

export function RunBar({
  held,
  ask,
  projectId,
  projectName,
  runs,
  toDo,
  bare,
  byChats,
  onPlan,
  planned,
  writable,
}: {
  held: RunHeld;
  ask: Ask;
  projectId: ProjectId;
  projectName: string;
  runs: readonly CrewRun[];
  /** How many tasks are neither done nor dropped. */
  toDo: number;
  /** Nobody has said yet what the product must be. */
  bare: boolean;
  /** The chats have done jobs, which the Team view lists. */
  byChats: boolean;
  onPlan: (run: NewRun, wish: string) => Promise<CommandError | undefined>;
  /** What the planning that still waits was told. */
  planned: string | undefined;
  writable: boolean;
}) {
  const { run, asking, act } = held;
  const [starting, setStarting] = useState<"work" | "plan">();
  const [problem, setProblem] = useState<CommandError>();
  const goes = run?.state;
  // What went wrong with a run that is over says nothing about the next one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is for a new run or a new state.
  useEffect(() => setProblem(undefined), [run?.run_id, goes]);
  const bar = useRef<HTMLElement>(null);
  if (run === undefined && !held.problem) return null;
  const tell = async (command: "pause_run" | "resume_run" | "stop_run") => {
    if (asking || !run) return;
    setProblem(undefined);
    setProblem(await act({ command, args: { project_id: projectId, run_id: run.run_id } }));
    // The button that was pressed can be gone, and the keyboard must not lose its place.
    if (document.activeElement === document.body) bar.current?.focus();
  };
  const button = (words: string, command: Parameters<typeof tell>[0]) => (
    <Button size="sm" variant="outline" aria-disabled={asking} onClick={() => void tell(command)}>
      {words}
    </Button>
  );
  return (
    <section ref={bar} tabIndex={-1} aria-label="Run" className="grid shrink-0 gap-2 border-b pb-3 outline-none">
      <div className="flex flex-wrap items-center gap-2">
        {run ? (
          <>
            <span className="min-w-0 truncate font-medium">
              {runs.find((r) => r.id === run.run_id)?.name ?? "This run"}
            </span>
            <span role="status">
              <Status tone={tones[run.state] ?? "idle"}>{runStateText[run.state] ?? run.state}</Status>
            </span>
            <span className="ml-auto flex gap-2">
              {goes === "going" && button("Pause", "pause_run")}
              {goes === "paused" && button("Go on", "resume_run")}
              {(goes === "going" || goes === "paused") && button("Stop all agents", "stop_run")}
            </span>
          </>
        ) : (
          run === null && (
            <>
              <span className="text-muted-foreground">
                {byChats && toDo === 0
                  ? "Your chat did the work below."
                  : toDo > 0
                    ? "No agent works now."
                    : bare
                      ? "No agent works now. Let one plan the work."
                      : "No agent works now. Let one plan the work, or add a task yourself."}
              </span>
              {writable && (
                <span className="ml-auto flex gap-2">
                  <Button size="sm" variant={toDo === 0 ? "default" : "outline"} onClick={() => setStarting("plan")}>
                    Plan the work
                  </Button>
                  <Button
                    size="sm"
                    variant={toDo === 0 ? "outline" : "default"}
                    disabled={toDo === 0}
                    onClick={() => setStarting("work")}
                  >
                    Start work
                  </Button>
                </span>
              )}
            </>
          )
        )}
      </div>
      {run && (
        <p className="text-muted-foreground">
          {usedText(run)}
          {goes === "paused" && ". Agents finish the turn that they are in, and nothing new starts."}
          {goes === "stopping" && ". It ends when every program has. Their work is kept."}
        </p>
      )}
      <Problem error={problem ?? held.problem} />
      {starting && (
        <StartRun
          ask={ask}
          projectName={projectName}
          planning={starting === "plan"}
          bare={bare}
          planned={planned}
          onStart={(run, wish) =>
            starting === "plan"
              ? onPlan(run, wish)
              : act({ command: "start_run", args: { project_id: projectId, run } })
          }
          onClose={() => setStarting(undefined)}
        />
      )}
    </section>
  );
}
