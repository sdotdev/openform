// A picture of a shape for an agent, which otherwise cannot see that it looks wrong:
// from the front, the right, the top and one corner, each flat and lit from the viewer.
import type { Made } from "@openform/cad";

type Vector = [number, number, number];
export type View = Pick<Made["view"], "positions" | "triangles"> & {
  /** For each triangle, which of `PALETTE` it is drawn in. Without it, all are the first. */
  marks?: Uint8Array | undefined;
  /** Takes the half that is towards the viewer away, to show the inside. */
  cut?: Cut | undefined;
  /** The colours that the code gave the shape, for runs of triangles in order. One with none takes its mark's. */
  colours?: Made["view"]["colours"] | undefined;
  /** A name for each mark, written under the picture. */
  legend?: string[] | undefined;
};

export interface Cut {
  across: "width" | "depth" | "height";
  /** In percent, from the left, the front or the bottom. */
  at: number;
}

/** The colour of one piece among several, as parts of red, green and blue. */
export const PALETTE: readonly Vector[] = [
  [0.82, 0.9, 1],
  [1, 0.72, 0.38],
  [0.55, 0.9, 0.55],
  [0.92, 0.6, 0.9],
  [0.98, 0.9, 0.42],
  [0.45, 0.85, 0.9],
  [1, 0.6, 0.6],
  [0.72, 0.7, 1],
  [0.78, 0.66, 0.5],
  [0.7, 0.78, 0.78],
];
/** What is seen of the inside of a shape that is cut open. */
const INSIDE: Vector = [0.75, 0.25, 0.2];

/** For each, the ways to the right, up and towards the viewer. z is up. */
export const SIDES: readonly { name: string; right: Vector; up: Vector; towards: Vector }[] = [
  { name: "Front", right: [1, 0, 0], up: [0, 0, 1], towards: [0, -1, 0] },
  { name: "Right", right: [0, 1, 0], up: [0, 0, 1], towards: [1, 0, 0] },
  { name: "Top", right: [1, 0, 0], up: [0, 1, 0], towards: [0, 0, 1] },
  {
    name: "Corner",
    right: [0.707, 0.707, 0],
    up: [-0.408, 0.408, 0.816],
    towards: [0.577, -0.577, 0.577],
  },
];

/** The size of one of the four, in pixels. */
export const SIDE = 384;
const EDGE = 24;

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Above these a picture takes too long, or too much memory, to be worth making. */
const MOST_TRIANGLES = 200_000;
const MOST_TRIES = 100_000_000;

/** The axis that a cut goes across, the place on it, and which side of the place stays. */
function plane(corners: Vector[], { across, at }: Cut) {
  const axis = ({ width: 0, depth: 1, height: 2 } as const)[across];
  let [low, high] = [Infinity, -Infinity];
  for (const p of corners) [low, high] = [Math.min(low, p[axis]), Math.max(high, p[axis])];
  // The front view looks along y, so there the nearer half is the low one.
  return { axis, place: low + ((high - low) * at) / 100, keep: across === "depth" ? -1 : 1 };
}

