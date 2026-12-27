import { Refused } from "./refused.ts";
import type { Body, Opened, Point } from "./wire.ts";

/** More would take more memory than a page can be sure to have. */
const MOST = 2_000_000;

/** The triangles of an STL file, in its own unit. */
export interface Triangles {
  /** x, y and z of each corner. Corners at the same place are one. */
  corners: Float32Array;
  /** Three corners per triangle. */
  triangles: Uint32Array;
}

/** Whether this looks like STL. `solid` alone is no proof, because binary files may begin with it too. */
export function isStl(bytes: Uint8Array): boolean {
  if (countIn(bytes) !== undefined) return true;
  // The first three are how a mark that some programs put in front of UTF-8 reads here.
  return /^(\u00EF\u00BB\u00BF)?\s*solid\b/i.test(start(bytes)) && /facet|endsolid/i.test(start(bytes));
}

const start = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes.subarray(0, 4096));

/** The number of triangles that a binary file says it has, if its length agrees or it can be nothing else. */
function countIn(bytes: Uint8Array): number | undefined {
  if (bytes.length < 84) return undefined;
  const count = new DataView(bytes.buffer, bytes.byteOffset).getUint32(80, true);
  return 84 + 50 * count === bytes.length ? count : undefined;
}

export interface StlFile {
  mesh: Triangles;
  bodies: { own: number[]; body: Body }[];
  opened: Opened;
}

export const openStl = (bytes: Uint8Array, unit_mm: number | undefined) => readStl(bytes, unit_mm).opened;

export function readStl(bytes: Uint8Array, unit_mm: number | undefined): StlFile {
  const count = countIn(bytes);
  const [raw, names] = count === undefined ? fromText(bytes) : [fromBinary(bytes, count), []];
  if (!raw.length) throw new Refused("This STL file has no triangles in it.");
  if (!raw.every(Number.isFinite)) throw new Refused("This STL file is damaged: a corner has no place.");
  const mesh = join(raw);
  const all = Array.from({ length: mesh.triangles.length / 3 }, (_, t) => t);
  const name = names.length === 1 ? (names[0] ?? null) : null;
  const bodies = bodiesOf(mesh).map((lump) => ({ own: lump.own, body: measure(mesh, lump, name, unit_mm) }));
  const not_read: string[] = [];
  if (count !== undefined && hasMarks(bytes, count)) {
    not_read.push("Extra marks on the triangles. Some programs keep colours there, each in its own way.");
  }
  const opened: Opened = {
    format: "STL",
    unit: unit_mm ? { name: `${unit_mm} mm`, mm: unit_mm } : null,
    size: sizeOf(mesh, all),
    bodies: bodies.map(({ body }) => body),
    not_read,
  };
  return { mesh, bodies, opened };
}

/** Nine numbers for each triangle. */
function fromBinary(bytes: Uint8Array, count: number): Float32Array {
  limit(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const raw = new Float32Array(9 * count);
  // The first three of the twelve are the way it faces, which the corners say as well.
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 9; k++) raw[9 * t + k] = view.getFloat32(84 + 50 * t + 12 + 4 * k, true);
  }
  return raw;
}

const hasMarks = (bytes: Uint8Array, count: number) => {
  for (let t = 0; t < count; t++) if (bytes[84 + 50 * t + 48] || bytes[84 + 50 * t + 49]) return true;
  return false;
};

