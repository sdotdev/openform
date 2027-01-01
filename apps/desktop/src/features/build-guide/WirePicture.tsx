// One wire of a step: its two parts with their pins where they sit, and the wire going from pin to pin.
// Drawn from the project's own parts, pins and wires, so it shows what is in the model and no more.
import type { Part, Pin, Project, Wire } from "@openform/contracts";
import { motion, useReducedMotion } from "motion/react";
import { visible } from "../../sessions/visible";
import { onPhoto, photoOf } from "../../wiring/part-photos";
import { fitted, isUno, PartClose } from "./PartShape";
import { real, wireColour } from "./paint";

const WIDTH = 640;
const HEIGHT = 300;
/** The room for one part, and the room in it for its pins. */
const BOARD = { width: 260, height: 240, x: 200, y: 150 };

/**
 * Where to draw each pin, from the middle of its part: as the pins sit on it, seen from the side they
 * spread the most over. Where a place is not known they stand in a row, in the part's own order.
 */
export function laid(pins: readonly Pin[], part?: Part): { pin: Pin; x: number; y: number }[] {
  const photo = photoOf(part);
  if (photo) return onPhoto(pins, photo).pins;
  const places = pins.flatMap((p) => (p.place.state === "known" ? [p.place.at_mm] : []));
  if (places.length < pins.length) {
    const gap = Math.min(40, BOARD.y / Math.max(1, pins.length - 1));
    return pins.map((pin, at) => ({ pin, x: 0, y: (at - (pins.length - 1) / 2) * gap }));
  }
  const ends = [0, 1, 2].map((axis) => {
    const values = places.map((p) => p[axis as 0 | 1 | 2]);
    return { axis: axis as 0 | 1 | 2, low: Math.min(...values), high: Math.max(...values) };
  });
  // The two widest, in the order x, y, z, so that the drawing is not mirrored.
  const [across, up] = [...ends]
    .sort((a, b) => b.high - b.low - (a.high - a.low))
    .slice(0, 2)
    .sort((a, b) => a.axis - b.axis) as [(typeof ends)[number], (typeof ends)[number]];
  const scale = Math.min(BOARD.x / (across.high - across.low || 1), BOARD.y / (up.high - up.low || 1), 16);
  return pins.map((pin, at) => ({
    pin,
    x: ((places[at] as [number, number, number])[across.axis] - (across.low + across.high) / 2) * scale,
    y: ((up.low + up.high) / 2 - (places[at] as [number, number, number])[up.axis]) * scale,
  }));
}

/** How much larger a board with close pins is drawn. */
const ZOOM = 2.4;

interface End {
  name: string;
  part: Part | undefined;
  pin: string;
}

function end(project: Project, at: Wire["from"]): End {
  const instance = project.instances.find((i) => i.id === at.instance_id);
  const part = project.parts.find((p) => p.id === instance?.part_id);
  return { name: instance?.name ?? at.instance_id, part, pin: at.pin_id };
}

