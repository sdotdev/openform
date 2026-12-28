// The tasks of the project, how each stands, and what the user can do about it.

import type { CommandError, Project, Task, TaskChoice, TaskId, Work } from "@openform/contracts";
import type { Try } from "@openform/crew";
import { Button, Status } from "@openform/ui";
import { useEffect, useRef, useState } from "react";
import { useProject } from "../context";
import { Problem } from "../Problem";
import { visible } from "../sessions/visible";
import { taskStateText, taskTone } from "../words";
import { AddTask } from "./AddTask";
import { WorkDialog } from "./WorkDialog";
import { canChoose, canDrop, openText } from "./words";

/** A finished try whose work is not in the project yet. */
const waits = (task: Task, last: Try | undefined) =>
  last?.state === "submitted" && !["accepted", "failed", "cancelled"].includes(task.state);

/** What each piece of finished work still needs. One is read after the other, because each is compared with the project. */
function useOpenWork(waiting: readonly Try[], on: boolean) {
  const { session, opened } = useProject();
  const project_id = opened.project.manifest.id;
  const [works, setWorks] = useState<ReadonlyMap<string, { sequence: number; work: Work }>>(new Map());
  const wanted = on ? waiting.map((t) => `${t.attemptId} ${t.sequence}`).join() : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wanted` holds all that matters of `waiting`.
  useEffect(() => {
    let here = true;
    const read = async () => {
      for (const { attemptId: attempt_id, sequence } of waiting) {
        if (!here) return;
        if (works.get(attempt_id)?.sequence === sequence) continue;
        const reply = await session.ask({ command: "read_work", args: { project_id, attempt_id } });
        if (here && reply.result === "done" && reply.answer.answer === "work") {
          const work = reply.answer.value;
          setWorks((old) => new Map(old).set(attempt_id, { sequence, work }));
        }
      }
    };
    if (wanted) void read();
    return () => {
      here = false;
    };
  }, [wanted, project_id, session]);
  return (attempt: string) => works.get(attempt)?.work;
}

export function Tasks({ tries, going, can }: { tries: ReadonlyMap<TaskId, Try>; going: boolean; can: boolean }) {
  const { session, opened } = useProject();
  const { project, access } = opened;
  const { tasks } = project;
  const writable = access.mode === "read_write";
  const [adding, setAdding] = useState(false);
  const [looking, setLooking] = useState<TaskId>();
  const [problem, setProblem] = useState<{ task: TaskId; error: CommandError }>();
  const [asking, setAsking] = useState(false);
  const section = useRef<HTMLElement>(null);
  const waiting = tasks.flatMap((t) => {
    const last = tries.get(t.id);
    return last && waits(t, last) ? [last] : [];
  });
  const workOf = useOpenWork(waiting, can && looking === undefined);

  const choose = async (task_id: TaskId, choice: TaskChoice) => {
    if (asking) return;
    setAsking(true);
    setProblem(undefined);
    const reply = await session.ask({
      command: "decide_task",
      args: { project_id: project.manifest.id, task_id, choice },
    });
    setAsking(false);
    if (reply.result === "failed") setProblem({ task: task_id, error: reply.error });
    await session.refresh();
    if (document.activeElement === document.body) section.current?.focus();
  };
  const remove = async (id: TaskId) => {
    if (asking) return;
    setAsking(true);
    const error = await session.remove([{ record: "task", id }]);
    setAsking(false);
    setProblem(error && { task: id, error });
    if (document.activeElement === document.body) section.current?.focus();
  };
  const putBack = async (id: TaskId, done_when: Task["done_when"]) => {
    const task = tasks.find((t) => t.id === id);
    return task && session.write([{ record: "task", value: { ...task, done_when } }]);
  };
  const shown = looking === undefined ? undefined : tries.get(looking);

  return (
    <section
      ref={section}
      id="panel-tasks"
      tabIndex={-1}
      aria-label="Tasks"
      className="max-h-64 shrink-0 overflow-auto border-b pb-2 outline-none"
    >
      <div className="flex items-center gap-2">
        <h2 className="font-medium">Tasks</h2>
        <Blocks tasks={tasks} />
        {writable && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setAdding(true)}>
            Add a task
          </Button>
        )}
      </div>
      {tasks.length === 0 ? (
        <p className="text-muted-foreground">No tasks yet.</p>
      ) : (
        <ul className="divide-y">
          {tasks.map((task) => (
            <Row
              key={task.id}
              task={task}
              last={tries.get(task.id)}
              work={waits(task, tries.get(task.id)) ? workOf(tries.get(task.id)?.attemptId ?? "") : undefined}
              can={can}
              writable={writable && can}
              going={going}
              asking={asking}
              problem={problem?.task === task.id ? problem.error : undefined}
              onLook={() => setLooking(task.id)}
              onChoose={(choice) => void choose(task.id, choice)}
              onRemove={() => void remove(task.id)}
            />
          ))}
        </ul>
      )}
      {adding && (
        <AddTask
          project={project}
          onAdd={(value) => session.write([{ record: "task", value }])}
          onClose={() => setAdding(false)}
        />
      )}
      {shown && (
        <WorkDialog
          key={shown.attemptId}
          ask={session.ask}
          projectId={project.manifest.id}
          attemptId={shown.attemptId}
          task={tasks.find((t) => t.id === shown.taskId)?.title ?? shown.title}
          project={project}
          planning={tasks.find((t) => t.id === shown.taskId)?.discipline === "lead"}
          seen={shown.sequence}
          writable={writable}
          onPutBack={(conditions) => putBack(shown.taskId, conditions)}
          instance={(id) => nameOfPiece(project, id)}
          onClose={() => setLooking(undefined)}
        />
      )}
    </section>
  );
}

const BLOCK = {
  idle: "bg-muted",
  info: "bg-primary",
  warn: "bg-status-warn",
  ok: "bg-status-ok",
  clash: "bg-status-clash",
  locked: "bg-muted",
};

/** One square for each task, in the colour of how it stands. The list below says the same in words. */
function Blocks({ tasks }: { tasks: readonly Task[] }) {
  const counted = tasks.filter((t) => t.state !== "cancelled");
  if (!counted.length) return null;
  return (
    <>
      <span aria-hidden="true" className="flex max-w-64 flex-wrap gap-0.5">
        {counted.map((t) => (
          <span
            key={t.id}
            title={`${visible(t.title)}: ${taskStateText[t.state] ?? t.state}`}
            className={`size-2.5 ${BLOCK[taskTone[t.state] ?? "idle"]} ${t.state === "running" ? "animate-pulse motion-reduce:animate-none" : ""}`}
          />
        ))}
      </span>
      <span className="text-muted-foreground">
        {counted.filter((t) => t.state === "accepted").length} of {counted.length} accepted
      </span>
    </>
  );
}

/** Of a part, or of the part that this piece is one of. */
function nameOfPiece(project: Project, id: string) {
  const part = project.instances.find((i) => i.id === id)?.part_id ?? id;
  return project.parts.find((p) => p.id === part)?.name;
}

function Row({
  task,
  last,
  work,
  can,
  writable,
  going,
  asking,
  problem,
  onLook,
  onChoose,
  onRemove,
}: {
  task: Task;
  last: Try | undefined;
  work: Work | undefined;
  can: boolean;
  writable: boolean;
  going: boolean;
  asking: boolean;
  problem: CommandError | undefined;
  onLook: () => void;
  onChoose: (choice: TaskChoice) => void;
  onRemove: () => void;
}) {
  const title = visible(task.title);
  const open = waits(task, last) ? work?.open : undefined;
  const { forUser, forChecks } = open ? openText(open) : { forUser: [], forChecks: 0 };
  const button = (words: string, act: () => void) => (
    <Button size="sm" variant="outline" aria-label={`${words}: ${title}`} aria-disabled={asking} onClick={act}>
      {words}
    </Button>
  );
  const why = ["interrupted", "failed", "blocked"].includes(task.state) ? last?.reason : undefined;
  return (
    <li className="grid gap-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium break-words">{title}</span>
        {forUser.length ? (
          <Status tone="warn">Needs you</Status>
        ) : (
          <Status tone={taskTone[task.state] ?? "idle"}>{taskStateText[task.state] ?? task.state}</Status>
        )}
        <span className="ml-auto flex flex-wrap gap-2">
          {can && last && last.state !== "running" && button(forUser.length ? "Decide" : "Look at the work", onLook)}
          {writable && canChoose(task.state) && (
            <>
              {/* Without a try there is nothing to go on from. */}
              {last && last.state !== "merged" && button("Go on from it", () => onChoose("continue"))}
              {button("Start it over", () => onChoose("restart"))}
            </>
          )}
          {writable &&
            last &&
            (canDrop(task.state) || (canChoose(task.state) && task.state !== "cancelled")) &&
            button("Drop it", () => onChoose("drop"))}
          {/* Nobody has begun it, so there is no work to keep. */}
          {writable && !last && canDrop(task.state) && button("Remove it", onRemove)}
        </span>
      </div>
      {task.detail && <p className="line-clamp-3 break-words text-muted-foreground">{visible(task.detail)}</p>}
      {forUser.length > 0 && <p>For you: {forUser.join(", ")}.</p>}
      {forChecks > 0 && !forUser.length && (
        <p className="text-muted-foreground">
          {going ? "Its checks are still to pass." : "Its checks are still to pass. They run when you start work."}
        </p>
      )}
      {why && <p className="break-words">{visible(why)}</p>}
      <Problem error={problem} />
    </li>
  );
}
