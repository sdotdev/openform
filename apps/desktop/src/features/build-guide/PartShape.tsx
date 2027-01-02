// A part as it looks, drawn over the places of its pins: a light with its legs, a resistor with its
// bands, a button. A board, or a part with no drawing of its own, is its outline with its pins.
import type { Part, Project } from "@openform/contracts";
import { entryOf } from "@openform/library";
import { realColourOf } from "../../twin/colours";
import { bandsOf, lookOf } from "../../wiring/looks";
import { onPhoto, photoOf } from "../../wiring/part-photos";
import { real } from "./paint";

export interface Point {
  pin: { id: string };
  x: number;
  y: number;
}

const DRAWN = ["led", "resistor", "button", "uno"];

/** Whether the part has a shape of its own here. */
export const shaped = (part: Part | undefined) => DRAWN.includes((part && lookOf(part)?.drawn) || "");

/**
 * The Uno as it is, placed by where its pins are drawn: its outline, the USB socket and the power
 * socket at the left, and every pin's printed name. Figures in mm are from its KiCad footprint.
 */
function unoMm(at: readonly Point[]) {
  const d0 = at.find((p) => p.pin.id === "d0");
  const a5 = at.find((p) => p.pin.id === "a5");
  if (!d0 || !a5) return undefined;
  const s = (a5.y - d0.y) / (50.8 - 2.54);
  return { s, x: (mm: number) => d0.x + (mm - 63.5) * s, y: (mm: number) => d0.y + (50.8 - mm) * s };
}

/** Where a cable meets the board: the mouth of the Uno's USB socket, or the left edge of another board's outline. */
export function socketAt(part: Part | undefined, at: readonly Point[]): { x: number; y: number; tall: number } {
  const mm = part && isUno(part) ? unoMm(at) : undefined;
  return mm ? { x: mm.x(-6.35), y: mm.y(38), tall: 11 * mm.s } : { x: -120, y: 0, tall: 24 };
}

