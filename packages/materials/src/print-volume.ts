import type { PrintSettings } from "@openform/contracts";
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import type { Mesh } from "./mesh.ts";
import { measureSolid } from "./solid.ts";

export interface PrintVolume {
  /** Plastic that stays in the part, in mm³. */
  part: number;
  /** Plastic in the supports, which are thrown away, in mm³. */
  supports: number;
  layers: number;
}

// What `PrintSettings` does not say, as PrusaSlicer has it for a common printer.
const NOZZLE = 0.4;
/** Slicers fill islands smaller than this solid, in mm². */
const SOLID_BELOW = 70;

// The rest is in line spacings. The first two follow the slicer's own rule for
// slopes, and the last two were fitted to it on `knownShapes` in the tests.
/** Solid strips narrower than this beside a slope are left out. */
const THINNEST_SOLID = 0.68;
/** Walls widen to close a gap narrower than this, so nothing is pushed into them. */
const THINNEST_GAP = 1.3;
/** Sparse areas narrower than this are filled solid. */
const THINNEST_SPARSE = 1.26;
/** How far filling reaches into the walls. */
const REACH = 0.25;
/** Threads need this much sparse filling under them, in mm, before they are laid as a bridge. */
const BRIDGE_ROOM = 0.34;
/** A solid ring narrower than this many lines needs no bridge of its own. */
const WIDE_BRIDGE = 2.65;
/** Plastic along the edge of sparse filling, where one line joins the next. */
const LINK = 0.35;
/** A print never takes more than this many times what a solid one would, layer for layer. */
const MOST = 1.07;

/**
 * Works out how much plastic a filament print takes, layer by layer.
 *
 * The part must stand the way it will be printed, with Z up. It follows what
 * slicers do: walls, then solid filling wherever a surface is near above, below
 * or, on a slope, beside, and a sparse grid in the rest.
 */
export function printVolume(wasm: ManifoldToplevel, mesh: Mesh, settings: PrintSettings): PrintVolume {
  check(settings);
  // Refuses a shape whose lumps would be counted twice or taken off.
  measureSolid(mesh, 0.1);
  const trash: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(made: T): T => {
    trash.push(made);
    return made;
  };
  try {
    return measure(solidOf(wasm, mesh, keep), settings, keep);
  } finally {
    for (const made of trash) made.delete();
  }
}

export type Keep = <T extends { delete(): void }>(made: T) => T;

function check(s: PrintSettings) {
  const bad =
    !(s.layer_mm > 0 && s.line_mm > 0 && s.infill >= 0 && s.infill <= 1) ||
    ![s.walls, s.top_layers, s.bottom_layers].every((n) => Number.isInteger(n) && n >= 0);
  if (bad)
    throw new RangeError("These print settings are not possible. Check the layer, line, layer counts and infill.");
  if (s.layer_mm > s.line_mm) throw new RangeError("A line cannot be thinner than the layer is high.");
}

/** The solid inside a closed set of triangles. */
export function solidOf(wasm: ManifoldToplevel, mesh: Mesh, keep: Keep): Manifold {
  // CAD engines repeat the corners that two faces share. `merge` gives a new mesh.
  const made = new wasm.Mesh({
    numProp: 3,
    vertProperties: Float32Array.from(mesh.positions),
    triVerts: Uint32Array.from(mesh.triangles),
  }).merge();
  let solid: Manifold;
  try {
    solid = keep(new wasm.Manifold(made));
  } catch {
    throw new Error("The shape is not closed. Repair it in the CAD model.");
  }
  if (!(solid.volume() > 0)) throw new Error("The shape is empty or inside out. Repair it in the CAD model.");
  return solid;
}

interface Slice {
  /** The outline of the part at this height. */
  outline: CrossSection;
  /** What the round edges of lines leave empty where the part is walls right through. */
  lost: number;
  /** What is left to fill inside the walls. */
  inside: CrossSection;
}

