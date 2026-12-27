import type { Drawing } from "@openform/contracts";
import { type PointerEvent, type SVGProps, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentCharacter } from "../AgentCharacter";
import {
  type Agent,
  activityOf,
  type Crew,
  nameOf,
  type PartOfFile,
  type PlacedDrawing,
  partAt,
  type Vec3,
} from "../crew";
import { useReducedMotion, useShownBefore } from "../motion";
import {
  centreOf,
  circleOutline,
  markerLoop,
  type Placed,
  type Pt,
  placeAround,
  smooth,
  type ToPlace,
} from "./geometry";
import type { PartsSurface } from "./surface";

/** The author id for marks made by the person using the app. No agent id can be empty. */
export const YOU = "";

export interface CrewOverlayProps {
  crew: Crew;
  surface: PartsSurface;
  /** Marks made by the person. The app decides who receives them. */
  yourDrawings?: readonly PlacedDrawing[];
  /** "look" leaves the pointer to the viewer underneath. */
  tool?: "look" | "point" | "draw";
  onDraw?(drawing: Drawing): void;
  /** From `partOfFileIn`. Without it, only events that name a part place a cursor. */
  partOfFile?: PartOfFile | undefined;
  /** Space covered by the app's own controls, in pixels. */
  inset?: { top?: number; right?: number; bottom?: number; left?: number };
}

const RING = 24;

