// Joining two pins, and what can be done with a wire that is there.

import type { CommandError, PinAt, Project, Wire } from "@openform/contracts";
import { checkWires, type WireCheck } from "@openform/twin";
import { Button, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { type FormEvent, useId, useMemo, useState } from "react";
import { newId } from "../buying/edit";
import { AskAbout } from "../guide/Point";
import { Problem } from "../Problem";
import { COLOURS, KNOWN } from "./colours";
import { type PinKey, pinKey } from "./nets";

const select = "h-8 max-w-full min-w-0";

/** What is chosen for a new wire, before it is one. */
export interface Draft {
  from: PinKey;
  to: PinKey;
  colour: string;
}
export const NO_DRAFT: Draft = { from: "", to: "", colour: "" };

const pinsOf = (project: Project) => {
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  return project.instances.flatMap((piece) => {
    const pins = parts.get(piece.part_id)?.pins ?? [];
    return pins.length
      ? [{ piece, pins: pins.map((pin) => ({ pin, at: { instance_id: piece.id, pin_id: pin.id } })) }]
      : [];
  });
};

/** The two ends, once both are chosen and are still there. */
export function endsOf(project: Project, draft: Draft): [PinAt, PinAt] | undefined {
  const all = new Map(pinsOf(project).flatMap(({ pins }) => pins.map(({ at }) => [pinKey(at), at])));
  const [from, to] = [all.get(draft.from), all.get(draft.to)];
  return from && to && [from, to];
}

/** Why these two cannot be joined, if they cannot. */
export function refused(project: Project, [from, to]: [PinAt, PinAt]): string | undefined {
  const [a, b] = [pinKey(from), pinKey(to)];
  if (a === b) return "A wire needs two different pins.";
  const there = project.wires.some((w) => {
    const [c, d] = [pinKey(w.from), pinKey(w.to)];
    return (a === c && b === d) || (a === d && b === c);
  });
  return there ? "There is a wire between these two already." : undefined;
}

/** The problems that a wire would bring, by the same check. */
export function broughtBy(project: Project, wire: Omit<Wire, "id">, now: WireCheck["problems"]): string[] {
  const known = new Set(now.map((p) => p.text));
  const { problems } = checkWires({ ...project, wires: [...project.wires, { ...wire, id: "new" }] });
  return problems.map((p) => p.text).filter((text) => !known.has(text));
}

/** Such as " (2)" for the second GND of a board, so that no two choices read the same. */
const numbered = (labels: string[], n: number) => {
  const nth = labels.slice(0, n + 1).filter((l) => l === labels[n]).length;
  return nth > 1 ? ` (${nth})` : "";
};

function Pins({
  id,
  label,
  project,
  value,
  choose,
}: {
  id: string;
  label: string;
  project: Project;
  value: PinKey;
  choose: (key: PinKey) => void;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Choose id={id} className={select} value={value} onChange={(e) => choose(e.target.value)}>
        <option value="">Choose a pin</option>
        {pinsOf(project).map(({ piece, pins }) => (
          <optgroup key={piece.id} label={piece.name}>
            {pins.map(({ pin, at }, n) => (
              <option key={pin.id} value={pinKey(at)}>
                {piece.name} {pin.label}
                {numbered(
                  pins.map((p) => p.pin.label),
                  n,
                )}
              </option>
            ))}
          </optgroup>
        ))}
      </Choose>
    </div>
  );
}

export function Colour({
  label,
  value,
  choose,
  disabled = false,
}: {
  label: string;
  value: string;
  choose: (colour: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const name = value.trim().toLowerCase();
  // A colour that somebody wrote by hand stays as it is until another is chosen.
  const own = value && KNOWN[name] !== name;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Choose
        id={id}
        className={select}
        value={own ? value : name}
        disabled={disabled}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">Not said</option>
        {own && <option value={value}>{value}</option>}
        {COLOURS.map((colour) => (
          <option key={colour} value={colour}>
            {colour[0]?.toUpperCase()}
            {colour.slice(1)}
          </option>
        ))}
      </Choose>
    </div>
  );
}

export function AddWire({
  project,
  now,
  draft,
  setDraft,
  save,
  close,
}: {
  project: Project;
  now: WireCheck["problems"];
  draft: Draft;
  setDraft: (draft: Draft) => void;
  save: (wire: Wire) => Promise<CommandError | undefined>;
  close?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const [added, setAdded] = useState("");
  const ends = useMemo(() => endsOf(project, draft), [project, draft]);
  const no = ends && refused(project, ends);
  const brings = useMemo(
    () => (ends && !no ? broughtBy(project, { from: ends[0], to: ends[1] }, now) : []),
    [project, ends, no, now],
  );
  const set = (some: Partial<Draft>) => {
    setAdded("");
    setProblem(undefined);
    setDraft({ ...draft, ...some });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ends || no || saving) return;
    const [from, to] = ends;
    setSaving(true);
    const error = await save({ id: newId(), from, to, ...(draft.colour && { colour: draft.colour }) });
    setSaving(false);
    setProblem(error);
    if (error) return;
    setAdded("The wire was added.");
    setDraft(NO_DRAFT);
  };
  return (
    <form aria-label="Add a wire" onSubmit={(e) => void submit(e)} className="mt-2 grid gap-2 rounded-lg border p-3">
      <p className="text-muted-foreground">Choose two pins here, or join them in the drawing.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Pins
          id="wire-from"
          label="From"
          project={project}
          value={keep(project, draft.from)}
          choose={(from) => set({ from })}
        />
        <Pins id="wire-to" label="To" project={project} value={keep(project, draft.to)} choose={(to) => set({ to })} />
        <Colour label="Colour" value={draft.colour} choose={(colour) => set({ colour })} />
        <Button type="submit" disabled={!ends || no !== undefined || saving}>
          Add the wire
        </Button>
        {close && (
          <Button type="button" variant="ghost" onClick={close}>
            Close
          </Button>
        )}
      </div>
      <div role="status" className="grid gap-1 empty:hidden">
        {no && <p>{no}</p>}
        {brings.length > 0 && (
          <>
            <p className="font-medium">With this wire there would be a new problem:</p>
            <ul className="grid gap-1">
              {brings.map((text) => (
                <li key={text} className="border-l-2 border-status-clash pl-3">
                  {text}
                </li>
              ))}
            </ul>
          </>
        )}
        {added && <p>{added}</p>}
      </div>
      <Problem error={problem} />
    </form>
  );
}

/** A pin that was chosen before and is gone counts as not chosen. */
const keep = (project: Project, key: PinKey) =>
  pinsOf(project).some(({ pins }) => pins.some(({ at }) => pinKey(at) === key)) ? key : "";

/** The wires of the net that was picked. */
export function WiresOf({
  wires,
  nameOf,
  save,
  take,
}: {
  wires: Wire[];
  nameOf: (at: PinAt) => string;
  save: (wire: Wire) => Promise<CommandError | undefined>;
  take: (wire: Wire) => Promise<CommandError | undefined>;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<CommandError>();
  const act = async (what: Promise<CommandError | undefined>) => {
    setBusy(true);
    setProblem(await what);
    setBusy(false);
  };
  return (
    <div className="px-2 pb-3">
      <ul className="grid gap-2">
        {wires.map((wire) => {
          const name = `${nameOf(wire.from)} to ${nameOf(wire.to)}`;
          return (
            <li key={wire.id} aria-label={name} className="flex flex-wrap items-end gap-3 border-l-2 pl-3">
              <span className="min-w-0 flex-1 basis-48 self-center break-words">{name}</span>
              <Colour
                label="Colour"
                value={wire.colour ?? ""}
                disabled={busy}
                choose={(colour) => {
                  const { colour: _, ...rest } = wire;
                  void act(save(colour ? { ...rest, colour } : rest));
                }}
              />
              <Button
                variant="outline"
                disabled={busy}
                aria-label={`Take away: ${name}`}
                onClick={() => void act(take(wire))}
              >
                Take away
              </Button>
              <AskAbout subject={{ record: "wire", id: wire.id }} />
            </li>
          );
        })}
      </ul>
      <Problem error={problem} />
    </div>
  );
}
