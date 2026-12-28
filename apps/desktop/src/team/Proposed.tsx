// Tasks that an agent proposes. The user leaves out what they do not want, changes
// the words, and one press adds exactly what stands here.

import type { Discipline, Project, Task } from "@openform/contracts";
import { disciplineLabel } from "@openform/crew";
import { Button, Input, Label, Textarea } from "@openform/ui";
import { useId } from "react";
import { useKept } from "../kept";
import { visible } from "../sessions/visible";

/** What the user changed in one of them. */
export interface Change {
  out?: boolean;
  title?: string;
  detail?: string;
  /** Texts of conditions that a command was to check, and the user judges instead. */
  mine?: string[];
}
export type Changes = Readonly<Record<string, Change>>;

/** The tasks as the user left them. None waits for one that was left out, or it could never start. */
export function chosen(proposed: readonly Task[], changes: Changes, there: readonly Task[]): Task[] {
  const all = proposed.filter((t) => !changes[t.id]?.out);
  const known = new Set([...all, ...there].map((t) => t.id));
  return all.map((t) => {
    const { title, detail, mine = [] } = changes[t.id] ?? {};
    return {
      ...t,
      title: (title ?? t.title).trim(),
      detail: (detail ?? t.detail).trim(),
      waits_for: t.waits_for.filter((id) => known.has(id)),
      done_when: t.done_when.map((c) => (mine.includes(c.text) ? { ...c, checked_by: { by: "user" } } : c)),
    };
  });
}

/** The requirements that neither a task of the project nor one of these is for. */
export function uncovered(taken: readonly Task[], { requirements, tasks }: Pick<Project, "requirements" | "tasks">) {
  const count = [...taken, ...tasks.filter((t) => t.state !== "cancelled")];
  const served = new Set(count.flatMap((t) => t.requirements));
  return requirements.filter((r) => !served.has(r.id));
}

export function Proposed({
  attemptId,
  proposed,
  project,
  writable,
  off,
  onTake,
}: {
  attemptId: string;
  proposed: readonly Task[];
  project: Project;
  writable: boolean;
  /** For a moment after something changed. */
  off: boolean;
  onTake: (tasks: Task[]) => void;
}) {
  const [changes, setChanges] = useKept<Changes>(`team.proposed.${attemptId}`, {});
  const change = (id: string, more: Change) => setChanges((old) => ({ ...old, [id]: { ...old[id], ...more } }));
  const taken = chosen(proposed, changes, project.tasks);
  const open = uncovered(taken, project);
  const nameless = taken.some((t) => !t.title);
  const titleOf = (id: string) =>
    changes[id]?.title ?? [...proposed, ...project.tasks].find((t) => t.id === id)?.title ?? "a task that is gone";
  return (
    <section aria-label="Proposed tasks" className="grid gap-3 border-t pt-3">
      <h3 className="font-medium">Proposed tasks</h3>
      <ol className="grid gap-3">
        {proposed.map((task) => (
          <li key={task.id}>
            <One
              task={task}
              change={changes[task.id] ?? {}}
              onChange={(more) => change(task.id, more)}
              writable={writable}
              after={task.waits_for.map((id) => ({
                id,
                title: titleOf(id),
                out: !!changes[id]?.out,
              }))}
              requirements={task.requirements.map(
                (id) => project.requirements.find((r) => r.id === id)?.text ?? "a requirement that is gone",
              )}
            />
          </li>
        ))}
      </ol>
      {open.length > 0 && (
        <div>
          <p>{open.length === 1 ? "No task is for this requirement:" : "No task is for these requirements:"}</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {open.map((r) => (
              <li key={r.id} className="break-words">
                {visible(r.text)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {writable && (
        <>
          {nameless && <p className="text-status-clash">Each task that you want needs a title.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={off || nameless || !taken.length} onClick={() => onTake(taken)}>
              {taken.length === 1 ? "Add this task" : `Add these ${taken.length} tasks`}
            </Button>
            <Button size="sm" variant="outline" disabled={off} onClick={() => onTake([])}>
              Add none of them
            </Button>
            <span className="text-muted-foreground">Nobody begins them before you start work.</span>
          </div>
        </>
      )}
    </section>
  );
}

function One({
  task,
  change: { out = false, title = task.title, detail = task.detail, mine = [] },
  onChange,
  writable,
  after,
  requirements,
}: {
  task: Task;
  change: Change;
  onChange: (more: Change) => void;
  writable: boolean;
  after: readonly { id: string; title: string; out: boolean }[];
  requirements: readonly string[];
}) {
  const [titleId, detailId] = [useId(), useId()];
  const name = visible(task.title);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the box around one task has no legend to show.
    <div role="group" aria-label={name} className={`grid gap-2 rounded-lg border p-3 ${out ? "border-dashed" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-start gap-2 font-medium">
          <input
            type="checkbox"
            className="mt-1"
            checked={!out}
            disabled={!writable}
            onChange={(e) => onChange({ out: !e.target.checked })}
          />
          <span className="min-w-0 break-words">{visible(title) || "No title"}</span>
        </label>
        <span className="text-muted-foreground">
          {task.discipline ? disciplineLabel[task.discipline as Discipline] : "Any work"}
        </span>
      </div>
      {!out && (
        <>
          {detail && <p className="break-words whitespace-pre-wrap">{visible(detail)}</p>}
          <div className="grid gap-1">
            <p className="font-medium">It is done when</p>
            <ul className="grid gap-1.5">
              {task.done_when.map(({ text, checked_by }) => (
                <li key={text} className="break-words">
                  {visible(text)}
                  {checked_by.by === "command" ? (
                    <>
                      <span
                        className={`block font-mono text-xs break-all text-muted-foreground ${mine.includes(text) ? "line-through" : ""}`}
                      >
                        {visible([checked_by.program, ...checked_by.arguments].join(" "))}
                      </span>
                      <label className="flex items-start gap-2 text-muted-foreground">
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={`I judge this, not the command: ${visible(text)}`}
                          checked={mine.includes(text)}
                          disabled={!writable}
                          onChange={(e) =>
                            onChange({ mine: e.target.checked ? [...mine, text] : mine.filter((m) => m !== text) })
                          }
                        />
                        <span>I judge this, not the command</span>
                      </label>
                    </>
                  ) : (
                    <span className="block text-xs text-muted-foreground">You judge this.</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {after.length > 0 && (
            <p className="break-words text-muted-foreground">
              It waits for:{" "}
              {after.map((a) => `${visible(a.title)}${a.out ? " (left out, so not any more)" : ""}`).join(", ")}.
            </p>
          )}
          {requirements.length > 0 && (
            <p className="break-words text-muted-foreground">It is for: {requirements.map(visible).join("; ")}.</p>
          )}
          {writable && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Change the words</summary>
              <div className="mt-2 grid gap-2">
                <div className="grid gap-1">
                  <Label htmlFor={titleId}>Title</Label>
                  <Input
                    id={titleId}
                    value={title}
                    maxLength={200}
                    onChange={(e) => onChange({ title: e.target.value })}
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={detailId}>What the agent should know</Label>
                  <Textarea id={detailId} value={detail} onChange={(e) => onChange({ detail: e.target.value })} />
                </div>
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
