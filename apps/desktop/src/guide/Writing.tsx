// The brief as an agent wrote it up. It goes in the Brief only on the user's press.
import type { CommandError, Dossier, ProjectRecord } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext, useState } from "react";
import { useProject } from "../context";
import { Picture } from "../features/brief/Picture";
import { Problem } from "../Problem";
import { newRequirements } from "./apply";
import type { Writeup } from "./blocks";
import { ShowTab } from "./context";
import { Speaker } from "./Guide";

export function Writing({ block, by }: { block: Writeup; by: string }) {
  const { session, opened } = useProject();
  const show = useContext(ShowTab);
  const [problem, setProblem] = useState<CommandError>();
  const [busy, setBusy] = useState(false);
  const { kind, requirements, ...written } = block;
  const value: Dossier = { ...written, by };
  // Whether the Brief says exactly this now, however it got there.
  const added = JSON.stringify(sorted(opened.project.dossier)) === JSON.stringify(sorted(value));
  const add = async () => {
    setBusy(true);
    setProblem(undefined);
    const records: ProjectRecord[] = [
      { record: "dossier", value },
      ...newRequirements(requirements, opened.project).map(
        (r): ProjectRecord => ({ record: "requirement", value: { id: crypto.randomUUID(), ...r } }),
      ),
    ];
    setProblem(await session.write(records));
    setBusy(false);
  };
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl bg-card p-3">
      <Speaker>{added ? "This is in your Brief." : "I wrote up the brief."}</Speaker>
      <p className="font-medium wrap-anywhere">{block.tagline}</p>
      <p className="wrap-anywhere text-muted-foreground">{block.summary}</p>
      {block.concepts.some((c) => c.sketch) && (
        <ul className="grid grid-cols-3 gap-2">
          {block.concepts.map((c) => (
            <li key={c.name} className="grid content-start gap-1 text-xs">
              {c.sketch && <Picture svg={c.sketch} name={c.name} className="aspect-[4/3]" />}
              {c.name}
            </li>
          ))}
        </ul>
      )}
      <Problem error={problem} />
      {added ? (
        <Button variant="secondary" className="justify-self-start" onClick={() => show?.("brief")}>
          Open the Brief
        </Button>
      ) : (
        <Button disabled={busy || opened.access.mode !== "read_write"} onClick={() => void add()}>
          {opened.project.dossier ? "Replace the Brief with this" : "Put it in the Brief"}
        </Button>
      )}
    </div>
  );
}

/** The same value with its names in order, so that two can be compared. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, each]) => [name, sorted(each)]),
  );
}
