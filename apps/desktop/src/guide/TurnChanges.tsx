// Under an answer: what changed in the project while it was given, and one press
// that puts it back.

import { type Batch, type CommandError, isKnown, type ProjectId } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useProject } from "../context";
import type { OnBatch } from "../crew";
import { Problem } from "../Problem";
import type { Session } from "../session";
import { visible } from "../sessions/visible";
import { listedToo, type TurnChange, turnChange, undoOf } from "./changes";
import { changeAt, changeKey, changeText, keepChange, listenChanges } from "./kept-changes";

type Opened = NonNullable<ReturnType<Session["getState"]>["opened"]>;

/** Reads the folder, also when the session is busy just now. */
async function readProject(session: Session) {
  for (let tries = 0; tries < 60 && !(await session.refresh()); tries++) {
    await new Promise((done) => setTimeout(done, 500));
  }
  return session.getState().opened;
}

/**
 * Notes the project as each turn starts, and what differs when it ends. `ended`
 * runs first for a turn that completed, so that what it writes is listed too.
 */
export function useTurnChanges(
  session: Session,
  projectId: ProjectId | undefined,
  onBatch: OnBatch,
  ended?: (turn: string) => Promise<void>,
) {
  const first = useRef(ended);
  first.current = ended;
  useEffect(() => {
    if (!projectId) return;
    let gone = false;
    const running = new Map<string, { was: Opened; together: Set<string>; later: Set<string>; taken?: boolean }>();
    // One answer is taken in at a time.
    let taking = Promise.resolve();
    const take = ({ stream, events }: Batch) => {
      if (stream.stream !== "project" || stream.project_id !== projectId) return;
      for (const event of events) {
        if (!isKnown(event) || !event.turn_id) continue;
        const turn = event.turn_id;
        const { opened } = session.getState();
        if (event.kind === "turn.started" && opened) {
          // One whose answer is in already is only being read back. openform's own check
          // of a design starts right then, and is no answer given at the same time.
          const others = [...running].filter(([, other]) => !other.taken);
          const together = new Set(others.map(([id]) => id));
          for (const [, other] of others) other.together.add(turn);
          for (const other of running.values()) if (other.taken) other.later.add(turn);
          running.set(turn, { was: opened, together, later: new Set() });
        }
        // One that started during that reading and then uses a tool may be in what is read.
        if (event.kind === "tool.started")
          for (const other of running.values()) if (other.later.has(turn)) other.together.add(turn);
        if (event.kind !== "turn.ended") continue;
        const at = running.get(turn);
        if (!at) continue;
        if (event.payload.outcome === "completed" && !event.payload.interrupted) {
          taking = taking.then(() => first.current?.(turn)).catch(() => {});
        }
        // What openform itself asks next is sent at the very end of that.
        void taking.then(() => {
          at.taken = true;
        });
        // Read the folder once more: the last files can have been written just now.
        // The turn counts as at work until then, as what starts meanwhile can be in what is read.
        void taking
          .then(() => readProject(session))
          .then((now) => {
            running.delete(turn);
            if (gone || !now || now.project.manifest.id !== projectId) return;
            const change = turnChange(at.was, now);
            if (!change) return;
            if (at.together.size) change.together = [...at.together];
            keepChange(changeKey(projectId, turn), change);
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
  const project = opened.project.manifest.id;
  const key = changeKey(project, turn);
  useSyncExternalStore(listenChanges, () => changeText(key));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  /** What an undo would take along, while openform asks whether to do it all the same. */
  const [asked, setAsked] = useState<{ since: string[]; shared: string[] }>();
  const change = changeAt(key);
  if (!change) return null;
  const lines = [
    ...change.added.map((one) => ["Added", one] as const),
    ...change.changed.map((one) => ["Changed", one] as const),
    ...change.removed.map((one) => ["Removed", one] as const),
  ];
  // By name, as a count such as "79 added" says nothing.
  const names = lines.map(([, one]) => visible(one.name));
  const told = `${names.slice(0, 2).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`;
  const readOnly = opened.access.mode !== "read_write";
  const undo = async (anyway: boolean) => {
    const now = session.getState().opened;
    if (!now) return;
    const back = undoOf(change, now);
    if ((back.since.length || change.together) && !anyway) {
      const others = (change.together ?? []).flatMap((other) => changeAt(changeKey(project, other)) ?? []);
      return setAsked({ since: back.since, shared: listedToo(change, others) });
    }
    setAsked(undefined);
    setProblem(undefined);
    setBusy(true);
    let refused = await session.write(back.write, back.gone);
    for (const result of back.restore) refused ??= await session.restoreResult(result);
    if (!refused && back.brief !== undefined) {
      session.type(back.brief);
      await session.save();
      const { brief } = session.getState();
      if (brief.problem || brief.theirs || brief.text !== brief.saved) {
        refused = brief.problem ?? {
          code: "conflict",
          message: "openform could not save the Brief as it was.",
          next_step: "Look in the Brief tab, then press Undo again.",
        };
      }
    }
    setBusy(false);
    if (refused) return setProblem(refused);
    keepChange(key, { ...(change as TurnChange), undone: true });
  };
  const cannot = change.unkept ? [] : undoOf(change, opened).cannot;
  const named = (names: string[]) => (
    <ul className="list-disc pl-5 wrap-anywhere">
      {names.map((what) => (
        <li key={what}>{visible(what)}</li>
      ))}
    </ul>
  );
  return (
    // The one result of a turn.
    <div className="flex min-w-0 flex-wrap items-center rounded-xl bg-card px-3 py-1 gap-x-3 gap-y-1 text-sm *:basis-full">
      <details className="min-w-0 basis-auto! open:basis-full!">
        <summary className="cursor-pointer py-1 text-muted-foreground">
          {change.undone ? "Undone: " : "Changed in your project: "}
          {told}
        </summary>
        <ul className="mt-1 list-disc pl-5 wrap-anywhere">
          {lines.map(([verb, one]) => (
            <li key={`${verb} ${JSON.stringify(one.target)}`}>
              {verb} {visible(one.name)}
              {"fields" in one && !!(one.fields as string[] | undefined)?.length && (
                <span className="text-muted-foreground"> ({visible((one.fields as string[]).join(", "))})</span>
              )}
            </li>
          ))}
        </ul>
      </details>
      {change.together && !change.undone && (
        <p className="text-muted-foreground">
          Another answer was being given at the same time, so this lists its changes too.
        </p>
      )}
      {change.unkept && (
        <p className="text-muted-foreground">openform had no room to keep how it was, so this cannot be undone here.</p>
      )}
      {!change.undone && !change.unkept && !asked && (
        <Button
          variant="ghost"
          size="sm"
          className="basis-auto!"
          disabled={busy || readOnly}
          onClick={() => void undo(false)}
        >
          Undo these changes
        </Button>
      )}
      {!change.undone && cannot.length > 0 && (
        <p className="text-muted-foreground">Undo cannot bring back: {visible(cannot.join(", "))}.</p>
      )}
      {asked && (
        <div role="alert" className="grid gap-2 text-status-warn">
          {change.together && (
            <>
              <p>Undo can take out work of the other answer too.</p>
              {asked.shared.length > 0 && (
                <>
                  <p>Both list:</p>
                  {named(asked.shared)}
                </>
              )}
            </>
          )}
          {asked.since.length > 0 && (
            <>
              <p>These were changed or removed since. Undoing loses that:</p>
              {named(asked.since)}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setAsked(undefined)}>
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
