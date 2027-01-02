// The files that are printed: the flat box with its print, and a label.

import type { Box, Rect } from "./box.ts";
import { type Brand, FONTS, markShapes } from "./brand.ts";
import { patternShapes } from "./kit.ts";
import { line, n } from "./svg.ts";

const words = (brand: Brand, text: string, x: number, y: number, size: number, room: number, weight = 400) =>
  line(text, x, y, size, room, brand.ink, weight, FONTS[brand.type_style ?? "sans"]);

const sheet = (width: number, height: number, title: string, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${n(width)}mm" height="${n(height)}mm" viewBox="0 0 ${n(width)} ${n(height)}"><title>${title}</title>${inner}</svg>`;

/** A named layer, which drawing programs show as one. */
const layer = (name: string, inner: string, style = "") =>
  `<g id="${name}" inkscape:groupmode="layer" inkscape:label="${name}"${style}>${inner}</g>`;

/** Mark, name and line under it, in the middle of one side of the box. */
function face(brand: Brand, side: Rect): string {
  const mark = Math.min(side.width, side.height) * 0.42;
  const room = side.width * 0.86;
  const text = mark * 0.3;
  const x = side.x + side.width / 2;
  const y = side.y + (side.height - mark - text * 2.6) / 2;
  return (
    markShapes(brand, x - mark / 2, y, mark) +
    words(brand, brand.name, x, y + mark + text * 1.35, text, room, 600) +
    words(brand, brand.tagline, x, y + mark + text * 2.5, text * 0.6, room)
  );
}

/** What is printed on the flat box, without the lines to cut and fold along. */
function boxPrint(box: Box, brand: Brand, facts: readonly string[]): string {
  const { panels } = box;
  const { back, top } = panels;
  const size = Math.min(back.width, back.height) * 0.055;
  const paper = `<polygon points="${box.cut.map((p) => `${n(p.x)},${n(p.y)}`).join(" ")}" fill="${brand.paper}"/>`;
  const lidMark = Math.min(top.height, top.width) * 0.5;
  const art =
    face(brand, panels.front) +
    words(brand, brand.name, back.x + back.width / 2, back.y + size * 2.5, size * 1.2, back.width * 0.86, 600) +
    facts
      .map((fact, i) =>
        line(fact, back.x + back.width / 2, back.y + size * (4.5 + i * 1.6), size, back.width * 0.86, brand.ink),
      )
      .join("") +
    // The lid hangs from the back, so its art is turned half round to read from the front.
    `<g transform="rotate(180 ${n(top.x + top.width / 2)} ${n(top.y + top.height / 2)})">${markShapes(brand, top.x + (top.width - lidMark) / 2, top.y + (top.height - lidMark) / 2, lidMark)}</g>` +
    line(
      "Not tested by folding. Print at 100% and try one.",
      back.x + back.width / 2,
      back.y + back.height - size,
      size * 0.7,
      back.width * 0.86,
      brand.ink,
    );
  // The two sides carry the pattern, so that the box is the brand from every side.
  const sides = [box.panels.right, box.panels.left]
    .map((s) => patternShapes(brand, s.x, s.y, s.width, s.height, Math.max(8, Math.min(s.width, s.height) / 3)))
    .join("");
  return layer("print", paper + sides + art);
}

const named = (box: Box) => {
  const { length, width, height } = box.inside;
  return `Box, ${n(length)} × ${n(width)} × ${n(height)} mm inside`;
};

/** The print alone, to wrap round the box in a 3D view. */
export function boxArtSvg(box: Box, brand: Brand, facts: readonly string[] = []): string {
  return sheet(box.sheet.width, box.sheet.height, named(box), boxPrint(box, brand, facts));
}

/**
 * The flat box at true size: print, cut lines and fold lines, each on its own
 * layer. `facts` are lines for the back, and only what the project really holds.
 */
export function boxSvg(box: Box, brand: Brand, facts: readonly string[] = []): string {
  const cut = `<polygon points="${box.cut.map((p) => `${n(p.x)},${n(p.y)}`).join(" ")}"/>`;
  const folds = box.creases
    .map(([a, b]) => `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}"/>`)
    .join("");
  return sheet(
    box.sheet.width,
    box.sheet.height,
    named(box),
    boxPrint(box, brand, facts) +
      layer("cut", cut, ' fill="none" stroke="#000000" stroke-width="0.25"') +
      layer("fold", folds, ' fill="none" stroke="#ff0000" stroke-width="0.25" stroke-dasharray="2 1.5"'),
  );
}

export const LABEL = { width: 80, height: 50 };

/** A label to stick on, with the mark, the name and the given facts (six at most are drawn). */
export function labelSvg(brand: Brand, facts: readonly string[] = []): string {
  const { width, height } = LABEL;
  const mark = 12;
  const x = width / 2;
  return sheet(
    width,
    height,
    "Label",
    layer(
      "print",
      `<rect width="${width}" height="${height}" fill="${brand.paper}"/>` +
        markShapes(brand, x - mark / 2, 3, mark) +
        words(brand, brand.name, x, 21, 5, width - 10, 600) +
        facts
          .slice(0, 6)
          .map((fact, i) => line(fact, x, 26 + i * 4, 2.8, width - 10, brand.ink))
          .join(""),
    ),
  );
}

/**
 * The closed box as it looks from in front and a little above: its front, its
 * right side and its top. A picture to look at, not to print.
 */
export function boxPictureSvg(inside: { length: number; width: number; height: number }, brand: Brand): string {
  const { length: l, width: w, height: h } = inside;
  // Going back, a point moves right and up, at half its length.
  const dx = w * 0.45;
  const dy = w * 0.3;
  const points = (all: [number, number][]) => all.map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
  const side = (all: [number, number][], shade: number) =>
    `<polygon points="${points(all)}" fill="${brand.paper}"/><polygon points="${points(all)}" fill="#000000" fill-opacity="${shade}" stroke="#000000" stroke-opacity="0.35" stroke-width="${n(Math.max(l, h) * 0.004)}"/>`;
  const front: [number, number][] = [
    [0, dy],
    [l, dy],
    [l, dy + h],
    [0, dy + h],
  ];
  const right: [number, number][] = [
    [l, dy],
    [l + dx, 0],
    [l + dx, h],
    [l, dy + h],
  ];
  const top: [number, number][] = [
    [0, dy],
    [dx, 0],
    [l + dx, 0],
    [l, dy],
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(l + dx)}" height="${n(h + dy)}" viewBox="0 0 ${n(l + dx)} ${n(h + dy)}">${side(front, 0)}${side(right, 0.14)}${side(top, 0.05)}${face(brand, { x: 0, y: dy, width: l, height: h })}</svg>`;
}

/**
 * A card insert that holds the product in the middle of its box: a platform with
 * a window of the product's size, and four walls that fold down from it. Nothing
 * when there is no room for one. `thing` and `inside` are in mm.
 */
export function insertSvg(
  inside: { length: number; width: number; height: number },
  thing: { length: number; width: number },
): string | undefined {
  // A millimetre of play on the window, and one so that the platform goes into the box.
  const [l, w] = [inside.length - 1, inside.width - 1];
  const [a, b] = [thing.length + 1, thing.width + 1];
  if (l - a < 4 || w - b < 4) return undefined;
  const d = Math.min(40, Math.round(inside.height / 4));
  const [x, y] = [(l - a) / 2 + d, (w - b) / 2 + d];
  const outline = `M${n(d)} 0H${n(d + l)}V${n(d)}H${n(2 * d + l)}V${n(d + w)}H${n(d + l)}V${n(2 * d + w)}H${n(d)}V${n(d + w)}H0V${n(d)}H${n(d)}Z`;
  const window_ = `M${n(x)} ${n(y)}h${n(a)}v${n(b)}h${n(-a)}Z`;
  const folds = [
    [d, d, d + l, d],
    [d + l, d, d + l, d + w],
    [d + l, d + w, d, d + w],
    [d, d + w, d, d],
  ]
    .map(([x1, y1, x2, y2]) => `<line x1="${n(x1 ?? 0)}" y1="${n(y1 ?? 0)}" x2="${n(x2 ?? 0)}" y2="${n(y2 ?? 0)}"/>`)
    .join("");
  return sheet(
    l + 2 * d,
    w + 2 * d,
    "Insert",
    layer("print", `<path d="${outline}${window_}" fill="#ffffff" fill-rule="evenodd"/>`) +
      layer("cut", `<path d="${outline}${window_}"/>`, ' fill="none" stroke="#000000" stroke-width="0.25"') +
      layer("fold", folds, ' fill="none" stroke="#ff0000" stroke-width="0.25" stroke-dasharray="2 1.5"'),
  );
}

/** The mark with the name beside it, for a header or a website. */
export function lockupSvg(brand: Brand): string {
  const height = 160;
  // About the width of the name at its size, as `line` reckons it.
  const name = Math.ceil([...brand.name].length * 72 * 0.6);
  const under = Math.ceil([...brand.tagline].length * 30 * 0.6);
  const room = Math.min(900, Math.max(name, under));
  const width = 176 + room;
  const x = 160 + room / 2;
  const y = brand.tagline ? 80 : 105;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${height}" viewBox="0 0 ${n(width)} ${height}">${markShapes(brand, 16, 16, 128)}${words(brand, brand.name, x, y, 72, room, 600)}${words(brand, brand.tagline, x, 124, 30, room)}</svg>`;
}