function Uno({ part, at }: { part: Part; at: readonly Point[] }) {
  const mm = unoMm(at);
  if (!mm) return null;
  const { s, x, y } = mm;
  return (
    <g>
      <rect x={x(-0.1)} y={y(53.34)} width={68.7 * s} height={53.34 * s} rx={2 * s} fill={real("teal")} />
      <rect x={x(-6.35)} y={y(44)} width={16 * s} height={12 * s} fill={real("solder")} stroke={real("black")} />
      <rect x={x(-2)} y={y(12)} width={13 * s} height={9 * s} fill={real("black")} stroke={real("grey")} />
      <text data-name x={x(31)} y={y(27)} textAnchor="middle" fontSize={5 * s} fontWeight={700} fill={real("white")}>
        UNO
      </text>
      {at.map((p) => {
        const top = p.y < y(27);
        return (
          <g key={p.pin.id}>
            <rect x={p.x - 1.1 * s} y={p.y - 1.1 * s} width={2.2 * s} height={2.2 * s} fill={real("black")} />
            <text
              transform={`translate(${p.x + 0.7 * s} ${p.y + (top ? 2 : -2) * s}) rotate(-90)`}
              textAnchor={top ? "end" : "start"}
              fontSize={2 * s}
              fill={real("white")}
            >
              {part.pins.find((q) => q.id === p.pin.id)?.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export const isUno = (part: Part) => entryOf(part)?.id === "arduino-uno-r3";

export function PartShape({ part, at, size = 1 }: { part: Part; at: readonly Point[]; size?: number }) {
  const xs = at.map((p) => p.x);
  const ys = at.map((p) => p.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const middle = (left + right) / 2;
  const drawn = lookOf(part)?.drawn;
  if (drawn === "uno") return <Uno part={part} at={at} />;
  if (drawn === "led") {
    const word = part.settings.colour;
    const colour = real(word?.kind === "word" ? word.value : "red");
    const neck = top - 30 * size;
    return (
      <g>
        {at.map((p) => (
          <line
            key={p.pin.id}
            x1={p.x}
            y1={p.y}
            x2={middle + (p.x - middle) / 2}
            y2={neck}
            stroke={real("solder")}
            strokeWidth={3 * size}
          />
        ))}
        <path
          d={`M ${middle - 15 * size} ${neck} v ${-14 * size} a ${15 * size} ${15 * size} 0 0 1 ${30 * size} 0 v ${14 * size} z`}
          fill={colour}
        />
        {size > 1 &&
          // The long leg goes on past where the wire joins it.
          at
            .filter((p) => p.pin.id === "plus")
            .map((p) => (
              <line
                key={p.pin.id}
                x1={p.x}
                y1={p.y}
                x2={p.x}
                y2={p.y + 22 * size}
                stroke={real("solder")}
                strokeWidth={3 * size}
              />
            ))}
        {at
          .filter((p) => p.pin.id === "plus")
          .map((p) => (
            <text
              key={p.pin.id}
              x={p.x + (p.x < middle ? -12 : 12) * size}
              y={p.y - 6 * size}
              textAnchor="middle"
              fontSize={16 * size}
              fontWeight={700}
              fill={real("grey")}
            >
              +
            </text>
          ))}
      </g>
    );
  }
  if (drawn === "resistor") {
    const long = Math.min(60 * size, (right - left) * 0.7);
    return (
      <g>
        <line x1={left} y1={top} x2={right} y2={top} stroke={real("solder")} strokeWidth={3 * size} />
        <rect
          x={middle - long / 2}
          y={top - 10 * size}
          width={long}
          height={20 * size}
          rx={8 * size}
          fill={real("resistor")}
          stroke={real("black")}
        />
        {bandsOf(part).map((band, i) => (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: four bands, in order.
            key={i}
            x={middle - long * 0.36 + i * long * 0.2}
            y={top - 10 * size}
            width={long * 0.1}
            height={20 * size}
            fill={band}
          />
        ))}
      </g>
    );
  }
  const pad = 9 * size;
  return (
    <g>
      <rect
        x={left - pad}
        y={top - pad}
        width={right - left + 2 * pad}
        height={bottom - top + 2 * pad}
        rx={6 * size}
        fill={real("black")}
        stroke={real("grey")}
        opacity={0.9}
      />
      {/* A button's legs stick out of its sides. */}
      {drawn === "button" &&
        at.map((p) => (
          <line
            key={p.pin.id}
            x1={p.x}
            y1={p.y}
            x2={p.x + (p.x < middle ? -18 : 18) * size}
            y2={p.y}
            stroke={real("solder")}
            strokeWidth={3 * size}
          />
        ))}
      {drawn === "button" && <circle cx={middle} cy={(top + bottom) / 2} r={9 * size} fill={real("grey")} />}
      {/* The legs that are joined inside, so that it is seen which two the button connects. */}
      {part.joined_pins.map((pins) => (
        <polyline
          key={pins.join()}
          points={at.flatMap((p) => (pins.includes(p.pin.id) ? [`${p.x},${p.y}`] : [])).join(" ")}
          fill="none"
          stroke={real("solder")}
          strokeWidth={3 * size}
          strokeDasharray={`${4 * size}`}
        />
      ))}
    </g>
  );
}

/** The colours a loose lead usually has. */
const LEAD: Record<string, string> = {
  "+": "red",
  "-": "black",
  "−": "black",
  Red: "red",
  Brown: "brown",
  Orange: "orange",
};

/** A part drawn large round (0, 0), for a close look: its own shape, or its outline, with its pins. */
export function PartClose({ project, part, at }: { project: Project; part: Part; at: readonly Point[] }) {
  const colour = realColourOf(project, part);
  const photo = photoOf(part);
  const on = photo && onPhoto(part.pins, photo);
  return (
    <g>
      {on ? (
        <>
          <image {...on.image} />
          {on.pins
            .filter((p) => p.lead)
            .map((p) => (
              // The lead that this pin is the end of.
              <path
                key={p.pin.id}
                d={`M ${p.x} ${on.image.y + on.image.height - 4} V ${p.y}`}
                stroke={real(LEAD[p.pin.label] ?? "grey")}
                strokeWidth={4}
              />
            ))}
        </>
      ) : shaped(part) ? (
        <PartShape part={part} at={at} size={2.2} />
      ) : (
        <rect
          x={-120}
          y={-105}
          width={240}
          height={210}
          rx={16}
          fill={colour === undefined ? real("grey") : `#${colour.toString(16).padStart(6, "0")}`}
        />
      )}
      {/* The Uno's pins stand close: smaller dots, so that each is seen. */}
      {at.map((p) => (
        <circle
          key={p.pin.id}
          cx={p.x}
          cy={p.y}
          r={isUno(part) ? 2.5 : 5}
          fill={real("solder")}
          stroke={real("black")}
        />
      ))}
    </g>
  );
}

/**
 * Moves and sizes the pins' places so that what is drawn over them, which reaches further on some
 * sides than the pins do, sits in the middle of a card of 260 by 240 round (0, 0).
 */
export function fitted<T extends Point>(part: Part | undefined, at: readonly T[]): T[] {
  const move = (size: number, x: number, y: number) => at.map((p) => ({ ...p, x: p.x * size + x, y: p.y * size + y }));
  // The Uno reaches past its pins towards the USB socket.
  if (part && isUno(part)) return move(0.62, 28, 0);
  // A light stands up from its legs.
  if (part && lookOf(part)?.drawn === "led") return move(1, 0, 45);
  // On a plain outline, one row of pins is a header: it goes at an edge, not across the middle.
  if (!photoOf(part) && !shaped(part) && at.length > 1) {
    if (at.every((p) => p.x === at[0]?.x)) return move(1, -95, 0);
    if (at.every((p) => p.y === at[0]?.y)) return move(1, 0, 75);
  }
  return [...at];
}