function measure(solid: Manifold, s: PrintSettings, keep: Keep): PrintVolume {
  const box = solid.boundingBox();
  const bottom = box.min[2];
  const layers = Math.max(1, Math.round((box.max[2] - bottom) / s.layer_mm));
  // Neighbouring lines overlap a little, because their edges are round.
  const spacing = s.line_mm - s.layer_mm * (1 - Math.PI / 4);
  // A line with nothing under it is a round thread, as wide as the nozzle.
  const thread = (Math.PI * NOZZLE ** 2) / 4;
  const hanging = Math.max(1, thread / (spacing * s.layer_mm));
  const bridging = Math.max(1, thread / (NOZZLE + 0.05) / s.layer_mm);
  /** Takes away anything narrower than this many lines. */
  const without = (area: CrossSection, lines: number) => {
    const r = (lines * spacing) / 2;
    return keep(keep(area.offset(-r, "Round", 2, 12)).offset(r, "Round", 2, 12));
  };

  // Most layers repeat, so each outline and each neighbourhood is worked out once.
  const slices: Slice[] = [];
  const known = new Map<string, number>();
  const at: number[] = [];
  for (let i = 0; i < layers; i++) {
    const outline = keep(keep(solid.slice(bottom + (i + 0.5) * s.layer_mm)).simplify(0.01));
    const name = JSON.stringify(
      outline.toPolygons().map((ring) => ring.map((p) => p.map((n) => Math.round(n * 1000)))),
    );
    if (!known.has(name)) {
      known.set(name, slices.length);
      const left = keep(outline.offset(-s.walls * spacing, "Miter", 2));
      const inside = without(left, THINNEST_GAP);
      const near = keep(inside.offset(s.walls * spacing + 0.1, "Miter", 2));
      const walls = without(keep(outline.subtract(near)), 0.2);
      slices.push({ outline, inside, lost: ((s.line_mm - spacing) / 2) * length(walls) });
    }
    at.push(known.get(name) as number);
  }
  const slice = (i: number) => slices[at[i] as number] as Slice;

  /**
   * What is inside the walls of `count` layers in a row. Each run is made of two
   * shorter ones that later runs use again.
   */
  const runs = new Map<string, CrossSection>();
  const insideAll = (from: number, count: number): CrossSection => {
    if (count === 1) return slice(from).inside;
    const name = at.slice(from, from + count).join();
    let run = runs.get(name);
    if (!run) {
      const half = 2 ** Math.floor(Math.log2(count - 1));
      const [a, b] = [insideAll(from, half), insideAll(from + count - half, half)];
      run = a === b ? a : keep(a.intersect(b));
      runs.set(name, run);
    }
    return run;
  };

  /** Where a layer is filled sparsely: no surface is near it on any side. */
  const findSparse = (i: number): CrossSection | null => {
    if (i < s.bottom_layers || i >= layers - s.top_layers || s.infill >= 1) return null;
    const own = slice(i).inside;
    // With no shell on a side, the window still holds the layer itself.
    const first = Math.min(i, i - s.bottom_layers + 1);
    let area = insideAll(first, Math.max(i, i + s.top_layers - 1) - first + 1);
    // The furthest layers matter only where they leave this one uncovered.
    for (const k of [i - s.bottom_layers, i + s.top_layers])
      if (at[k] !== at[i]) area = keep(area.intersect(slice(k).outline));
    if (area.isEmpty()) return null;
    area = keep(own.subtract(without(keep(own.subtract(area)), THINNEST_SOLID)));
    // With no filling at all, slicers leave small and narrow places empty.
    if (s.infill === 0) return area;
    const big = without(area, THINNEST_SPARSE)
      .decompose()
      .map(keep)
      .filter((piece) => piece.area() >= SOLID_BELOW);
    return big.length ? big.reduce((a, b) => keep(a.add(b))) : null;
  };
  const found = new Map<string, CrossSection | null>();
  const ids = new Map<CrossSection, number>();
  const sparse = (i: number) => {
    const name = `${at[i]}/${at.slice(Math.max(0, i - s.bottom_layers), i + s.top_layers + 1)}/${i < s.bottom_layers}`;
    if (!found.has(name)) {
      const made = findSparse(i);
      found.set(name, made);
      if (made) ids.set(made, ids.size);
    }
    return found.get(name) as CrossSection | null;
  };

  /** Sparse filling below this layer, where there is enough of it to lay a bridge on. */
  const room = Math.max(1, Math.floor(BRIDGE_ROOM / s.layer_mm + 1e-9));
  const spans = new Map<string, CrossSection | null>();
  const under = (i: number): CrossSection | null => {
    if (i < room) return null;
    const all = Array.from({ length: room }, (_, k) => sparse(i - 1 - k));
    if (all.includes(null)) return null;
    const parts = [...new Set(all as CrossSection[])];
    const name = parts.map((p) => ids.get(p)).join();
    let span = spans.get(name);
    if (span === undefined) {
      span = parts.reduce((a, b) => keep(a.intersect(b)));
      if (span.isEmpty()) span = null;
      spans.set(name, span);
    }
    return span;
  };

  /** The area of plastic in a layer, as if it were all as thick as the layer. */
  const fill = (i: number, here: CrossSection | null, below: CrossSection | null) => {
    const { outline, inside, lost } = slice(i);
    let area = outline.area() - lost + REACH * spacing * length(inside) * (here ? s.infill : 1);
    if (here) {
      const links = s.infill > 0 ? LINK * spacing * length(here) : 0;
      area -= (1 - s.infill) * Math.max(0, here.area() - links);
    }
    if (below) {
      const over = keep(below.intersect(outline));
      const laid = here ? keep(over.subtract(here)) : over;
      area += (bridging - 1) * laid.area();
      // With nothing inside to rest on, a bridge runs on until it meets a wall.
      if (here && s.infill === 0) {
        const wide = without(keep(laid.intersect(inside)), WIDE_BRIDGE);
        const touches = (p: CrossSection) => !keep(keep(p.offset(0.1, "Miter", 2)).intersect(wide)).isEmpty();
        const open = wide.isEmpty() ? [] : keep(over.intersect(here)).decompose().map(keep).filter(touches);
        area += bridging * open.reduce((sum, p) => sum + p.area(), 0);
      }
    }
    if (i > 0 && at[i] !== at[i - 1]) {
      const held = keep(slice(i - 1).outline.offset(NOZZLE / 2, "Round", 2, 12));
      area += (hanging - 1) * keep(outline.subtract(held)).area();
    }
    return area;
  };
  let part = 0;
  let whole = 0;
  let last: CrossSection | null = null;
  let below: CrossSection | null = null;
  let area = 0;
  let outlined = 0;
  let steady = false;
  for (let i = 0; i < layers; i++) {
    const here = sparse(i);
    const now = under(i);
    const same = i > 0 && at[i] === at[i - 1] && here === last && now === below;
    if (!(same && steady)) area = fill(i, here, now);
    steady = same;
    part += area * s.layer_mm;
    if (!same) outlined = slice(i).outline.area();
    whole += outlined * s.layer_mm;
    last = here;
    below = now;
  }
  return { part: Math.min(part, MOST * whole), supports: s.supports ? supportVolume(slices, at, s, keep) : 0, layers };
}

