// The picture of the wiring. Where the project may change, a wire is made in it: drag from a pin to another,
// or choose one and then the other, with the pointer or with the keys.

import type { Project, Wire } from "@openform/contracts";
import type { WireCheck } from "@openform/twin";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Look } from "./colours";
import { judged, nextPin, type Way, type Would } from "./connect";
import { type Picture, type PinBox, short } from "./layout";
import { type Net, type PinKey, pinKey } from "./nets";
import { pictureOf } from "./pictures";

/** What the drawing lights: whole nets, and the pins that a problem is about. */
export interface Lit {
  nets: ReadonlySet<Net["id"]>;
  pieces: ReadonlySet<string>;
  pins: ReadonlySet<PinKey>;
}

export const stroke = (look: Look) => ({
  stroke: `var(--wire-${look.colour})`,
  ...(look.dash && { strokeDasharray: look.dash }),
});

/** How near the pointer has to come to a pin to be taken to it, in the drawing's own lengths. */
const SNAP = 22;
/** What is said of the pins, for those who have not been told. */
export const HOW = "Drag from one pin to another, or click one and then the other.";

export interface Connect {
  now: WireCheck["problems"];
  /** A wire is being saved. No other is begun until the project has it, as it is judged by what is there. */
  busy: boolean;
  /** Hears of the two pins that were joined. */
  make: (from: PinKey, to: PinKey) => void;
  /** Hears that another wire was begun. */
  begin: () => void;
}

/** Something that stands at a pin, over the drawing. */
export interface At {
  pin: PinKey;
  what: ReactNode;
}

