// Outlines of spur gears and racks for the examples, drawn with straight 20° flanks.
// Points are flat, in the plane of the gear. Sizes are in mm.
export type Flat = [number, number];
const SLOPE = Math.tan((20 * Math.PI) / 180);
// Thinner than half the pitch, so that the teeth have play and do not bind.
const THICK = 0.38 * Math.PI;

/** A gear round (0, 0), with teeth at these angles in degrees. Fewer than all of them make a sector. */
export function gear(
  module: number,
  teeth: number,
  at: number[] = [...Array(teeth).keys()].map((k) => (k * 360) / teeth),
): Flat[] {
  const pitch = (module * teeth) / 2;
  const [root, tip] = [pitch - 1.25 * module, pitch + module];
  const [wide, narrow] = [(module * THICK) / 2 + 1.25 * module * SLOPE, (module * THICK) / 2 - module * SLOPE];
  const point = (r: number, degrees: number, aside: number): Flat => {
    const a = (degrees * Math.PI) / 180 + aside / r;
    return [round(r * Math.cos(a)), round(r * Math.sin(a))];
  };
  const out = at.flatMap((d) => [
    point(root, d, -wide),
    point(tip, d, -narrow),
    point(tip, d, narrow),
    point(root, d, wide),
  ]);
  return at.length < teeth ? [...out, [0, 0]] : out;
}

/**
 * A rack whose pitch line is x = 0, its teeth pointing towards -x and its back at x = back.
 * `at` are the middles of its teeth along y, from low to high.
 */
export function rack(module: number, at: number[], from: number, to: number, back: number): Flat[] {
  const [wide, narrow] = [(module * THICK) / 2 + 1.25 * module * SLOPE, (module * THICK) / 2 - module * SLOPE];
  const teeth = at.flatMap((y): Flat[] => [
    [1.25 * module, y - wide],
    [-module, y - narrow],
    [-module, y + narrow],
    [1.25 * module, y + wide],
  ]);
  return [[back, from], [1.25 * module, from], ...teeth, [1.25 * module, to], [back, to]].map(([x, y]) => [
    round(x!),
    round(y!),
  ]);
}

const round = (n: number) => Math.round(n * 1000) / 1000 + 0;

/** Where the teeth of a rack are, so that one gap is at `gap` and they stay within from and to. */
export function along(module: number, gap: number, from: number, to: number): number[] {
  const p = Math.PI * module;
  const out: number[] = [];
  for (let k = Math.ceil((from + p / 2 - gap) / p - 0.5); gap + (k + 0.5) * p <= to - p / 2; k++)
    out.push(gap + (k + 0.5) * p);
  return out;
}

/** The outline as code for the CAD kernel: the start of a drawing that is then closed. */
export const drawing = (points: Flat[]) =>
  `cad.draw([${points[0]}])${points
    .slice(1)
    .map((p) => `.lineTo([${p}])`)
    .join("")}.close()`;