export function CrewOverlay({
  crew,
  surface,
  yourDrawings = [],
  tool = "look",
  onDraw,
  partOfFile,
  inset,
}: CrewOverlayProps) {
  const shownBefore = useShownBefore(crew);
  const slots = useRef(new Map<string, number>());
  const partOf = (id: string) => surface.parts.find((p) => p.id === id && p.outline.length > 0);
  const drawings = [...crew.drawings.values(), ...yourDrawings].filter((d) => partOf(d.drawing.part_id));
  const pointing = [...crew.agents.values()].flatMap((a) => {
    const at = partAt(a, partOfFile);
    const part = at !== undefined && partOf(at);
    return part ? [{ a, part }] : [];
  });

  const marks = drawings.map((d) => ({ ...d, ...shapeOf(d.drawing, surface) }));
  const items: ToPlace[] = [
    ...marks.flatMap((m) =>
      m.drawing.text
        ? [
            {
              id: `label-${m.id}`,
              outline: m.target,
              w: Math.min(214, 34 + m.drawing.text.length * 7.6),
              h: m.drawing.text.length * 7.6 > 180 ? 48 : 30,
              gap: 14,
            },
          ]
        : [],
    ),
    ...pointing.map(({ a, part }) => ({ id: `agent-${a.id}`, outline: part.outline, w: 156, h: 114, gap: 22 })),
  ];
  const area = {
    x: 8 + (inset?.left ?? 0),
    y: 8 + (inset?.top ?? 0),
    w: surface.width - 16 - (inset?.left ?? 0) - (inset?.right ?? 0),
    h: surface.height - 16 - (inset?.top ?? 0) - (inset?.bottom ?? 0),
  };
  const placed = placeAround(
    items,
    area,
    surface.parts.map((p) => p.outline),
    slots.current,
    marks.filter((m) => m.drawing.shape.type !== "outline").map((m) => m.target),
  );
  useEffect(() => {
    slots.current = new Map([...placed].map(([id, p]) => [id, p.slot]));
  });

  return (
    <div className="crew crew-overlay">
      <svg width={surface.width} height={surface.height} aria-hidden>
        {marks.map((m) => {
          const label = placed.get(`label-${m.id}`);
          return (
            <Ink
              key={m.id}
              fresh={m.agentId !== YOU && m.sequence > shownBefore}
              data-tone={m.drawing.tone}
              data-discipline={crew.agents.get(m.agentId)?.discipline}
              data-you={m.agentId === YOU}
            >
              {label && <Line className="crew-leader" d={leader(m.target, label)} />}
              {m.paths.map((d, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a drawing never change order.
                <Line key={i} d={d} />
              ))}
            </Ink>
          );
        })}
      </svg>
      {marks.map((m) => {
        const p = placed.get(`label-${m.id}`);
        return (
          p && (
            <span
              key={m.id}
              className="crew-note"
              data-tone={m.drawing.tone}
              data-discipline={crew.agents.get(m.agentId)?.discipline}
              data-you={m.agentId === YOU}
              style={{ left: p.box.x, top: p.box.y, width: p.box.w, height: p.box.h }}
            >
              <span>{m.drawing.text}</span>
            </span>
          )
        );
      })}
      {pointing.map(({ a, part }) => (
        <Cursor
          key={a.id}
          agent={a}
          partId={part.id}
          doing={activityOf(crew, a)}
          place={placed.get(`agent-${a.id}`)!}
          fresh={(a.pointing?.sequence ?? 0) > shownBefore}
          area={area}
        />
      ))}
      {tool !== "look" && onDraw && <Pen surface={surface} tool={tool} onDraw={onDraw} />}
      <ul className="crew-sr" aria-label="On the parts now">
        {pointing.map(({ a, part }) => (
          <li key={a.id}>
            {a.name} points at {part.label}. {activityOf(crew, a)}
          </li>
        ))}
        {marks.map((m) => (
          <li key={m.id}>
            {m.agentId === YOU ? "You" : nameOf(crew, m.agentId)} marked {partOf(m.drawing.part_id)!.label}
            {m.drawing.text && `: ${m.drawing.text}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Draws itself once if its event came while the view was open. */
function Ink({ fresh, ...rest }: { fresh: boolean } & SVGProps<SVGGElement>) {
  const [draws] = useState(fresh);
  return <g className="crew-ink" data-new={draws} {...rest} />;
}

/** A coloured line over a wider one in the page colour, so it shows on any part. */
function Line({ d, className }: { d: string; className?: string }) {
  return (
    <>
      <path className="crew-ink-under" d={d} pathLength={1} />
      <path className={`crew-ink-line ${className ?? ""}`} d={d} pathLength={1} />
    </>
  );
}

const leader = (target: readonly Pt[], p: Placed) => {
  const to = {
    x: Math.max(p.box.x, Math.min(p.tip.x, p.box.x + p.box.w)),
    y: Math.max(p.box.y, Math.min(p.tip.y, p.box.y + p.box.h)),
  };
  const from = target.length > 2 ? p.tip : centreOf(target);
  return `M${from.x.toFixed(1)} ${from.y.toFixed(1)}L${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
};

/** Turns a drawing into pixel paths, plus the outline its label should sit beside. */
export function shapeOf(d: Drawing, s: PartsSurface): { paths: string[]; target: readonly Pt[] } {
  const at = (p: Vec3) => s.project(d.part_id, p);
  const shape = d.shape;
  switch (shape.type) {
    case "outline": {
      const outline = s.parts.find((p) => p.id === d.part_id)?.outline ?? [];
      return { paths: [markerLoop(outline)], target: outline };
    }
    case "circle": {
      const ring = circleOutline(at(shape.at), RING);
      return { paths: [markerLoop(ring, 0)], target: ring };
    }
    case "stroke": {
      const pts = shape.points.map(at);
      return { paths: [smooth(pts)], target: pts };
    }
    case "arrow":
    case "measure": {
      const [a, b] = [at(shape.from), at(shape.to)];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len];
      const f = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
      const bar = (p: Pt) => `M${f(p.x - uy * 7, p.y + ux * 7)}L${f(p.x + uy * 7, p.y - ux * 7)}`;
      const head = `M${f(b.x - ux * 11 - uy * 7, b.y - uy * 11 + ux * 7)}L${f(b.x, b.y)}L${f(b.x - ux * 11 + uy * 7, b.y - uy * 11 - ux * 7)}`;
      const line = `M${f(a.x, a.y)}L${f(b.x, b.y)}`;
      return { paths: shape.type === "measure" ? [line, bar(a), bar(b)] : [line, head], target: [a, b] };
    }
  }
}

const TRAVEL = 620;
const ease = (t: number) => 1 - (1 - Math.max(0, Math.min(1, t))) ** 3;

/**
 * An agent beside the part it is working on. It travels only when a new event
 * names a different part. Opening the view or turning it puts it there at once. The pointer leads and the character trails behind.
 */
function Cursor({
  agent,
  partId,
  doing,
  place,
  area,
  fresh,
}: {
  fresh: boolean;
  agent: Agent;
  partId: string;
  doing: string;
  place: Placed;
  area: { x: number; y: number; w: number; h: number };
}) {
  const still = useReducedMotion();
  const body = { x: place.box.x + place.box.w / 2, y: place.box.y + 26 };
  const shown = useRef<{ tip: Pt; body: Pt } | null>(null);
  const [trip, setTrip] = useState<{ from: { tip: Pt; body: Pt }; t: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new target starts a trip. The view turning does not.
  useLayoutEffect(() => {
    if (still || !fresh) {
      setTrip(null);
      return;
    }
    // The first time, it comes in from just outside.
    const cx = area.x + area.w / 2;
    const from = shown.current ?? {
      tip: { x: place.tip.x + Math.sign(place.tip.x - cx || 1) * 70, y: place.tip.y - 40 },
      body: { x: body.x + Math.sign(body.x - cx || 1) * 70, y: body.y - 40 },
    };
    setTrip({ from, t: 0 });
    let frame = 0;
    let start = 0;
    const tick = (now: number) => {
      start ||= now;
      const t = (now - start) / TRAVEL;
      setTrip(t < 1.35 ? { from, t } : null);
      if (t < 1.35) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [partId, still]);

  const mix = (a: Pt, b: Pt, k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  const tip = trip ? mix(trip.from.tip, place.tip, ease(trip.t)) : place.tip;
  const at = trip ? mix(trip.from.body, body, ease(trip.t - 0.3)) : body;
  useLayoutEffect(() => {
    shown.current = { tip, body: at };
  });

  const [dx, dy] = [tip.x - at.x, tip.y - at.y];
  const len = Math.hypot(dx, dy) || 1;
  const angle = Math.atan2(dy, dx) * (180 / Math.PI);
  // The trail starts clear of the character and of the words under it.
  const out = Math.max(
    27,
    Math.min(58 / Math.max(0.01, Math.abs(dx / len)), (dy > 0 ? 74 : 27) / Math.max(0.01, Math.abs(dy / len))) *
      (dy > 12 ? 1 : 0),
  );
  const start = { x: at.x + (dx / len) * out, y: at.y + (dy / len) * out };
  const look = useMemo(
    () => ({ x: Math.round((dx / len) * 20) / 20, y: Math.round((dy / len) * 20) / 20 }),
    [dx, dy, len],
  );

  return (
    <div className="crew-cursor" data-cursor={agent.id} data-discipline={agent.discipline} data-status={agent.status}>
      <svg className="crew-cursor-arrow" aria-hidden>
        {len > out + 24 && (
          <path
            className="crew-cursor-tail"
            d={`M${start.x} ${start.y}L${tip.x - (dx / len) * 16} ${tip.y - (dy / len) * 16}`}
          />
        )}
        <path
          className="crew-cursor-head"
          d="M0 0L-21 -9.5Q-17.5 0 -21 9.5Z"
          transform={`translate(${tip.x} ${tip.y}) rotate(${angle})`}
        />
      </svg>
      <div className="crew-cursor-body" style={{ transform: `translate(${at.x}px, ${at.y}px)` }}>
        <AgentCharacter
          discipline={agent.discipline}
          tier={agent.tier}
          status={agent.status}
          look={agent.status === "waiting" ? undefined : look}
          size={agent.tier === "helper" ? 42 : 52}
        />
        <span className="crew-tag">{agent.name}</span>
        <span className="crew-doing">{doing}</span>
      </div>
    </div>
  );
}

/** The part a pen stroke is about: the one most of it touches, or else the one it goes around. */
export function strokeToDrawing(line: readonly Pt[], surface: PartsSurface): Drawing | undefined {
  if (line.length < 3) return;
  const c = centreOf(line);
  const votes = new Map<string, { n: number; at: Vec3 }>();
  const vote = (p: Pt, weight: number) => {
    const hit = surface.pick(p);
    if (hit)
      votes.set(hit.partId, {
        n: (votes.get(hit.partId)?.n ?? 0) + weight,
        at: votes.get(hit.partId)?.at ?? hit.point,
      });
  };
  // The middle counts for a lot, because people circle things.
  vote(c, line.length * 0.6);
  for (const p of line) vote(p, 1);
  const [partId, { at }] = [...votes].sort((a, b) => b[1].n - a[1].n)[0] ?? [undefined, { at: [0, 0, 0] as Vec3 }];
  if (!partId) return;
  return {
    part_id: partId,
    shape: { type: "stroke", points: line.map((p) => surface.lift(partId, p, at)) },
    tone: "agent",
  };
}

/** The person's own pen. */
function Pen({ surface, tool, onDraw }: { surface: PartsSurface; tool: "point" | "draw"; onDraw(d: Drawing): void }) {
  const [line, setLine] = useState<Pt[]>([]);
  const [over, setOver] = useState<string>();
  const where = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const outline = tool === "point" ? surface.parts.find((p) => p.id === over)?.outline : undefined;
  return (
    <svg
      className="crew-pen"
      aria-hidden
      onPointerDown={(e) => {
        const at = where(e);
        if (tool === "point") {
          const hit = surface.pick(at);
          if (hit) onDraw({ part_id: hit.partId, shape: { type: "outline" }, tone: "agent" });
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        setLine([at]);
      }}
      onPointerMove={(e) => {
        const at = where(e);
        if (tool === "point") return setOver(surface.pick(at)?.partId);
        setLine((l) => (l.length && Math.hypot(at.x - l.at(-1)!.x, at.y - l.at(-1)!.y) >= 4 ? [...l, at] : l));
      }}
      onPointerUp={() => {
        const drawing = strokeToDrawing(line, surface);
        setLine([]);
        if (drawing) onDraw(drawing);
      }}
      onPointerCancel={() => setLine([])}
      onPointerLeave={() => setOver(undefined)}
    >
      <rect width="100%" height="100%" fill="transparent" />
      {outline && <path className="crew-pen-hint" d={markerLoop(outline, 6)} />}
      {line.length > 1 && <path className="crew-pen-line" d={smooth(line)} />}
    </svg>
  );
}
