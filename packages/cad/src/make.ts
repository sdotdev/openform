import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Geometry } from "@openform/contracts";
import { contactPieces } from "@openform/materials/contact";
import { geometryOf } from "@openform/materials/solid";
import type { ManifoldToplevel } from "manifold-3d";
import type { Solid } from "replicad";
import type { Engine } from "./engine.ts";
import { inspect, keyOf, readStep, type StepFile } from "./open-step.ts";
import { readStl } from "./open-stl.ts";
import { Refused } from "./refused.ts";
import type { Made, MakeOptions, Point, Solids, View } from "./wire.ts";

/** Goes up when the same file would give other shapes, so that old ones can be made again. */
export const VERSION = "1";

const VIEW = { mesh_mm: 0.1, turn: 0.3 };
const CONTACT = { within_mm: 0.02, mesh_mm: 0.02, most: 200 };
/** `contactPieces` takes no more triangles than this. */
const MOST = 50_000;
/** Detailed parts use up the work that `contactPieces` may do. With triangles this coarse, in mm, it often gets further. */
const COARSE_MM = 0.1;
/**
 * The engine's triangles lie up to 2.1 times as far from the surface as it was
 * told, on balls, rings and other surfaces that curve two ways. So it is told
 * less. On flat and round walls it keeps to half of what it was told.
 */
const SLACK = 2.5;
const EVEN = new Set(["PLANE", "CYLINDRE", "CONE"]);

export interface Mesh {
  positions: Float32Array;
  triangles: Uint32Array;
}

interface Shapes {
  view: View;
  /** Triangles to measure and cut, of which every edge joins two. */
  solid: Mesh;
  /** How far those may be from the true surface. */
  solid_mm: number;
  /** Makes coarser triangles, where the file has true surfaces. */
  coarser?: (mesh_mm: number) => Mesh;
  /** Without rounding by triangles, where the file has true surfaces. */
  exact?: Exact;
  notes: string[];
}

interface Exact {
  volume: number;
  centre: Point;
  moments: Point;
  products: Point;
}

type Source = { bytes: Uint8Array; unit_mm?: number; bodies?: number[] };
type Ask = Source & MakeOptions;

export async function make(
  ask: Ask,
  step: boolean,
  engine: () => Promise<Engine>,
  manifold: () => Promise<ManifoldToplevel>,
): Promise<Made> {
  const options = {
    view: { ...VIEW, ...ask.view },
    contact: { ...CONTACT, ...ask.contact },
    date: ask.date,
  };
  const { view: v, contact: c } = options;
  if (![v.mesh_mm, v.turn, c.within_mm, c.mesh_mm].every((x) => x > 0 && x < 1e6)) {
    throw new Refused("Say how fine the shapes should be, in numbers above 0.");
  }
  const { shapes, unit_mm, bodies } = step
    ? fromStep(await engine(), ask, options.view, options.contact.mesh_mm)
    : fromStl(ask);
  const { view, solid, solid_mm, coarser, exact, notes } = shapes;
  const from = {
    sha256: bytesToHex(sha256(ask.bytes)),
    unit_mm,
    tool: { name: "openform CAD", version: VERSION },
    options: { ...options, bodies },
  };
  let geometry: Geometry;
  try {
    geometry = geometryOf(solid, solid_mm, ask.date);
    if (exact) geometry = sharpen(geometry, exact);
  } catch (error) {
    // Bodies that overlap, for one. What is wrong with the shape is wrong for contact too.
    const lost = { state: "unknown", reason: said(error) } as const;
    const contact: Solids = { solids: [], why_none: lost.reason };
    return { from, view, contact, geometry: { volume: lost, centre: lost, volume_inertia: lost }, notes };
  }
  const contact = await cut(manifold, solid, solid_mm, options.contact);
  if ("why_none" in contact) return { from, view, contact, geometry, notes };
  let best = contact;
  if (coarser && solid_mm < COARSE_MM && best.past_mm > 10 * options.contact.within_mm) {
    const other = await cut(manifold, coarser(COARSE_MM), COARSE_MM, options.contact);
    const off = (c: Found) => c.past_mm + c.mesh_mm;
    if (!("why_none" in other) && off(other) < off(best)) best = other;
  }
  if (best.past_mm > 10 * options.contact.within_mm) {
    notes.push(
      `The part is too detailed to follow closely when looking for contact. Contact can seem to start up to ${round(best.past_mm)} mm too early.`,
    );
  }
  return { from, view, contact: best, geometry, notes };
}

