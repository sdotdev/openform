// The crew's lead in the chat: it asks the questions one at a time, shows a first
// design, adds it when the user says so, and names the one next step.

import "@openform/crew/tokens.css";
import "@openform/crew/crew.css";
import type { CommandError, RecordRef } from "@openform/contracts";
import { AgentCharacter } from "@openform/crew";
import { Button, Input, Label } from "@openform/ui";
import { type ReactNode, useContext, useId, useState } from "react";
import { useCad, useCadState } from "../cad/context";
import { useProject } from "../context";
import { keep, read } from "../own";
import { Problem } from "../Problem";
import { planned, takingBack } from "./apply";
import type { Design, Questions } from "./blocks";
import { ShowTab } from "./context";

export function Speaker({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0">
        <AgentCharacter discipline="lead" tier="lead" size={44} />
      </span>
      <p className="min-w-0 font-medium break-words">{children}</p>
    </div>
  );
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const card = "grid gap-3 rounded-2xl border border-border bg-card p-3";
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
  /** The brief as it was, and as openform left it. */
  brief: [string, string];
  /** Shapes that could not be made, each with why. */
  failed?: string[];
}

const readAdded = (key: string): Added | undefined => {
  try {
    return JSON.parse(read(key)) as Added;
  } catch {
    return undefined;
  }
};

export function Plan({ block, by, turn }: { block: Design; by: string; turn: string }) {
  const { session, state, opened } = useProject();
  const cad = useCad();
  const working = useCadState(cad)?.work !== undefined;
  const show = useContext(ShowTab);
  const key = `openform.guide.${opened.project.manifest.id}.${turn}`;
  const [added, setAdded] = useState(() => readAdded(key));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const readOnly = opened.access.mode !== "read_write";
  const saveBrief = async (words: string) => {
    session.type(words);
    await session.save();
  };
  const add = async () => {
    if (!cad) return;
    setBusy(true);
    setProblem(undefined);
    const plan = planned(block, by, opened.project, () => crypto.randomUUID());
    const refused = await session.write(plan.records);
    if (refused) {
      setProblem(refused);
      return setBusy(false);
    }
    const before = session.getState().brief.text;
    const after = before.trim() ? `${before.trimEnd()}\n\n${plan.note}` : plan.note;
    await saveBrief(after);
    const records = plan.records.flatMap((r): RecordRef[] =>
      typeof r.value === "object" && "id" in r.value ? [{ record: r.record, id: r.value.id } as RecordRef] : [],
    );
    const done: Added = { records, brief: [before, after] };
    keep(key, JSON.stringify(done));
    setAdded(done);
    const made = plan.shapes.map(async ({ partId, name, code }) => {
      const why = await cad.shape(partId, code);
      return why && `${name}: ${why}`;
    });
    setBusy(false);
    const failed = (await Promise.all(made)).filter((why) => why !== undefined);
    // Not when everything was taken out meanwhile.
    if (failed.length && read(key)) {
      keep(key, JSON.stringify({ ...done, failed }));
      setAdded({ ...done, failed });
    }
  };
  const undo = async () => {
    if (!added) return;
    setBusy(true);
    setProblem(undefined);
    const project = session.getState().opened?.project;
    const refused = project && (await session.remove(takingBack(added.records, project)));
    if (refused) setProblem(refused);
    else {
      // Words that were changed since are the user's, and stay.
      if (session.getState().brief.text === added.brief[1]) await saveBrief(added.brief[0]);
      keep(key, "");
      setAdded(undefined);
    }
    setBusy(false);
  };
  const shaped = block.parts.filter((p) => p.shape).length;
  return (
    <div className={card}>
      <Speaker>{added ? "Added to your project." : "Here is a first plan. Nothing is added yet."}</Speaker>
      <p className="break-words">{block.summary}</p>
      <details open={!added}>
        <summary className="cursor-pointer font-medium">
          {count(block.requirements.length, "requirement")}, {count(block.parts.length, "part")},{" "}
          {count(shaped, "shape")}, {count(block.wires.length, "wire")}
        </summary>
        <p className="mt-2 text-muted-foreground">What it must do</p>
        <ul className="list-disc pl-5">
          {block.requirements.map((r) => (
            <li key={r.text}>{r.text}</li>
          ))}
        </ul>
        <p className="mt-2 text-muted-foreground">Parts</p>
        <ul className="list-disc pl-5">
          {block.parts.map((p) => (
            <li key={p.id}>
              {p.count > 1 ? `${p.count} × ` : ""}
              {p.name}
              {p.shape ? " (with a shape, made from code)" : ""}
            </li>
          ))}
        </ul>
      </details>
      <p className="text-xs text-muted-foreground">
        A first sketch by {by}. Sizes, parts and wiring are its proposal, and nobody has checked them.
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
            <Button variant="ghost" disabled={busy || working || readOnly} onClick={() => void undo()}>
              Take it all out again
            </Button>
          </div>
          {added.failed && (
            <div role="alert" className="text-status-warn">
              <p>Not every shape could be made. Ask the agent to fix the code.</p>
              <ul className="list-disc pl-5 break-words">
                {added.failed.map((why) => (
                  <li key={why}>{why}</li>
                ))}
              </ul>
            </div>
          )}
          {working && (
            <p role="status" className="text-muted-foreground">
              Making the shapes…
            </p>
          )}
        </>
      ) : (
        <Button disabled={busy || readOnly || !cad || state.brief.theirs !== undefined} onClick={() => void add()}>
          Add to my project
        </Button>
      )}
    </div>
  );
}
