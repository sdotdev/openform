// The crew's lead in the chat: it asks the questions one at a time, shows a first
// design, adds it when the user says so, and names the one next step.

import "@openform/crew/tokens.css";
import "@openform/crew/crew.css";
import type { CommandError, ProjectRecord, RecordRef } from "@openform/contracts";
import { AgentCharacter } from "@openform/crew";
import { known } from "@openform/library";
import { Button, Input, Label } from "@openform/ui";
import { type ReactNode, useContext, useId, useState } from "react";
import { useCad, useCadState } from "../cad/context";
import type { Cad } from "../cad/store";
import { useProject } from "../context";
import { keep, read } from "../own";
import { Problem } from "../Problem";
import { visible } from "../sessions/visible";
import {
  changedSince,
  hasShape,
  jointWords,
  partsThere,
  planned,
  revisionsOf,
  takingBack,
  wireWords,
  without,
} from "./apply";
import type { Design, Questions } from "./blocks";
import { ShowTab } from "./context";

export function Speaker({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0">
        <AgentCharacter discipline="lead" tier="lead" size={44} />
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
    setAt(at + 1);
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
              aria-pressed={given[question.id] === option}
              onClick={() => answer(option)}
            >
              {option}
              {question.suggest === n && <span className="ml-1 text-muted-foreground">(suggested)</span>}
            </Button>
          ))}
          <Button variant="ghost" className={choice} onClick={() => answer(CHOOSE)}>
            {CHOOSE}
          </Button>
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
          <Button onClick={() => onSend(`My answers:\n${all.map((q) => `- ${q.ask} ${given[q.id]}`).join("\n")}`)}>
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

interface Added {
  records: RecordRef[];
  /** Records that were there already and were written again, as they were. */
  before?: ProjectRecord[];
  /** Parts that were there already and got their shape now. */
  shaped?: string[];
  /** The brief as it was, and as openform left it. */
  brief: [string, string];
  /** The revision of each record as openform left it. */
  was: Record<string, string>;
  /** Shapes that could not be made, each with why. */
  failed?: string[];
}

const refsOf = (records: ProjectRecord[]) =>
  records.flatMap((r): RecordRef[] =>
    typeof r.value === "object" && "id" in r.value ? [{ record: r.record, id: r.value.id } as RecordRef] : [],
  );

const readAdded = (key: string): Added | undefined => {
  try {
    return JSON.parse(read(key)) as Added;
  } catch {
    return undefined;
  }
};

