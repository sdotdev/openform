// The wiring from a script: written or opened here, read in the sealed box, and shown as what it would change.
import type { CommandError, PinAt, Project, ProjectRecord, RecordRef } from "@openform/contracts";
import { ScriptProblem } from "@openform/script";
import { checkWires } from "@openform/twin";
import { Button, Label, Textarea } from "@openform/ui";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { newId } from "../buying/edit";
import { today } from "../cad/store";
import { useProject } from "../context";
import { changedSince, revisionsOf, takingBack } from "../guide/apply";
import type { Circuit } from "../guide/blocks";
import { Changed } from "../guide/Changed";
import { ShowTab } from "../guide/context";
import { Speaker } from "../guide/Guide";
import { useKept } from "../kept";
import { Problem } from "../Problem";
import { visible } from "../sessions/visible";
import { type Proposal, read, scriptOf, withIt } from "./script";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const pinName = ({ instances, parts }: Project, { instance_id, pin_id }: PinAt) => {
  const piece = instances.find((i) => i.id === instance_id);
  const pin = parts.find((p) => p.id === piece?.part_id)?.pins.find((p) => p.id === pin_id);
  return `${piece?.name ?? instance_id} ${pin?.label ?? pin_id}`;
};

/** What a proposal writes and takes away. */
export function changeOf({ parts, instances, wires, others }: Proposal, takeAway: boolean) {
  const records: ProjectRecord[] = [
    ...parts.map((value) => ({ record: "part" as const, value })),
    ...instances.map((value) => ({ record: "instance" as const, value })),
    ...wires.map((value) => ({ record: "wire" as const, value })),
  ];
  const targets: RecordRef[] = takeAway ? others.map(({ id }) => ({ record: "wire", id })) : [];
  return { records, targets };
}

