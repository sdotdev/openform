// A straight tuck end box: a folding box whose two lids hang from the back and
// tuck in behind the front. All lengths are in millimetres. The outline has not
// been tried by folding it, and the drawing says so.

export type Size = { length: number; width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

export type Box = {
  /** The room inside. */
  inside: Size;
  /** The thickness of the card. */
  card: number;
  /** The flat sheet that holds the outline. */
  sheet: { width: number; height: number };
  /** The line that is cut, once round, closed. */
  cut: Point[];
  /** The lines that are folded. */
  creases: [Point, Point][];
  /** Where each side is on the flat sheet, to draw on it. */
  panels: { front: Rect; right: Rect; back: Rect; left: Rect; top: Rect; bottom: Rect };
};

/** The largest side of a box that openform draws. */
export const LARGEST = 2000;
export const SMALLEST = 10;

/** The room a thing of this size needs, with free space all round it. Sizes go up to whole millimetres. */
export function insideFor(thing: Size, gap: number): Size {
  // A hair over a whole number is that number.
  const up = (mm: number) => Math.ceil(mm + 2 * gap - 1e-6);
  return { length: up(thing.length), width: up(thing.width), height: up(thing.height) };
}

/** Why there is no box of this size, in words for the person, or nothing. */
export function boxProblem(inside: Size, card: number): string | undefined {
  const sides = [inside.length, inside.width, inside.height];
  if (!sides.every((mm) => Number.isFinite(mm) && mm >= SMALLEST && mm <= LARGEST))
    return `Each side of the box is from ${SMALLEST} to ${LARGEST} mm.`;
  if (!(Number.isFinite(card) && card >= 0.1 && card <= 2)) return "The card is from 0.1 to 2 mm thick.";
  return undefined;
}

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function tuckBox(inside: Size, card: number): Box {
  const problem = boxProblem(inside, card);
  if (problem) throw new RangeError(problem);
  // A panel is as long as the room and the fold at its ends.
  const l = inside.length + card;
  const w = inside.width + card;
  const h = inside.height + card;
  // The last side lies under the glue flap, so it is one card shorter.
  const last = w - card;
  const glue = between(w * 0.3, 8, 18);
  const tuck = between(w * 0.3, 8, 20);
  const dust = Math.min(l / 2, w * 0.6);
  const slant = glue * Math.tan(Math.PI / 12);
  // The two corners of a tongue may not reach each other on a narrow lid.
  const corner = Math.min(tuck * 0.5, l / 4);
  const nick = 1;

  const top = w + tuck;
  const bottom = top + h;
  const x0 = glue;
  const x1 = x0 + l;
  const x2 = x1 + w;
  const x3 = x2 + l;
  const x4 = x3 + last;

  const at = (x: number, y: number): Point => ({ x, y });
  // A flap on a side, which holds dust out. `away` is -1 above the body and 1 below it.
  const flap = (from: number, to: number, edge: number, away: -1 | 1) => [
    at(from, edge),
    at(from + nick, edge + away * nick),
    at(from + nick, edge + away * (dust - corner / 2)),
    at(from + nick + corner / 2, edge + away * dust),
    at(to - nick - corner / 2, edge + away * dust),
    at(to - nick, edge + away * (dust - corner / 2)),
    at(to - nick, edge + away * nick),
    at(to, edge),
  ];
  // A lid and the tongue that tucks in, from left to right.
  const lid = (edge: number, away: -1 | 1) => [
    at(x2, edge),
    at(x2, edge + away * w),
    at(x2, edge + away * (w + tuck - corner)),
    at(x2 + corner, edge + away * (w + tuck)),
    at(x3 - corner, edge + away * (w + tuck)),
    at(x3, edge + away * (w + tuck - corner)),
    at(x3, edge + away * w),
    at(x3, edge),
  ];
  const cut = [
    at(x0, top),
    ...flap(x1, x2, top, -1),
    ...lid(top, -1),
    ...flap(x3, x4, top, -1),
    ...flap(x3, x4, bottom, 1).reverse(),
    ...lid(bottom, 1).reverse(),
    ...flap(x1, x2, bottom, 1).reverse(),
    at(x0, bottom),
    at(0, bottom - slant),
    at(0, top + slant),
  ].filter((p, i, all) => {
    const before = all[i - 1];
    return !before || before.x !== p.x || before.y !== p.y;
  });

  const creases: [Point, Point][] = [x0, x1, x2, x3].map((x) => [at(x, top), at(x, bottom)]);
  for (const [from, to] of [
    [x1, x2],
    [x2, x3],
    [x3, x4],
  ] as const)
    creases.push([at(from, top), at(to, top)], [at(from, bottom), at(to, bottom)]);
  creases.push([at(x2, top - w), at(x3, top - w)], [at(x2, bottom + w), at(x3, bottom + w)]);

  const side = (x: number, width: number): Rect => ({ x, y: top, width, height: h });
  return {
    inside,
    card,
    sheet: { width: x4, height: bottom + w + tuck },
    cut,
    creases,
    panels: {
      front: side(x0, l),
      right: side(x1, w),
      back: side(x2, l),
      left: side(x3, last),
      top: { x: x2, y: top - w, width: l, height: w },
      bottom: { x: x2, y: bottom, width: l, height: w },
    },
  };
}