function fromText(bytes: Uint8Array): [Float32Array, string[]] {
  const text = new TextDecoder("utf-8").decode(bytes);
  // Not `^` with the flag m, which also begins a line after each carriage return and then takes minutes on many.
  const names = [...text.matchAll(/(?:^|\n)[^\S\n]*solid[^\S\n]+(\S[^\n]*)/gi)]
    .slice(0, 2)
    .map(([, name]) => ((name as string).split(/\sfacet\s+normal\s/i)[0] as string).trim());
  const numbers: number[] = [];
  let facets = 0;
  let ended = false;
  // One word after another, so that a strange file cannot make this slow.
  const word = /\S+/g;
  const next = () => word.exec(text)?.[0] ?? "";
  let line_end = -1;
  let in_name = false;
  for (let at = next(); at; at = next()) {
    const kind = at.toLowerCase();
    if (in_name && word.lastIndex <= line_end) {
      // A name can be any words, but a file may also be one long line.
      if (kind !== "facet" || !/^\s+normal\s/i.test(text.slice(word.lastIndex, word.lastIndex + 20))) continue;
    }
    in_name = kind === "solid" || kind === "endsolid";
    if (in_name && line_end < word.lastIndex) {
      line_end = text.indexOf("\n", word.lastIndex);
      if (line_end < 0) line_end = text.length;
    }
    if (kind === "facet") limit(++facets);
    if (kind === "endsolid") ended = true;
    if (kind !== "vertex") continue;
    for (let k = 0; k < 3; k++) numbers.push(Number(next() || Number.NaN));
  }
  if (numbers.length !== 9 * facets)
    throw new Refused("This STL file is damaged: a triangle does not have three corners.");
  if (!ended) throw new Refused("Part of this STL file is missing: it has no end.");
  return [Float32Array.from(numbers), names];
}

function limit(count: number) {
  if (count > MOST) {
    throw new Refused(`This STL file has more than ${MOST / 1e6} million triangles. Save it again with less detail.`);
  }
}

/** Gives corners at exactly the same place one number, as STL repeats them for every triangle. */
export function join(raw: Float32Array): Triangles {
  const total = raw.length / 3;
  // Adding zero turns -0 into 0, which has other bits.
  const bits = new Uint32Array(raw.map((x) => x + 0).buffer);
  let size = 16;
  while (size < 2 * total) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const triangles = new Uint32Array(total);
  const first: number[] = [];
  for (let i = 0; i < total; i++) {
    const [x, y, z] = [bits[3 * i], bits[3 * i + 1], bits[3 * i + 2]] as Point;
    let hash = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    hash = Math.imul(hash ^ (hash >>> 15), 0x9e3779b1);
    let at = (hash ^ (hash >>> 13)) & (size - 1);
    for (;;) {
      const known = table[at] as number;
      if (known < 0) {
        table[at] = first.length;
        triangles[i] = first.length;
        first.push(i);
        break;
      }
      const j = 3 * (first[known] as number);
      if (bits[j] === x && bits[j + 1] === y && bits[j + 2] === z) {
        triangles[i] = known;
        break;
      }
      at = (at + 1) & (size - 1);
    }
  }
  const corners = new Float32Array(3 * first.length);
  first.forEach((i, at) => {
    for (let k = 0; k < 3; k++) corners[3 * at + k] = raw[3 * i + k] as number;
  });
  return { corners, triangles };
}

interface Lump {
  /** Which triangles. */
  own: number[];
  gaps: boolean;
  turned: boolean;
  /** The surface lies on itself or goes through itself at an edge. */
  overlaps: boolean;
  /** In the unit of the file. Below zero when its faces look inwards, as those of a hollow do. */
  volume: number;
}