export function Drawing({
  project,
  picture,
  looks,
  netOf,
  lit,
  pick,
  chosen = [],
  connect,
  at,
  zoom,
}: {
  project: Project;
  picture: Picture;
  looks: ReadonlyMap<Wire["id"], Look>;
  netOf: ReadonlyMap<PinKey, Net["id"]>;
  lit?: Lit;
  pick: (net: Net["id"]) => void;
  /** The ends of a wire that is being added. */
  chosen?: PinKey[];
  /** Absent where the project cannot change. A click on a pin then picks its net. */
  connect?: Connect;
  /** Shown beside a pin while no wire is being made. */
  at?: At;
  /** How large, of the drawing's own size. Without it, it takes the width it is given. */
  zoom?: number;
}) {
  const { width, height } = picture;
  const svg = useRef<SVGSVGElement>(null);
  const dots = useId();
  const [start, setFrom] = useState<PinKey>();
  const [over, setOver] = useState<PinKey>();
  const [pointer, setPointer] = useState<[number, number]>();
  /** The pin that the keys are on. */
  const [on, setOn] = useState<PinKey>();
  /** The press that is down now, and whether it began the wire. */
  const press = useRef<{ began: boolean }>(undefined);

  const pins = useMemo(
    () =>
      new Map<PinKey, PinBox & { words: string }>(
        picture.pieces.flatMap((piece) =>
          piece.pins.map((pin) => [
            pinKey({ instance_id: piece.id, pin_id: pin.id }),
            { ...pin, words: `${piece.name} ${pin.label}` },
          ]),
        ),
      ),
    [picture],
  );
  // A pin that is gone ends what was begun at it.
  const from = start && connect && pins.has(start) ? start : undefined;
  const now = connect?.now;
  // Worked out once for a begun wire, and not at every move of the pointer.
  const would = useMemo(
    () => (from && now ? judged(project, picture, from, now) : new Map<PinKey, Would>()),
    [project, picture, from, now],
  );
  const stop = () => {
    setFrom(undefined);
    setOver(undefined);
    setPointer(undefined);
  };
  const begin = (key: PinKey) => {
    if (!connect || connect.busy) return;
    connect.begin();
    setFrom(key);
    setOver(undefined);
    setPointer(undefined);
  };
  const finish = (to: PinKey) => {
    if (!from || !connect || would.get(to)?.no) return;
    stop();
    connect.make(from, to);
  };

  // Escape ends it wherever the keyboard is, and so does letting go outside of the drawing.
  useEffect(() => {
    if (!from) return;
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setFrom(undefined);
    };
    const up = (e: globalThis.PointerEvent) => {
      if (press.current && !svg.current?.contains(e.target as Node)) setFrom(undefined);
      press.current = undefined;
    };
    addEventListener("keydown", key, true);
    addEventListener("pointerup", up);
    return () => {
      removeEventListener("keydown", key, true);
      removeEventListener("pointerup", up);
    };
  }, [from]);

  /** Where the pointer is, in the drawing's lengths, and the pin that it means. */
  const found = (e: PointerEvent): { point?: [number, number]; pin?: PinKey } => {
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pin]");
    const matrix = svg.current?.getScreenCTM?.()?.inverse();
    const point = matrix && new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix);
    let pin = under?.getAttribute("data-pin") ?? undefined;
    if (!pin && point) {
      let nearest = SNAP;
      for (const [key, box] of pins) {
        const far = Math.hypot(box.x - point.x, box.y - point.y);
        if (far < nearest) [pin, nearest] = [key, far];
      }
    }
    return { ...(point && { point: [point.x, point.y] }), ...(pin && { pin }) };
  };

  const down = (e: PointerEvent) => {
    if (!connect || e.button !== 0) return;
    const { pin } = found(e);
    if (!from && !pin) return;
    // No words get marked by the drag.
    e.preventDefault();
    press.current = { began: !from };
    if (!from && pin) begin(pin);
  };
  const move = (e: PointerEvent) => {
    if (!from) return;
    const { point, pin } = found(e);
    setPointer(point);
    setOver(pin === from ? undefined : pin);
  };
  const up = (e: PointerEvent) => {
    const was = press.current;
    press.current = undefined;
    if (!from || !was) return;
    const { pin } = found(e);
    if (pin === from) {
      // The click that began it leaves it open. A second one on the same pin ends it.
      if (!was.began) stop();
    } else if (pin) finish(pin);
    else stop();
  };

  const keys = (e: KeyboardEvent, key: PinKey) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!from) begin(key);
      else if (key === from) stop();
      else finish(key);
      return;
    }
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const next = nextPin(picture, key, e.key as Way);
    svg.current?.querySelector<SVGGElement>(`[data-pin='${CSS.escape(next)}']`)?.focus();
  };
  const focus = (key: PinKey) => {
    setOn(key);
    if (!from) return;
    setPointer(undefined);
    setOver(key === from ? undefined : key);
  };
  // One pin is in the order of the Tab key, and the arrows lead to the others.
  const first = on && pins.has(on) ? on : pins.keys().next().value;

  // A piece in the picture is always one of the project's, with its part.
  const partOf = (piece: string) => {
    const of = project.instances.find((i) => i.id === piece)?.part_id;
    return project.parts.find((p) => p.id === of) as Project["parts"][number];
  };
  // Those that are lit go on top.
  const wires = picture.wires
    .map((line) => ({ ...line, net: netOf.get(pinKey(line.wire.from)) ?? "" }))
    .sort((a, b) => Number(lit?.nets.has(a.net) ?? 0) - Number(lit?.nets.has(b.net) ?? 0));
  const dim = (on: boolean | undefined) => (lit && !on && !from ? 0.25 : 1);

  const begun = from ? pins.get(from) : undefined;
  const target = over ? pins.get(over) : undefined;
  const there = over ? would.get(over) : undefined;
  const end: [number, number] | undefined = target && !there?.no ? [target.x, target.y] : pointer;
  const says: At | undefined = from
    ? {
        pin: over ?? from,
        what:
          over && target ? (
            <Tip
              title={`${begun?.words} to ${target.words}`}
              lines={there?.no ? [there.no] : (there?.brings ?? [])}
              {...(!there?.no && there?.brings.length && { lead: "This would bring a new problem:" })}
            />
          ) : (
            <Tip title={`From ${begun?.words}`} lines={["Choose the other pin. Esc stops."]} />
          ),
      }
    : at;

  return (
    <div className="relative">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the pins take keys, and the list under it picks nets. */}
      <svg
        ref={svg}
        {...(connect && { onPointerDown: down, onPointerMove: move, onPointerUp: up })}
        onClick={(e) => {
          if (from) return;
          const at = e.target as Element;
          if (connect && at.closest("[data-pin]")) return;
          const net = at.closest("[data-net]")?.getAttribute("data-net");
          if (net) pick(net);
        }}
        role={connect ? "group" : "img"}
        aria-label={`${count(picture.pieces.length, "piece")} and ${count(project.wires.length, "wire")}. ${
          connect ? `${HOW} With the keys: arrows move between pins, and Enter chooses one. ` : ""
        }The list "What is joined" says the same in words.`}
        viewBox={`-8 -8 ${width + 16} ${height + 16}`}
        // Shrinks to what is there, but never so far that the words cannot be read, or a pin be hit.
        style={
          zoom
            ? { width: (width + 16) * zoom, height: (height + 16) * zoom }
            : { width: "100%", minWidth: (width + 16) * (connect ? 1 : 0.85), maxWidth: width + 16 }
        }
        className="block text-[13px] select-none"
      >
        {/* The patch of dots that the cards elsewhere have in their corner. */}
        <defs>
          <pattern id={`${dots}-dot`} width={4} height={4} patternUnits="userSpaceOnUse">
            <path d="M2 0h2v2H2zM0 2h2v2H0z" fill="var(--primary)" />
          </pattern>
          <radialGradient id={`${dots}-fade`} cx={1} cy={1} r={0.75}>
            <stop offset={0} stopColor="white" />
            <stop offset={1} stopColor="white" stopOpacity={0} />
          </radialGradient>
          <mask id={`${dots}-corner`} maskContentUnits="objectBoundingBox">
            <rect width={1} height={1} fill={`url(#${dots}-fade)`} />
          </mask>
        </defs>
        {wires.map(({ id, points, net }) => {
          const look = looks.get(id);
          const on = lit?.nets.has(net);
          const path = points.map((p) => p.join(",")).join(" ");
          return (
            <g
              key={id}
              data-wire={id}
              {...(on && { "data-lit": "" })}
              opacity={dim(on)}
              data-net={net}
              className="cursor-pointer"
            >
              {/* The panel's own colour around each wire shows which one goes over the other. */}
              <polyline points={path} fill="none" stroke="var(--card)" strokeWidth={on ? 5.5 : 4} />
              <polyline points={path} fill="none" strokeWidth={on ? 3.5 : 2} {...(look && stroke(look))} />
              <polyline points={path} fill="none" stroke="transparent" strokeWidth={12} />
            </g>
          );
        })}
        {picture.pieces.map((piece) => (
          <g key={piece.id} data-piece={piece.id} opacity={dim(lit?.pieces.has(piece.id))}>
            <title>{piece.name}</title>
            <rect x={piece.x} y={piece.y} width={piece.width} height={piece.height} rx={12} fill="var(--muted)" />
            <rect
              x={piece.x}
              y={piece.y}
              width={piece.width}
              height={piece.height}
              rx={12}
              fill={`url(#${dots}-dot)`}
              mask={`url(#${dots}-corner)`}
              opacity={0.55}
              pointerEvents="none"
            />
            <text x={piece.x + piece.width / 2} y={piece.y + 19} textAnchor="middle" fill="var(--ink)" fontWeight={600}>
              {short(piece.name)}
            </text>
            {piece.look && (
              <image
                href={pictureOf(piece.look.drawn, partOf(piece.id))}
                x={piece.look.x}
                y={piece.look.y}
                width={piece.look.width}
                height={piece.look.height}
              />
            )}
            {piece.pins.map((pin) => {
              const key = pinKey({ instance_id: piece.id, pin_id: pin.id });
              const net = netOf.get(key) ?? "";
              const marked = !from && lit?.pins.has(key);
              const left = pin.side === "left";
              const w = from && key !== from ? would.get(key) : undefined;
              const state = !from ? undefined : key === from ? "from" : w?.no ? "no" : w?.brings.length ? "warn" : "ok";
              return (
                <g
                  key={pin.id}
                  data-pin={key}
                  {...(marked && { "data-lit": "" })}
                  {...(state && { "data-state": state })}
                  data-net={net}
                  className="group cursor-crosshair outline-none"
                  opacity={state === "no" ? 0.35 : 1}
                  {...(connect && {
                    role: "button",
                    "aria-label": `${piece.name} ${pin.label}`,
                    ...(state === "from" && { "aria-pressed": true }),
                    ...(state === "no" && { "aria-disabled": true }),
                    tabIndex: key === first ? 0 : -1,
                    onKeyDown: (e: KeyboardEvent) => keys(e, key),
                    onFocus: () => focus(key),
                  })}
                >
                  {!connect && <title>{`${piece.name} ${pin.label}`}</title>}
                  <rect
                    x={left ? pin.x - 8 : piece.x + piece.width / 2}
                    y={pin.y - 12}
                    width={piece.width / 2 + 8}
                    height={24}
                    rx={6}
                    fill="transparent"
                    className={connect ? "group-hover:fill-accent group-focus-visible:fill-accent" : ""}
                  />
                  {(chosen.includes(key) || state === "from") && (
                    <circle cx={pin.x} cy={pin.y} r={9} fill="none" stroke="var(--status-info)" strokeWidth={2.5} />
                  )}
                  {/* A ring as well as the light, so that it shows without colour. */}
                  {marked && (
                    <circle cx={pin.x} cy={pin.y} r={9} fill="none" stroke="var(--status-clash)" strokeWidth={2.5} />
                  )}
                  {state === "ok" && (
                    <circle cx={pin.x} cy={pin.y} r={7} fill="none" stroke="var(--status-info)" strokeWidth={1.5} />
                  )}
                  {/* Broken, so that it differs without colour too. */}
                  {state === "warn" && (
                    <circle
                      cx={pin.x}
                      cy={pin.y}
                      r={7}
                      fill="none"
                      stroke="var(--status-warn)"
                      strokeWidth={1.5}
                      strokeDasharray="3 2"
                    />
                  )}
                  <circle cx={pin.x} cy={pin.y} r={4} fill="var(--ink)" />
                  {connect && (
                    <circle
                      cx={pin.x}
                      cy={pin.y}
                      r={8}
                      fill="none"
                      strokeWidth={2}
                      className="stroke-transparent group-hover:stroke-ring group-focus-visible:stroke-ring"
                    />
                  )}
                  <text
                    x={pin.x + (left ? 12 : -12)}
                    y={pin.y + 4.5}
                    textAnchor={left ? "start" : "end"}
                    fill="var(--foreground)"
                  >
                    {short(pin.label)}
                  </text>
                </g>
              );
            })}
          </g>
        ))}
        {begun && end && (
          <line
            data-preview
            x1={begun.x}
            y1={begun.y}
            x2={end[0]}
            y2={end[1]}
            stroke={there?.brings.length ? "var(--status-warn)" : "var(--status-info)"}
            strokeWidth={2.5}
            strokeDasharray="6 4"
            strokeLinecap="round"
            pointerEvents="none"
          />
        )}
      </svg>
      {says && (
        <Beside svg={svg} pin={says.pin} passive={!!from}>
          {says.what}
        </Beside>
      )}
    </div>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Tip({ title, lead, lines }: { title: string; lead?: string; lines: string[] }) {
  return (
    <div role="status" className="grid gap-1">
      <p className="font-medium">{title}</p>
      {lead && <p>{lead}</p>}
      {lines.map((line) => (
        <p key={line} className="text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}

/** A small card under a pin, kept inside the drawing. It scrolls with it. */
function Beside({
  svg,
  pin,
  passive,
  children,
}: {
  svg: { current: SVGSVGElement | null };
  pin: PinKey;
  /** It only says something, and lets the pointer through. */
  passive: boolean;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  // Every time, as the drawing may have changed its size or its order.
  useLayoutEffect(() => {
    const [root, box] = [svg.current, card.current];
    const dot = root?.querySelector(`[data-pin='${CSS.escape(pin)}'] circle[r="4"]`);
    const holder = box?.parentElement;
    if (!root || !box || !dot || !holder) return;
    const [at, of] = [dot.getBoundingClientRect(), holder.getBoundingClientRect()];
    const room = holder.clientWidth - box.offsetWidth;
    box.style.left = `${Math.max(0, Math.min(at.x - of.x - box.offsetWidth / 2, room))}px`;
    const below = at.bottom - of.y + 16;
    const above = at.y - of.y - box.offsetHeight - 16;
    // Above the pin where the window ends under it, as long as there is room.
    const cut = at.bottom + 16 + box.offsetHeight > window.innerHeight;
    box.style.top = `${cut && above >= 0 ? above : below}px`;
  });
  useEffect(() => {
    if (!passive) card.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [passive]);
  return (
    <div
      ref={card}
      data-beside
      className={`absolute z-10 w-72 max-w-full rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg ${
        passive ? "pointer-events-none" : ""
      }`}
    >
      {children}
    </div>
  );
}
