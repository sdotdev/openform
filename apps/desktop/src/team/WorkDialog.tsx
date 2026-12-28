// The work of one try at a task: what it changed, and all that the user has to
// decide before it is a part of the project. Every yes carries the mark of what
// was on screen, so the core refuses it when something changed since.

import type {
  CommandError,
  MergeConflict,
  PassCondition,
  Project,
  ProjectId,
  Work,
  WorkDecision,
} from "@openform/contracts";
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
  Status,
  Textarea,
} from "@openform/ui";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Problem } from "../Problem";
import type { Ask } from "../session";
import { ALLOW_AFTER_MS } from "../sessions/ApprovalCard";
import { visible } from "../sessions/visible";
import { Proposed } from "./Proposed";
import { isPin, placeText, sideText } from "./words";

const box =
  "max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function Text({ label, children }: { label: string; children: string }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
    // biome-ignore lint/a11y/useSemanticElements: a section would be a landmark for every file.
    <pre tabIndex={0} role="group" aria-label={label} className={box}>
      {children}
    </pre>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-2 border-t pt-3">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** Each with its command, because that can be all that is different. */
function Conditions({ label, all }: { label: string; all: readonly PassCondition[] }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <p className="text-muted-foreground">{label}</p>
      {all.length === 0 ? (
        <p>Nothing.</p>
      ) : (
        <ul aria-label={label} className="grid gap-1">
          {all.map(({ text, checked_by }) => (
            <li key={JSON.stringify([text, checked_by])} className="break-words">
              {visible(text)}
              <span className="block text-xs break-all text-muted-foreground">
                {checked_by.by === "command" ? (
                  <span className="font-mono">{visible([checked_by.program, ...checked_by.arguments].join(" "))}</span>
                ) : checked_by.by === "user" ? (
                  "You judge this."
                ) : (
                  "Another agent reviews this."
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const diffText = (change: { diff?: string; left_out_bytes?: number }) =>
  change.diff !== undefined && change.diff !== ""
    ? visible(change.diff)
    : change.left_out_bytes
      ? `This change is too long to show (${change.left_out_bytes.toLocaleString("en")} bytes). Open the file to see it.`
      : "Nobody said what changed in it.";

export function WorkDialog({
  ask,
  projectId,
  attemptId,
  task,
  project,
  planning,
  seen,
  writable,
  instance,
  onPutBack,
  onClose,
}: {
  ask: Ask;
  projectId: ProjectId;
  attemptId: string;
  task: string;
  project: Project;
  /** Its agent only proposes tasks. */
  planning: boolean;
  /** Changes when something happened to this task. */
  seen: number;
  writable: boolean;
  /** The name of the part that this piece is one of. */
  instance: (id: string) => string | undefined;
  /** Gives the task these conditions again. */
  onPutBack: (conditions: PassCondition[]) => Promise<CommandError | undefined>;
  onClose: () => void;
}) {
  const [work, setWork] = useState<Work>();
  const [failed, setFailed] = useState<CommandError>();
  const [reading, setReading] = useState(true);
  const [deciding, setDeciding] = useState(false);
  /** Off for a moment after what is on screen changed, so that no press lands on something else. */
  const [settled, setSettled] = useState(false);
  const [said, setSaid] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const last = useRef(0);

  const read = useCallback(async () => {
    last.current += 1;
    const mine = last.current;
    setReading(true);
    const reply = await ask({ command: "read_work", args: { project_id: projectId, attempt_id: attemptId } });
    if (mine !== last.current) return;
    setReading(false);
    if (reply.result === "done" && reply.answer.answer === "work") {
      const now = reply.answer.value;
      setWork((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now));
      setFailed(undefined);
    } else if (reply.result === "failed") setFailed(reply.error);
  }, [ask, projectId, attemptId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: news about the task is a reason to look again.
  useEffect(() => {
    void read();
    return () => {
      last.current += 1;
    };
  }, [read, seen]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it begins again with every new content.
  useEffect(() => {
    setSettled(false);
    const timer = setTimeout(() => setSettled(true), ALLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [work]);

  const act = async (does: () => Promise<CommandError | undefined>, then: string) => {
    if (deciding || !settled) return;
    setDeciding(true);
    setFailed(undefined);
    setSaid("");
    const error = await does();
    await read();
    setDeciding(false);
    if (error) setFailed(error);
    else setSaid(then);
    // What was pressed can be gone now.
    if (!document.activeElement?.closest('[role="dialog"]')) title.current?.focus();
  };
  const decide = (decision: WorkDecision, then: string) =>
    act(async () => {
      const args = { project_id: projectId, attempt_id: attemptId, decision };
      const reply = await ask({ command: "decide_work", args });
      return reply.result === "failed" ? reply.error : undefined;
    }, then);
  const off = deciding || !settled;
  const button = (words: string, name: string, decision: WorkDecision, then: string) => (
    <Button size="sm" variant="outline" aria-label={name} disabled={off} onClick={() => void decide(decision, then)}>
      {words}
    </Button>
  );

  const open = writable ? work?.open : undefined;
  const waiting = work?.open;
  const state = work?.attempt.state;
  const unmet = waiting?.conditions.filter((c) => !c.met) ?? [];
  const before = waiting?.conditions_before;
  const nothingElse =
    !!waiting &&
    !before &&
    !waiting.conflicts.length &&
    !waiting.obeyed.length &&
    !waiting.left_out.length &&
    !waiting.proposed.length &&
    !unmet.length;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl" initialFocus={title}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="pr-8 leading-snug break-words outline-none!">
            {visible(task)}
          </DialogTitle>
          <DialogDescription>
            {!work
              ? "Looking at the work…"
              : waiting
                ? waiting.proposed.length
                  ? "An agent proposes these tasks. None of them is in the project yet. Leave out or change what you like."
                  : "An agent finished this work. It is not in the project yet."
                : state === "merged"
                  ? planning
                    ? "You have decided about the tasks that it proposed."
                    : "This work is in the project."
                  : state === "running"
                    ? "An agent is still working on it."
                    : "This work is not in the project. It is kept."}
          </DialogDescription>
        </DialogHeader>
        <Problem error={failed} />
        <p role="status" className="empty:hidden">
          {said}
        </p>
        {failed && !work && (
          <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void read()}>
            Look again
          </Button>
        )}

        {waiting && waiting.conflicts.length > 0 && (
          <Part title="Two changes to the same thing">
            <p className="text-muted-foreground">
              Something else changed it while the agent worked. Decide what stays. The rest is shown after that.
            </p>
            {waiting.conflicts.map((c) => (
              <Conflict key={c.id} conflict={c} instance={instance} off={off || !open} decide={decide} />
            ))}
          </Part>
        )}

        {waiting && before && (
          <Part title="What it has to meet was changed">
            <p className="rounded-lg bg-status-warn-soft px-3 py-2 text-status-warn">
              This was changed after the agent began. If it was not you, a program did it, maybe the agent's. Nothing is
              checked or put into the project until you decide.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Conditions label="When the agent began" all={before} />
              <Conditions label="Now" all={waiting.conditions.map((c) => c.condition)} />
            </div>
            {open && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={off}
                  onClick={() => void act(() => onPutBack(before), "The task has its old conditions again.")}
                >
                  Put the old ones back
                </Button>
                {open.seen !== undefined &&
                  button(
                    "Agree to the new ones",
                    "Agree to the new ones",
                    { decide: "new_conditions", seen: open.seen },
                    "The new conditions count for this work.",
                  )}
              </div>
            )}
          </Part>
        )}

        {waiting && waiting.proposed.length > 0 && (
          <Proposed
            attemptId={attemptId}
            proposed={waiting.proposed}
            project={project}
            writable={!!open?.seen}
            off={off}
            onTake={(tasks) =>
              void decide(
                { decide: "take_tasks", seen: open?.seen ?? "", tasks },
                tasks.length === 0
                  ? "None of them was added."
                  : tasks.length === 1
                    ? "The task is in the project."
                    : `${tasks.length} tasks are in the project.`,
              )
            }
          />
        )}

        {waiting && waiting.conditions.length > 0 && (
          <Part title="Done when">
            <ul className="grid gap-3">
              {waiting.conditions.map(({ condition, met, evidence }) => {
                const by = condition.checked_by.by;
                return (
                  <li key={`${by} ${condition.text}`} className="grid gap-1.5">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="break-words">{visible(condition.text)}</span>
                      <Status tone={met ? "ok" : "warn"}>{met ? "Met" : "Not met yet"}</Status>
                    </p>
                    {condition.checked_by.by === "command" && (
                      <p className="font-mono text-xs break-all text-muted-foreground">
                        {visible([condition.checked_by.program, ...condition.checked_by.arguments].join(" "))}
                      </p>
                    )}
                    {evidence && (
                      <Text label={`What the last look at it showed: ${condition.text}`}>{visible(evidence)}</Text>
                    )}
                    {!met && !before && open?.seen !== undefined && by !== "command" && (
                      <Confirm
                        text={condition.text}
                        reviewer={by === "reviewer"}
                        off={off}
                        onYes={(note) =>
                          void decide(
                            { decide: "confirm", condition, seen: open.seen as string, note },
                            "Noted that this condition is met.",
                          )
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            {open &&
              !before &&
              unmet.some((c) => c.condition.checked_by.by === "command") &&
              !waiting.conflicts.length && (
                <div className="flex flex-wrap items-center gap-2">
                  {button("Check again", "Check again", { decide: "check_again" }, "The checks run again.")}
                  <span className="text-muted-foreground">Checks run while a run goes on.</span>
                </div>
              )}
          </Part>
        )}

        {waiting && waiting.obeyed.length > 0 && (
          <Part title="Files that make other programs do things">
            {waiting.obeyed.map(({ path, why, change }) => (
              <div key={path} className="grid gap-1.5">
                <p className="break-all">
                  <b className="font-medium">{visible(path)}</b>: {why}
                </p>
                <Text label={`Change to ${path}`}>{diffText(change)}</Text>
                {open?.seen !== undefined && (
                  <div>
                    {button(
                      "Agree to this change",
                      `Agree to this change: ${visible(path)}`,
                      { decide: "agree", path, seen: open.seen },
                      "You agreed to this change.",
                    )}
                  </div>
                )}
              </div>
            ))}
          </Part>
        )}

        {waiting && waiting.left_out.length > 0 && (
          <Part title="Not taken">
            <p className="text-muted-foreground">
              These lie in the agent's copy, which goes away once the work is in the project.
            </p>
            <ul className="grid gap-2">
              {waiting.left_out.map(({ path, why, can_take }) => (
                <li key={path} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 break-all">
                    <b className="font-medium">{visible(path)}</b>: {why}
                  </span>
                  {open && (
                    <span className="flex gap-2">
                      {button(
                        "Leave it out",
                        `Leave it out: ${visible(path)}`,
                        { decide: "left_out", path, take: false },
                        `${visible(path)} stays out.`,
                      )}
                      {can_take &&
                        button(
                          "Take it",
                          `Take it: ${visible(path)}`,
                          { decide: "left_out", path, take: true },
                          `${visible(path)} belongs to the work now.`,
                        )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Part>
        )}

        {waiting && waiting.steers.length > 0 && (
          <p className="rounded-lg bg-status-warn-soft px-3 py-2 break-words text-status-warn">
            This work changes what later agents are told: {waiting.steers.map(visible).join(", ")}.
          </p>
        )}

        {work && !(planning && work.changes.length === 0) && (
          <Part title="Changes">
            {work.changes.length === 0 && <p className="text-muted-foreground">It changed nothing.</p>}
            {work.changes.map((change) => (
              <details key={change.path}>
                <summary className="cursor-pointer break-all">{visible(change.path)}</summary>
                <Text label={`Change to ${change.path}`}>{diffText(change)}</Text>
              </details>
            ))}
          </Part>
        )}

        {open && nothingElse && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {open.changed_nothing ? (
              <>
                <span className="min-w-0 flex-1">The agent says that it is done, though it changed nothing.</span>
                {open.seen !== undefined &&
                  button(
                    "Accept it as done",
                    "Accept it as done",
                    { decide: "accept", seen: open.seen },
                    "The task is done.",
                  )}
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1">Nothing holds this work up.</span>
                {open.seen !== undefined &&
                  button(
                    "Put it into the project",
                    "Put it into the project",
                    { decide: "accept", seen: open.seen },
                    "The work is in the project.",
                  )}
              </>
            )}
          </div>
        )}
        {open && <SendBack off={off} decide={decide} />}
        {writable && state === "rejected" && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="min-w-0 flex-1 text-muted-foreground">
              If a part of this work was already in the project when it was sent back, openform can take it out.
            </span>
            {button(
              "Take out what is left of it",
              "Take out what is left of it",
              { decide: "put_back" },
              "Nothing of this work is left in the project, except what was changed since.",
            )}
          </div>
        )}
        <DialogFooter>
          {reading && work && <span className="mr-auto self-center text-muted-foreground">Looking again…</span>}
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Decide = (decision: WorkDecision, then: string) => Promise<void>;

function Confirm({
  text,
  reviewer,
  off,
  onYes,
}: {
  text: string;
  reviewer: boolean;
  off: boolean;
  onYes: (note: string) => void;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>
        {reviewer ? "No agent reviews yet, so you judge this. What did you see?" : "What did you see?"}
      </Label>
      <div className="flex gap-2">
        <Input id={id} value={note} placeholder="Optional" onChange={(e) => setNote(e.target.value)} />
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          aria-label={`It is met: ${visible(text)}`}
          disabled={off}
          onClick={() => onYes(note.trim())}
        >
          It is met
        </Button>
      </div>
    </div>
  );
}

function Conflict({
  conflict: { id, at, base, project, attempt },
  instance,
  off,
  decide,
}: {
  conflict: MergeConflict;
  instance: (id: string) => string | undefined;
  off: boolean;
  decide: Decide;
}) {
  const field = useId();
  const [own, setOwn] = useState<string>();
  const place = placeText(at, [project, attempt], instance);
  const settle = (answer: Extract<WorkDecision, { decide: "settle" }>["answer"], then: string) =>
    void decide({ decide: "settle", conflict_id: id, answer }, then);
  const button = (words: string, act: () => void) => (
    <Button size="sm" variant="outline" disabled={off} aria-label={`${words}: ${place}`} onClick={act}>
      {words}
    </Button>
  );
  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <p className="font-medium break-words">{place}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {(
          [
            ["In the project now", project],
            ["From the agent", attempt],
          ] as const
        ).map(([name, side]) => (
          <div key={name} className="grid min-w-0 content-start gap-1">
            <p className="text-muted-foreground">{name}</p>
            <Text label={`${name}: ${place}`}>{sideText(side)}</Text>
          </div>
        ))}
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">What both started from</summary>
        <Text label={`What both started from: ${place}`}>{sideText(base)}</Text>
      </details>
      <div className="flex flex-wrap gap-2">
        {button("Keep the project's", () => settle({ take: "project" }, `The project's change stays: ${place}.`))}
        {button("Take the agent's", () => settle({ take: "attempt" }, `The agent's change stays: ${place}.`))}
        {isPin(at, [project, attempt]) &&
          button("Keep both wires", () => settle({ take: "both" }, `Both wires stay: ${place}.`))}
        {at.at === "text" &&
          own === undefined &&
          button("Write it yourself", () => setOwn(project.side === "text" ? project.text : ""))}
      </div>
      {own !== undefined && (
        <div className="grid gap-1">
          <Label htmlFor={field}>What stands there instead</Label>
          <Textarea
            id={field}
            className="font-mono text-xs"
            value={own}
            autoFocus
            onChange={(e) => setOwn(e.target.value)}
          />
          <div>{button("Use this text", () => settle({ take: "text", value: own }, `Your text stays: ${place}.`))}</div>
        </div>
      )}
    </div>
  );
}

function SendBack({ off, decide }: { off: boolean; decide: Decide }) {
  const id = useId();
  const [why, setWhy] = useState("");
  const empty = why.trim() === "";
  const send = (again: boolean, then: string) => void decide({ decide: "send_back", why: why.trim(), again }, then);
  return (
    <Part title="Not right?">
      <Label htmlFor={id}>What is wrong with it</Label>
      <Textarea id={id} value={why} onChange={(e) => setWhy(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={off || empty}
          onClick={() => send(true, "It goes back. The next agent goes on from it and reads your words.")}
        >
          Send it back to be done again
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={off || empty}
          onClick={() => send(false, "It was turned down. The work is kept, and the task has failed.")}
        >
          Turn it down
        </Button>
      </div>
    </Part>
  );
}
