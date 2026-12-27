export interface Pt {
  x: number;
  y: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest convex outline around some points (Andrew's monotone chain). */
export function hull(points: readonly Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length > 1 && cross(out.at(-2)!, out.at(-1)!, q) <= 1e-9) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

export const centreOf = (points: readonly Pt[]): Pt => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
};

/** How far from `c` the outline reaches in direction `d` (a unit vector). */
export function edgeAlong(outline: readonly Pt[], c: Pt, d: Pt): number {
  let far = 0;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const det = ex * d.y - ey * d.x;
    if (Math.abs(det) < 1e-9) return;
    const t = (ex * (a.y - c.y) - ey * (a.x - c.x)) / det;
    const u = (d.x * (a.y - c.y) - d.y * (a.x - c.x)) / det;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) far = Math.max(far, t);
  });
  return far;
}

/** Steady small wobble, so a line looks drawn but never shimmers. */
const wobble = (i: number) => Math.sin(i * 12.9898) * 0.5 + Math.sin(i * 4.1414 + 1.3) * 0.5;

/** A marker loop around an outline, a little outside it, that overshoots its own start. */
export function markerLoop(outline: readonly Pt[], gap = 9): string {
  const c = centreOf(outline);
  const pts: Pt[] = [];
  const steps = 44;
  // Grow by the gap, then round off by averaging, which keeps long thin parts tight.
  const grown = hull(
    outline.flatMap((p) =>
      Array.from({ length: 10 }, (_, k) => ({
        x: p.x + Math.cos((k * Math.PI) / 5) * gap,
        y: p.y + Math.sin((k * Math.PI) / 5) * gap,
      })),
    ),
  );
  const lengths = grown.map((p, i) =>
    Math.hypot(grown[(i + 1) % grown.length]!.x - p.x, grown[(i + 1) % grown.length]!.y - p.y),
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!total) return `M${c.x} ${c.y}Z`;
  for (let s = 0; s <= steps + 2; s++) {
    let along = ((s / steps) * total) % total;
    let i = 0;
    while (along > lengths[i]! && i < lengths.length - 1) along -= lengths[i++]!;
    const [a, b] = [grown[i]!, grown[(i + 1) % grown.length]!];
    const k = lengths[i] ? along / lengths[i]! : 0;
    const drift = s > steps - 3 ? (s - steps + 3) * 1.1 : 0;
    pts.push({
      x: a.x + (b.x - a.x) * k + wobble(s) * 1.1 + drift,
      y: a.y + (b.y - a.y) * k + wobble(s + 50) * 1.1 - drift,
    });
  }
  return smooth(pts);
}

/** A curve through points. */
export function smooth(p: readonly Pt[]): string {
  if (!p.length) return "";
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(p[0]!.x)} ${f(p[0]!.y)}`;
  if (p.length < 3) return p.slice(1).reduce((s, q) => `${s}L${f(q.x)} ${f(q.y)}`, d);
  for (let i = 1; i < p.length - 1; i++) {
    const m = { x: (p[i]!.x + p[i + 1]!.x) / 2, y: (p[i]!.y + p[i + 1]!.y) / 2 };
    d += `Q${f(p[i]!.x)} ${f(p[i]!.y)} ${f(m.x)} ${f(m.y)}`;
  }
  return `${d}L${f(p.at(-1)!.x)} ${f(p.at(-1)!.y)}`;
}

export function circleOutline(c: Pt, r: number): Pt[] {
  return Array.from({ length: 16 }, (_, i) => ({
    x: c.x + Math.cos((i * Math.PI) / 8) * r,
    y: c.y + Math.sin((i * Math.PI) / 8) * r,
  }));
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const boxOf = (points: readonly Pt[]): Box => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

export interface ToPlace {
  id: string;
  /** What it points at. */
  outline: readonly Pt[];
  w: number;
  h: number;
  gap: number;
}
export interface Placed {
  box: Box;
  tip: Pt;
  slot: number;
}

const SLOTS = 24;
const REACH = [0, 34, 74, 124];

/**
 * Finds room beside each target for a label or an agent. Earlier items win.
 * An item keeps its side while that side still works, so turning the view does
 * not make things jump about.
 */
export function placeAround(
  items: readonly ToPlace[],
  area: Box,
  keepClear: readonly (readonly Pt[])[],
  before?: ReadonlyMap<string, number>,
  marks: readonly (readonly Pt[])[] = [],
): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const taken: Box[] = [];
  const tips: Pt[] = [];
  const clear = keepClear.map(boxOf);
  const drawn = marks.map((m) => ({ m, box: boxOf(m) }));
  for (const item of items) {
    const c = centreOf(item.outline);
    const own = boxOf(item.outline);
    let best: Placed | undefined;
    let bestCost = Infinity;
    for (let slot = 0; slot < SLOTS * REACH.length; slot++) {
      const angle = ((slot % SLOTS) / SLOTS) * Math.PI * 2 - Math.PI / 2;
      const d = { x: Math.cos(angle), y: Math.sin(angle) };
      const edge = edgeAlong(item.outline, c, d);
      const extra = REACH[Math.floor(slot / SLOTS)]!;
      const half = Math.min(item.w / 2 / Math.max(1e-6, Math.abs(d.x)), item.h / 2 / Math.max(1e-6, Math.abs(d.y)));
      const r = edge + item.gap + extra + half;
      const box = { x: c.x + d.x * r - item.w / 2, y: c.y + d.y * r - item.h / 2, w: item.w, h: item.h };
      const inside = overlap(box, area);
      const size = item.w * item.h;
      let cost = ((size - inside) / size) * 5000 + extra * 0.6;
      const tip = { x: c.x + d.x * (edge + 3), y: c.y + d.y * (edge + 3) };
      const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      const roomy = { x: box.x - 6, y: box.y - 6, w: box.w + 12, h: box.h + 12 };
      for (const t of taken) cost += (overlap(roomy, t) / size) * 4000;
      // Two pointers on one spot, or a pointer across a label, are hard to read.
      for (const t of tips) cost += Math.max(0, 48 - Math.hypot(t.x - tip.x, t.y - tip.y)) * 8;
      for (let k = 0; k <= 6; k++) {
        const q = { x: tip.x + ((middle.x - tip.x) * k) / 6, y: tip.y + ((middle.y - tip.y) * k) / 6 };
        if (taken.some((t) => q.x > t.x - 4 && q.x < t.x + t.w + 4 && q.y > t.y - 4 && q.y < t.y + t.h + 4))
          cost += 150;
      }
      cost += (overlap(box, own) / size) * 300;
      for (const k of clear) cost += (overlap(box, k) / size) * 150;
      // Never hide a drawing under someone else's label.
      for (const { m, box: b } of drawn)
        if (m !== item.outline)
          cost += (overlap(roomy, { x: b.x - 4, y: b.y - 4, w: b.w + 8, h: b.h + 8 }) / ((b.w + 8) * (b.h + 8))) * 500;
      // A slight liking for above and to the side, where a pointer reads best.
      cost += d.y > 0 ? d.y * 14 : 0;
      if (before?.get(item.id) === slot) cost -= 120;
      if (cost < bestCost) {
        bestCost = cost;
        best = { box, slot, tip };
      }
    }
    if (best) {
      out.set(item.id, best);
      taken.push(best.box);
      tips.push(best.tip);
    }
  }
  return out;
}
