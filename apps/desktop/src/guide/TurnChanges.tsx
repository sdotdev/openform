// Under an answer: what changed in the project while it was given, and one press
// that puts it back.

import { type Batch, type CommandError, isKnown, type ProjectId } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import type { OnBatch } from "../crew";
import { keep, read } from "../own";
import { Problem } from "../Problem";
import type { Session } from "../session";
import { visible } from "../sessions/visible";
import { type TurnChange, turnChange, undoOf } from "./changes";

const keyFor = (project: string, turn: string) => `openform.changes.${project}.${turn}`;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const note = (key: string, change: TurnChange) => {
  keep(key, JSON.stringify(change));
  for (const listener of listeners) listener();
};

/** Notes the project as each turn starts, and what differs when it ends. */
export function useTurnChanges(session: Session, projectId: ProjectId | undefined, onBatch: OnBatch) {
  useEffect(() => {
    if (!projectId) return;
    let gone = false;
    const before = new Map<string, NonNullable<ReturnType<Session["getState"]>["opened"]>>();
    const take = ({ stream, events }: Batch) => {
      if (stream.stream !== "project" || stream.project_id !== projectId) return;
      for (const event of events) {
        if (!isKnown(event) || !event.turn_id) continue;
        const turn = event.turn_id;
        const { opened } = session.getState();
        if (event.kind === "turn.started" && opened) before.set(turn, opened);
        if (event.kind !== "turn.ended") continue;
        const was = before.get(turn);
        if (!was) continue;
        before.delete(turn);
        // Read the folder once more: the last files can have been written just now.
        void session.refresh().then(() => {
          const now = session.getState().opened;
          if (gone || !now || now.project.manifest.id !== projectId) return;
          const change = turnChange(was, now);
          if (change) note(keyFor(projectId, turn), change);
        });
      }
    };
    const deafen = onBatch(take);
    return () => {
      gone = true;
      deafen();
    };
  }, [session, projectId, onBatch]);
}

export function TurnChanges({ turn }: { turn: string }) {
  const { session, opened } = useProject();
  const key = keyFor(opened.project.manifest.id, turn);
  const kept = useSyncExternalStore(listen, () => read(key));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  /** What was changed again since, while openform asks whether to undo all the same. */
  const [since, setSince] = useState<string[]>();
  let change: TurnChange;
  try {
    change = JSON.parse(kept) as TurnChange;
  } catch {
    return null;
  }
  const lines = [
    ...change.added.map((one) => ["Added", one] as const),
    ...change.changed.map((one) => ["Changed", one] as const),
    ...change.removed.map((one) => ["Removed", one] as const),
  ];
  const counts = (["added", "changed", "removed"] as const)
    .filter((kind) => change[kind].length)
    .map((kind) => `${change[kind].length} ${kind}`)
    .join(", ");
  const readOnly = opened.access.mode !== "read_write";
  const undo = async (anyway: boolean) => {
    const now = session.getState().opened;
    if (!now) return;
    const back = undoOf(change, now);
    if (back.since.length && !anyway) return setSince(back.since);
    setSince(undefined);
    setProblem(undefined);
    setBusy(true);
    let refused = await session.write(back.write, back.gone);
    for (const result of back.restore) refused ??= await session.restoreResult(result);
    if (!refused && back.brief !== undefined) {
      session.type(back.brief);
      await session.save();
    }
    setBusy(false);
    if (refused) return setProblem(refused);
    note(key, { ...change, undone: true });
  };
  const cannot = undoOf(change, opened).cannot;
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      <details>
        <summary className="cursor-pointer py-1 text-muted-foreground">
          {change.undone ? "Undone: " : "Changed in your project: "}
          {counts}
        </summary>
        <ul className="mt-1 list-disc pl-5 wrap-anywhere">
          {lines.map(([verb, one]) => (
            <li key={`${verb} ${JSON.stringify(one.target)}`}>
              {verb} {visible(one.name)}
            </li>
          ))}
        </ul>
      </details>
      {!change.undone && !since && (
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          disabled={busy || readOnly}
          onClick={() => void undo(false)}
        >
          Undo these changes
        </Button>
      )}
      {!change.undone && cannot.length > 0 && (
        <p className="text-muted-foreground">Undo cannot bring back: {visible(cannot.join(", "))}.</p>
      )}
      {since && (
        <div role="alert" className="grid gap-2 text-status-warn">
          <p>These were changed again since. Undoing loses that too:</p>
          <ul className="list-disc pl-5 wrap-anywhere">
            {since.map((what) => (
              <li key={what}>{visible(what)}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setSince(undefined)}>
              Keep it
            </Button>
            <Button variant="destructive" onClick={() => void undo(true)}>
              Undo anyway
            </Button>
          </div>
        </div>
      )}
      <Problem error={problem} />
    </div>
  );
}