export function Proposed({
  found,
  read,
  done,
  drop,
}: {
  found: Proposal;
  /** The product that the script was read for. */
  read: Project;
  done: (undo: Undo) => void;
  drop: () => void;
}) {
  const { session, state, opened } = useProject();
  const { project } = opened;
  const [takeAway, setTakeAway] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const after = useMemo(() => withIt(read, found, takeAway), [read, found, takeAway]);
  const brings = useMemo(() => {
    const now = new Set(checkWires(read).problems.map((p) => p.text));
    return checkWires(after).problems.flatMap((p) => (now.has(p.text) ? [] : [p.text]));
  }, [read, after]);
  const { records, targets } = changeOf(found, takeAway);
  const nothing = !records.length && !targets.length;
  // Its wires were worked out for the product as it was.
  const old = read !== project;
  const add = async () => {
    setSaving(true);
    const gone = takeAway ? found.others : [];
    const error = await session.write(records, targets);
    setSaving(false);
    setProblem(error);
    if (!error) {
      const targets = records.map(({ record, value }) => ({ record, id: (value as { id: string }).id }) as RecordRef);
      const now = session.getState().opened;
      done({
        records: gone.map((value) => ({ record: "wire", value })),
        targets,
        was: now ? revisionsOf(takingBack(targets, now.project), now.revisions) : {},
      });
    }
  };
  return (
    <section aria-label="What the script would change" className="grid gap-3 rounded-lg border p-3">
      <p className="font-medium">
        {nothing && !found.others.length
          ? "The wiring is as the script says. There is nothing to change."
          : "This is what the script would change. Nothing is changed yet."}
      </p>
      {found.parts.length > 0 && (
        <div>
          <p>{count(found.instances.length, "new piece")}</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {found.parts.map((part) => (
              <li key={part.id} className="break-words">
                {part.name}:{" "}
                {found.instances
                  .filter((i) => i.part_id === part.id)
                  .map((i) => i.name)
                  .join(", ")}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">Their weight, voltage and place stay unknown until you give them.</p>
        </div>
      )}
      {found.wires.length > 0 && (
        <div>
          <p>{count(found.wires.length, "new wire")}</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {found.wires.map(({ id, from, to }) => (
              <li key={id} className="break-words">
                {pinName(after, from)} to {pinName(after, to)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {found.others.length > 0 && (
        <div>
          <p>{count(found.others.length, "wire")} that you have and the script does not</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {found.others.map(({ id, from, to }) => (
              <li key={id} className="break-words">
                {pinName(read, from)} to {pinName(read, to)}
              </li>
            ))}
          </ul>
          <label className="mt-1 flex items-center gap-2">
            <input type="checkbox" checked={takeAway} onChange={(e) => setTakeAway(e.target.checked)} />
            Take {found.others.length === 1 ? "it" : "them"} away
          </label>
        </div>
      )}
      <div role="status" className="grid gap-1 empty:hidden">
        {brings.length > 0 && (
          <>
            <p className="font-medium">There would be {count(brings.length, "new problem")}:</p>
            <ul className="grid gap-1">
              {brings.map((text) => (
                <li key={text} className="border-l-2 border-status-clash pl-3">
                  {text}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {found.notes.length > 0 && (
        <ul className="grid gap-1 text-muted-foreground">
          {found.notes.map((note) => (
            <li key={note} className="break-words">
              {note}
            </li>
          ))}
        </ul>
      )}
      {old && <p role="status">The project has changed since the script was read. Read it again.</p>}
      <div className="flex flex-wrap gap-2">
        {!nothing && (
          <Button disabled={old || saving || state.busy !== undefined} onClick={() => void add()}>
            {targets.length ? "Change the wiring" : "Add to my project"}
          </Button>
        )}
        <Button variant="ghost" onClick={drop}>
          {nothing ? "Close" : "Do not use it"}
        </Button>
      </div>
      <Problem error={problem} />
    </section>
  );
}

/** What takes a change back. */
export interface Undo {
  records: ProjectRecord[];
  targets: RecordRef[];
  /** The revision of each new record as the script left it. */
  was: Record<string, string>;
}

/** Reads a script, and shows what comes of it. `name` tells the scripts apart that are on screen. */
function useReading(name: string) {
  const { session, opened } = useProject();
  const { project } = opened;
  const [found, setFound] = useKept<{ proposal: Proposal; project: Project } | undefined>(`${name}:found`, undefined);
  const [undo, setUndo] = useKept<Undo | undefined>(`${name}:undo`, undefined);
  const [problem, setProblem] = useState("");
  const [undoProblem, setUndoProblem] = useState<CommandError>();
  /** What was changed since, while openform asks whether to undo all the same. */
  const [changed, setChanged] = useState<{ what: string[]; now: string }>();
  const [running, setRunning] = useState<AbortController>();
  // A script that still runs when the page goes would hold its box for nothing.
  const run = useRef<AbortController>(undefined);
  useEffect(() => () => run.current?.abort(), []);
  const forget = (why = "") => {
    setFound(undefined);
    setProblem(why);
  };
  const takeBack = async () => {
    const now = session.getState().opened;
    if (!undo || !now) return;
    // Also what the user has joined to the new pieces, which cannot stay without them.
    const targets = takingBack(undo.targets, now.project);
    const revisions = revisionsOf(targets, now.revisions);
    const what = changedSince(undo.was, revisions, now.project);
    // A yes is for the changes that were on screen, and not for later ones.
    const seen = JSON.stringify(revisions);
    if (what.length && changed?.now !== seen) return setChanged({ what, now: seen });
    setChanged(undefined);
    const error = await session.write(undo.records, targets);
    setUndoProblem(error);
    if (!error) setUndo(undefined);
  };
  const start = async (code: string) => {
    const stop = new AbortController();
    run.current = stop;
    setRunning(stop);
    forget();
    setUndo(undefined);
    setChanged(undefined);
    try {
      setFound({ proposal: await read(code, project, today(), newId, stop.signal, undefined, session), project });
    } catch (error) {
      const known = error instanceof ScriptProblem;
      if (!known) console.error(error);
      setProblem(known ? error.message : "openform could not read this script. Try again.");
    }
    setRunning(undefined);
  };
  const waiting = running && (
    <>
      <p role="status">Reading the script…</p>
      <Button variant="outline" onClick={() => running.abort()}>
        Stop
      </Button>
    </>
  );
  const outcome = (
    <>
      {problem && (
        <p role="alert" className="rounded-lg bg-status-clash-soft px-3 py-2 break-words text-status-clash">
          {problem}
        </p>
      )}
      {found && (
        <Proposed
          found={found.proposal}
          read={found.project}
          drop={() => forget()}
          done={(back) => {
            forget();
            setUndo(back);
          }}
        />
      )}
      {undo && (
        <div role="status" className="flex flex-wrap items-center gap-2">
          <span>The wiring was changed.</span>
          <Button variant="outline" size="sm" disabled={changed !== undefined} onClick={() => void takeBack()}>
            Undo
          </Button>
          <Problem error={undoProblem} />
        </div>
      )}
      {undo && changed && (
        <Changed
          why="You changed some of this since the script was used. Undo deletes those changes:"
          what={changed.what}
          anyway="Undo anyway"
          keep={() => setChanged(undefined)}
          go={() => void takeBack()}
        />
      )}
    </>
  );
  return { start, forget, waiting, outcome, problem, changed: undo !== undefined };
}

export function FromScript({ close }: { close: () => void }) {
  const { project } = useProject().opened;
  const [code, setCode] = useKept<string | undefined>("wiring:script", undefined);
  const { start, forget, waiting, outcome } = useReading("wiring:script");
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  const text = code ?? scriptOf(project);
  const set = (next: string | undefined) => {
    setCode(next);
    forget();
  };
  return (
    <section aria-label="Wiring from a script" className="mt-2 grid gap-3 rounded-lg border p-3">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Script in SKiDL, a way to write circuits in Python</Label>
        <Textarea
          id={id}
          value={text}
          rows={12}
          spellCheck={false}
          autoCapitalize="off"
          className="font-mono"
          disabled={waiting !== undefined}
          onChange={(e) => set(e.target.value)}
        />
        <p className="text-muted-foreground">
          It runs closed off from your files and the internet. You see what it would change before anything is saved.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {waiting ?? (
          <>
            <Button disabled={!text.trim()} onClick={() => void start(text)}>
              Read the script
            </Button>
            <Button variant="outline" onClick={() => file.current?.click()}>
              Open a file
            </Button>
            {code !== undefined && (
              <Button variant="outline" onClick={() => set(undefined)}>
                Start from my wiring
              </Button>
            )}
            <Button variant="ghost" onClick={close}>
              Close
            </Button>
          </>
        )}
        <input
          ref={file}
          type="file"
          accept=".py"
          hidden
          aria-label="Open a file"
          onChange={(e) => {
            const [chosen] = e.target.files ?? [];
            e.target.value = "";
            if (chosen) void chosen.text().then(set, () => forget("This file cannot be read. Choose it again."));
          }}
        />
      </div>
      {outcome}
    </section>
  );
}

/** A script that an agent handed over in the chat. */
export function Handed({
  block,
  turn,
  onSend,
}: {
  block: Circuit;
  turn: string;
  /** Missing when the agent cannot be asked now. */
  onSend: ((words: string) => void) | undefined;
}) {
  const { access } = useProject().opened;
  const show = useContext(ShowTab);
  const { start, waiting, outcome, problem, changed } = useReading(`circuit:${turn}`);
  return (
    <section aria-label="Wiring from the agent" className="grid gap-3 rounded-2xl border border-border bg-card p-3">
      <Speaker>{block.summary}</Speaker>
      <details>
        <summary className="cursor-pointer">The script for it</summary>
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-words"
        >
          {visible(block.code)}
        </pre>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        {waiting ??
          // Once it is added, reading it again would add it all a second time.
          (!changed && (
            <Button
              variant={problem ? "outline" : "default"}
              disabled={access.mode !== "read_write"}
              onClick={() => void start(block.code)}
            >
              See what it would change
            </Button>
          ))}
        {changed && show && <Button onClick={() => show("wiring")}>Look at the wiring</Button>}
        {problem && onSend && (
          <Button
            onClick={() => onSend(`Your wiring script did not work. ${problem}\nPlease write the whole block again.`)}
          >
            Ask it to repair the script
          </Button>
        )}
      </div>
      {outcome}
    </section>
  );
}