export function Broken({
  why,
  source,
  onSend,
}: {
  why: string;
  source: string;
  onSend: ((words: string) => void) | undefined;
}) {
  return (
    <div className={card}>
      <p className="font-medium">openform could not read this proposal.</p>
      <details>
        <summary className="cursor-pointer text-muted-foreground">What it said</summary>
        <p className="mt-1 wrap-anywhere">{why}</p>
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="mt-1 max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
        >
          {source}
        </pre>
      </details>
      {onSend && (
        <Button
          className="justify-self-start"
          onClick={() => onSend(`openform could not read your block. ${why}\nPlease write the whole block again.`)}
        >
          Ask it to write it again
        </Button>
      )}
    </div>
  );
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
  const { session, state, opened } = useProject();
  const cad = useCad();
  const working = useCadState(cad)?.work !== undefined;
  const show = useContext(ShowTab);
  const key = `openform.guide.${opened.project.manifest.id}.${turn}`;
  const [added, setAdded] = useState(() => readAdded(key));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  /** Parts that the user does not want. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  /** What was changed since it was added, while openform asks whether to take it out all the same. */
  const [changed, setChanged] = useState<string[]>();
  /** Parts that are there already, of which the user wants a second one all the same. */
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());
  const there = partsThere(block, opened.project);
  const wanted = without(block, left);
  // What a press would do now, to say so when it would do nothing.
  const nothing = () => {
    try {
      const plan = planned(wanted, by, opened.project, () => crypto.randomUUID(), again);
      return !plan.records.length && !plan.shapes.length;
    } catch {
      // The press says what is wrong.
      return false;
    }
  };
  const allThere = !added && there.size > 0 && wanted.parts.length > 0 && nothing();
  const readOnly = opened.access.mode !== "read_write";
  const saveBrief = async (words: string) => {
    session.type(words);
    await session.save();
  };
  const add = async () => {
    if (!cad) return;
    // It can have been added by a card that is gone, such as when another session was looked at meanwhile.
    const already = readAdded(key);
    if (already) return setAdded(already);
    setBusy(true);
    setProblem(undefined);
    let wrote = false;
    try {
      await addWith(cad, () => {
        wrote = true;
      });
    } catch (error) {
      setProblem({
        code: "internal",
        message: `openform could not add this plan${wrote ? " completely" : ""}: ${error instanceof Error ? error.message : error}`,
        next_step: wrote
          ? "Look in the Model tab at what is there already before you add it again."
          : "Nothing was added. Try again, or ask the agent to repair its plan and tell it these words.",
      });
      setBusy(false);
    }
  };
  const addWith = async (cad: Cad, wrote: () => void) => {
    const plan = planned(wanted, by, opened.project, () => crypto.randomUUID(), again);
    const refused = await session.write(plan.records);
    if (refused) {
      setProblem(refused);
      return setBusy(false);
    }
    wrote();
    const before = session.getState().brief.text;
    const after = before.includes(plan.note)
      ? before
      : before.trim()
        ? `${before.trimEnd()}\n\n${plan.note}`
        : plan.note;
    await saveBrief(after);
    const rewritten = new Set(refsOf(plan.before).map((r) => JSON.stringify(r)));
    const records = refsOf(plan.records).filter((r) => !rewritten.has(JSON.stringify(r)));
    const made = new Set(refsOf(plan.records).flatMap((r) => (r.record === "part" ? [r.id] : [])));
    const shapedOld = plan.shapes
      .map((shape) => shape.partId)
      .filter((id) => !made.has(id) || rewritten.has(JSON.stringify({ record: "part", id })));
    const snapshot = () => {
      const now = session.getState().opened;
      if (!now) return {};
      return revisionsOf(
        [...takingBack(records, now.project, shapedOld, plan.before), ...refsOf(plan.before)],
        now.revisions,
      );
    };
    const done: Added = { records, before: plan.before, shaped: shapedOld, brief: [before, after], was: snapshot() };
    keep(key, JSON.stringify(done));
    setAdded(done);
    const making = plan.shapes.map(async ({ partId, name, code }) => {
      const why = await cad.shape(partId, code);
      return why && `${name}: ${why}`;
    });
    setBusy(false);
    const failed = (await Promise.all(making)).filter((why) => why !== undefined);
    // Not when everything was taken out meanwhile.
    if (!plan.shapes.length || !read(key)) return;
    // Making a shape writes to its part, so that is noted again. The rest stays as it was noted.
    const shapedParts = new Set(plan.shapes.map((shape) => `part/${shape.partId}`));
    const now = Object.entries(snapshot()).filter(([k]) => k.startsWith("artifact/") || shapedParts.has(k));
    const next: Added = {
      ...done,
      was: { ...done.was, ...Object.fromEntries(now) },
      ...(failed.length > 0 && { failed }),
    };
    keep(key, JSON.stringify(next));
    setAdded(next);
  };
  const undo = async (anyway: boolean) => {
    if (!added) return;
    setProblem(undefined);
    const now = session.getState().opened;
    if (!now) return;
    const back = added.before ?? [];
    const targets = takingBack(added.records, now.project, added.shaped, back);
    const differ = changedSince(
      added.was ?? {},
      revisionsOf([...targets, ...refsOf(back)], now.revisions),
      now.project,
    );
    if (differ.length && !anyway) return setChanged(differ);
    setChanged(undefined);
    setBusy(true);
    const refused = await session.write(back, targets);
    if (refused) setProblem(refused);
    else {
      // Words that were changed since are the user's, and stay.
      if (session.getState().brief.text === added.brief[1]) await saveBrief(added.brief[0]);
      keep(key, "");
      setAdded(undefined);
    }
    setBusy(false);
  };
  const shaped = wanted.parts.filter((p) => p.shape || p.known).length;
  return (
    <div className={card}>
      <Speaker>{added ? "Added to your project." : "Here is a first plan. Nothing is added yet."}</Speaker>
      <p className="wrap-anywhere">{block.summary}</p>
      <details open={!added}>
        <summary className="cursor-pointer font-medium">
          {count(wanted.requirements.length, "requirement")}, {count(wanted.parts.length, "part")},{" "}
          {count(shaped, "shape")}, {count(wanted.wires.length, "wire")}
        </summary>
        <p className="mt-2 text-muted-foreground">What it must do</p>
        <ul className="list-disc pl-5">
          {block.requirements.map((r) => (
            <li key={r.text}>{r.text}</li>
          ))}
        </ul>
        <p className="mt-2 text-muted-foreground">Parts</p>
        <ul className="grid gap-1">
          {block.parts.map((p) => (
            <li key={p.id}>
              <div className="flex items-start gap-2">
                {!added && (
                  <input
                    type="checkbox"
                    id={`${turn}-${p.id}`}
                    className="mt-1"
                    // One that is there already is off until a second one is asked for.
                    checked={there.has(p.id) ? again.has(p.id) : !left.has(p.id)}
                    onChange={(e) => {
                      const [set, keep] = there.has(p.id) ? [again, setAgain] : [left, setLeft];
                      const next = new Set(set);
                      if (e.target.checked === there.has(p.id)) next.add(p.id);
                      else next.delete(p.id);
                      keep(next);
                    }}
                  />
                )}
                <label className="min-w-0 wrap-anywhere" htmlFor={added ? undefined : `${turn}-${p.id}`}>
                  {p.count > 1 ? `${p.count} × ` : ""}
                  {p.name}
                  {p.shape ? " (with a shape, made from code)" : ""}
                  {!added && there.has(p.id) && (
                    <span className="block text-muted-foreground">
                      Already in your project, so it is not added again. Tick to add a second one.
                      {hasShape(opened.project, there.get(p.id)?.id ?? "") && " Its shape stays as it is."}
                    </span>
                  )}
                  {p.known && (
                    <span className="block text-muted-foreground">
                      openform knows it, with its pins, figures and shape: {known(p.known)?.product}
                    </span>
                  )}
                </label>
              </div>
              {p.shape && (
                <details className="pl-6">
                  <summary className="cursor-pointer text-muted-foreground">Code of its shape</summary>
                  <pre
                    // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
                    tabIndex={0}
                    className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
                  >
                    {visible(p.shape.replaceAll("\r", ""))}
                  </pre>
                </details>
              )}
            </li>
          ))}
        </ul>
        {wanted.joints.length > 0 && (
          <>
            <p className="mt-2 text-muted-foreground">What holds what</p>
            <ul className="list-disc pl-5">
              {wanted.joints.map((j) => {
                const words = jointWords(wanted, j);
                return <li key={words}>{words}</li>;
              })}
            </ul>
          </>
        )}
        {wanted.wires.length > 0 && (
          <>
            <p className="mt-2 text-muted-foreground">Wires</p>
            <ul className="list-disc pl-5">
              {wanted.wires.map((w) => {
                const words = wireWords(wanted, w);
                return <li key={words}>{words}</li>;
              })}
            </ul>
          </>
        )}
      </details>
      <p className="text-xs text-muted-foreground">
        A first sketch by {by}. Sizes, parts and wiring are its proposal, and nobody has checked them.
        {wanted.parts.some((p) => p.known) &&
          " The figures of the parts that openform knows are from their makers' documents."}
      </p>
      <Problem error={problem} />
      {added ? (
        <>
          {block.next && <p className="font-medium">Next: {block.next}</p>}
          <div className="flex flex-wrap gap-2">
            {show && shaped > 0 && <Button onClick={() => show("view3d")}>Look at the shape</Button>}
            {show && (
              <Button variant={shaped ? "outline" : "default"} onClick={() => show("parts")}>
                See the parts
              </Button>
            )}
            <Button variant="ghost" disabled={busy || working || readOnly} onClick={() => void undo(false)}>
              Take it all out again
            </Button>
          </div>
          {changed && (
            <div role="alert" className="grid gap-2 text-status-warn">
              <p>You changed some of this since it was added. Taking it out deletes those changes:</p>
              <ul className="list-disc pl-5 wrap-anywhere">
                {changed.map((what) => (
                  <li key={what}>{what}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setChanged(undefined)}>
                  Keep it
                </Button>
                <Button variant="destructive" onClick={() => void undo(true)}>
                  Take it out anyway
                </Button>
              </div>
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
          {working && (
            <p role="status" className="text-muted-foreground">
              Making the shapes…
            </p>
          )}
        </>
      ) : (
        <>
          {allThere && (
            <p className="text-muted-foreground" role="status">
              All of this is in your project already. This plan only adds: to change or remove something, say so in the
              chat.
            </p>
          )}
          <Button
            disabled={busy || readOnly || !cad || state.brief.theirs !== undefined || !wanted.parts.length || allThere}
            onClick={() => void add()}
          >
            Add to my project
          </Button>
        </>
      )}
    </div>
  );
}
