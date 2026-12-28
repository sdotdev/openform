import type { Agent } from "./crew";

/** The size of one agent's card on the map. */
export const NODE = { width: 196, height: 80 } as const;
export interface Place {
  x: number;
  y: number;
}

const GAP = { x: 20, y: 76, helper: 14 } as const;
/** How far a helper is set in under its own lead. The line to it runs in this step. */
export const INDENT = 28;
/** More than this side by side is wider than the panel at a readable size. */
const ACROSS = 4;

/**
 * A tree, read from the top: the lead, those who report to it in a row below,
 * and helpers listed under their own lead. The same crew always gets the same
 * places, whatever order events arrive in. A place is the middle of a card.
 */
export function layoutCrew(agents: readonly Agent[]): Map<string, Place> {
  const places = new Map<string, Place>();
  const rows = <T>(all: readonly T[], across: number) =>
    Array.from({ length: Math.ceil(all.length / across) }, (_, i) => all.slice(i * across, (i + 1) * across));
  // Chats hand nothing to each other, so they stand close, in rows from the newest.
  if (agents.length && agents.every((a) => a.discipline === "chat")) {
    rows(agents, 4).forEach((row, at) => {
      row.forEach((a, i) => {
        places.set(a.id, {
          x: Math.round((i - (row.length - 1) / 2) * (NODE.width + GAP.x)),
          y: at * (NODE.height + GAP.x),
        });
      });
    });
    return places;
  }
  const known = new Set(agents.map((a) => a.id));
  const lead = agents.find((a) => a.tier === "lead");
  const helpers = agents.filter(
    (a) => a.tier === "helper" && a.reportsTo && known.has(a.reportsTo) && a.reportsTo !== lead?.id,
  );
  const under = (a: Agent) => helpers.filter((h) => h.reportsTo === a.id);
  const ring = agents.filter((a) => a !== lead && !helpers.includes(a));
  if (lead) places.set(lead.id, { x: 0, y: 0 });

  const pitch = NODE.width + (helpers.length ? INDENT + 16 : GAP.x);
  let y = lead ? NODE.height + GAP.y : 0;
  rows(ring, ACROSS).forEach((row) => {
    row.forEach((a, i) => {
      const x = Math.round((i - (row.length - 1) / 2) * pitch);
      places.set(a.id, { x, y });
      under(a).forEach((h, n) => {
        places.set(h.id, { x: x + INDENT, y: y + (n + 1) * (NODE.height + GAP.helper) });
      });
    });
    const deepest = Math.max(0, ...row.map((a) => under(a).length));
    y += NODE.height + GAP.y + deepest * (NODE.height + GAP.helper);
  });
  return places;
}

/** The nearest agent in the direction of an arrow key. */
export function neighbour(places: ReadonlyMap<string, Place>, from: string, key: string): string | undefined {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  const here = places.get(from);
  if (!dir || !here) return;
  let best: string | undefined;
  let score = Infinity;
  for (const [id, p] of places) {
    const [dx, dy] = [p.x - here.x, p.y - here.y];
    const along = dx * dir[0]! + dy * dir[1]!;
    const across = Math.abs(dx * dir[1]!) + Math.abs(dy * dir[0]!);
    if (id === from || along <= 1 || across > along * 3) continue;
    const s = along + across * 1.6;
    if (s < score) [best, score] = [id, s];
  }
  return best;
}
