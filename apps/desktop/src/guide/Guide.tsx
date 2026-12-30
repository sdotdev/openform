// The crew's lead in the chat: it asks the questions one at a time, shows a first
// design, adds it when the user says so, and names the one next step.

import { anyGap, designRequest, stillMissing } from "./gaps";
import "@openform/crew/tokens.css";
import "@openform/crew/crew.css";
import { AgentCharacter } from "@openform/crew";
import { Button, Input, Label } from "@openform/ui";
import { type ReactNode, useContext, useId, useState, useSyncExternalStore } from "react";
import { CadContext } from "../cad/context";
import { useProject } from "../context";
import { keep } from "../own";
import { Problem } from "../Problem";
import { SessionsContext } from "../sessions/context";
import { writtenAnswers } from "./answers";
import type { Design, Questions } from "./blocks";
import { ShowTab } from "./context";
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
const choice = "h-auto justify-start py-2 text-left whitespace-normal";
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
  const [at, setAt] = useState(0);
  const [given, setGiven] = useState<Record<string, string>>({});
  const [own, setOwn] = useState("");
  /** What is ticked in a question that takes several. Untouched, it is what is recommended. */
  const [ticked, setTicked] = useState<number[]>();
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
  const question = all[at];
  const answer = (words: string) => {
    if (!question) return;
    setGiven({ ...given, [question.id]: words });
    setOwn("");
    setTicked(undefined);
    setAt(at + 1);
  };
  const picks = ticked ?? question?.suggest ?? [];
  const recommended = (q: Questions["questions"][number]) => q.suggest?.map((n) => q.options[n]).join(", ");
  const takeRecommended = () => {
    const rest = all.slice(at).map((q) => [q.id, recommended(q) ?? CHOOSE]);
    setGiven({ ...given, ...Object.fromEntries(rest) });
    setTicked(undefined);
    setAt(all.length);
  };
  return (
    <div className={card}>
      <Speaker>{block.intro ?? "A few questions first."}</Speaker>
      {question ? (
        <fieldset key={question.id} className="grid gap-2" aria-labelledby={`${id}-ask`}>
          <p className="text-muted-foreground" role="status">
            Question {at + 1} of {all.length}
          </p>
          <p id={`${id}-ask`} className="font-medium">
            {question.ask}
          </p>
          {question.why && <p className="text-muted-foreground">{question.why}</p>}
          {question.options.map((option, n) => (
            <Button
              key={option}
              variant="outline"
              className={choice}
              aria-pressed={question.multi ? picks.includes(n) : given[question.id] === option}
              onClick={() =>
                question.multi
                  ? setTicked(picks.includes(n) ? picks.filter((p) => p !== n) : [...picks, n])
                  : answer(option)
              }
            >
              {question.multi && <span aria-hidden="true">{picks.includes(n) ? "☑" : "☐"}</span>}
              {option}
              {question.suggest?.includes(n) && <span className="ml-1 text-muted-foreground">(recommended)</span>}
            </Button>
          ))}
          {question.multi && (
            <Button disabled={!picks.length} onClick={() => answer(picks.map((n) => question.options[n]).join(", "))}>
              Use these
            </Button>
          )}
          <Button variant="ghost" className={choice} onClick={() => answer(CHOOSE)}>
            {CHOOSE}
          </Button>
          {all.slice(at).some((q) => q.suggest) && (
            <Button variant="ghost" className={choice} onClick={takeRecommended}>
              Use the recommended answers
            </Button>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (own.trim()) answer(own.trim());
            }}
          >
            <Label htmlFor={`${id}-own`} className="sr-only">
              Your own answer
            </Label>
            <Input
              id={`${id}-own`}
              value={own}
              placeholder="Or type your own"
              onChange={(e) => setOwn(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!own.trim()}>
              Use
            </Button>
          </form>
        </fieldset>
      ) : (
        <div className="grid gap-2">
          <dl className="grid gap-1">
            {all.map((q) => (
              <div key={q.id}>
                <dt className="text-muted-foreground">{q.ask}</dt>
                <dd>{given[q.id]}</dd>
              </div>
            ))}
          </dl>
          <Button onClick={() => onSend(writtenAnswers(all.map((q) => ({ ask: q.ask, said: given[q.id] ?? "" }))))}>
            Send my answers
          </Button>
        </div>
      )}
      {at > 0 && (
        <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setAt(at - 1)}>
          Back
        </Button>
      )}
    </div>
  );
}

/** How the request to write a proposal again begins. The chat shows it in plain words. */
export const UNREAD = "openform could not read your block.";

export function Broken({ why, onSend }: { why: string; onSend: ((words: string) => void) | undefined }) {
  return (
    <div className={card}>
      <p className="font-medium">openform could not read this proposal.</p>
      <details>
        <summary className="cursor-pointer text-muted-foreground">Details</summary>
        <p className="mt-1 wrap-anywhere">{why}</p>
      </details>
      {onSend && (
        <Button
          className="justify-self-start"
          onClick={() => onSend(`${UNREAD} ${why}\nPlease write the whole block again.`)}
        >
          Ask it to write it again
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
    <div className={card}>
      <Speaker>{said}</Speaker>
      <p className="text-muted-foreground">
        {moves ? count(block.parts.length, "part") : holds}. Nobody has checked{" "}
        {block.parts.length === 1 && moves ? "it" : "them"}.
      </p>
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
                  Have the modelling agent add them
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
                  Ask it to write it again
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