/** How much of the space a support takes is plastic. Fitted to `hangingShapes` in the tests. */
const SUPPORT_SHARE = 0.1;
/** Solid layers where a support meets the part. */
const SUPPORT_ROOF = 3;
/** A support reaches this far past what it holds, in mm. */
const SUPPORT_MARGIN = 2;

/** Works down from the top: each overhang is held up until the part or the bed. */
function supportVolume(slices: Slice[], at: number[], s: PrintSettings, keep: Keep): number {
  const slice = (i: number) => slices[at[i] as number] as Slice;
  const both = (a: CrossSection | null, b: CrossSection | null) => (a && b ? keep(a.add(b)) : (a ?? b));
  let column: CrossSection | null = null;
  let roofs: (CrossSection | null)[] = [];
  let volume = 0;
  for (let i = at.length - 2; i >= 0; i--) {
    const held = keep(slice(i).outline.offset(s.line_mm / 2, "Round", 2, 12));
    let roof: CrossSection | null = null;
    if (at[i] !== at[i + 1]) {
      const loose = keep(slice(i + 1).outline.subtract(held));
      if (!loose.isEmpty()) roof = keep(loose.offset(SUPPORT_MARGIN, "Round", 2, 12));
    }
    roofs = [roof, ...roofs].slice(0, SUPPORT_ROOF);
    column = both(column, roof);
    if (column) column = keep(column.subtract(held));
    const solid = roofs.reduce(both, null);
    if (solid) volume += (1 - SUPPORT_SHARE) * keep(solid.subtract(held)).area() * s.layer_mm;
    if (column) volume += SUPPORT_SHARE * column.area() * s.layer_mm;
  }
  return volume;
}

function length(area: CrossSection): number {
  let sum = 0;
  for (const ring of area.toPolygons())
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % ring.length]] as [[number, number], [number, number]];
      sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  return sum;
}
