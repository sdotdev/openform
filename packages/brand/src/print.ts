// The files that are printed: the flat box with its print, and a label.
import type { Box, Rect } from "./box.ts";
import { type Brand, markShapes } from "./brand.ts";
import { line, n } from "./svg.ts";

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
    line(brand.name, x, y + mark + text * 1.35, text, room, brand.ink, 600) +
    line(brand.tagline, x, y + mark + text * 2.5, text * 0.6, room, brand.ink)
  );
}

/**
 * The flat box at true size: print, cut lines and fold lines, each on its own
 * layer. `facts` are lines for the back, and only what the project really holds.
 */
export function boxSvg(box: Box, brand: Brand, facts: readonly string[] = []): string {
  const { panels } = box;
  const { back, top } = panels;
  const size = Math.min(back.width, back.height) * 0.055;
  const paper = `<polygon points="${box.cut.map((p) => `${n(p.x)},${n(p.y)}`).join(" ")}" fill="${brand.paper}"/>`;
  const lidMark = Math.min(top.height, top.width) * 0.5;
  const art =
    face(brand, panels.front) +
    line(brand.name, back.x + back.width / 2, back.y + size * 2.5, size * 1.2, back.width * 0.86, brand.ink, 600) +
    facts
      .map((fact, i) =>
        line(fact, back.x + back.width / 2, back.y + size * (4.5 + i * 1.6), size, back.width * 0.86, brand.ink),
      )
      .join("") +
    markShapes(brand, top.x + (top.width - lidMark) / 2, top.y + (top.height - lidMark) / 2, lidMark) +
    line(
      "Not tested by folding. Print at 100% and try one.",
      back.x + back.width / 2,
      back.y + back.height - size,
      size * 0.7,
      back.width * 0.86,
      brand.ink,
    );
  const cut = `<polygon points="${box.cut.map((p) => `${n(p.x)},${n(p.y)}`).join(" ")}"/>`;
  const folds = box.creases
    .map(([a, b]) => `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}"/>`)
    .join("");
  const { length, width, height } = box.inside;
  return sheet(
    box.sheet.width,
    box.sheet.height,
    `Box, ${n(length)} × ${n(width)} × ${n(height)} mm inside`,
    layer("print", paper + art) +
      layer("cut", cut, ' fill="none" stroke="#000000" stroke-width="0.25"') +
      layer("fold", folds, ' fill="none" stroke="#ff0000" stroke-width="0.25" stroke-dasharray="2 1.5"'),
  );
}

export const LABEL = { width: 80, height: 50 };

/** A label to stick on, with the mark, the name and the given facts (four at most are drawn). */
export function labelSvg(brand: Brand, facts: readonly string[] = []): string {
  const { width, height } = LABEL;
  const mark = 14;
  const x = width / 2;
  return sheet(
    width,
    height,
    "Label",
    layer(
      "print",
      `<rect width="${width}" height="${height}" fill="${brand.paper}"/>` +
        markShapes(brand, x - mark / 2, 5, mark) +
        line(brand.name, x, 26, 6, width - 10, brand.ink, 600) +
        facts
          .slice(0, 4)
          .map((fact, i) => line(fact, x, 32 + i * 4.5, 3, width - 10, brand.ink))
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
