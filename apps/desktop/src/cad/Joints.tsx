// The joints beside the model: each one can be slid or dragged through its way, and stops
// before something is in the way. Only to see it: nothing is saved.
import type { Joint, JointAt, Project, Quantity } from "@openform/contracts";
import { Button, Input } from "@openform/ui";
import {
  Pause as PauseIcon,
  Play as PlayIcon,
  RotateCcw as RotateCcwIcon,
  SlidersHorizontal as SlidersHorizontalIcon,
} from "@openform/ui/icons";
import { useEffect, useRef, useState } from "react";
import { AskAbout } from "../guide/Point";
import { useCad } from "./context";
import type { Mesh } from "./files";
import { hitText, type Range } from "./swing";

const NONE: Range[] = [];
/** Once there and back, in ms. */
const SWEEP_MS = 4000;

interface Found {
  ranges: Range[];
  open: string[];
  of: [Project, Record<string, Mesh>, readonly JointAt[]];
}

/** How far each joint gets with the others where they are. Empty until it is worked out. */
export function useRanges(project: Project, meshes: Record<string, Mesh>, now: readonly JointAt[]) {
  const cad = useCad();
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    if (!cad) return;
    const stop = new AbortController();
    const keep = (ranges: Range[], open: string[]) =>
      stop.signal.aborted || setFound({ ranges, open, of: [project, meshes, now] });
    cad.swing(project, meshes, now, stop.signal).then(
      ({ ranges, open }) => keep(ranges, open),
      (error) => {
        if (stop.signal.aborted) return;
        console.error(error);
        // Without an answer nothing is offered to drag, which is better than a way that is not checked.
        keep(NONE, []);
      },
    );
    return () => stop.abort();
  }, [cad, project, meshes, now]);
  // An answer about an earlier pose or design is shown, but nothing moves by it.
  const current = found?.of[0] === project && found.of[1] === meshes && found.of[2] === now;
  return { ranges: found?.ranges ?? NONE, open: found?.open ?? [], current };
}

