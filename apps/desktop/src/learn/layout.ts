// Where the labels of the arrows stand: beside what they point at, in a column
// on each side, never one over another.

export interface Tip {
  key: string;
  /** Where the arrow ends, in pixels of the picture. */
  x: number;
  y: number;
  /** How large its label is. */
  width: number;
  height: number;
}

export interface Placed {
  key: string;
  /** The top left corner of the label. */
  left: number;
  top: number;
  /** Where the arrow leaves it. */
  from: { x: number; y: number };
}

/** How far a label stands from the product, so that there is an arrow to see. */
const AWAY = 32;
const GAP = 6;
const EDGE = 8;
/** Kept free above, where the picture says what touches and which way is down. */
const TOP = 52;

/**
 * Beside the product, which reaches from `left` to `right`. Earlier ones count
 * more: the last ones are left out when there is no room.
 */
export function layout(
  tips: readonly Tip[],
  { left, right }: { left: number; right: number },
  width: number,
  height: number,
): Placed[] {
  const middle = (left + right) / 2;
  const top = height > 4 * TOP ? TOP : EDGE;
  const room = height - EDGE - top;
  const sides = { left: [] as Tip[], right: [] as Tip[] };
  const full = (side: Tip[], more: Tip) =>
    [...side, more].reduce((sum, t) => sum + t.height + GAP, -GAP) > room || more.width + 2 * EDGE > width;
  for (const tip of tips) {
    const wanted = tip.x < middle ? "left" : "right";
    const other = wanted === "left" ? "right" : "left";
    if (!full(sides[wanted], tip)) sides[wanted].push(tip);
    else if (!full(sides[other], tip)) sides[other].push(tip);
  }
  const column = (side: Tip[], at: (tip: Tip) => { left: number; from: number }) => {
    const sorted = side.toSorted((a, b) => a.y - b.y);
    const tops: number[] = [];
    let free = top;
    for (const tip of sorted) {
      const y = Math.max(free, tip.y - tip.height / 2);
      tops.push(y);
      free = y + tip.height + GAP;
    }
    // Pushed back up from the lower edge, in case they went over it.
    let lowest = height - EDGE;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const tall = sorted[i]?.height ?? 0;
      tops[i] = Math.min(tops[i] ?? 0, lowest - tall);
      lowest = (tops[i] ?? 0) - GAP;
    }
    return sorted.map((tip, i): Placed => {
      const y = tops[i] ?? 0;
      const x = at(tip);
      return { key: tip.key, left: x.left, top: y, from: { x: x.from, y: y + tip.height / 2 } };
    });
  };
  return [
    ...column(sides.left, (t) => {
      const x = Math.max(EDGE, left - AWAY - t.width);
      return { left: x, from: x + t.width };
    }),
    ...column(sides.right, (t) => {
      const x = Math.min(width - EDGE - t.width, right + AWAY);
      return { left: x, from: x };
    }),
  ];
}
