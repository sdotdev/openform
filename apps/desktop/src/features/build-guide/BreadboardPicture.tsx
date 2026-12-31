// The breadboard as far as one step: what is in, and what goes in now, moving.
import type { GuideStep, Part, Project } from "@openform/contracts";
import { motion, useReducedMotion } from "motion/react";
import { visible } from "../../sessions/visible";
import { type Hole, holeName, jumperHole, layout, stands } from "./breadboard";
import { isUno, PartShape, type Point } from "./PartShape";
import { real, wireColour } from "./paint";
import { laid } from "./WirePicture";

const P = 22;
const LEFT = 30;
const forever = { duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" as const };

const x = (column: number) => LEFT + column * P;

/** A board too wide for the breadboard: as it is where it has a drawing, else its outline. */
function BoardHere({ part, name, x, at }: { part: Part; name: string; x: number; at: readonly Point[] }) {
  if (isUno(part)) return <PartShape part={part} at={at} />;
  return (
    <g>
      <rect x={x - 140} y={10} width={280} height={210} rx={14} fill={real("teal")} />
      <text x={x} y={121} textAnchor="middle" fontSize={20} fontWeight={600} fill={real("white")}>
        {visible(name)}
      </text>
      {at.map((p) => (
        <circle key={p.pin.id} cx={p.x} cy={p.y} r={4.5} fill={real("black")} />
      ))}
    </g>
  );
}

export function BreadboardPicture({
  project,
  steps,
  at,
}: {
  project: Project;
  steps: readonly GuideStep[];
  at: number;
}) {
  const still = useReducedMotion();
  const { placed, columns } = layout(project, steps);
  const tried = steps.slice(0, at + 1).filter((s) => s.step.breadboard);
  const now = steps[at]?.step;
  const inPieces = new Set<string>(tried.flatMap((s) => s.step.pieces ?? []));
  const newPieces = new Set<string>(now?.pieces ?? []);
  const newWires = new Set<string>(now?.wires ?? []);
  const wires = [...new Set(tried.flatMap((s) => s.step.wires ?? []))].flatMap(
    (id) => project.wires.find((w) => w.id === id) ?? [],
  );

  // Boards too wide for the breadboard stand above it.
  const boards = [...new Set(wires.flatMap((w) => [w.from.instance_id, w.to.instance_id]))].flatMap((id) => {
    const instance = project.instances.find((i) => i.id === id);
    const part = project.parts.find((p) => p.id === instance?.part_id);
    return instance && part && stands(part) ? [{ instance, part }] : [];
  });
  const above = boards.length > 0 ? 250 : 40;
  const y = ({ row }: Hole) => above + 30 + row * P + (row > 4 ? P : 0);
  const width = Math.max(x(columns - 1) + LEFT, boards.length * 340);
  const height = y({ column: 0, row: 9 }) + 40;

  const taken = new Set(placed.flatMap((p) => p.pins.map((h) => `${h.column}:${h.row}`)));
  const end = (instance: string, pin: string): { x: number; y: number; name: string } | undefined => {
    const board = boards.findIndex((b) => b.instance.id === instance);
    if (board >= 0) {
      const found = laid(boards[board]?.part.pins ?? []).find((p) => p.pin.id === pin);
      return found && { x: 170 + board * 340 + found.x, y: 115 + found.y, name: found.pin.label };
    }
    const hole = placed.find((p) => p.instance.id === instance)?.pins.find((p) => p.pin.id === pin);
    if (!hole) return undefined;
    const into = jumperHole(hole, taken);
    return { x: x(into.column), y: y(into), name: holeName(into) };
  };
  const jumpers = wires.flatMap((wire) => {
    const from = end(wire.from.instance_id, wire.from.pin_id);
    const to = end(wire.to.instance_id, wire.to.pin_id);
    return from && to ? [{ wire, from, to }] : [];
  });
  const goingIn = placed.filter((p) => newPieces.has(p.instance.id));
  const said = [
    ...goingIn.map(
      (p) =>
        `${visible(p.instance.name)} into ${p.pins.map((h) => `${visible(h.pin.label)} ${holeName(h)}`).join(", ")}`,
    ),
    ...jumpers
      .filter((j) => newWires.has(j.wire.id))
      .map((j) => `${j.wire.colour ?? ""} jumper from ${visible(j.from.name)} to ${visible(j.to.name)}`),
  ];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="size-full min-h-64 rounded-2xl bg-muted/50"
      role="img"
      aria-label={`On the breadboard: ${said.join(". ") || "as built so far"}.`}
    >
      {boards.map((b, i) => (
        <g key={b.instance.id}>
          <BoardHere
            part={b.part}
            name={b.instance.name}
            x={170 + i * 340}
            at={laid(b.part.pins).map((p) => ({ pin: p.pin, x: 170 + i * 340 + p.x, y: 115 + p.y }))}
          />
        </g>
      ))}
      <rect
        x={6}
        y={above}
        width={x(columns - 1) + LEFT - 12}
        height={height - above - 8}
        rx={14}
        fill={real("board")}
      />
      {Array.from({ length: columns }, (_, column) =>
        Array.from({ length: 10 }, (_, row) => (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: the holes never move.
            key={`${column}:${row}`}
            x={x(column) - 3}
            y={y({ column, row }) - 3}
            width={6}
            height={6}
            rx={1.5}
            fill={real("hole")}
          />
        )),
      )}
      {["a", "e", "f", "j"].map((name, i) => (
        <text
          key={name}
          x={14}
          y={y({ column: 0, row: [0, 4, 5, 9][i] as number }) + 4}
          textAnchor="middle"
          fontSize={11}
          fill={real("hole")}
        >
          {name}
        </text>
      ))}
      {Array.from({ length: columns }, (_, column) => column)
        .filter((c) => c === 0 || (c + 1) % 5 === 0)
        .map((c) => (
          <text key={c} x={x(c)} y={above + 16} textAnchor="middle" fontSize={11} fill={real("hole")}>
            {c + 1}
          </text>
        ))}
      {placed
        .filter((p) => inPieces.has(p.instance.id))
        .map((p) => {
          const fresh = newPieces.has(p.instance.id) && !still;
          return (
            <motion.g
              // A new element for each step, so that its movement starts again.
              key={`${p.instance.id}:${fresh}`}
              animate={fresh ? { y: [-60, 0, 0] } : {}}
              transition={{ ...forever, times: [0, 0.45, 1] }}
            >
              <PartShape part={p.part} at={p.pins.map((h) => ({ pin: h.pin, x: x(h.column), y: y(h) }))} />
            </motion.g>
          );
        })}
      {jumpers.map(({ wire, from, to }) => {
        const fresh = newWires.has(wire.id);
        const lift = Math.min(from.y, to.y) - 40;
        const d = `M ${from.x} ${from.y} C ${from.x} ${lift}, ${to.x} ${lift}, ${to.x} ${to.y}`;
        const move = fresh && !still;
        return (
          <g key={`${wire.id}:${fresh}`} opacity={fresh || newWires.size === 0 ? 1 : 0.65}>
            {/* An edge round it, so that black and white are seen on any ground. */}
            {["white", ""].map((edge) => (
              <motion.path
                key={edge}
                d={d}
                fill="none"
                stroke={edge ? real("grey") : wireColour(wire.colour)}
                strokeWidth={edge ? 8 : 5}
                strokeLinecap="round"
                animate={move ? { pathLength: [0, 1, 1] } : {}}
                transition={{ ...forever, times: [0, 0.55, 1] }}
              />
            ))}
          </g>
        );
      })}
      {/* Where the new ones go, named. */}
      {jumpers
        .filter((j) => newWires.has(j.wire.id))
        .flatMap((j) => [j.from, j.to].map((e, side) => ({ ...e, key: `${j.wire.id}:${side}` })))
        .map((e) => (
          <g key={e.key} transform={`translate(${e.x} ${e.y + 20})`}>
            <rect x={-20} y={-11} width={40} height={22} rx={6} fill={real("black")} />
            <text y={5} textAnchor="middle" fontSize={14} fontWeight={700} fill={real("white")}>
              {visible(e.name)}
            </text>
          </g>
        ))}
    </svg>
  );
}