/** RGBA of the four sides in two rows, all at one scale. */
export function draw({ positions, triangles, marks, colours, cut }: View) {
  if (triangles.length / 3 > MOST_TRIANGLES) throw new Error("the shape has too many faces to draw.");
  let tries = 0;
  const width = 2 * SIDE;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  const corners: Vector[] = [];
  for (const i of triangles) {
    corners.push([positions[3 * i] as number, positions[3 * i + 1] as number, positions[3 * i + 2] as number]);
  }
  const through = cut && plane(corners, cut);
  const own = (colours ?? []).flatMap(({ triangles: count, colour }) =>
    Array<Vector | undefined>(count).fill(
      colour ? ([1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16) / 255) as Vector) : undefined,
    ),
  );
  const seen = SIDES.map(({ right, up, towards }) => {
    const points = corners.map((p): Vector => [dot(p, right), dot(p, up), dot(p, towards)]);
    let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of points) {
      [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
    }
    return { points, centre: [(minX + maxX) / 2, (minY + maxY) / 2], size: Math.max(maxX - minX, maxY - minY) };
  });
  const scale = (SIDE - 2 * EDGE) / (Math.max(...seen.map((s) => s.size)) || 1);
  for (const [side, { points, centre }] of seen.entries()) {
    const [left, top] = [(side % 2) * SIDE, Math.floor(side / 2) * SIDE];
    const depth = new Float32Array(SIDE * SIDE).fill(-Infinity);
    for (let t = 0; t + 2 < points.length; t += 3) {
      const [a, b, c] = [points[t], points[t + 1], points[t + 2]].map((p) => {
        const [x, y, z] = p as Vector;
        return [
          SIDE / 2 + (x - (centre[0] as number)) * scale,
          SIDE / 2 - (y - (centre[1] as number)) * scale,
          z * scale,
        ] as Vector;
      }) as [Vector, Vector, Vector];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      // Too thin to cover a pixel.
      if (Math.abs(area) < 1e-6) continue;
      // How much it faces the viewer, from its way out.
      const u: Vector = [b[0] - a[0], a[1] - b[1], b[2] - a[2]];
      const v: Vector = [c[0] - a[0], a[1] - c[1], c[2] - a[2]];
      const out: Vector = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const facing = Math.abs(out[2]) / (Math.hypot(...out) || 1);
      const inside = through && out[2] < 0;
      const given = !inside && own[t / 3];
      // A given colour stays close to itself, and a dark one still shows its faces.
      const light = given ? 190 + 80 * facing : 70 + 150 * facing;
      const tint = inside ? INSIDE : given || (PALETTE[(marks?.[t / 3] ?? 0) % PALETTE.length] as Vector);
      // Where each corner is on the cut's axis, less the place of the cut.
      const past = through && [0, 1, 2].map((n) => (corners[t + n] as Vector)[through.axis] - through.place);
      const from = (i: 0 | 1) => Math.max(0, Math.floor(Math.min(a[i], b[i], c[i])));
      const to = (i: 0 | 1) => Math.min(SIDE - 1, Math.ceil(Math.max(a[i], b[i], c[i])));
      // Many large faces over one another, which no real part has.
      tries += Math.max(0, to(0) - from(0) + 1) * Math.max(0, to(1) - from(1) + 1);
      if (tries > MOST_TRIES) throw new Error("the shape has too much detail to draw.");
      for (let y = from(1); y <= to(1); y++) {
        for (let x = from(0); x <= to(0); x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const wa = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area;
          const wb = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area;
          const wc = 1 - wa - wb;
          if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
          if (past && through) {
            const here = wa * (past[0] as number) + wb * (past[1] as number) + wc * (past[2] as number);
            if (here * through.keep > 0) continue;
          }
          const z = wa * a[2] + wb * b[2] + wc * c[2];
          if (z <= (depth[y * SIDE + x] as number)) continue;
          depth[y * SIDE + x] = z;
          const at = ((top + y) * width + left + x) * 4;
          const lift = given ? 30 * facing : 0;
          pixels[at] = light * tint[0] + lift;
          pixels[at + 1] = light * tint[1] + lift;
          pixels[at + 2] = light * tint[2] + lift;
        }
      }
    }
    // Where the surface steps back or ends, a dark line, so that edges and holes show.
    const at = (x: number, y: number) => depth[y * SIDE + x] as number;
    for (let y = 1; y < SIDE - 1; y++) {
      for (let x = 1; x < SIDE - 1; x++) {
        const bend = Math.abs(at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) - 4 * at(x, y));
        if (at(x, y) === -Infinity || !(bend > 1.5)) continue;
        pixels.fill(30, ((top + y) * width + left + x) * 4, ((top + y) * width + left + x) * 4 + 3);
      }
    }
  }
  return pixels;
}

/** A line of the legend under the picture. */
const LINE = 20;

/** The same as a PNG file in base64, with each side and each mark named. Needs OffscreenCanvas. */
export async function paint(view: View): Promise<string> {
  const legend = view.legend ?? [];
  const rows = Math.ceil(legend.length / 3);
  const canvas = new OffscreenCanvas(2 * SIDE, 2 * SIDE + (rows ? rows * LINE + 8 : 0));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("this window cannot draw a picture.");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.putImageData(new ImageData(draw(view), 2 * SIDE), 0, 0);
  context.strokeStyle = "silver";
  context.font = "16px sans-serif";
  context.fillStyle = "black";
  for (const [i, { name }] of SIDES.entries()) {
    const [x, y] = [(i % 2) * SIDE, Math.floor(i / 2) * SIDE];
    context.strokeRect(x + 0.5, y + 0.5, SIDE, SIDE);
    context.fillText(name, x + 8, y + 20);
  }
  const wide = (2 * SIDE) / 3;
  for (const [i, name] of legend.entries()) {
    const [x, y] = [(i % 3) * wide + 8, 2 * SIDE + 4 + Math.floor(i / 3) * LINE];
    const [r, g, b] = PALETTE[i % PALETTE.length] as Vector;
    context.fillStyle = `rgb(${r * 200} ${g * 200} ${b * 200})`;
    context.fillRect(x, y + 3, 12, 12);
    context.fillStyle = "black";
    context.fillText(name, x + 18, y + 15, wide - 28);
  }
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
