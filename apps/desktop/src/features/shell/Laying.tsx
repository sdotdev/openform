// Wires and requirements that come while an agent is at work are drawn in by a cursor,
// one after another, in whichever view holds them. The 3D model has its own (Builders).
import type { Project } from "@openform/contracts";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { Role } from "./activity";
import { Hand } from "./Hand";

interface New {
  selector: string;
  agent: Role;
  words: string;
}

const held = (project: Project): [string, New][] => [
  ...project.wires.map((w): [string, New] => [
    w.id,
    { selector: `[data-wire="${CSS.escape(w.id)}"]`, agent: "electronics", words: "Wiring" },
  ]),
  ...project.requirements.map((r): [string, New] => [
    r.id,
    { selector: `[data-made="${CSS.escape(r.id)}"]`, agent: "software", words: "Writing" },
  ]),
];

const EACH_MS = 500;
/** Those not on screen by now are let be: the user is looking at something else. */
const WAITS_MS = 20_000;

/** Draws it in, and gives where the cursor goes from and to. */
function draw(found: Element, ms: number) {
  const lines = found.querySelectorAll<SVGPolylineElement>("polyline");
  const line = lines[1];
  if (line) {
    const length = line.getTotalLength();
    const matrix = line.getScreenCTM();
    for (const one of lines)
      one.animate(
        [
          { strokeDasharray: `${length}`, strokeDashoffset: length },
          { strokeDasharray: `${length}`, strokeDashoffset: 0 },
        ],
        {
          duration: ms,
          fill: "backwards",
        },
      );
    return (share: number) => {
      const at = line.getPointAtLength(length * share);
      return matrix ? new DOMPoint(at.x, at.y).matrixTransform(matrix) : at;
    };
  }
  found.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], {
    duration: ms,
    fill: "backwards",
  });
  const box = found.getBoundingClientRect();
  return (share: number) => ({ x: box.left + box.width * share, y: box.top + box.height / 2 });
}

export function Laying({
  project,
  side,
  working,
}: {
  project: Project;
  side: RefObject<HTMLElement | null>;
  working: boolean;
}) {
  const [at, setAt] = useState<{ x: number; y: number; agent: Role; words: string }>();
  const seen = useRef<{ project: string; ids: Set<string> }>(undefined);
  const queue = useRef<(New & { since: number })[]>([]);
  const worked = useRef(0);
  if (working) worked.current = Date.now();

  useEffect(() => {
    const all = held(project);
    const before = seen.current?.project === project.manifest.id ? seen.current.ids : undefined;
    seen.current = { project: project.manifest.id, ids: new Set(all.map(([id]) => id)) };
    if (!before) queue.current = [];
    else if (Date.now() - worked.current < 15_000 && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      for (const [id, made] of all) if (!before.has(id)) queue.current.push({ ...made, since: Date.now() });
  }, [project]);

  useEffect(() => {
    let frame = 0;
    let now: { from: number; ms: number; at: ReturnType<typeof draw>; made: New } | undefined;
    const tick = setInterval(() => {
      if (now || !queue.current.length) return;
      queue.current = queue.current.filter((q) => Date.now() - q.since < WAITS_MS);
      const next = queue.current.findIndex((q) => side.current?.querySelector(q.selector)?.checkVisibility());
      const [made] = next < 0 ? [] : queue.current.splice(next, 1);
      const found = made && side.current?.querySelector(made.selector);
      if (!made || !found) return;
      found.scrollIntoView({ block: "nearest" });
      // Quicker when many wait.
      const ms = Math.max(150, EACH_MS - queue.current.length * 20);
      now = { from: performance.now(), ms, at: draw(found, ms), made };
      const step = (time: number) => {
        if (!now) return;
        const share = Math.min(1, Math.max(0, (time - now.from) / now.ms));
        const { x, y } = now.at(share);
        setAt({ x, y, agent: now.made.agent, words: now.made.words });
        if (share < 1) frame = requestAnimationFrame(step);
        else {
          now = undefined;
          if (!queue.current.length) setAt(undefined);
        }
      };
      frame = requestAnimationFrame(step);
    }, 60);
    return () => {
      clearInterval(tick);
      cancelAnimationFrame(frame);
    };
  }, [side]);

  if (!at) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50">
      <Hand {...at} />
    </div>
  );
}
