// Where each part goes on a breadboard, worked out from the project's own pins, so that it is
// right by construction: every pin has a strip of five holes to itself, and a jumper to a pin
// goes into another hole of that strip.
import type { GuideStep, Instance, Part, Pin, Project } from "@openform/contracts";

export interface Hole {
  column: number;
  /** 0 to 9, a to j. The gap is between e (4) and f (5). */
  row: number;
}

export interface Placed {
  instance: Instance;
  part: Part;
  pins: (Hole & { pin: Pin })[];
}

export const holeName = ({ column, row }: Hole) => `${"abcdefghij"[row]}${column + 1}`;

const PITCH = 2.54;
/** A part wider than this across cannot sit on a breadboard. */
const WIDEST = 18;

type At = [number, number, number];

/** Each pin's column, from the left of its part, and row. */
function footprint(pins: readonly Pin[]): { pin: Pin; column: number; row: number }[] {
  const places = pins.flatMap((p) => (p.place.state === "known" ? [p.place.at_mm as At] : []));
  if (places.length < pins.length) return pins.map((pin, column) => ({ pin, column, row: 2 }));
  const spans = ([0, 1, 2] as const)
    .map((axis) => {
      const values = places.map((p) => p[axis]);
      return { axis, low: Math.min(...values), size: Math.max(...values) - Math.min(...values) };
    })
    .sort((a, b) => b.size - a.size);
  const [wide, second] = spans as [(typeof spans)[number], (typeof spans)[number]];
  const column = (value: number, low: number) => Math.round((value - low) / PITCH);
  // One row of legs.
  if (second.size < 2) {
    let last = -1;
    const order = pins.map((pin, at) => ({ pin, v: (places[at] as At)[wide.axis] })).sort((a, b) => a.v - b.v);
    return order.map(({ pin, v }) => {
      last = Math.max(last + 1, column(v, wide.low));
      return { pin, column: last, row: 2 };
    });
  }
  // Two rows of legs sit astride the gap: the side nearer the gap's own width goes across it.
  const [across, along] =
    Math.abs(wide.size - 3 * PITCH) < Math.abs(second.size - 3 * PITCH) ? [wide, second] : [second, wide];
  const [top, bottom] = across.size < 10 ? [4, 5] : [2, 7];
  return pins.map((pin, at) => {
    const place = places[at] as At;
    return {
      pin,
      column: column(place[along.axis], along.low),
      row: place[across.axis] < across.low + across.size / 2 ? top : bottom,
    };
  });
}

/** How far apart the two rows of a part are at the least. */
function width(part: Part): number {
  const places = part.pins.flatMap((p) => (p.place.state === "known" ? [p.place.at_mm as At] : []));
  if (places.length < 2) return 0;
  const sizes = [0, 1, 2].map(
    (a) => Math.max(...places.map((p) => p[a] as number)) - Math.min(...places.map((p) => p[a] as number)),
  );
  return sizes.sort((a, b) => b - a)[1] ?? 0;
}

const partOf = (project: Project, instance: Instance) => project.parts.find((p) => p.id === instance.part_id);

/** The boards that stand beside the breadboard: too wide for it. */
export const stands = (part: Part) => part.pins.length > 4 && width(part) > WIDEST;

/**
 * Every piece that any step tries on the breadboard, left to right in the order it goes in, so that
 * a part stays where it is from step to step.
 */
export function layout(project: Project, steps: readonly GuideStep[]): { placed: Placed[]; columns: number } {
  const ids = new Set(steps.filter((s) => s.step.breadboard).flatMap((s) => s.step.pieces ?? []));
  const placed: Placed[] = [];
  let next = 1;
  for (const id of ids) {
    const instance = project.instances.find((i) => i.id === id);
    const part = instance && partOf(project, instance);
    if (!instance || !part || part.pins.length === 0 || stands(part)) continue;
    const pins = footprint(part.pins).map((p) => ({ ...p, column: p.column + next }));
    next = Math.max(...pins.map((p) => p.column)) + 3;
    placed.push({ instance, part, pins });
  }
  return { placed, columns: Math.max(16, next) };
}

/** A free hole in the strip of a pin, outermost first. */
export function jumperHole(pin: Hole, taken: Set<string>): Hole {
  // Clear of the body: below a part that stands in row c, and at the edge for one astride the gap.
  const top = pin.row === 2 ? [4, 3, 1, 0] : [0, 1, 2, 3, 4];
  const rows = pin.row < 5 ? top : [9, 8, 7, 6, 5];
  const row = rows.find((r) => r !== pin.row && !taken.has(`${pin.column}:${r}`)) ?? pin.row;
  taken.add(`${pin.column}:${row}`);
  return { column: pin.column, row };
}
