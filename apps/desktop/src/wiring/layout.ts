// Where the pieces and wires go in the picture of the wiring.
//
// The piece with the most wires stands in the middle. Those wired to it stand in
// the columns beside it, those wired to them further out, and so on. Between two
// columns is a space in which every wire has an upright line of its own. A wire
// that has to pass a column goes over the top of everything.
import type { Project, Wire } from "@openform/contracts";
import { type Look, lookOf } from "./looks";
import { pinKey } from "./nets";

export interface PinBox {
  id: string;
  label: string;
  side: "left" | "right";
  /** Where its wires begin. */
  x: number;
  y: number;
}
export interface PieceBox {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pins: PinBox[];
  /** The drawing of the part, where openform has one. It stands between the name and the pins. */
  look?: Look & { x: number; y: number };
  /** How many of its pins have no wire. They are not drawn. */
  spare: number;
}
export interface WireLine {
  id: string;
  wire: Wire;
  points: [number, number][];
}
export interface Picture {
  width: number;
  height: number;
  pieces: PieceBox[];
  wires: WireLine[];
}

const ROW = 24;
const HEAD = 30;
/** Between two pieces in one column. */
const GAP = 24;
/** Between two upright lines, and beside the pieces. */
const LANE = 12;
const EDGE = 12;
/** Pins of columns side by side never stand at the same height, so two wires never lie on each other. */
const SHIFT = 8;
const LETTER = 7.5;
const LONGEST = 24;
/** For what has no wire: under everything that has one. */
const LAST = 1e9;

