// What hands do in a step, acted out with the step's own wires, colours and pins.
import type { HandAction, Project, Wire } from "@openform/contracts";
import { motion, useReducedMotion } from "motion/react";
import { visible } from "../../sessions/visible";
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

/** The piece's pins where they sit, one of them ringed. */
function Board({ project, id, pin }: { project: Project; id: string; pin?: string | undefined }) {
  const { instance, part } = partAt(project, id);
  const pins = fitted(part, laid(part?.pins ?? []));
  const on = pins.find((p) => p.pin.id === pin);
  return (
    <g>
      {part && <PartClose project={project} part={part} at={pins} />}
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

function Wires({ wires, strip, still }: { wires: readonly Wire[]; strip: boolean; still: boolean }) {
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
  const led = project.parts.find((p) => p.settings.colour?.kind === "word");
  const ledColour = led?.settings.colour?.kind === "word" ? real(led.settings.colour.value) : real("red");
  const end =
    action.do === "solder" ? own.flatMap((w) => [w.from, w.to]).find((e) => e.instance_id === action.at) : undefined;
  return (
    <svg
      viewBox="0 0 640 320"
      className="size-full min-h-64 rounded-2xl bg-muted/50"
      role="img"
      aria-label={`${SAYS[action.do]}.`}
    >
      {action.do === "cut" && (
        <>
          <Wires wires={wires} strip={false} still={still} />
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
      {action.do === "strip" && <Wires wires={wires} strip still={still} />}
      {action.do === "solder" && (
        <g transform="translate(320 180)">
          <Board project={project} id={action.at} pin={end?.pin_id} />
          {(() => {
            const pin = fitted(partAt(project, action.at).part, laid(partAt(project, action.at).part?.pins ?? [])).find(
              (p) => p.pin.id === end?.pin_id,
            );
            const [px, py] = [pin?.x ?? 0, pin?.y ?? 0];
            return (
              <>
                <motion.g
                  animate={still ? {} : { x: [-160, 0, 0], y: [50, 0, 0] }}
                  transition={{ ...forever, times: [0, 0.3, 1] }}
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
                  transition={{ ...forever, times: [0, 0.4, 0.5, 0.8, 1] }}
                />
                <motion.circle
                  cx={px}
                  cy={py}
                  r={11}
                  fill={real("solder")}
                  animate={still ? {} : { scale: [0, 0, 1, 1], opacity: [0, 0, 1, 1] }}
                  transition={{ ...forever, times: [0, 0.55, 0.75, 1] }}
                />
                {/* The iron: tip, shaft, handle. */}
                <motion.g
                  animate={still ? { x: 30, y: -30 } : { x: [60, 0, 0, 60], y: [-40, 0, 0, -40] }}
                  transition={{ ...forever, times: [0, 0.25, 0.85, 1] }}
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
      {action.do === "cover" &&
        wires.slice(0, 4).map((wire, i) => {
          const y = 70 + i * 62;
          return (
            <g key={wire.id}>
              <line x1={90} y1={y} x2={320} y2={y} stroke={real("grey")} strokeWidth={21} strokeLinecap="round" />
              <line
                x1={90}
                y1={y}
                x2={320}
                y2={y}
                stroke={wireColour(wire.colour)}
                strokeWidth={14}
                strokeLinecap="round"
              />
              <line x1={320} y1={y} x2={550} y2={y} stroke={real("solder")} strokeWidth={6} />
              <circle cx={322} cy={y} r={11} fill={real("solder")} />
              <motion.rect
                y={y - 17}
                width={80}
                height={34}
                rx={6}
                fill={real("black")}
                stroke={real("white")}
                strokeWidth={2}
                animate={still ? { x: 285 } : { x: [150, 285, 285, 285], scaleY: [1, 1, 0.65, 0.65] }}
                transition={{ ...forever, times: [0, 0.45, 0.75, 1] }}
              />
              <motion.path
                d={`M 305 ${y + 44} q -8 -10 0 -20 M 325 ${y + 44} q -8 -10 0 -20 M 345 ${y + 44} q -8 -10 0 -20`}
                fill="none"
                stroke={real("orange")}
                strokeWidth={4}
                animate={still ? {} : { opacity: [0, 0, 1, 0] }}
                transition={{ ...forever, times: [0, 0.45, 0.6, 1] }}
              />
            </g>
          );
        })}
      {(action.do === "plug" || action.do === "unplug") &&
        (() => {
          const id = action.do === "plug" ? action.into : action.from;
          const move = action.do === "plug" ? [-70, 0, 0] : [0, -70, -70];
          const { instance, part } = partAt(project, id);
          const pins = fitted(part, laid(part?.pins ?? []));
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
              <motion.g animate={still ? { x: 0 } : { x: move }} transition={{ ...forever, times: [0, 0.6, 1] }}>
                <path d={`M -80 ${y} H ${x - 88}`} stroke={real("grey")} strokeWidth={14} />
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
      {action.do === "test" && (
        <>
          <circle cx={180} cy={170} r={80} fill={real("black")} />
          <motion.circle
            cx={180}
            cy={170}
            r={48}
            fill={real("grey")}
            animate={still ? {} : { scale: [1, 0.85, 0.85, 1] }}
            transition={{ ...forever, times: [0, 0.15, 0.85, 1] }}
          />
          <motion.circle
            cx={460}
            cy={140}
            r={90}
            fill={ledColour}
            animate={still ? { opacity: 0.3 } : { opacity: [0, 0.45, 0, 0.45, 0, 0.45, 0] }}
            transition={forever}
          />
          <path d="M 440 280 V 180 M 480 280 V 180" stroke={real("solder")} strokeWidth={6} />
          <path d="M 420 190 V 140 a 40 40 0 0 1 80 0 v 50 z" fill={ledColour} />
          <text x={180} y={290} textAnchor="middle" fontSize={20} fill="var(--foreground)">
            Hold
          </text>
        </>
      )}
    </svg>
  );
}
