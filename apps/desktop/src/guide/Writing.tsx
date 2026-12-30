// The brief as an agent wrote it up. openform puts it in the Brief by itself, so
// the chat only says so in one line.
import type { Dossier } from "@openform/contracts";
import { Button } from "@openform/ui";
import { useContext } from "react";
import { useProject } from "../context";
import { keep } from "../own";
import { Problem } from "../Problem";
import type { Writeup } from "./blocks";
import { ShowTab } from "./context";
import { Speaker, useTaking } from "./Guide";
import { byHand, readAdded, takeBrief, takenKey } from "./take";

export function Writing({ block, by, turn }: { block: Writeup; by: string; turn: string }) {
  const { session, opened } = useProject();
  const show = useContext(ShowTab);
  const key = takenKey(opened.project.manifest.id, turn);
  const { coming, problem, old } = useTaking(key, turn);
  const { kind, requirements, ...written } = block;
  const value: Dossier = { ...written, by };
  // Whether the Brief says exactly this now, however it got there.
  const added = JSON.stringify(sorted(opened.project.dossier)) === JSON.stringify(sorted(value));
  const taken = readAdded(key) !== undefined;
  // Once it is in, one line says so. A card is only for what still waits for a press.
  if (added && !problem)
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-sm">
        <span>
          <span aria-hidden className="text-status-ok">
            ✓{" "}
          </span>
          This is in your Brief.
        </span>
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => show?.("brief")}>
          Open the Brief
        </Button>
      </p>
    );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl bg-card p-3">
      <Speaker>{added ? "This is in your Brief." : coming ? "Writing your Brief…" : "I wrote up the brief."}</Speaker>
      <Problem error={problem} />
      <div className="flex flex-wrap gap-2">
        {(added || taken) && (
          <Button variant="secondary" onClick={() => show?.("brief")}>
            Open the Brief
          </Button>
        )}
        {/* A later answer has taken its place. */}
        {!added && !coming && !(old && taken) && (
          <Button
            variant={taken ? "ghost" : "secondary"}
            disabled={opened.access.mode !== "read_write"}
            onClick={() => {
              keep(key, "");
              void byHand(session, turn, () => takeBrief(session, block, by, key));
            }}
          >
            {taken
              ? "Put this version back"
              : opened.project.dossier
                ? "Replace the Brief with this"
                : "Put it in the Brief"}
          </Button>
        )}
      </div>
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
