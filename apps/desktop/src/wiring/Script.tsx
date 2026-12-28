// The wiring from a script: written or opened here, read in the sealed box, and shown as what it would change.
import type { CommandError, PinAt, Project, ProjectRecord, RecordRef } from "@openform/contracts";
import { ScriptProblem } from "@openform/script";
import { checkWires } from "@openform/twin";
import { Button, Label, Textarea } from "@openform/ui";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { newId } from "../buying/edit";
import { today } from "../cad/store";
import { useProject } from "../context";
import { useKept } from "../kept";
import { Problem } from "../Problem";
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
    const error = await session.change(records, targets);
    setSaving(false);
    setProblem(error);
    if (!error) {
      done({
        records: gone.map((value) => ({ record: "wire", value })),
        // Wires first, as they need their pieces, and those their parts.
        targets: [...records]
          .reverse()
          .map(({ record, value }) => ({ record, id: (value as { id: string }).id }) as RecordRef),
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
}

export function FromScript({ close }: { close: () => void }) {
  const { session, opened } = useProject();
  const { project } = opened;
  const [code, setCode] = useKept<string | undefined>("wiring:script", undefined);
  const [found, setFound] = useKept<{ proposal: Proposal; project: Project } | undefined>("wiring:proposal", undefined);
  const [problem, setProblem] = useState("");
  const [running, setRunning] = useState<AbortController>();
  const [undo, setUndo] = useState<Undo>();
  const [undoProblem, setUndoProblem] = useState<CommandError>();
  const file = useRef<HTMLInputElement>(null);
  const id = useId();
  const text = code ?? scriptOf(project);
  // A script that still runs when the page goes would hold its box for nothing.
  const run = useRef<AbortController>(undefined);
  useEffect(() => () => run.current?.abort(), []);
  const set = (next: string | undefined) => {
    setCode(next);
    setFound(undefined);
    setProblem("");
  };
  const start = async () => {
    const stop = new AbortController();
    run.current = stop;
    setRunning(stop);
    setProblem("");
    setFound(undefined);
    setUndo(undefined);
    try {
      setFound({ proposal: await read(text, project, today(), newId, stop.signal), project });
    } catch (error) {
      const known = error instanceof ScriptProblem;
      if (!known) console.error(error);
      setProblem(known ? error.message : "openform could not read this script. Try again.");
    }
    setRunning(undefined);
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
          disabled={running !== undefined}
          onChange={(e) => set(e.target.value)}
        />
        <p className="text-muted-foreground">
          It runs closed off from your files and the internet. You see what it would change before anything is saved.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <>
            <p role="status">Reading the script…</p>
            <Button variant="outline" onClick={() => running.abort()}>
              Stop
            </Button>
          </>
        ) : (
          <>
            <Button disabled={!text.trim()} onClick={() => void start()}>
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
            if (chosen) void chosen.text().then(set, () => setProblem("This file cannot be read. Choose it again."));
          }}
        />
      </div>
      {problem && (
        <p role="alert" className="rounded-lg bg-status-clash-soft px-3 py-2 break-words text-status-clash">
          {problem}
        </p>
      )}
      {found && (
        <Proposed
          found={found.proposal}
          read={found.project}
          drop={() => setFound(undefined)}
          done={(back) => {
            setFound(undefined);
            setUndo(back);
          }}
        />
      )}
      {undo && (
        <div role="status" className="flex flex-wrap items-center gap-2">
          <span>The wiring was changed.</span>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const error = await session.change(undo.records, undo.targets);
              setUndoProblem(error);
              if (!error) setUndo(undefined);
            }}
          >
            Undo
          </Button>
          <Problem error={undoProblem} />
        </div>
      )}
    </section>
  );
}