/** Shortened to what a box can hold. */
export const short = (text: string) => {
  const letters = [...text];
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST - 1).join("")}…` : text;
};
const wide = (text: string) => [...short(text)].length * LETTER;

const middle = (all: number[], otherwise: number) =>
  all.length ? all.reduce((a, b) => a + b, 0) / all.length : otherwise;

/**
 * Which column each piece stands in. The piece with the most wires, mostly the board,
 * stands in the middle, and what is wired to it on either side of it, so that wires are
 * short and seldom cross. Pieces that are wired to each other stay on the same side.
 */
function arrange(order: string[], near: ReadonlyMap<string, string[]>, size: (id: string) => number) {
  const busiest = [...order].sort((a, b) => (near.get(b)?.length ?? 0) - (near.get(a)?.length ?? 0));
  const hub = busiest[0];
  /** How many columns from the middle, and on which side. */
  const at = new Map<string, number>(hub === undefined ? [] : [[hub, 0]]);
  const load = { "-1": 0, "1": 0 };
  const groups: string[][] = [];
  const seen = new Set(at.keys());
  // Each circuit, taken without the piece in the middle.
  for (const start of busiest) {
    if (seen.has(start)) continue;
    seen.add(start);
    const group = [start];
    for (const id of group)
      for (const other of near.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        group.push(other);
      }
    groups.push(group);
  }
  // The largest first, each to the side that holds less so far.
  const weight = (group: string[]) => group.reduce((sum, id) => sum + size(id) + 2, 0);
  for (const group of groups.sort((a, b) => weight(b) - weight(a))) {
    const side = load["1"] <= load["-1"] ? 1 : -1;
    load[`${side}`] += weight(group);
    // Outwards from those that are wired to the middle.
    const first = group.filter((id) => near.get(id)?.includes(hub as string));
    const met = first.length ? first : [group[0] as string];
    for (const id of met) at.set(id, side);
    for (const id of met)
      for (const other of near.get(id) ?? []) {
        if (at.has(other)) continue;
        at.set(other, (at.get(id) as number) + side);
        met.push(other);
      }
  }
  const least = Math.min(0, ...at.values());
  const column = new Map([...at].map(([id, n]) => [id, n - least]));
  const columns: string[][] = Array.from({ length: Math.max(-1, ...column.values()) + 1 }, () => []);
  for (const id of at.keys()) columns[column.get(id) as number]?.push(id);
  return { column, columns };
}

/** With `all`, the pins and pieces without a wire are there too, so that one can be joined to them. */
export function drawWiring(project: Project, all = false): Picture {
  const parts = new Map(project.parts.map((p) => [p.id, p]));
  const names = new Map(project.instances.map((i) => [i.id, i]));
  if (!project.wires.length && !all) return { width: 0, height: 0, pieces: [], wires: [] };
  // The other ends of the wires of each piece.
  const near = new Map<string, string[]>();
  for (const { from, to } of project.wires) {
    for (const [a, b] of [
      [from, to],
      [to, from],
    ] as const)
      near.set(a.instance_id, [...(near.get(a.instance_id) ?? []), b.instance_id]);
  }

  const pinned = (id: string) => (parts.get(names.get(id)?.part_id ?? "")?.pins.length ?? 0) > 0;
  const order = project.instances.map((i) => i.id).filter((id) => near.has(id) || (all && pinned(id)));
  const { column, columns } = arrange(order, near, (id) => parts.get(names.get(id)?.part_id ?? "")?.pins.length ?? 0);
  const columnOf = (id: string) => column.get(id) as number;
  const partOf = (id: string) => parts.get(names.get(id)?.part_id ?? "");
  const looks = new Map(order.map((id) => [id, partOf(id) && lookOf(partOf(id) as Project["parts"][number])]));
  // The drawing of a part stands beside its pins, so it makes a piece taller only where the pins are fewer
  // than it is high. Whole rows, so that pins of pieces side by side still never stand at the same height.
  const bodyOf = (id: string, rows: number) => {
    const look = looks.get(id);
    return Math.max(rows * ROW, look ? Math.ceil((look.height + 6) / ROW) * ROW : 0);
  };

  // Each pin that is drawn, and the ends that its wires go to.
  const ends = new Map<string, { piece: string; pin: string; to: { piece: string; pin: string }[] }>();
  for (const { from, to } of project.wires) {
    for (const [a, b] of [
      [from, to],
      [to, from],
    ] as const) {
      const end = ends.get(pinKey(a)) ?? { piece: a.instance_id, pin: a.pin_id, to: [] };
      end.to.push({ piece: b.instance_id, pin: b.pin_id });
      ends.set(pinKey(a), end);
    }
  }
  if (all) {
    for (const id of order)
      for (const { id: pin } of parts.get(names.get(id)?.part_id ?? "")?.pins ?? []) {
        const key = pinKey({ instance_id: id, pin_id: pin });
        if (!ends.has(key)) ends.set(key, { piece: id, pin, to: [] });
      }
  }
  const pinsOf = (id: string) => {
    const pins = parts.get(names.get(id)?.part_id ?? "")?.pins ?? [];
    return pins.flatMap((pin) => ends.get(pinKey({ instance_id: id, pin_id: pin.id })) ?? []);
  };
  const sideOf = (end: { piece: string; to: { piece: string }[] }) => {
    const mine = columnOf(end.piece);
    return mine === 0 || (end.to.length > 0 && end.to.every((t) => columnOf(t.piece) > mine)) ? "right" : "left";
  };
  // The pins of a piece in the order in which they are drawn, by side.
  const drawn = new Map(
    order.map((id) => {
      const all = pinsOf(id);
      return [id, { left: all.filter((e) => sideOf(e) === "left"), right: all.filter((e) => sideOf(e) === "right") }];
    }),
  );

  const heights = new Map<string, number>();
  const tops = new Map<string, number>();
  const place = () => {
    for (const [at, ids] of columns.entries()) {
      let y = (at % 2) * SHIFT;
      for (const id of ids) {
        const { left, right } = drawn.get(id) as { left: unknown[]; right: unknown[] };
        const height = HEAD + bodyOf(id, Math.max(left.length, right.length)) + EDGE / 2;
        tops.set(id, y);
        // To whole rows, so that the pins of the next piece keep the column's own heights.
        y += Math.ceil((height + GAP) / ROW) * ROW;
        for (const side of [left, right] as (typeof pins)[])
          for (const [row, end] of side.entries())
            heights.set(
              pinKey({ instance_id: end.piece, pin_id: end.pin }),
              (tops.get(id) ?? 0) + HEAD + (row + 0.5) * ROW,
            );
      }
    }
  };
  type Ends = NonNullable<ReturnType<typeof ends.get>>[];
  const pins: Ends = [];
  const heightOf = (t: { piece: string; pin: string }) =>
    heights.get(pinKey({ instance_id: t.piece, pin_id: t.pin })) ?? 0;
  // Pieces go beside what they are wired to, and pins in the order of what is across. A few rounds settle it.
  place();
  for (let round = 0; round < 4; round++) {
    for (const [at, ids] of columns.entries()) {
      if (at === 0) continue;
      const aim = new Map(
        ids.map((id) => {
          const to = pinsOf(id).flatMap((e) => e.to.filter((t) => columnOf(t.piece) < at));
          return [id, middle(to.map(heightOf), LAST)];
        }),
      );
      ids.sort((a, b) => (aim.get(a) ?? 0) - (aim.get(b) ?? 0));
    }
    place();
    for (const { left, right } of drawn.values())
      for (const side of [left, right])
        side.sort((a, b) => middle(a.to.map(heightOf), LAST) - middle(b.to.map(heightOf), LAST));
    place();
  }

  // Which space between columns each end of a wire goes into: space 0 is right of column 0.
  const spaceOf = (piece: string, pin: string) => {
    const end = ends.get(pinKey({ instance_id: piece, pin_id: pin })) as Ends[number];
    return columnOf(piece) - (sideOf(end) === "left" ? 1 : 0);
  };
  interface Line {
    wire: Wire;
    from: { space: number; y: number };
    to: { space: number; y: number };
    /** How high over everything it passes, for one that has to. */
    over?: number;
  }
  let overs = 0;
  const lines = project.wires.map((wire): Line => {
    const end = ({ instance_id: piece, pin_id: pin }: Wire["from"]) => ({
      space: spaceOf(piece, pin),
      y: heightOf({ piece, pin }),
    });
    const [from, to] = [end(wire.from), end(wire.to)];
    return { wire, from, to, ...(from.space !== to.space && { over: ++overs }) };
  });
  // An upright line for each wire in each space that it uses.
  const top = -LANE * (overs + 1);
  const lanes: { line: Line; low: number; high: number; aim: number }[][] = columns.map(() => []);
  for (const line of lines) {
    const { from, to, over } = line;
    if (over === undefined) {
      const down = to.y - from.y;
      lanes[from.space]?.push({
        line,
        low: Math.min(from.y, to.y),
        high: Math.max(from.y, to.y),
        // Those that go down turn later the higher they start, so that they do not cross.
        aim: down > 0 ? -from.y : from.y,
      });
    } else {
      for (const end of [from, to]) lanes[end.space]?.push({ line, low: -over * LANE, high: end.y, aim: -1e6 + end.y });
    }
  }
  for (const lane of lanes) lane.sort((a, b) => a.aim - b.aim);

  // The room that the pin labels of each side of a piece take, and so where its drawing may start and end.
  const beside = (id: string) => {
    const { left, right } = drawn.get(id) as { left: Ends; right: Ends };
    const room = (side: Ends) => (side.length ? Math.max(...side.map((e) => wide(labelOf(e)))) + 2 * EDGE : EDGE);
    return { before: room(left), after: room(right) };
  };
  const widths = columns.map((ids) =>
    Math.max(
      ...ids.map((id) => {
        const { left, right } = drawn.get(id) as { left: Ends; right: Ends };
        const label = (e: Ends[number] | undefined) => (e ? wide(labelOf(e)) : 0);
        const rows = Array.from(
          { length: Math.max(left.length, right.length) },
          (_, n) => label(left[n]) + label(right[n]) + (left[n] && right[n] ? 2 * EDGE : 0),
        );
        const look = looks.get(id);
        const { before, after } = beside(id);
        const picture = look ? before + look.width + after : 0;
        return Math.max(80, picture, wide(names.get(id)?.name ?? "") + 2 * EDGE, ...rows.map((w) => w + 2 * EDGE));
      }),
    ),
  );
  function labelOf({ piece, pin }: { piece: string; pin: string }) {
    return parts.get(names.get(piece)?.part_id ?? "")?.pins.find((p) => p.id === pin)?.label ?? pin;
  }
  const starts: number[] = [];
  let x = 0;
  for (const [at, width] of widths.entries()) {
    starts.push(x);
    x += width + 2 * EDGE + ((lanes[at]?.length ?? 0) + 1) * LANE;
  }
  const lastSpace = lanes.at(-1)?.length ?? 0;
  const width = x - (lastSpace ? 0 : 2 * EDGE + LANE);
  const laneOf = (space: number, line: Line) =>
    (starts[space] as number) +
    (widths[space] as number) +
    EDGE +
    ((lanes[space] as { line: Line }[]).findIndex((l) => l.line === line) + 1) * LANE;

  const boxes = columns.flatMap((ids, at) =>
    ids.map((id): PieceBox => {
      const { left, right } = drawn.get(id) as { left: Ends; right: Ends };
      const [x, y, wideness] = [starts[at] as number, (tops.get(id) as number) - top, widths[at] as number];
      const pin = (side: "left" | "right") => (end: Ends[number]) => ({
        id: end.pin,
        label: labelOf(end),
        side,
        x: side === "left" ? x : x + wideness,
        y: heightOf(end) - top,
      });
      const pins = [...left.map(pin("left")), ...right.map(pin("right"))];
      const look = looks.get(id);
      const height = HEAD + bodyOf(id, Math.max(left.length, right.length)) + EDGE / 2;
      // Between the labels of the two sides, or in the whole of the side that has no pins.
      const placed = () => {
        const { before, after } = beside(id);
        const { width: w, height: h } = look as Look;
        return { x: x + before + (wideness - before - after - w) / 2, y: y + HEAD + (height - HEAD - h) / 2 - 2 };
      };
      return {
        id,
        name: names.get(id)?.name ?? id,
        x,
        y,
        width: wideness,
        height,
        pins,
        ...(look && { look: { ...look, ...placed() } }),
        spare: (parts.get(names.get(id)?.part_id ?? "")?.pins.length ?? 0) - pins.length,
      };
    }),
  );
  const pinAt = new Map(boxes.flatMap((b) => b.pins.map((p) => [pinKey({ instance_id: b.id, pin_id: p.id }), p])));
  return {
    width,
    height: Math.max(0, ...boxes.map((b) => b.y + b.height)),
    pieces: boxes,
    wires: lines.map((line) => {
      const { wire, from, to, over } = line;
      const [a, b] = [pinAt.get(pinKey(wire.from)) as PinBox, pinAt.get(pinKey(wire.to)) as PinBox];
      const [first, last] = [laneOf(from.space, line), laneOf(to.space, line)];
      const turns: [number, number][] =
        over === undefined
          ? [
              [first, a.y],
              [first, b.y],
            ]
          : [
              [first, a.y],
              [first, -over * LANE - top],
              [last, -over * LANE - top],
              [last, b.y],
            ];
      return { id: wire.id, wire, points: [[a.x, a.y], ...turns, [b.x, b.y]] };
    }),
  };
}
