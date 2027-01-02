// What holds a piece, how it moves on that, and which motor drives it.

import type { Instance } from "@openform/contracts";
import { type Frame, posesAt } from "@openform/twin";
import { Button, Input, Label } from "@openform/ui";
import { Choose } from "@openform/ui/components/choose";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useProject } from "../context";
import type { Save } from "./ByHand";
import type { Mesh } from "./files";
import {
  AS_IT_IS,
  AXES,
  changeOf,
  type Draft,
  draftOf,
  holders,
  motors,
  OUTSIDE,
  reachOf,
  SHAFT,
  shaftOf,
  showable,
  withChoice,
} from "./holding";
import { upOf } from "./place";

const select = "h-8 max-w-72";

export function Holds({
  piece,
  shape,
  readOnly,
  busy,
  save,
  show,
}: {
  piece: Instance;
  shape: Mesh | undefined;
  readOnly: boolean;
  busy: boolean;
  save: Save;
  show: (places: Frame["places"] | undefined) => void;
}) {
  const { project } = useProject().opened;
  const id = useId();
  const [typed, setTyped] = useState<Draft>();
  const saved = useMemo(() => draftOf(project, piece, shape), [project, piece, shape]);
  const draft = typed ?? saved;
  const change = (by: Partial<Draft>) => setTyped(withChoice(project, draft, by));
  const nameOf = (id: string) => project.instances.find((i) => i.id === id)?.name ?? "";
  const leads = project.joints.find((j) => j.id === project.joints.find((k) => k.child === piece.id)?.follows?.joint);

  const made = useMemo(() => changeOf(project, piece, draft), [project, piece, draft]);
  const joint = "wrong" in made ? undefined : made.write.flatMap((r) => (r.record === "joint" ? [r.value] : []))[0];
  const ends = joint && showable(joint);
  const [to, setTo] = useState<number>();
  const at = to !== undefined && ends ? Math.min(Math.max(to, ends[0]), ends[1]) : undefined;
  // It follows what is typed, before any of it is saved.
  useEffect(() => {
    if (!joint || at === undefined) return;
    const joints = [...project.joints.filter((j) => j.id !== joint.id), joint];
    show(posesAt({ ...project, joints }, [{ joint_id: joint.id, position: at }]));
    return () => show(undefined);
  }, [project, joint, at, show]);

  const said =
    saved.by === ""
      ? "Nothing says what holds it."
      : saved.by === OUTSIDE
        ? "It is held still from outside, such as by the desk."
        : `It ${{ fixed: "is fixed to", turns: "turns on", slides: "slides on" }[saved.how]} ${nameOf(saved.by)}${saved.motor ? `, driven by ${nameOf(saved.motor)}` : leads ? `, moved with ${leads.name} by a gear or a link` : ""}.`;
  const unit = draft.how === "turns" ? "°" : "mm";
  const shown = `${(at ?? 0).toFixed(0)}${unit === "°" ? "°" : " mm"}`;
  const up = upOf(project.manifest.up).axis;
  const ways = ["left to right", up === 1 ? "up" : "front to back", up === 2 ? "up" : "back to front"];
  const pose = piece.place.state === "known";
  const motor = draft.motor ? reachOf(project, draft.motor) : undefined;

  return (
    <details onToggle={(e) => !e.currentTarget.open && setTo(undefined)}>
      <summary className="cursor-pointer text-muted-foreground underline underline-offset-4">
        What holds it, and how it moves
      </summary>
      <form
        className="mt-2 grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if ("wrong" in made || !typed) return;
          setTo(undefined);
          void save(made.write, made.gone, `What holds ${piece.name} was changed.`).then(
            (saved) => saved && setTyped(undefined),
          );
        }}
      >
        <p>{said}</p>
        <fieldset disabled={readOnly || busy} className="grid gap-3">
          <legend className="sr-only">What holds {piece.name}</legend>
          <Row>
            <Field id={`${id}-by`} label="Held by">
              <Choose
                id={`${id}-by`}
                className={select}
                value={draft.by}
                onChange={(e) => change({ by: e.target.value })}
              >
                <option value="">Not said yet</option>
                <option value={OUTSIDE}>Something outside, such as the desk</option>
                {holders(project, piece.id).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </Choose>
            </Field>
            {draft.by !== "" && draft.by !== OUTSIDE && (
              <Field id={`${id}-how`} label="How">
                <Choose
                  id={`${id}-how`}
                  className={select}
                  value={draft.how}
                  onChange={(e) => change({ how: e.target.value as Draft["how"] })}
                >
                  <option value="fixed">Screwed or glued to it</option>
                  <option value="turns">Turns on it</option>
                  <option value="slides">Slides along it</option>
                </Choose>
              </Field>
            )}
          </Row>
          {draft.by !== "" && draft.by !== OUTSIDE && draft.how !== "fixed" && (
            <>
              <Row>
                <Field
                  id={`${id}-along`}
                  label={draft.how === "turns" ? "About a line that goes" : "Along a line that goes"}
                >
                  <Choose
                    id={`${id}-along`}
                    className={select}
                    value={draft.along}
                    onChange={(e) => change({ along: e.target.value })}
                  >
                    {shaftOf(project, draft.by) && (
                      <option value={SHAFT}>through the shaft of {nameOf(draft.by)}</option>
                    )}
                    {AXES.map((axis, n) => (
                      <option key={axis} value={axis}>
                        {ways[n]} ({axis})
                      </option>
                    ))}
                    {saved.along === AS_IT_IS && <option value={AS_IT_IS}>as it is now</option>}
                  </Choose>
                </Field>
                <label className="flex min-h-8 items-center gap-2 self-end">
                  <input type="checkbox" checked={draft.other} onChange={(e) => change({ other: e.target.checked })} />
                  The other way round
                </label>
              </Row>
              {draft.how === "turns" && draft.along !== SHAFT && (
                <Row>
                  {AXES.map((axis, n) => (
                    <Figure
                      key={axis}
                      label={`Line goes through ${axis}, in mm`}
                      value={draft.at[n] ?? ""}
                      change={(value) => change({ at: draft.at.with(n, value) })}
                    />
                  ))}
                </Row>
              )}
              <Row>
                <Field id={`${id}-motor`} label="Driven by">
                  <Choose
                    id={`${id}-motor`}
                    className={select}
                    value={draft.motor}
                    onChange={(e) => change({ motor: e.target.value })}
                  >
                    <option value="">{leads ? `No motor: moves with ${leads.name}` : "No motor, only by hand"}</option>
                    {motors(project).map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </Choose>
                </Field>
                {draft.motor && (
                  <>
                    <Figure
                      label="As drawn, the motor is at, in °"
                      value={draft.stands}
                      change={(stands) => change({ stands })}
                    />
                    <Figure
                      label={`For each degree of the motor, in ${unit}`}
                      value={draft.ratio}
                      change={(ratio) => change({ ratio })}
                    />
                  </>
                )}
              </Row>
              {motor && (
                <p className="text-muted-foreground">
                  {nameOf(draft.motor)} goes from {motor[0]}° to {motor[1]}°. openform cannot know which way round the
                  one that you have goes, so compare it with the slider below.
                </p>
              )}
              <Row>
                <Figure label={`Goes from, in ${unit}`} value={draft.lowest} change={(lowest) => change({ lowest })} />
                <Figure label={`Goes to, in ${unit}`} value={draft.highest} change={(highest) => change({ highest })} />
              </Row>
              <p className="text-muted-foreground">
                0 is as it is drawn. Leave an end empty when it is not decided yet.
              </p>
              {pose && ends && (
                <Field id={`${id}-see`} label={`See it move: ${shown}`}>
                  <input
                    id={`${id}-see`}
                    type="range"
                    className="w-full max-w-72"
                    min={ends[0]}
                    max={ends[1]}
                    step="any"
                    value={at ?? 0}
                    aria-valuetext={shown}
                    onChange={(e) => setTo(Number(e.target.value))}
                  />
                </Field>
              )}
            </>
          )}
          {typed && "wrong" in made && <p className="text-status-clash">{made.wrong}</p>}
          {!readOnly && (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" variant="outline" disabled={!typed || "wrong" in made}>
                Save how it is held
              </Button>
              {typed && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setTyped(undefined);
                    setTo(undefined);
                  }}
                >
                  Leave it as it was
                </Button>
              )}
            </div>
          )}
        </fieldset>
      </form>
    </details>
  );
}

const Row = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-start gap-3">{children}</div>
);

const Field = ({ id, label, children }: { id: string; label: string; children: ReactNode }) => (
  <div className="grid gap-1">
    <Label htmlFor={id}>{label}</Label>
    {children}
  </div>
);

function Figure({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  const id = useId();
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        type="number"
        step="any"
        className="w-28 font-mono"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </Field>
  );
}
