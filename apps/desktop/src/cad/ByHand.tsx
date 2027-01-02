// What is done to a picked piece by hand: where it stands, how it is turned, what
// holds it and how it moves on that. Each press is one change, and the last one can be undone.

import type { Instance, ProjectRecord, RecordRef } from "@openform/contracts";
import { carriedBy, type Frame, type Vector } from "@openform/twin";
import { Button, Input, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { useId, useState } from "react";
import { asNow, refOf, same } from "../clash/store";
import { useProject } from "../context";
import { useKept } from "../kept";
import type { Mesh } from "./files";
import { Holds } from "./Holds";
import { label, poseOf, reach, stands, TURNS, upOf, type Wish, wished } from "./place";
import type { Cad } from "./store";

/** Further off than this is a slip of the finger. */
const FURTHEST_MM = 10_000;
const shown = (mm: number) => String(Number(mm.toFixed(2)) + 0);

interface Done {
  text: string;
  /** What was there of all that the change is about, and what is there since. */
  before: ProjectRecord[];
  after: ProjectRecord[];
  all: RecordRef[];
}

/** Says whether it was saved. */
export type Save = (write: ProjectRecord[], gone: RecordRef[], text: string) => Promise<boolean>;

const idOf = (ref: RecordRef) => ("id" in ref ? `${ref.record} ${ref.id}` : ref.record);

export function ByHand({
  piece,
  meshes,
  cad,
  show,
}: {
  piece: Instance;
  meshes: Record<string, Mesh>;
  cad: Cad;
  /** Shows the pieces somewhere else for a moment, or as they are again. */
  show: (places: Frame["places"] | undefined) => void;
}) {
  const { session, opened } = useProject();
  const { project } = opened;
  const readOnly = opened.access.mode === "read_only";
  const [done, setDone] = useKept<Done | undefined>(`done by hand to ${piece.id}`, undefined);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const during = async (work: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem(undefined);
    const error = await work();
    setBusy(false);
    setProblem(error);
    return error === undefined;
  };
  const write = (records: ProjectRecord[], gone: RecordRef[]) =>
    during(async () => {
      const error = await session.write(records, gone);
      return error && `${error.message} ${error.next_step}`;
    });
  const save: Save = async (after, gone, text) => {
    const all = [...after.map(refOf), ...gone];
    const before = asNow(project, all);
    const saved = await write(after, gone);
    if (saved) setDone({ text, before, after, all });
    return saved;
  };
  const undo = async () => {
    if (!done) return;
    if (!same(asNow(project, done.all), done.after)) {
      setDone(undefined);
      setProblem("This was changed again since, so openform did not undo it. Change it back by hand.");
      return;
    }
    const there = new Set(done.before.map((r) => idOf(refOf(r))));
    const added = done.all.filter((ref) => !there.has(idOf(ref)));
    if (await write(done.before, added)) setDone(undefined);
  };
  const shapeOf = (pieceId: string) => meshes[project.instances.find((i) => i.id === pieceId)?.part_id ?? ""];

  return (
    <div className="grid gap-2">
      {piece.place.state === "known" ? (
        <Where piece={piece} shapeOf={shapeOf} readOnly={readOnly} busy={busy} save={save} />
      ) : (
        <div className="grid justify-items-start gap-2">
          <p>It has no place in the product yet.</p>
          {!readOnly && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => during(() => cad.placeBeside(piece.id))}>
              Place it beside the others
            </Button>
          )}
        </div>
      )}
      <Holds piece={piece} shape={shapeOf(piece.id)} readOnly={readOnly} busy={busy} save={save} show={show} />
      {!readOnly && <p className="text-xs text-muted-foreground">Changes by hand save by themselves.</p>}
      <div role="status" className="flex flex-wrap items-center gap-2 empty:hidden">
        {done && (
          <>
            <span>{done.text} Saved.</span>
            {!readOnly && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void undo()}>
                Undo
              </Button>
            )}
          </>
        )}
      </div>
      <div role="alert" className="empty:hidden">
        {problem && <p className="rounded-lg bg-status-clash-soft px-3 py-2 text-status-clash">{problem}</p>}
      </div>
    </div>
  );
}

function Where({
  piece,
  shapeOf,
  readOnly,
  busy,
  save,
}: {
  piece: Instance;
  shapeOf: (pieceId: string) => Mesh | undefined;
  readOnly: boolean;
  busy: boolean;
  save: Save;
}) {
  const { project } = useProject().opened;
  const id = useId();
  const pose = poseOf(project, piece.id);
  if (!pose) return null;
  const up = upOf(project.manifest.up);
  const own = shapeOf(piece.id)?.positions;
  const change = async (wish: Wish, text: string) => {
    const after = wished(project, piece.id, wish, shapeOf);
    if (!after) return;
    const others = after.filter((r) => r.record === "instance").length - 1;
    const along =
      others === 0 ? "" : others === 1 ? " 1 piece on it came along." : ` ${others} pieces on it came along.`;
    await save(after, [], text + along);
  };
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
                  <Choose id={`${id}-onto`} name="onto" className="h-8 max-w-72">
                    {others.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </Choose>
                </div>
                <Button type="submit" size="sm" variant="outline" disabled={busy}>
                  Put it there
                </Button>
              </form>
            )}
          </>
        )}
      </div>
    </details>
  );
}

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