export function Joints({
  project,
  ranges,
  open,
  pose,
  move,
  letGo,
  reset,
}: {
  project: Project;
  ranges: Range[];
  /** Pieces that are not checked. */
  open: string[];
  pose: readonly JointAt[];
  move: (joint: string, to: number) => void;
  letGo: () => void;
  reset: () => void;
}) {
  const [playing, setPlaying] = useState<string>();
  const [limiting, setLimiting] = useState<string>();
  const step = useRef({ move, ranges });
  step.current = { move, ranges };
  useEffect(() => {
    if (!playing) return;
    const range = step.current.ranges.find((r) => r.joint.id === playing);
    if (!range) return;
    const [low, high] = range.free;
    // It sets off from where it is now.
    const share = high > low ? (Math.min(high, Math.max(low, from.current)) - low) / (high - low) : 0;
    const offset = Math.acos(1 - 2 * share) / (2 * Math.PI);
    let frame = 0;
    let start: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const turn = offset + (now - start) / SWEEP_MS;
      step.current.move(playing, low + ((high - low) * (1 - Math.cos(turn * 2 * Math.PI))) / 2);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const from = useRef(0);
  const stop = () => {
    if (!playing) return;
    setPlaying(undefined);
    letGo();
  };

  return (
    <details className="absolute bottom-2 left-2 max-h-[55%] w-60 overflow-auto rounded-xl bg-card p-2 text-xs" open>
      <summary className="cursor-pointer font-medium">Joints</summary>
      <ul className="mt-1 grid grid-cols-1 gap-2">
        {ranges.map((range) => {
          const { joint, turns, lowest, highest, free, hits } = range;
          const at = pose.find((p) => p.joint_id === joint.id)?.position ?? 0;
          const unit = turns ? "°" : " mm";
          const shown = `${Math.round(at)}${unit}`;
          const hit = hits[0];
          return (
            <li key={joint.id} className="grid grid-cols-1 gap-0.5">
              <div className="flex items-center gap-1">
                <label htmlFor={`joint-${joint.id}`} className="min-w-0 flex-1 truncate">
                  {joint.name}
                </label>
                <span className="text-muted-foreground tabular-nums">{shown}</span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6 rounded-full"
                  aria-label={playing === joint.id ? `Stop ${joint.name}` : `Play ${joint.name}`}
                  aria-pressed={playing === joint.id}
                  onClick={() => {
                    if (playing) stop();
                    if (playing === joint.id) return;
                    from.current = at;
                    setPlaying(joint.id);
                  }}
                >
                  {playing === joint.id ? <PauseIcon aria-hidden /> : <PlayIcon aria-hidden />}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6 rounded-full"
                  aria-label={`Where ${joint.name} stops`}
                  aria-expanded={limiting === joint.id}
                  onClick={() => setLimiting(limiting === joint.id ? undefined : joint.id)}
                >
                  <SlidersHorizontalIcon aria-hidden />
                </Button>
                <AskAbout icon subject={{ record: "joint", id: joint.id, pose }} />
              </div>
              <input
                id={`joint-${joint.id}`}
                type="range"
                min={lowest}
                max={highest}
                step={1}
                value={at}
                aria-valuetext={shown}
                onChange={(e) => {
                  setPlaying(undefined);
                  move(joint.id, Number(e.target.value));
                }}
                onPointerUp={letGo}
                onKeyUp={letGo}
              />
              {project.joints.some((j) => j.follows?.joint === joint.id) && (
                <p className="text-muted-foreground">
                  Also moves{" "}
                  {project.joints
                    .filter((j) => j.follows?.joint === joint.id)
                    .map((j) => `${j.name} (×${Number(j.follows?.ratio.toFixed(3))})`)
                    .join(", ")}
                  .
                </p>
              )}
              {limiting === joint.id && <Limits joint={joint} done={() => setLimiting(undefined)} />}
              {hit && (
                <p className="text-status-warn">
                  Free from {Math.round(free[0])}
                  {unit} to {Math.round(free[1])}
                  {unit}. {hitText(project, range, hit)}.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {open.length > 0 && (
        <p className="mt-1 text-status-warn">
          Not checked, as its shape does not close:{" "}
          {open.map((id) => project.instances.find((i) => i.id === id)?.name).join(", ")}.
        </p>
      )}
      {pose.some((p) => p.position) && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-1 rounded-full"
          onClick={() => {
            setPlaying(undefined);
            reset();
          }}
        >
          <RotateCcwIcon aria-hidden />
          Back to as drawn
        </Button>
      )}
    </details>
  );
}

function Limits({ joint, done }: { joint: Joint; done: () => void }) {
  const cad = useCad();
  const { moves } = joint;
  const said = (q: Quantity | undefined) => (q?.state === "known" ? String(q.number) : "");
  const [lowest, setLowest] = useState(moves.motion === "fixed" ? "" : said(moves.lowest));
  const [highest, setHighest] = useState(moves.motion === "fixed" ? "" : said(moves.highest));
  const [wrong, setWrong] = useState<string>();
  const unit = moves.motion === "turns" ? "°" : "mm";
  if (!cad) return null;
  return (
    <form
      className="flex flex-wrap items-end gap-1"
      onSubmit={async (e) => {
        e.preventDefault();
        const why = await cad.setLimits(joint.id, lowest, highest);
        setWrong(why);
        if (!why) done();
      }}
    >
      {(
        [
          ["From", lowest, setLowest],
          ["To", highest, setHighest],
        ] as const
      ).map(([label, value, change]) => (
        <label key={label} htmlFor={`${label}-${joint.id}`} className="grid gap-0.5">
          {label}, {unit}
          <Input
            id={`${label}-${joint.id}`}
            type="number"
            step="any"
            className="h-7 w-20 font-mono text-xs"
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      ))}
      <Button type="submit" size="sm" className="rounded-full">
        Save
      </Button>
      {wrong && (
        <p role="alert" className="w-full text-status-warn">
          {wrong}
        </p>
      )}
    </form>
  );
}