async function cut(
  manifold: () => Promise<ManifoldToplevel>,
  mesh: Mesh,
  mesh_mm: number,
  { within_mm, most }: { within_mm: number; most: number },
): Promise<Solids> {
  const wasm = await manifold();
  try {
    const { pieces, past_mm } = contactPieces(wasm, mesh, { within_mm, most, mesh_mm });
    return { solids: pieces.map((points_mm) => ({ solid: "hull", points_mm })), past_mm, mesh_mm };
  } catch (error) {
    return { solids: [], why_none: said(error) };
  }
}
type Found = Exclude<Solids, { why_none: string }>;

/** Triangles for a printer, as a binary STL file in mm. */
export async function toStl(
  ask: { bytes: Uint8Array; unit_mm?: number; bodies?: number[]; mesh_mm?: number },
  step: boolean,
  engine: () => Promise<Engine>,
): Promise<{ stl: Uint8Array; triangles: number }> {
  const mesh_mm = ask.mesh_mm ?? 0.02;
  if (!(mesh_mm > 0 && mesh_mm < 1e6)) throw new Refused("Say how fine the triangles should be, in mm above 0.");
  const { positions, triangles } = step ? stepMesh(await engine(), ask, mesh_mm) : fromStl(ask).shapes.solid;
  const count = triangles.length / 3;
  const stl = new Uint8Array(84 + 50 * count);
  const view = new DataView(stl.buffer);
  new TextEncoder().encodeInto("Made by openform, in mm", stl);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    const corners = [0, 1, 2].map((k) => {
      const at = 3 * (triangles[3 * t + k] as number);
      return [...positions.subarray(at, at + 3)] as Point;
    }) as [Point, Point, Point];
    [normal(corners), ...corners].flat().forEach((x, k) => {
      view.setFloat32(84 + 50 * t + 4 * k, x, true);
    });
  }
  return { stl, triangles: count };
}

