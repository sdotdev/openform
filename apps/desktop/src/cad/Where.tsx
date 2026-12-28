// Where a picked piece stands, to change by hand: by figures, by a turn, or onto another piece.
import type { Instance, ProjectRecord } from "@openform/contracts";
import { carriedBy, type Vector } from "@openform/twin";
import { Button, Input, Label } from "@openform/ui";
import { useId, useState } from "react";
import { asNow, same } from "../clash/store";
import { useProject } from "../context";
import { useKept } from "../kept";
import type { Mesh } from "./files";
import { label, poseOf, reach, stands, TURNS, upOf, type Wish, wished } from "./place";
import type { Cad } from "./store";

/** Further off than this is a slip of the finger. */
const FURTHEST_MM = 10_000;
const shown = (mm: number) => String(Number(mm.toFixed(2)) + 0);

interface Done {
  text: string;
  before: ProjectRecord[];
  after: ProjectRecord[];
}

export function Where({ piece, meshes, cad }: { piece: Instance; meshes: Record<string, Mesh>; cad: Cad }) {
  const { session, opened } = useProject();
  const { project } = opened;
  const readOnly = opened.access.mode === "read_only";
  const [done, setDone] = useKept<Done | undefined>(`moved by hand ${piece.id}`, undefined);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const id = useId();

  const shapeOf = (pieceId: string) => meshes[project.instances.find((i) => i.id === pieceId)?.part_id ?? ""];
  const pose = poseOf(project, piece.id);
  const up = upOf(project.manifest.up);
  const own = shapeOf(piece.id)?.positions;

  const during = async (work: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem(undefined);
    const error = await work();
    setBusy(false);
    setProblem(error);
    return error === undefined;
  };
  const write = (records: ProjectRecord[]) =>
    during(async () => {
      const error = await session.write(records);
      return error && `${error.message} ${error.next_step}`;
    });
  const change = async (wish: Wish, text: string) => {
    const after = wished(project, piece.id, wish, shapeOf);
    if (!after) return setProblem("The place of the other piece is not known. Give it one first.");
    const before = asNow(project, after);
    const others = after.filter((r) => r.record === "instance").length - 1;
    const along =
      others === 0 ? "" : others === 1 ? " 1 piece on it came along." : ` ${others} pieces on it came along.`;
    if (await write(after)) setDone({ text: text + along, before, after });
  };
  const undo = async () => {
    if (!done) return;
    if (!same(asNow(project, done.after), done.after)) {
      setDone(undefined);
      setProblem("This was changed again since, so openform did not undo it. Change it back by hand.");
      return;
    }
    if (await write(done.before)) setDone(undefined);
  };

  if (!pose) {
    return (
      <div className="grid justify-items-start gap-2">
        <p>It has no place in the product yet.</p>
        {!readOnly && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => during(() => cad.placeBeside(piece.id))}>
            Place it beside the others
          </Button>
        )}
        <Alert problem={problem} />
      </div>
    );
  }
  const now = stands(reach(own ?? new Float32Array(), pose), up).map(shown) as [string, string, string];
  // On itself, or on what would come along with it, it cannot stand.
  const along = carriedBy(project, piece.id);
  const others = project.instances.filter((i) => !along.has(i.id) && i.place.state === "known");
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">Place and turn it</summary>
      <div className="mt-2 grid gap-3">
        <p className="text-muted-foreground">
          {own
            ? "In mm, as it stands before anything moves."
            : "In mm, as it stands before anything moves. Its shape is not known, so these are of its own zero point."}
        </p>
        <Figures
          // Moved by somebody else, or by the buttons below: what was typed is about another place.
          key={now.join(" ")}
          now={now}
          labels={[label(0, up), label(1, up), label(2, up)]}
          readOnly={readOnly}
          busy={busy}
          move={(to) => void change({ to }, `${piece.name} was moved.`)}
        />
        {!readOnly && (
          <>
            <Turns
              busy={busy}
              turn={(turn, degrees) => void change({ turn, degrees }, `${piece.name} was turned by ${degrees}°.`)}
            />
            {others.length > 0 && (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const onto = String(new FormData(e.currentTarget).get("onto"));
                  const name = others.find((i) => i.id === onto)?.name;
                  if (name) void change({ onto }, `${piece.name} was put on top of ${name}.`);
                }}
              >
                <div className="grid gap-1">
                  <Label htmlFor={`${id}-onto`}>Put it on top of</Label>
                  <select
                    id={`${id}-onto`}
                    name="onto"
                    className="h-8 max-w-72 rounded-lg border border-input bg-background px-2"
                  >
                    {others.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" size="sm" variant="outline" disabled={busy}>
                  Put it there
                </Button>
              </form>
            )}
          </>
        )}
        <div role="status" className="flex flex-wrap items-center gap-2 empty:hidden">
          {done && (
            <>
              <span>{done.text}</span>
              {!readOnly && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void undo()}>
                  Undo
                </Button>
              )}
            </>
          )}
        </div>
        <Alert problem={problem} />
      </div>
    </details>
  );
}

const Alert = ({ problem }: { problem: string | undefined }) => (
  <div role="alert" className="empty:hidden">
    {problem && <p className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">{problem}</p>}
  </div>
);

function Figures({
  now,
  labels,
  readOnly,
  busy,
  move,
}: {
  now: [string, string, string];
  labels: [string, string, string];
  readOnly: boolean;
  busy: boolean;
  move: (to: Vector) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState(now);
  const wrong = typed.map((text) => !text.trim() || !(Math.abs(Number(text)) <= FURTHEST_MM));
  const changed = typed.some((text, n) => text !== now[n]);
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !wrong.includes(true)) move(typed.map(Number) as Vector);
      }}
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-3">
        {labels.map((text, n) => (
          <div key={text} className="grid content-end gap-1">
            <Label htmlFor={`${id}-${n}`}>{text}</Label>
            <Input
              id={`${id}-${n}`}
              type="number"
              step="any"
              className="w-28 font-mono"
              readOnly={readOnly}
              value={typed[n]}
              aria-invalid={wrong[n]}
              aria-describedby={wrong[n] ? `${id}-wrong` : undefined}
              onChange={(e) => setTyped(typed.with(n, e.target.value) as typeof typed)}
            />
          </div>
        ))}
      </div>
      {wrong.includes(true) && (
        <p id={`${id}-wrong`} className="text-status-clash">
          Give a number from −{FURTHEST_MM} to {FURTHEST_MM}.
        </p>
      )}
      {!readOnly && (
        <Button
          type="submit"
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={busy || !changed || wrong.includes(true)}
        >
          Move it there
        </Button>
      )}
    </form>
  );
}

function Turns({ busy, turn }: { busy: boolean; turn: (name: (typeof TURNS)[number], degrees: number) => void }) {
  const id = useId();
  const [typed, setTyped] = useState("90");
  const degrees = Number(typed);
  const wrong = !typed.trim() || !(Math.abs(degrees) <= 360) || degrees === 0;
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>Turn it by, in degrees</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          type="number"
          step="any"
          className="w-20 font-mono"
          value={typed}
          aria-invalid={wrong}
          aria-describedby={wrong ? `${id}-wrong` : undefined}
          onChange={(e) => setTyped(e.target.value)}
        />
        {TURNS.map((name) => (
          <Button key={name} size="sm" variant="outline" disabled={busy || wrong} onClick={() => turn(name, degrees)}>
            {name}
          </Button>
        ))}
      </div>
      {wrong && (
        <p id={`${id}-wrong`} className="text-status-clash">
          Give a number from −360 to 360, and not 0.
        </p>
      )}
    </div>
  );
}
