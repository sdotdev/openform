// A character's outline as whole pixels, so that it is drawn like the rest of
// openform's pixel art. Shade and light are dots laid by a 4x4 Bayer matrix.

const MATRIX = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** One pixel of a character, in the units of its drawing. */
export const PIXEL = 5.4;
const HALF = 54;
const COUNT = (HALF * 2) / PIXEL;

export interface Pixels {
  /** The whole outline in four parts, which arrive one after another. */
  parts: string[];
  shade: string;
  light: string;
}

const made = new Map<string, Pixels | null>();

/** Null where there is no canvas to ask, such as in a unit test. */
export function pixelate(path: string): Pixels | null {
  let found = made.get(path);
  if (found !== undefined) return found;
  const paint = typeof Path2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
  found = null;
  if (paint) {
    const shape = new Path2D(path);
    const parts = ["", "", "", ""];
    let shade = "";
    let light = "";
    for (let j = 0; j < COUNT; j++)
      for (let i = 0; i < COUNT; i++) {
        const x = i * PIXEL - HALF;
        const y = j * PIXEL - HALF;
        if (!paint.isPointInPath(shape, x + PIXEL / 2, y + PIXEL / 2)) continue;
        // A hair wider than its cell, so that no seam shows between neighbours.
        const square = `M${x.toFixed(1)} ${y.toFixed(1)}h${PIXEL + 0.35}v${PIXEL + 0.35}h${-PIXEL - 0.35}z`;
        const level = (MATRIX[(j & 3) * 4 + (i & 3)]! + 0.5) / 16;
        parts[Math.floor(level * 4)] += square;
        // Darker towards the bottom right, lighter towards the top left.
        const away = (x + y) / 80;
        if (away * 0.9 > level) shade += square;
        else if (-away * 0.75 - 0.1 > level) light += square;
      }
    found = { parts, shade, light };
  }
  made.set(path, found);
  return found;
}
