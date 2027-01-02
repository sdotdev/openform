// What a brand looks like beyond its logo: tints, a repeat pattern, printed
// pieces and pictures of them in use. All of it is drawn from the same few choices.
import { type Brand, FONTS, markShapes } from "./brand.ts";
import { escaped, line, n } from "./svg.ts";

/** A drawing of its own size, which can be saved alone or put in a picture. */
type Art = { w: number; h: number; body: string };

const svg = ({ w, h, body }: Art) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}">${body}</svg>`;

/** One #rrggbb colour moved towards another: 0 is the first, 1 the second. */
const mix = (from: string, to: string, by: number) =>
  `#${[1, 3, 5]
    .map((i) => {
      const [a, b] = [from, to].map((c) => Number.parseInt(c.slice(i, i + 2), 16)) as [number, number];
      return Math.round(a + (b - a) * by)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;

/** A colour from pale to deep, with itself in the middle. */
export const tints = (colour: string) =>
  [0.8, 0.6, 0.4, 0.2, 0].map((by) => mix(colour, "#ffffff", by)).concat(mix(colour, "#000000", 0.35));

const accentOf = (b: Brand) => b.accent || b.ink;
const reversedOnInk = (b: Brand): Brand => ({ ...b, ink: b.paper, paper: b.ink });
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ""} fill="${fill}"/>`;
const text = (b: Brand, words: string, x: number, y: number, size: number, room: number, fill: string, weight = 400) =>
  line(words, x, y, size, room, fill, weight, FONTS[b.type_style ?? "sans"]);

/**
 * The mark repeated over a rectangle, every other row moved half a step and a
 * few in the accent colour. Marks that would cross an edge are left out, so that
 * the drawing needs no clipping and can go into the box's PDF.
 */
export function patternShapes(brand: Brand, x: number, y: number, w: number, h: number, step: number): string {
  const size = step * 0.5;
  const light = reversedOnInk(brand);
  const marked: Brand = { ...light, ink: accentOf(brand), accent: brand.paper };
  const columns = Math.max(1, Math.floor(w / step));
  const rows = Math.max(1, Math.floor(h / step));
  const [left, top] = [x + (w - columns * step) / 2, y + (h - rows * step) / 2];
  let out = rect(x, y, w, h, brand.ink);
  for (let row = 0; row < rows; row++) {
    const shift = row % 2;
    for (let column = 0; column < columns - shift; column++) {
      out += markShapes(
        (column + 2 * row) % 5 === 2 ? marked : light,
        left + (column + shift / 2) * step + (step - size) / 2,
        top + row * step + (step - size) / 2,
        size,
      );
    }
  }
  return out;
}

export const patternSvg = (brand: Brand, w = 960, h = 320, step = 80) =>
  svg({ w, h, body: patternShapes(brand, 0, 0, w, h, step) });

const stacked = (b: Brand): Art => ({
  w: 400,
  h: 360,
  body:
    rect(0, 0, 400, 360, b.paper) +
    markShapes(b, 120, 40, 160) +
    text(b, b.name, 200, 268, 48, 340, b.ink, 700) +
    text(b, b.tagline, 200, 310, 20, 340, b.ink),
});
export const stackedSvg = (brand: Brand) => svg(stacked(brand));

/** The mark on its grid, with the clear space that is kept round it. */
export function constructionSvg(brand: Brand): string {
  const guide = accentOf(brand);
  const across = [40, 80, 120, 160, 200, 240, 280, 320, 360];
  const grid = across
    .map((a) => `<path d="M${a} 0V400M0 ${a}H400" stroke="${brand.ink}" stroke-opacity="0.12" fill="none"/>`)
    .join("");
  const keys = `<g fill="none" stroke="${guide}" stroke-width="1.5"><rect x="80" y="80" width="240" height="240"/><circle cx="200" cy="200" r="120"/><path d="M80 80L320 320M320 80L80 320"/><rect x="20" y="20" width="360" height="360" stroke-dasharray="6 6"/></g>`;
  return svg({
    w: 400,
    h: 400,
    body: rect(0, 0, 400, 400, brand.paper) + grid + markShapes(brand, 80, 80, 240) + keys,
  });
}

// Printed pieces. Each is a file of its own, and also what the pictures show.

const cardFront = (b: Brand): Art => ({
  w: 340,
  h: 220,
  body: patternShapes(b, 0, 0, 340, 220, 68) + rect(110, 50, 120, 120, b.paper, 18) + markShapes(b, 130, 70, 80),
});

const cardBack = (b: Brand, contact: string): Art => ({
  w: 340,
  h: 220,
  body:
    rect(0, 0, 340, 220, b.paper) +
    markShapes(b, 146, 30, 48) +
    text(b, b.name, 170, 122, 30, 300, b.ink, 700) +
    text(b, b.tagline, 170, 150, 14, 300, b.ink) +
    rect(150, 168, 40, 4, accentOf(b), 2) +
    text(b, contact, 170, 198, 12, 300, b.ink),
});

const sticker = (b: Brand): Art => {
  const ring = `${b.name}  •  ${b.tagline || b.name}  •`;
  return {
    w: 300,
    h: 300,
    body:
      `<circle cx="150" cy="150" r="148" fill="${b.ink}"/><circle cx="150" cy="150" r="96" fill="${b.paper}"/>` +
      markShapes(b, 92, 92, 116) +
      `<path id="ring" d="M150 150m-113 0a113 113 0 1 1 226 0a113 113 0 1 1 -226 0" fill="none"/>` +
      `<text font-family="${FONTS[b.type_style ?? "sans"]}" font-size="22" font-weight="700" fill="${b.paper}"><textPath href="#ring" textLength="704" lengthAdjust="spacingAndGlyphs">${escaped(ring)}</textPath></text>`,
  };
};