/** Triangles that share an edge are one lump, and a lump that is a hollow belongs to the body around it. */
function bodiesOf(mesh: Triangles): Lump[] {
  const { triangles } = mesh;
  const total = triangles.length / 3;
  const lump = Uint32Array.from({ length: total }, (_, t) => t);
  const find = (t: number) => {
    let at = t;
    while (lump[at] !== at) {
      lump[at] = lump[lump[at] as number] as number;
      at = lump[at] as number;
    }
    return at;
  };
  // Each edge is kept once, at a place that its two corners decide.
  let size = 16;
  while (size < 6 * total) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const side = (i: number): Flat => [triangles[i] as number, triangles[i % 3 === 2 ? i - 2 : i + 1] as number];
  /** How often each edge is used, and how much more in one direction than in the other. */
  const uses = new Int32Array(3 * total);
  const more = new Int32Array(3 * total);
  const edge = new Int32Array(3 * total);
  for (let i = 0; i < 3 * total; i++) {
    const [a, b] = side(i);
    const [low, high] = a < b ? [a, b] : [b, a];
    let at = (Math.imul(Math.imul(low, 0x9e3779b1) ^ (high + (low >>> 7)), 0x85ebca6b) >>> 3) & (size - 1);
    for (; (table[at] as number) >= 0; at = (at + 1) & (size - 1)) {
      const [c, d] = side(table[at] as number);
      if (Math.min(c, d) === low && Math.max(c, d) === high) break;
    }
    if ((table[at] as number) < 0) table[at] = i;
    const first = table[at] as number;
    uses[first] = (uses[first] as number) + 1;
    edge[i] = first;
    more[first] = (more[first] as number) + (a < b ? 1 : -1);
    lump[find(Math.floor(i / 3))] = find(Math.floor(first / 3));
  }

  const crowded: number[] = [];
  for (let i = 0; i < 3 * total; i++) {
    const [a, b, c] = triangles.subarray(i - (i % 3), i - (i % 3) + 3) as unknown as Point;
    if ((uses[edge[i] as number] as number) > 2 && a !== b && b !== c && a !== c) crowded.push(i);
  }
  const twice = new Set(crossed(mesh, edge, crowded).map(find));
  const lumps = new Map<number, Lump>();
  for (let t = 0; t < total; t++) {
    const [a, b, c] = triangles.subarray(3 * t, 3 * t + 3) as unknown as Point;
    // Two corners in one place leave no surface.
    if (a === b || b === c || a === c) continue;
    const at = find(t);
    let one = lumps.get(at);
    if (!one) {
      one = { own: [], gaps: false, turned: false, overlaps: twice.has(at), volume: 0 };
      lumps.set(at, one);
    }
    one.own.push(t);
    for (const i of [3 * t, 3 * t + 1, 3 * t + 2]) {
      if ((uses[i] as number) % 2) one.gaps = true;
      else if (more[i]) one.turned = true;
    }
  }
  if (lumps.size > MOST_BODIES) {
    throw new Refused(
      `This STL file falls apart into ${lumps.size} pieces that do not touch. Save it again from the program it came from, as one closed part.`,
    );
  }
  const all = [...lumps.values()];
  for (const one of all) {
    const from = cornersOf(mesh, one.own[0] as number)[0];
    for (const t of one.own) one.volume += dot(...(cornersOf(mesh, t).map((p) => minus(p, from)) as Three)) / 6;
  }
  const sound = (one: Lump) => !one.gaps && !one.turned && !one.overlaps;
  const outer = all.filter((one) => sound(one) && one.volume > 0).sort((a, b) => a.volume - b.volume);
  const hollows = new Set<Lump>();
  const added = new Map<Lump, Lump[]>();
  for (const one of all) {
    if (!sound(one) || one.volume >= 0) continue;
    const [place] = cornersOf(mesh, one.own[0] as number);
    const around = outer.find((body) => body.volume > -one.volume && holds(mesh, body.own, place));
    if (!around) continue;
    hollows.add(one);
    added.set(around, [...(added.get(around) ?? []), one]);
  }
  return all
    .filter((one) => !hollows.has(one))
    .map((one) => {
      const inner = added.get(one) ?? [];
      return {
        ...one,
        own: [...one.own, ...inner.flatMap((h) => h.own)],
        volume: inner.reduce((sum, h) => sum + h.volume, one.volume),
      };
    });
}

/**
 * The triangles at an edge where the surface lies inside itself, or on itself. Going round an edge
 * leads out of the body and into it by turns, also where two bodies touch there.
 */
