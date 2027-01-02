// A task by hand. Agents do what stands here, so it says what each field is for.

import type { CommandError, Discipline, Project, Task } from "@openform/contracts";
import { disciplineLabel } from "@openform/crew";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { useId, useRef, useState } from "react";
import { useKept } from "../kept";
import { Problem } from "../Problem";
import { select } from "./StartRun";

const nothing = {
  /** Kept for the next try: a first try whose reply was lost must not become a second task. */
  id: undefined as string | undefined,
  title: "",
  detail: "",
  work: "" as Discipline | "",
  done: "",
  after: [] as string[],
  requirements: [] as string[],
};

function Picks({
  legend,
  all,
  picked,
  onPick,
}: {
  legend: string;
  all: readonly { id: string; words: string }[];
  picked: readonly string[];
  onPick: (ids: string[]) => void;
}) {
  if (!all.length) return null;
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 font-medium">{legend}</legend>
      <div className="grid max-h-32 gap-1 overflow-auto">
        {all.map(({ id, words }) => (
          <label key={id} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={picked.includes(id)}
              onChange={(e) => onPick(e.target.checked ? [...picked, id] : picked.filter((p) => p !== id))}
            />
            <span className="min-w-0 break-words">{words}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function AddTask({
  project,
  onAdd,
  onClose,
}: {
  project: Project;
  onAdd: (task: Task) => Promise<CommandError | undefined>;
  onClose: () => void;
}) {
  const [form, setForm] = useKept("team.task", nothing);
  const [problem, setProblem] = useState<CommandError>();
  const [adding, setAdding] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const [title, detail, work, done] = [useId(), useId(), useId(), useId()];
  const change = (more: Partial<typeof nothing>) => setForm((old) => ({ ...old, ...more }));
  const open = project.tasks.filter((t) => t.state !== "accepted" && t.state !== "cancelled");

  const add = async () => {
    if (adding || !form.title.trim()) return;
    const id = form.id ?? crypto.randomUUID();
    change({ id });
    setAdding(true);
    setProblem(undefined);
    const lines = form.done.split("\n").map((line) => line.trim());
    const error = await onAdd({
      id,
      title: form.title.trim(),
      detail: form.detail.trim(),
      state: "queued",
      // One of them can have been removed since it was picked.
      waits_for: form.after.filter((t) => project.tasks.some((x) => x.id === t)),
      requirements: form.requirements.filter((r) => project.requirements.some((x) => x.id === r)),
      done_when: [...new Set(lines)].filter(Boolean).map((text) => ({ text, checked_by: { by: "user" } })),
      ...(form.work && { discipline: form.work }),
    });
    setAdding(false);
    if (error) return setProblem(error);
    setForm(nothing);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" initialFocus={first}>
        <DialogHeader>
          <DialogTitle>Add a task</DialogTitle>
          <DialogDescription>One piece of work for one agent. It begins when you start work.</DialogDescription>
        </DialogHeader>
        <form
          id="add-task"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <div className="grid gap-1">
            <Label htmlFor={title}>What is to be done</Label>
            <Input
              ref={first}
              id={title}
              value={form.title}
              onChange={(e) => change({ title: e.target.value })}
              required
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={detail}>What the agent should know</Label>
            <Textarea id={detail} value={form.detail} onChange={(e) => change({ detail: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={work}>Kind of work</Label>
            <Choose
              id={work}
              className={select}
              value={form.work}
              onChange={(e) => change({ work: e.target.value as Discipline | "" })}
            >
              <option value="">Any</option>
              {Object.entries(disciplineLabel)
                // Planning has a button of its own, because its agent does nothing else.
                .filter(([key]) => key !== "lead")
                .map(([key, words]) => (
                  <option key={key} value={key}>
                    {words}
                  </option>
                ))}
            </Choose>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={done}>It is done when (one condition on each line)</Label>
            <Textarea id={done} value={form.done} onChange={(e) => change({ done: e.target.value })} />
            <p className="text-muted-foreground">
              You judge each of them. Without any, finished work goes into the project by itself.
            </p>
          </div>
          <Picks
            legend="It waits for"
            all={open.map((t) => ({ id: t.id, words: t.title }))}
            picked={form.after}
            onPick={(after) => change({ after })}
          />
          <Picks
            legend="It is for these requirements"
            all={project.requirements.map((r) => ({ id: r.id, words: r.text }))}
            picked={form.requirements}
            onPick={(requirements) => change({ requirements })}
          />
        </form>
        <Problem error={problem} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-task" disabled={adding || !form.title.trim()}>
            {adding ? "Adding…" : "Add the task"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