export function WirePicture({ project, wire: id }: { project: Project; wire: string }) {
  const still = useReducedMotion();
  const wire = project.wires.find((w) => w.id === id);
  if (!wire) return null;
  const ends = [end(project, wire.from), end(project, wire.to)] as const;
  const sides = ([0, 1] as const).map((side) => {
    const middle = { x: side === 0 ? 8 + BOARD.width / 2 : WIDTH - 8 - BOARD.width / 2, y: HEIGHT / 2 };
    const part = ends[side].part;
    const drawn = fitted(part, laid(part?.pins ?? [], part));
    // The Uno's pins stand too close to tell apart: it is shown large round the one that is meant.
    const wanted = part && isUno(part) ? drawn.find((p) => p.pin.id === ends[side].pin) : undefined;
    const size = wanted ? ZOOM : 1;
    const [dx, dy] = wanted ? [-wanted.x * size, -wanted.y * size] : [0, 0];
    const pins = drawn.map((p) => ({ ...p, x: middle.x + dx + p.x * size, y: middle.y + dy + p.y * size }));
    const on = pins.find((p) => p.pin.id === ends[side].pin);
    return {
      middle,
      drawn,
      size,
      dx,
      dy,
      pins,
      on: on ?? { ...middle, pin: undefined },
      label: on?.pin.label ?? ends[side].pin,
    };
  });
  const [one, two] = sides as [(typeof sides)[number], (typeof sides)[number]];
  // It arches over the middle, so that it is not lost among the pins.
  const path = `M ${one.on.x} ${one.on.y} C ${WIDTH / 2} ${one.on.y - 60}, ${WIDTH / 2} ${two.on.y - 60}, ${two.on.x} ${two.on.y}`;
  const colour = wireColour(wire.colour);
  const loop = { duration: 2.8, times: [0, 0.5, 1], repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" as const };
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="size-full min-h-0"
      role="img"
      aria-label={`Connect ${ends[0].name} pin ${one.label} to ${ends[1].name} pin ${two.label}${wire.colour ? `, ${wire.colour} wire` : ""}.`}
    >
      {sides.map((side, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: there are two, and they never move.
        <g key={at}>
          <rect
            x={side.middle.x - BOARD.width / 2}
            y={(HEIGHT - BOARD.height) / 2}
            width={BOARD.width}
            height={BOARD.height}
            rx={16}
            fill="var(--card)"
            stroke="var(--border)"
          />
          {ends[at as 0 | 1].part && (
            <svg
              aria-hidden="true"
              x={side.middle.x - BOARD.width / 2}
              y={(HEIGHT - BOARD.height) / 2}
              width={BOARD.width}
              height={BOARD.height}
              viewBox={`${-BOARD.width / 2} ${-BOARD.height / 2} ${BOARD.width} ${BOARD.height}`}
              // Cut to the card, the board's own name would be half a word.
              className={side.size > 1 ? "[&_[data-name]]:hidden" : undefined}
            >
              <g transform={`translate(${side.dx} ${side.dy}) scale(${side.size})`}>
                <PartClose project={project} part={ends[at as 0 | 1].part as Part} at={side.drawn} />
              </g>
            </svg>
          )}
          <text x={side.middle.x} y={20} textAnchor="middle" fontSize={15} fontWeight={500} fill="var(--foreground)">
            {visible(ends[at as 0 | 1].name).slice(0, 28)}
          </text>
        </g>
      ))}
      {/* An edge round it, so that black and white are seen on any ground. */}
      <path d={path} fill="none" stroke={real("grey")} strokeWidth={9} strokeLinecap="round" opacity={0.9} />
      <motion.path
        d={path}
        fill="none"
        stroke={colour}
        strokeWidth={6}
        strokeLinecap="round"
        initial={still ? false : { pathLength: 0 }}
        animate={still ? {} : { pathLength: [0, 1, 1] }}
        transition={loop}
      />
      {/* The plug at the end of the wire as it goes to its pin. */}
      {!still && (
        <motion.rect
          width={22}
          height={14}
          rx={3}
          x={-11}
          y={-7}
          fill={colour}
          style={{ offsetPath: `path("${path}")` }}
          animate={{ offsetDistance: ["0%", "100%", "100%"] }}
          transition={loop}
        />
      )}
      {/* The two pins, ringed and named, over everything. */}
      {sides.map((side, at) => {
        const under = side.on.y > HEIGHT / 2;
        const name = visible(side.label);
        const wide = name.length * 13 + 20;
        const level = under ? HEIGHT - 26 : 50;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above.
          <g key={at}>
            {/* A light edge, so that a black wire's ring is seen. */}
            <circle cx={side.on.x} cy={side.on.y} r={13} fill="none" stroke={real("white")} strokeWidth={2} />
            <circle cx={side.on.x} cy={side.on.y} r={10} fill="none" stroke={colour} strokeWidth={4} />
            {/* The name at the card's edge, clear of the part and of the pins beside it. */}
            <path
              d={`M ${side.on.x} ${side.on.y + (under ? 13 : -13)} V ${level}`}
              stroke={real("white")}
              strokeWidth={2}
            />
            <g transform={`translate(${side.on.x} ${level})`}>
              <rect x={-wide / 2} y={-16} width={wide} height={32} rx={8} fill="var(--foreground)" />
              <text y={7} textAnchor="middle" fontSize={20} fontWeight={700} fill="var(--background)">
                {name}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}