function crossed(mesh: Triangles, edge: Int32Array, crowded: number[]): number[] {
  const found: number[] = [];
  crowded.sort((i, j) => (edge[i] as number) - (edge[j] as number));
  for (let from = 0, to = 0; from < crowded.length; from = to) {
    while (to < crowded.length && edge[crowded[to] as number] === edge[crowded[from] as number]) to++;
    const sides = crowded.slice(from, to).map((i) => {
      const own = cornersOf(mesh, Math.floor(i / 3));
      const [a, b, c] = [0, 1, 2].map((k) => own[(i + k) % 3]) as Three;
      const flip = (mesh.triangles[i] as number) > (mesh.triangles[i % 3 === 2 ? i - 2 : i + 1] as number);
      return { way: flip ? -1 : 1, along: flip ? minus(a, b) : minus(b, a), out: minus(c, flip ? b : a), angle: 0 };
    });
    const { along, out } = sides[0] as (typeof sides)[number];
    const own = cornersOf(mesh, Math.floor((crowded[from] as number) / 3)).flat();
    // Two directions at right angles to the edge. Their lengths are equal once `up` is divided by that of the edge.
    const up = cross(along, out);
    const flat = cross(up, along);
    const length = Math.hypot(...along);
    for (const one of sides) one.angle = Math.atan2(inner(one.out, up) * length, inner(one.out, flat));
    sides.sort((s, t) => s.angle - t.angle);
    // Begins after the widest gap, so that no two that lie on each other are taken apart.
    const gap = (k: number) =>
      (sides[k] as { angle: number }).angle -
      (k ? (sides[k - 1]?.angle ?? 0) : (sides.at(-1)?.angle ?? 0) - 2 * Math.PI);
    let first = 0;
    for (let k = 1; k < sides.length; k++) if (gap(k) > gap(first)) first = k;
    // Triangles closer than this, in radians, lie on each other: a file keeps seven digits, and less of a thin triangle.
    const blur = Math.max(...own.map(Math.abs)) * 1e-6 * length;
    const same = sides.reduce((most, { out }) => Math.max(most, blur / Math.hypot(...cross(along, out))), 1e-4);
    let [depth, low, high] = [0, 0, 0];
    for (let k = 1; k <= sides.length; k++) {
      depth += sides[(first + k - 1) % sides.length]?.way ?? 0;
      if (k < sides.length && gap((first + k) % sides.length) < same) continue;
      low = Math.min(low, depth);
      high = Math.max(high, depth);
    }
    if (high - low > 1) found.push(Math.floor((crowded[from] as number) / 3));
  }
  return found;
}

const inner = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

type Flat = [number, number];
type Three = [Point, Point, Point];
/** A file in more pieces than this has corners that do not match. */
const MOST_BODIES = 1000;

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** Six times the volume between three corners and the origin. */
const dot = (a: Point, b: Point, c: Point) =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

function cornersOf({ corners, triangles }: Triangles, t: number): Three {
  return [0, 1, 2].map((k) => {
    const at = 3 * (triangles[3 * t + k] as number);
    return [corners[at], corners[at + 1], corners[at + 2]] as Point;
  }) as Three;
}

/** Whether a closed surface goes round a place: it then fills the whole view from there. */
function holds(mesh: Triangles, own: number[], place: Point): boolean {
  let view = 0;
  for (const t of own) {
    const [a, b, c] = cornersOf(mesh, t).map((p) => minus(p, place)) as Three;
    const [x, y, z] = [Math.hypot(...a), Math.hypot(...b), Math.hypot(...c)];
    const along = (p: Point, q: Point) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    view += Math.atan2(dot(a, b, c), x * y * z + along(a, b) * z + along(b, c) * x + along(a, c) * y);
  }
  return view > Math.PI;
}

function sizeOf(mesh: Triangles, own: number[]): Point {
  const low: Point = [Infinity, Infinity, Infinity];
  const high: Point = [-Infinity, -Infinity, -Infinity];
  for (const t of own) {
    for (const p of cornersOf(mesh, t)) {
      for (const k of [0, 1, 2] as const) {
        low[k] = Math.min(low[k], p[k]);
        high[k] = Math.max(high[k], p[k]);
      }
    }
  }
  return minus(high, low);
}

function measure(
  mesh: Triangles,
  { own, gaps, turned, overlaps, volume }: Lump,
  name: string | null,
  unit_mm?: number,
): Body {
  const faults: string[] = [];
  if (gaps) faults.push("Its surface has gaps, so it has no volume. Repair it in the program it came from.");
  else if (turned)
    faults.push(
      "Some of its triangles face the wrong way, so it has no volume. Repair it in the program it came from.",
    );
  else if (overlaps)
    faults.push(
      "Its surface is there twice or runs through itself, so it has no volume. Repair it in the program it came from.",
    );
  else if (!(volume > 0))
    faults.push("It is inside out, or flat, so it has no volume. Repair it in the program it came from.");
  const size = sizeOf(mesh, own);
  return {
    part: null,
    name,
    colours: [],
    size_mm: unit_mm ? (size.map((x) => x * unit_mm) as Point) : null,
    volume_mm3: unit_mm && !faults.length ? volume * unit_mm ** 3 : null,
    closed: !gaps,
    faults,
  };
}
