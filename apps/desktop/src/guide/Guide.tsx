// The crew's lead in the chat: it asks the questions one at a time, shows a first
// design, adds it when the user says so, and names the one next step.

import { anyGap, designRequest, stillMissing } from "./gaps";
import "@openform/crew/tokens.css";
import "@openform/crew/crew.css";
import { AgentCharacter } from "@openform/crew";
import { Button, Input, Label } from "@openform/ui";
import { type ReactNode, useCallback, useContext, useId, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CadContext } from "../cad/context";
import { useProject } from "../context";
import { keep } from "../own";
import { Problem } from "../Problem";
import { SessionsContext } from "../sessions/context";
import { writtenAnswers } from "./answers";
import type { Design, Questions } from "./blocks";
import { Dock, ShowTab } from "./context";
import {
  byHand,
  isTaking,
  listenTaking,
  readAdded,
  stillThere,
  takeDesign,
  takenKey,
  takingProblem,
  takingVersion,
} from "./take";

const never = () => () => {};

export function Speaker({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0">
        <AgentCharacter discipline="lead" tier="lead" size={28} />
      </span>
      <p className="min-w-0 font-medium wrap-anywhere">{children}</p>
    </div>
  );
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const card = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl border border-border bg-card p-3";
const choice = "h-auto justify-start py-1 text-left whitespace-normal";
const CHOOSE = "I don't know, choose for me";

export function Asking({
  block,
  onSend,
}: {
  block: Questions;
  /** Missing when these have been answered, or cannot be now. */
  onSend: ((answers: string) => void) | undefined;
}) {
  const id = useId();
  /** What the user ticked. An untouched question stands at what is recommended. */
  const [picked, setPicked] = useState<Record<string, number[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});
  /** One question is shown at a time, so the card stays short enough to see whole. */
  const [page, setPage] = useState(0);
  const dock = useContext(Dock);
  /** The floating card's height, held open in the chat so that the last words can be read above it. */
  const [tall, setTall] = useState(0);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const watch = new ResizeObserver(() => setTall(node.offsetHeight));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const all = block.questions;
  if (!onSend) {
    return (
      <div className={card}>
        <p className="font-medium">Questions</p>
        <ul className="list-disc pl-5">
          {all.map((q) => (
            <li key={q.id}>{q.ask}</li>
          ))}
        </ul>
      </div>
    );
  }
  const picks = (q: Questions["questions"][number]) => picked[q.id] ?? q.suggest ?? [];
  const said = (q: Questions["questions"][number]) =>
    own[q.id]?.trim() ||
    picks(q)
      .map((n) => q.options[n])
      .join(", ") ||
    CHOOSE;
  const untouched = !Object.keys(picked).length && !Object.values(own).some((words) => words.trim());
  const last = page >= all.length - 1;
  const recommended = untouched && all.every((q) => q.suggest);
  const asking = (
    <div
      ref={measure}
      className={
        dock
          ? "absolute inset-x-0 bottom-1 mx-auto grid max-h-[60vh] w-[min(22rem,100%-1.5rem)] grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto rounded-2xl border-2 border-primary bg-popover p-2.5 text-sm shadow-2xl shadow-black/60"
          : card
      }
    >
      <p className="text-muted-foreground wrap-anywhere">{block.intro ?? "A few questions first."}</p>
      {all.slice(page, page + 1).map((q) => (
        <fieldset key={q.id} className="grid gap-1" aria-labelledby={`${id}-${q.id}`}>
          <p id={`${id}-${q.id}`} className="font-medium">
            {q.ask}
          </p>
          {(q.why || q.multi) && (
            <p className="text-muted-foreground">
              {[q.why, q.multi && "Pick all that apply."].filter(Boolean).join(" ")}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {q.options.map((option, n) => {
              const on = !own[q.id]?.trim() && picks(q).includes(n);
              return (
                <Button
                  key={option}
                  variant={on ? "secondary" : "outline"}
                  size="sm"
                  className={choice}
                  aria-pressed={on}
                  onClick={() => {
                    setOwn({ ...own, [q.id]: "" });
                    const rest = picks(q).filter((p) => p !== n);
                    setPicked({ ...picked, [q.id]: q.multi ? (on ? rest : [...rest, n]) : [n] });
                  }}
                >
                  {on && <span aria-hidden="true">✓ </span>}
                  {option}
                  {q.suggest?.includes(n) && <span className="ml-1 text-muted-foreground">(recommended)</span>}
                </Button>
              );
            })}
          </div>
          <Label htmlFor={`${id}-${q.id}-own`} className="sr-only">
            Your own answer to: {q.ask}
          </Label>
          <Input
            id={`${id}-${q.id}-own`}
            value={own[q.id] ?? ""}
            placeholder="Or type your own"
            onChange={(e) => setOwn({ ...own, [q.id]: e.target.value })}
          />
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {all.length > 1 && (
          <>
            <Button key="back" variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Back
            </Button>
            <p className="text-muted-foreground" aria-live="polite">
              {page + 1} of {all.length}
            </p>
          </>
        )}
        {(last || recommended) && (
          // Keyed apart from Next, so a second click on Next cannot land on Send.
          <Button
            key="send"
            className="ml-auto"
            size="sm"
            variant={last ? "default" : "ghost"}
            onClick={() => onSend(writtenAnswers(all.map((q) => ({ ask: q.ask, said: said(q) }))))}
          >
            {recommended ? "Use recommended" : "Send my answers"}
          </Button>
        )}
        {!last && (
          <Button key="next" className={recommended ? "" : "ml-auto"} size="sm" onClick={() => setPage(page + 1)}>
            Next
          </Button>
        )}
      </div>
    </div>
  );
  if (!dock) return asking;
  return (
    <>
      <div aria-hidden="true" style={{ height: tall }} />
      {createPortal(asking, dock)}
    </>
  );
}

/** How the request to write a proposal again begins. The chat shows it in plain words. */
export const UNREAD = "openform could not read your block.";

export function Broken({ why, onSend }: { why: string; onSend: ((words: string) => void) | undefined }) {
  return (
    <div className={card}>
      <p className="font-medium">openform could not read this proposal.</p>
      <p className="text-muted-foreground wrap-anywhere">{why}</p>
      {onSend && (
        <Button
          className="justify-self-start"
          onClick={() => onSend(`${UNREAD} ${why}\nPlease write the whole block again.`)}
        >
          Fix it
        </Button>
      )}
    </div>
  );
}

/** Whether this answer is still being given or taken in, so that there is nothing to press yet. */
export function useTaking(key: string, turn: string) {
  const store = useContext(SessionsContext);
  useSyncExternalStore(listenTaking, takingVersion);
  useSyncExternalStore(store?.subscribe ?? never, () => store?.getState());
  const id = turn.split(".")[0];
  const from = store?.getState().sessions.find((s) => s.turns.some((t) => t.id === id));
  const found = from?.turns.find((t) => t.id === id);
  return {
    coming: isTaking(key) || (found !== undefined && !found.ended),
    problem: takingProblem(key),
    /** Something was asked since. */
    old: found !== undefined && from?.turns.at(-1) !== found,
  };
}

export function Plan({
  block,
  by,
  turn,
  onSend,
}: {
  block: Design;
  by: string;
  turn: string;
  onSend: ((words: string) => void) | undefined;
}) {
  const { session, opened } = useProject();
  const holder = useContext(CadContext);
  const show = useContext(ShowTab);
  const key = takenKey(opened.project.manifest.id, turn);
  const { coming, problem } = useTaking(key, turn);
  const added = readAdded(key);
  const there = added !== undefined && stillThere(added, opened.revisions);
  const shaped = block.parts.filter((p) => p.shape || p.known).length;
  const gaps = stillMissing(block, opened.project);
  const holds = [
    block.requirements.length > 0 && count(block.requirements.length, "requirement"),
    count(block.parts.length, "part"),
    count(block.wires.length, "wire"),
  ]
    .filter(Boolean)
    .join(", ");
  // A design that only puts pieces elsewhere adds nothing, so it does not say that it did.
  const moves = block.parts.every((p) => p.move) && !block.wires.length && !block.requirements.length;
  const said = moves
    ? there
      ? "Moved in your model."
      : coming
        ? "Moving the pieces…"
        : "A move."
    : there
      ? "Added to your Brief."
      : coming
        ? "Adding the plan…"
        : "A first plan.";
  return (
    // Once it is in the project it is a note and not a card, so that a turn does not stack them.
    <div className={there ? "grid min-w-0 gap-2 text-sm" : card}>
      {there ? <p className="font-medium">✓ {said}</p> : <Speaker>{said}</Speaker>}
      <p className="text-muted-foreground">{moves ? count(block.parts.length, "part") : holds}. Not checked yet.</p>
      <Problem error={problem} />
      {there ? (
        <>
          {block.next && <p className="wrap-anywhere">{block.next}</p>}
          {!coming && anyGap(gaps) && (
            <div className="grid justify-items-start gap-1">
              <p className="text-status-warn wrap-anywhere">
                Not drawn: {[...gaps.noShape, ...gaps.noPlace].join(", ")}.
              </p>
              {onSend && (
                <Button variant="outline" onClick={() => onSend(designRequest(gaps))}>
                  Fix it
                </Button>
              )}
            </div>
          )}
          {show && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => show("brief")}>
                Open the Brief
              </Button>
              {shaped > 0 && (
                <Button variant="ghost" onClick={() => show("view3d")}>
                  Look at the shape
                </Button>
              )}
            </div>
          )}
          {added.failed && (
            <div role="alert" className="text-status-warn">
              <p>Not every shape could be made.</p>
              <ul className="list-disc pl-5 wrap-anywhere">
                {added.failed.map((why) => (
                  <li key={why}>{why}</li>
                ))}
              </ul>
              {onSend && (
                <Button
                  variant="outline"
                  onClick={() =>
                    onSend(
                      `openform could not make these shapes.\n${added.failed?.join("\n")}\nPlease write the whole design again with that code repaired.`,
                    )
                  }
                >
                  Fix it
                </Button>
              )}
            </div>
          )}
        </>
      ) : (
        !coming && (
          <Button
            variant="secondary"
            className="justify-self-start"
            disabled={opened.access.mode !== "read_write" || !holder}
            onClick={() => {
              keep(key, "");
              void byHand(session, turn, () =>
                takeDesign(session, () => holder?.get() ?? Promise.resolve(undefined), block, by, key),
              );
            }}
          >
            Add to my project
          </Button>
        )
      )}
    </div>
  );
}
