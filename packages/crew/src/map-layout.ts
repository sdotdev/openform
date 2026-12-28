import type { Agent } from "./crew";

/** Space one agent needs on the map, name and activity included. */
export const NODE = { width: 188, height: 164 } as const;
export interface Place {
  x: number;
  y: number;
}

/**
 * Puts the lead at the head of a half ring, discipline leads around it and
 * helpers outside their own lead. The open middle is where handoffs cross.
 * The same crew always gets the same places, whatever order events arrive in.
 */
export function layoutCrew(agents: readonly Agent[]): Map<string, Place> {
  const places = new Map<string, Place>();
  // Chats hand nothing to each other, so they stand close, in rows from the newest.
  if (agents.length && agents.every((a) => a.discipline === "chat")) {
    const across = Math.min(4, Math.max(3, Math.ceil(Math.sqrt(agents.length))));
    agents.forEach((a, i) => {
      const row = Math.floor(i / across);
      const inRow = Math.min(across, agents.length - row * across);
      const x = ((i % across) - (inRow - 1) / 2) * (NODE.width + 24);
      places.set(a.id, { x, y: row * (NODE.height + 24) });
    });
    return places;
  }
  const known = new Set(agents.map((a) => a.id));
  const lead = agents.find((a) => a.tier === "lead");
  const helpers = agents.filter(
    (a) => a.tier === "helper" && a.reportsTo && known.has(a.reportsTo) && a.reportsTo !== lead?.id,
  );
  const ring = agents.filter((a) => a !== lead && !helpers.includes(a));
  if (lead) places.set(lead.id, { x: 0, y: 0 });

  const rx = Math.max(372, ring.length * 76);
  const ry = Math.max(268, ring.length * 40);
  ring.forEach((a, i) => {
    // Left to right, from just below the lead's own line on each side.
    const angle = ring.length === 1 ? Math.PI / 2 : Math.PI - (i / (ring.length - 1)) * Math.PI;
    places.set(a.id, { x: Math.cos(angle) * rx, y: 26 + Math.sin(angle) * ry });
  });
  for (const parent of ring) {
    const own = helpers.filter((h) => h.reportsTo === parent.id);
    const p = places.get(parent.id)!;
    const side = p.x < -1 ? -1 : 1;
    own.forEach((h, i) => {
      places.set(h.id, { x: p.x + side * (46 + i * NODE.width), y: p.y + NODE.height + 8 });
    });
  }

  // Push apart anything that still touches. The lead never moves.
  const ids = [...places.keys()];
  for (let pass = 0; pass < 400; pass++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [places.get(ids[i]!)!, places.get(ids[j]!)!];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = NODE.width - Math.abs(dx);
        const oy = NODE.height - Math.abs(dy);
        if (ox <= 0.01 || oy <= 0.01) continue;
        moved = true;
        const fixed = ids[i] === lead?.id;
        const push = Math.min(ox, oy) + 0.5;
        const axis = ox < oy ? "x" : "y";
        const sign = (axis === "x" ? dx : dy) < 0 ? -1 : 1;
        b[axis] += sign * push * (fixed ? 1 : 0.5);
        if (!fixed) a[axis] -= sign * push * 0.5;
      }
    if (!moved) break;
  }
  for (const p of places.values()) {
    p.x = Math.round(p.x);
    p.y = Math.round(p.y);
  }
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