function normal([a, b, c]: [Point, Point, Point]): Point {
  const [e, f] = [b.map((x, k) => x - (a[k] as number)), c.map((x, k) => x - (a[k] as number))] as [Point, Point];
  const way: Point = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const size = Math.hypot(...way) || 1;
  return [way[0] / size, way[1] / size, way[2] / size];
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Puts the figures from the true surfaces in place of those from triangles, once the two agree. */
function sharpen(rough: Geometry, exact: Exact): Geometry {
  const { volume, centre, volume_inertia } = rough;
  if (volume.state !== "known" || centre.state !== "known" || volume_inertia.state !== "known") return rough;
  const { low, high } = volume.range ?? { low: volume.number, high: volume.number };
  const give = 1e-6 * volume.number;
  if (!(exact.volume >= low - give && exact.volume <= high + give)) {
    throw new Error(
      "The CAD engine gives two different volumes for this part, so neither can be trusted. Repair the part in the CAD program it came from.",
    );
  }
  const { evidence } = volume;
  return {
    volume: { state: "known", number: exact.volume, unit: "mm3", evidence },
    centre: { state: "known", at_mm: exact.centre, evidence },
    volume_inertia: { state: "known", moments: exact.moments, products: exact.products, evidence },
  };
}

function chosen<T>(all: T[], wanted: number[] | undefined): number[] {
  const list = [...new Set(wanted ?? all.keys())].sort((a, b) => a - b);
  if (!list.length || !list.every((at) => all[at] !== undefined)) {
    throw new Refused("That body is not in the file.");
  }
  return list;
}

function stepMesh(engine: Engine, ask: Source, mesh_mm: number): Mesh {
  const { solids, scale } = pick(engine, ask);
  return meshOf(solids, scale, mesh_mm, 0.3);
}

/** The bodies that were asked for, all of them sound and in one unit. */
export function pick(engine: Engine, ask: Source) {
  const file = readStep(engine, ask.bytes, ask.unit_mm);
  const bodies = chosen(file.solids, ask.bodies);
  const solids = bodies.map((at) => file.solids[at] as Solid);
  const scales = new Set(solids.map(file.scale));
  const [scale] = scales;
  if (scale === undefined || scale === null || scales.size > 1) {
    throw new Refused("The file does not say which unit it is in. Say so first.");
  }
  for (const solid of solids) {
    const { closed, faults } = inspect(engine, solid);
    if (!closed) throw new Refused(faults.join(" "));
  }
  return { file, bodies, solids, scale };
}

function fromStep(engine: Engine, ask: Source, view: { mesh_mm: number; turn: number }, mesh_mm: number) {
  const { file, bodies, solids, scale } = pick(engine, ask);
  const notes = left_out(file.not_read);
  let solid_mm = mesh_mm;
  let solid = meshOf(solids, scale, solid_mm, 0.5);
  while (solid.triangles.length > 3 * MOST && solid_mm < 1000 * mesh_mm) {
    solid_mm *= 2;
    solid = meshOf(solids, scale, solid_mm, 0.5);
  }
  if (solid_mm > mesh_mm) {
    notes.push(
      `The part has so much detail that its shape for contact is only right to ${round(solid_mm)} mm, not ${mesh_mm} mm.`,
    );
  }
  const coarser = (mm: number) => meshOf(solids, scale, mm, 0.5);
  const drawn = draw(engine, file, solids, scale, view);
  const shapes: Shapes = { view: drawn, solid, solid_mm, exact: exactOf(engine, solids, scale), coarser, notes };
  return { shapes, unit_mm: file.unit?.mm ?? 1, bodies };
}

/** What is missing in the file can be missing in the part, so it is said with the part too. */
const left_out = (not_read: string[]) => not_read.map((what) => `Not read from the file: ${what}`);

const round = (x: number) => Number(x.toPrecision(3));

/** The triangles of one body, no further from its surface than `mesh_mm`. */
function flatten(solid: Solid, scale: number, { mesh_mm, turn }: { mesh_mm: number; turn: number }) {
  const slack = solid.faces.every((face) => EVEN.has(face.geomType)) ? 1 : SLACK;
  return solid.mesh({ tolerance: mesh_mm / scale / slack, angularTolerance: turn });
}

/** One closed set of triangles for all the bodies. */
export function meshOf(solids: Solid[], scale: number, mesh_mm: number, turn: number): Mesh {
  return gather(
    solids.map((solid) => flatten(solid, scale, { mesh_mm, turn })),
    scale,
  );
}

function gather(parts: { vertices: number[]; triangles: number[] }[], scale: number): Mesh {
  const positions = new Float32Array(parts.reduce((sum, p) => sum + p.vertices.length, 0));
  const triangles = new Uint32Array(parts.reduce((sum, p) => sum + p.triangles.length, 0));
  let [at, t] = [0, 0];
  for (const part of parts) {
    const first = at / 3;
    for (const x of part.vertices) positions[at++] = x * scale;
    for (const corner of part.triangles) triangles[t++] = first + corner;
  }
  return { positions, triangles };
}

/** The triangles to draw, put together by colour. */
function draw(
  engine: Engine,
  file: StepFile,
  solids: Solid[],
  scale: number,
  view: { mesh_mm: number; turn: number },
): View {
  const parts: { vertices: number[]; triangles: number[]; normals: number[] }[] = [];
  const groups = new Map<string | null, number[]>();
  let first = 0;
  for (const solid of solids) {
    const mesh = flatten(solid, scale, view);
    const note = file.note.get(solid);
    const colours = coloursOf(engine, file, solid);
    for (const { start, count, faceId } of mesh.faceGroups) {
      // `null` in the list is an answer too: that face has no colour, though others have.
      const colour = colours.has(faceId) ? (colours.get(faceId) ?? null) : (note?.colours[0] ?? null);
      const list = groups.get(colour) ?? [];
      groups.set(colour, list);
      for (let k = start; k < start + count; k++) list.push(first + (mesh.triangles[k] as number));
    }
    first += mesh.vertices.length / 3;
    parts.push(mesh);
  }
  return {
    positions: gather(parts, scale).positions,
    normals: Float32Array.from(parts.flatMap((p) => p.normals)),
    triangles: Uint32Array.from([...groups.values()].flat()),
    colours: [...groups].map(([colour, list]) => ({ triangles: list.length / 3, colour })),
    mesh_mm: view.mesh_mm,
  };
}

/** The colours of the faces that differ from the rest of the body, by the number that replicad gives a face. */
function coloursOf(engine: Engine, { note, made }: StepFile, solid: Solid): Map<number, string | null> {
  const others = note.get(solid)?.other_faces ?? [];
  const found = new Map<number, string | null>();
  if (!others.length) return found;
  const faces = new Map<number, (typeof solid.faces)[number][]>();
  for (const face of solid.faces) {
    const key = keyOf(engine, face.wrapped);
    faces.set(key, [...(faces.get(key) ?? []), face]);
  }
  for (const entry of others) {
    const shape = made(entry);
    if (!shape) continue;
    for (const face of faces.get(keyOf(engine, shape)) ?? []) {
      if (face.wrapped.IsPartner(shape)) found.set(face.hashCode, entry.colour);
    }
  }
  return found;
}

/** Volume, balance and moments from the true surfaces. */
function exactOf({ oc, keep }: Engine, solids: Solid[], scale: number): Exact {
  const all = keep.it(new oc.GProp_GProps());
  for (const solid of solids) {
    const one = keep.it(new oc.GProp_GProps());
    oc.BRepGProp.VolumeProperties(solid.wrapped, one, true, false, false);
    all.Add(one, 1);
  }
  const centre = keep.it(all.CentreOfMass());
  const about = (x: number, y: number, z: number) =>
    all.MomentOfInertia(keep.it(new oc.gp_Ax1(centre, keep.it(new oc.gp_Dir(x, y, z)))));
  const [xx, yy, zz] = [about(1, 0, 0), about(0, 1, 0), about(0, 0, 1)];
  // The engine cannot hand out the products, but a slanted axis between two others holds them.
  const five = scale ** 5;
  return {
    volume: all.Mass() * scale ** 3,
    centre: [centre.X() * scale, centre.Y() * scale, centre.Z() * scale],
    moments: [xx * five, yy * five, zz * five],
    products: [
      ((xx + yy) / 2 - about(1, 1, 0)) * five,
      ((xx + zz) / 2 - about(1, 0, 1)) * five,
      ((yy + zz) / 2 - about(0, 1, 1)) * five,
    ],
  };
}

function fromStl(ask: Source) {
  const { bytes, unit_mm } = ask;
  if (!unit_mm) throw new Refused("An STL file does not say which unit it is in. Say so first.");
  const file = readStl(bytes, unit_mm);
  const bodies = chosen(file.bodies, ask.bodies);
  const own = bodies.map((at) => file.bodies[at] as (typeof file.bodies)[number]);
  for (const { body } of own) if (body.faults.length) throw new Refused(body.faults.join(" "));
  const { corners, triangles } = file.mesh;
  // Only the corners that are used, in the order that they come.
  const place = new Map<number, number>();
  const used = Uint32Array.from(
    own.flatMap(({ own }) => own.flatMap((t) => [...triangles.subarray(3 * t, 3 * t + 3)])),
    (corner) => {
      const at = place.get(corner) ?? place.size;
      place.set(corner, at);
      return at;
    },
  );
  const positions = Float32Array.from(
    [...place.keys()].flatMap((c) => [...corners.subarray(3 * c, 3 * c + 3)]),
    (x) => x * unit_mm,
  );
  const solid: Mesh = { positions, triangles: used };
  const shapes: Shapes = {
    view: { ...solid, normals: null, colours: [{ triangles: used.length / 3, colour: null }], mesh_mm: null },
    solid,
    solid_mm: 0,
    notes: [
      "An STL file holds flat triangles, and does not say how far they are from the real curves. The figures are for the triangles.",
      ...left_out(file.opened.not_read),
    ],
  };
  return { shapes, unit_mm, bodies };
}
