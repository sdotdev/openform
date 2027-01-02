// What hands do in a step, acted out with the step's own wires, colours and pins.
import type { HandAction, Part, Project, Wire } from "@openform/contracts";
import { entryOf } from "@openform/library";
import { jumperCm } from "@openform/twin";
import { motion, useReducedMotion } from "motion/react";
import { visible } from "../../sessions/visible";
import { lookOf } from "../../wiring/looks";
import { fitted, PartClose, socketAt } from "./PartShape";
import { real, wireColour } from "./paint";
import { laid } from "./WirePicture";

const forever = { duration: 2.6, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" as const };

const SAYS = {
  cut: "Cut",
  strip: "Strip the ends",
  solder: "Solder",
  cover: "Cover",
  plug: "Plug in",
  unplug: "Unplug",
  test: "Try it",
} as const;

function partAt(project: Project, id: string) {
  const instance = project.instances.find((i) => i.id === id);
  const part = project.parts.find((p) => p.id === instance?.part_id);
  return { instance, part };
}

/**
 * The part's pins where they are soldered: a light's are the far ends of its legs, away from the
 * plastic that an iron would melt.
 */
function jointsOf(part: Part | undefined) {
  const pins = fitted(part, laid(part?.pins ?? [], part));
  return part && lookOf(part)?.drawn === "led" ? pins.map((p) => ({ ...p, y: p.y + 48 })) : pins;
}

/** A battery holder as it is soldered: empty, since a wire on a filled one is live. */
function EmptyHolder({ cells }: { cells: number }) {
  const slot = 150 / cells;
  return (
    <g>
      <rect x={-100} y={-95} width={200} height={170} rx={10} fill={real("black")} stroke={real("grey")} />
      {Array.from({ length: cells }, (_, at) => (
        <rect
          // biome-ignore lint/suspicious/noArrayIndexKey: as many as the holder takes, in order.
          key={at}
          x={-85}
          y={-85 + at * slot}
          width={170}
          height={slot - 6}
          rx={8}
          fill="none"
          stroke={real("grey")}
          strokeDasharray="6 5"
        />
      ))}
      <text y={-105} textAnchor="middle" fontSize={16} fill="var(--foreground)">
        No batteries in yet
      </text>
    </g>
  );
}

/** The piece's pins where they are soldered, one of them ringed. */
function Board({ project, id, pin }: { project: Project; id: string; pin?: string | undefined }) {
  const { instance, part } = partAt(project, id);
  const pins = jointsOf(part);
  const on = pins.find((p) => p.pin.id === pin);
  // "battery-4aa" and "battery-2x18650" are holders; a 9 V battery is not.
  const cells = Number(/^battery-(\d)(?:aa|x)/.exec((part && entryOf(part)?.id) ?? "")?.[1] ?? 0);
  return (
    <g>
      {cells > 0 ? (
        <>
          <EmptyHolder cells={cells} />
          {pins.map((p) => (
            <g key={p.pin.id}>
              <path d={`M ${p.x} 75 V ${p.y}`} stroke={real(p.pin.label === "+" ? "red" : "black")} strokeWidth={4} />
              <circle cx={p.x} cy={p.y} r={5} fill={real("solder")} stroke={real("black")} />
            </g>
          ))}
        </>
      ) : (
        part && <PartClose project={project} part={part} at={pins} />
      )}
      <text x={-190} y={-135} textAnchor="middle" fontSize={18} fontWeight={600} fill="var(--foreground)">
        {visible(instance?.name ?? "")}
      </text>
      {on && (
        <g>
          <circle cx={on.x} cy={on.y} r={13} fill="none" stroke={real("white")} strokeWidth={4} />
          <rect x={on.x - 30} y={on.y - 48} width={60} height={28} rx={7} fill={real("black")} />
          <text x={on.x} y={on.y - 29} textAnchor="middle" fontSize={18} fontWeight={700} fill={real("white")}>
            {visible(on.pin.label)}
          </text>
        </g>
      )}
    </g>
  );
}

function Wires({
  wires,
  says = [],
  strip,
  still,
}: {
  wires: readonly Wire[];
  /** What is written beside each bar. */
  says?: readonly string[];
  strip: boolean;
  still: boolean;
}) {
  const gap = Math.min(60, 260 / Math.max(1, wires.length));
  return (
    <>
      {wires.map((wire, i) => {
        const y = 160 - ((wires.length - 1) * gap) / 2 + i * gap;
        const colour = wireColour(wire.colour);
        return (
          <g key={wire.id}>
            <line
              x1={120}
              y1={y}
              x2={strip ? 472 : 520}
              y2={y}
              stroke={real("grey")}
              strokeWidth={21}
              strokeLinecap="round"
            />
            {strip && <line x1={470} y1={y} x2={520} y2={y} stroke={real("copper")} strokeWidth={6} />}
            <line
              x1={120}
              y1={y}
              x2={strip ? 472 : 520}
              y2={y}
              stroke={colour}
              strokeWidth={14}
              strokeLinecap="round"
            />
            {says[i] && (
              <text x={538} y={y + 6} fontSize={17} fontWeight={700} fill="var(--foreground)">
                {says[i]}
              </text>
            )}
            {strip && (
              // The sleeve coming off the end.
              <motion.rect
                x={470}
                y={y - 7}
                width={50}
                height={14}
                fill={colour}
                animate={still ? { x: 60 } : { x: [20, 20, 60, 60], opacity: [1, 1, 1, 0] }}
                transition={{ ...forever, times: [0, 0.35, 0.75, 1] }}
              />
            )}
          </g>
        );
      })}
    </>
  );
}

/** How long, marked over the wires as on a drawing. */
function Length({ from, to, says }: { from: number; to: number; says: string }) {
  return (
    <g>
      <path
        d={`M ${from} 14 V 34 M ${to} 14 V 34 M ${from} 24 H ${to}`}
        stroke="var(--foreground)"
        strokeWidth={3}
        fill="none"
      />
      <text x={(from + to) / 2} y={14} textAnchor="middle" fontSize={18} fontWeight={700} fill="var(--foreground)">
        {says}
      </text>
    </g>
  );
}

/** Soldering in four moves, on one clock that the picture and its words share. */
const SOLDER = { duration: 8, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" as const };
const MOVES = ["Hold", "Heat both", "Feed solder", "Let cool"];

function Moves({ still }: { still: boolean }) {
  return (
    <g>
      {MOVES.map((move, at) => {
        const x = 80 + at * 160;
        const [on, off] = [at / 4, (at + 1) / 4];
        return (
          <motion.g
            key={move}
            animate={still ? {} : { opacity: [0.35, 0.35, 1, 1, 0.35, 0.35] }}
            transition={{
              ...SOLDER,
              times: [0, Math.max(0, on - 0.01), on, off - 0.01, Math.min(1, off), 1],
            }}
          >
            <text x={x} y={338} textAnchor="middle" fontSize={19} fontWeight={700} fill="var(--foreground)">
              {at + 1} {move}
            </text>
          </motion.g>
        );
      })}
    </g>
  );
}

/** A clip of a helping hand, holding a thing still. */
function Clip({ x, y }: { x: number; y: number }) {
  return (
    <g stroke={real("grey")} strokeWidth={7} strokeLinecap="round" fill="none">
      {/* Two jaws closed round it, on a stalk. */}
      <path d={`M ${x} ${y + 26} L ${x - 12} ${y + 8} V ${y - 8} M ${x} ${y + 26} L ${x + 12} ${y + 8} V ${y - 8}`} />
      <path d={`M ${x} ${y + 26} V ${y + 62} m -18 0 h 36`} />
    </g>
  );
}

/** Something with wheels is tried on the floor: its remote's 2 is held, and it drives off. */
function Drive({ still }: { still: boolean }) {
  return (
    <>
      <rect x={60} y={50} width={110} height={220} rx={20} fill={real("black")} />
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((key) => {
        const x = 85 + ((key - 1) % 3) * 30;
        const y = 90 + Math.floor((key - 1) / 3) * 40;
        return (
          <g key={key}>
            <circle cx={x} cy={y} r={12} fill={key === 2 ? real("red") : real("grey")} />
            <text x={x} y={y + 5} textAnchor="middle" fontSize={14} fill="#fff">
              {key}
            </text>
          </g>
        );
      })}
      <text x={115} y={300} textAnchor="middle" fontSize={20} fill="var(--foreground)">
        Hold 2
      </text>
      <motion.g animate={still ? {} : { x: [0, 120, 120] }} transition={{ ...forever, times: [0, 0.85, 1] }}>
        {[250, 380].map((x) => (
          <g key={x}>
            <circle cx={x} cy={220} r={34} fill={real("black")} />
            <circle cx={x} cy={220} r={13} fill={real("yellow")} />
          </g>
        ))}
        <rect x={215} y={185} width={210} height={14} rx={4} fill={real("grey")} />
        <rect x={250} y={150} width={90} height={35} rx={4} fill={real("black")} />
        {/* The distance sensor at the front, on its servo. */}
        <rect x={388} y={160} width={24} height={25} rx={3} fill={real("blue")} />
        <rect x={394} y={122} width={16} height={38} rx={3} fill={real("blue")} />
        <circle cx={412} cy={132} r={7} fill={real("solder")} />
        <circle cx={412} cy={150} r={7} fill={real("solder")} />
      </motion.g>
      <path d="M 200 258 H 600" stroke="var(--foreground)" strokeWidth={3} strokeLinecap="round" />
    </>
  );
}

export function HandPicture({
  project,
  action,
  wires: ids,
}: {
  project: Project;
  action: HandAction;
  wires: readonly string[];
}) {
  const still = useReducedMotion() ?? false;
  const own = ids.flatMap((id) => project.wires.find((w) => w.id === id) ?? []);
  // With none named, all of the product's.
  const wires = own.length > 0 ? own : project.wires;
  // To be cut: wires of one colour and length are one bar, with how many.
  const alike = new Map<string, { wire: Wire; cm: number; count: number }>();
  for (const wire of action.do === "cut" ? wires : []) {
    const cm = jumperCm(project, wire) ?? 0;
    const key = `${wire.colour ?? ""} ${cm}`;
    alike.set(key, { wire, cm, count: (alike.get(key)?.count ?? 0) + 1 });
  }
  const cuts = [...alike.values()].map(({ cm, count }) => (cm ? `${count}× ${cm} cm` : `${count}×`));
  const spoken = [...alike.values()].map(({ wire }, i) => `${cuts[i]} ${wire.colour ?? ""}`.trim()).join(", ");
  const end =
    action.do === "solder" ? own.flatMap((w) => [w.from, w.to]).find((e) => e.instance_id === action.at) : undefined;
  return (
    <svg
      viewBox={action.do === "solder" ? "0 0 640 350" : action.do.endsWith("plug") ? "-150 0 790 320" : "0 0 640 320"}
      className="size-full min-h-64 rounded-2xl bg-muted/50"
      role="img"
      aria-label={action.do === "cut" ? `Cut ${spoken}.` : `${SAYS[action.do]}.`}
    >
      {action.do === "cut" && (
        <>
          <Wires wires={[...alike.values()].map((a) => a.wire)} says={cuts} strip={false} still={still} />
          {action.cm !== undefined && <Length from={120} to={520} says={`${action.cm} cm`} />}
          {/* Scissors coming down onto them, and closing there. */}
          <motion.g
            animate={still ? { y: 135 } : { y: [50, 135, 135, 50] }}
            transition={{ ...forever, times: [0, 0.3, 0.8, 1] }}
          >
            <path
              d="M 380 -10 L 420 40 M 420 -10 L 380 40"
              stroke="var(--foreground)"
              strokeWidth={7}
              strokeLinecap="round"
            />
            <circle cx={377} cy={-20} r={11} fill="none" stroke="var(--foreground)" strokeWidth={6} />
            <circle cx={423} cy={-20} r={11} fill="none" stroke="var(--foreground)" strokeWidth={6} />
          </motion.g>
        </>
      )}
      {action.do === "strip" && (
        <>
          <Wires wires={wires} strip still={still} />
          <Length from={470} to={520} says="5 mm" />
        </>
      )}
      {action.do === "solder" && (
        <g transform="translate(320 180)">
          <Board project={project} id={action.at} pin={end?.pin_id} />
          {(() => {
            const pin = jointsOf(partAt(project, action.at).part).find((p) => p.pin.id === end?.pin_id);
            const [px, py] = [pin?.x ?? 0, pin?.y ?? 0];
            return (
              <>
                <Clip x={px - 70} y={py + 16} />
                <Clip x={px + 26} y={py + 8} />
                <motion.g
                  animate={still ? {} : { x: [-160, 0, 0], y: [50, 0, 0] }}
                  transition={{ ...SOLDER, times: [0, 0.18, 1] }}
                >
                  <path
                    d={`M ${px} ${py} q -60 10 -170 80`}
                    fill="none"
                    stroke={real("grey")}
                    strokeWidth={13}
                    strokeLinecap="round"
                  />
                  <path
                    d={`M ${px} ${py} q -60 10 -170 80`}
                    fill="none"
                    stroke={wireColour(own[0]?.colour)}
                    strokeWidth={9}
                    strokeLinecap="round"
                  />
                </motion.g>
                {/* Heat-shrink goes onto the wire first, well away from the joint. */}
                <rect
                  x={px - 135}
                  y={py + 34}
                  width={44}
                  height={22}
                  rx={5}
                  transform={`rotate(-28 ${px - 113} ${py + 45})`}
                  fill={real("black")}
                  stroke={real("white")}
                  strokeWidth={2}
                />
                {/* The solder, fed into the joint from the other side. */}
                <motion.path
                  d={`M ${px} ${py} l 40 36 q 30 26 90 30`}
                  fill="none"
                  stroke={real("solder")}
                  strokeWidth={4}
                  animate={still ? {} : { opacity: [0, 0, 1, 1, 0] }}
                  transition={{ ...SOLDER, times: [0, 0.49, 0.53, 0.64, 0.68] }}
                />
                <motion.circle
                  cx={px}
                  cy={py}
                  r={11}
                  fill={real("solder")}
                  animate={still ? {} : { scale: [0, 0, 1, 1], opacity: [0, 0, 1, 1] }}
                  transition={{ ...SOLDER, times: [0, 0.54, 0.72, 1] }}
                />
                {/* Heat rising off the joint, before any solder comes. */}
                <motion.path
                  d={`M ${px - 14} ${py - 20} q -8 -10 0 -20 M ${px + 2} ${py - 22} q -8 -10 0 -20`}
                  fill="none"
                  stroke={real("orange")}
                  strokeWidth={4}
                  animate={still ? {} : { opacity: [0, 0, 1, 0, 1, 0, 0] }}
                  transition={{ ...SOLDER, times: [0, 0.28, 0.33, 0.39, 0.45, 0.5, 1] }}
                />
                {/* The shine of a good joint, once it is left alone. */}
                <motion.path
                  d={`M ${px - 24} ${py + 8} l -14 6 M ${px - 18} ${py - 18} l -12 -10 M ${px + 4} ${py + 22} l 2 15`}
                  stroke={real("white")}
                  strokeWidth={4}
                  strokeLinecap="round"
                  animate={still ? {} : { opacity: [0, 0, 1, 1] }}
                  transition={{ ...SOLDER, times: [0, 0.78, 0.84, 1] }}
                />
                {/* The iron: tip, shaft, handle. */}
                <motion.g
                  animate={still ? { x: 30, y: -30 } : { x: [90, 90, 0, 0, 90, 90], y: [-60, -60, 0, 0, -60, -60] }}
                  transition={{ ...SOLDER, times: [0, 0.22, 0.28, 0.75, 0.82, 1] }}
                >
                  <line
                    x1={px + 4}
                    y1={py - 4}
                    x2={px + 60}
                    y2={py - 50}
                    stroke={real("solder")}
                    strokeWidth={8}
                    strokeLinecap="round"
                  />
                  <line
                    x1={px + 60}
                    y1={py - 50}
                    x2={px + 130}
                    y2={py - 108}
                    stroke={real("blue")}
                    strokeWidth={24}
                    strokeLinecap="round"
                  />
                </motion.g>
              </>
            );
          })()}
        </g>
      )}
      {action.do === "solder" && <Moves still={still} />}
      {action.do === "cover" &&
        wires.slice(0, 4).map((wire, i) => {
          const y = 70 + i * 62;
          return (
            <g key={wire.id}>
              <line x1={90} y1={y} x2={300} y2={y} stroke={real("grey")} strokeWidth={21} strokeLinecap="round" />
              <line
                x1={90}
                y1={y}
                x2={300}
                y2={y}
                stroke={wireColour(wire.colour)}
                strokeWidth={14}
                strokeLinecap="round"
              />
              {/* The wire's copper and the part's leg, side by side, with solder over both. */}
              <line x1={300} y1={y + 3} x2={385} y2={y + 3} stroke={real("copper")} strokeWidth={6} />
              <line x1={325} y1={y - 3} x2={550} y2={y - 3} stroke={real("solder")} strokeWidth={6} />
              <ellipse cx={355} cy={y} rx={34} ry={11} fill={real("solder")} />
              <path d={`M 338 ${y - 5} h 24`} stroke={real("white")} strokeWidth={3} strokeLinecap="round" />
              <motion.rect
                y={y - 17}
                width={120}
                height={34}
                rx={6}
                fill={real("black")}
                stroke={real("white")}
                strokeWidth={2}
                animate={still ? { x: 290 } : { x: [130, 130, 290, 290], scaleY: [1, 1, 1, 0.65] }}
                transition={{ ...forever, duration: 4, times: [0, 0.3, 0.6, 0.8] }}
              />
              <motion.path
                d={`M 330 ${y + 44} q -8 -10 0 -20 M 355 ${y + 44} q -8 -10 0 -20 M 380 ${y + 44} q -8 -10 0 -20`}
                fill="none"
                stroke={real("orange")}
                strokeWidth={4}
                animate={still ? {} : { opacity: [0, 0, 1, 0] }}
                transition={{ ...forever, duration: 4, times: [0, 0.6, 0.75, 1] }}
              />
            </g>
          );
        })}
      {(action.do === "plug" || action.do === "unplug") &&
        (() => {
          const id = action.do === "plug" ? action.into : action.from;
          const move = action.do === "plug" ? [-70, 0, 0] : [0, -70, -70];
          const { instance, part } = partAt(project, id);
          const pins = fitted(part, laid(part?.pins ?? [], part));
          const socket = socketAt(part, pins);
          // The board large and near the middle, with the plug's tip just inside its socket.
          const size = 1.5;
          const [left, top] = [380, 170];
          const x = left + size * socket.x + 8;
          const y = top + size * socket.y;
          const tall = size * socket.tall;
          return (
            <>
              <text x={left} y={55} textAnchor="middle" fontSize={20} fontWeight={600} fill="var(--foreground)">
                {visible(instance?.name ?? "")}
              </text>
              <g transform={`translate(${left} ${top}) scale(${size})`}>
                {part && <PartClose project={project} part={part} at={pins} />}
              </g>
              {/* The computer the cable comes from. */}
              <rect
                x={-138}
                y={90}
                width={96}
                height={66}
                rx={6}
                fill={real("black")}
                stroke={real("grey")}
                strokeWidth={4}
              />
              <rect x={-150} y={160} width={120} height={16} rx={5} fill={real("grey")} />
              <text x={-90} y={205} textAnchor="middle" fontSize={20} fontWeight={600} fill="var(--foreground)">
                Computer
              </text>
              <rect x={-30} y={161} width={18} height={14} rx={2} fill={real("black")} stroke={real("grey")} />
              <motion.path
                fill="none"
                stroke={real("grey")}
                strokeWidth={14}
                initial={false}
                animate={{ d: (still ? [0] : move).map((by) => `M -14 168 C 40 168 0 ${y} ${x - 88 + by} ${y}`) }}
                transition={{ ...forever, times: still ? [0] : [0, 0.6, 1] }}
              />
              <motion.g animate={still ? { x: 0 } : { x: move }} transition={{ ...forever, times: [0, 0.6, 1] }}>
                <rect
                  x={x - 88}
                  y={y - tall * 0.7}
                  width={58}
                  height={tall * 1.4}
                  rx={8}
                  fill={real("black")}
                  stroke={real("grey")}
                />
                <rect x={x - 30} y={y - tall / 2} width={30} height={tall} rx={3} fill={real("solder")} />
              </motion.g>
            </>
          );
        })()}
      {action.do === "test" && <Drive still={still} />}
    </svg>
  );
}