const tag = (b: Brand): Art => ({
  w: 220,
  h: 380,
  body:
    `<path d="M50 0H170L220 50V366Q220 380 206 380H14Q0 380 0 366V50Z" fill="${b.paper}"/>` +
    `<circle cx="110" cy="36" r="13" fill="${mix(b.ink, "#000000", 0.5)}"/>` +
    markShapes(b, 60, 92, 100) +
    text(b, b.name, 110, 240, 30, 190, b.ink, 700) +
    text(b, b.tagline, 110, 268, 14, 190, b.ink) +
    patternShapes(b, 0, 296, 220, 66, 44),
});

const post = (b: Brand): Art => ({
  w: 400,
  h: 400,
  body:
    rect(0, 0, 400, 400, accentOf(b)) +
    rect(28, 28, 344, 344, b.paper, 20) +
    markShapes(b, 140, 66, 120) +
    text(b, `Meet ${b.name}`, 200, 252, 38, 300, b.ink, 700) +
    text(b, b.tagline, 200, 290, 18, 300, b.ink) +
    rect(170, 318, 60, 6, accentOf(b), 3),
});

export const printed = (brand: Brand, contact = "") => ({
  "business-card-front.svg": svg(cardFront(brand)),
  "business-card-back.svg": svg(cardBack(brand, contact)),
  "sticker.svg": svg(sticker(brand)),
  "hang-tag.svg": svg(tag(brand)),
  "social-post.svg": svg(post(brand)),
});

// Pictures of the pieces in use. To look at, not to print.

/** A piece set down in a picture, `width` wide, turned and with a soft shadow. */
function laid(art: Art, x: number, y: number, width: number, turn = 0, rx = 6, round = false): string {
  const height = (width * art.h) / art.w;
  const shadow = (d: number) =>
    round
      ? `<circle cx="${n(width / 2 + d)}" cy="${n(height / 2 + d)}" r="${n(width / 2)}" fill="#000000" fill-opacity="0.12"/>`
      : `<rect x="${n(d)}" y="${n(d)}" width="${n(width)}" height="${n(height)}" rx="${rx}" fill="#000000" fill-opacity="0.12"/>`;
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${turn} ${n(width / 2)} ${n(height / 2)})">${shadow(9)}${shadow(4)}<svg width="${n(width)}" height="${n(height)}" viewBox="0 0 ${art.w} ${art.h}">${art.body}</svg></g>`;
}

const scene = (back: string, inner: string) => svg({ w: 480, h: 360, body: rect(0, 0, 480, 360, back) + inner });

/** Each picture by what it shows. */
export function inUse(brand: Brand, contact = ""): Record<string, string> {
  const table = mix(brand.ink, "#d9d6d0", 0.82);
  const dim = mix(brand.ink, "#000000", 0.45);
  const icon = (x: number, y: number, fill: string) => rect(x, y, 52, 52, fill, 13);
  const others = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    .filter((i) => i !== 5)
    .map((i) => icon(126 + (i % 4) * 60, 70 + Math.floor(i / 4) * 76, mix(dim, "#ffffff", 0.14 + (i % 3) * 0.05)))
    .join("");
  const phone =
    rect(108, 22, 264, 420, "#101012", 40) +
    rect(116, 30, 248, 410, dim, 34) +
    rect(204, 40, 72, 18, "#101012", 9) +
    others +
    rect(186, 146, 52, 52, brand.paper, 13) +
    markShapes(brand, 191, 151, 42) +
    text(brand, brand.name, 212, 212, 11, 60, "#ffffff", 600);
  // Tape across a plain carton: the mark and the name, over and over.
  const tape = Array.from(
    { length: 4 },
    (_, i) =>
      markShapes(reversedOnInk(brand), 18 + i * 150, 157, 42) +
      text(brand, brand.name, 116 + i * 150, 186, 20, 84, brand.paper, 700),
  ).join("");
  return {
    "Business cards": scene(
      table,
      laid(cardBack(brand, contact), 50, 50, 250, -8) + laid(cardFront(brand), 190, 150, 250, 6),
    ),
    "App icon": scene(mix(brand.paper, "#000000", 0.08), phone),
    "Hang tag": scene(
      accentOf(brand),
      `<path d="M240 0C300 20 200 40 240 66" stroke="${dim}" stroke-width="3" fill="none"/>` +
        laid(tag(brand), 160, 40, 160, 4, 14),
    ),
    Stickers: scene(
      table,
      laid(sticker(brand), 40, 60, 210, -12, 6, true) +
        laid(sticker({ ...brand, ink: accentOf(brand), accent: brand.ink }), 250, 130, 180, 14, 6, true),
    ),
    "Packing tape": scene(
      "#b98d5f",
      `<path d="M0 180H480" stroke="#000000" stroke-opacity="0.25" stroke-width="2"/>` +
        `<g transform="rotate(-7 240 180)">${rect(-40, 142, 620, 72, brand.ink)}<g transform="translate(-20 0)">${tape}</g></g>`,
    ),
    "Social post": scene(mix(brand.ink, "#ffffff", 0.9), laid(post(brand), 90, 30, 300, 0, 10)),
  };
}
