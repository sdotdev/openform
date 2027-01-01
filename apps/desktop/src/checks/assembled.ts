// The whole product as the 3D tab has it, for an agent: every piece that has a
// shape and a place, in one mesh with a colour each, and where each one is.

import type { ArtifactRef, Project } from "@openform/contracts";
import { turnBy } from "@openform/twin";
import { filesOf, type Mesh, type Point, readShape, refOf, unpackView } from "../cad/files";
import { visible } from "../sessions/visible";

/** A piece whose box is farther than this from every other box is named, in mm. */
const APART_MM = 1;

interface Box {
  min: Point;
  max: Point;
}

export interface Assembled {
  positions: Float32Array;
  triangles: Uint32Array;
  marks: Uint8Array;
  legend: string[];
  /** Each drawn piece and the box around it, with z up, as `at` in a design is. */
  pieces: { id: string; name: string; box_mm: Box }[];
  not_drawn: { piece: string; why: string }[];
}

type Read = (result: ArtifactRef, path: string) => Promise<Uint8Array>;

const round = (n: number) => Number(n.toFixed(2)) + 0;

/** The triangles of each part that has a shape, read once. */
export function meshReader(project: Project, read: Read) {
  const meshes = new Map<string, Promise<Mesh>>();
  return (partId: string) => {
    const made = filesOf(project, partId).made;
    if (!made) return undefined;
    let mesh = meshes.get(partId);
    if (!mesh) {
      const ref = refOf(made.artifact);
      mesh = read(ref, made.shape.path)
        .then((text) => readShape(new TextDecoder().decode(text)))
        .then(async ({ view }) => unpackView(await read(ref, made.view.path), view));
      meshes.set(partId, mesh);
    }
    return mesh;
  };
}

export async function assembled(project: Project, read: Read, stop: AbortSignal): Promise<Assembled> {
  const meshOf = meshReader(project, read);
  // A project with y up keeps what was drawn with z up a quarter turn about x.
  const yUp = project.manifest.up[1] === 1;
  const positions: number[] = [];
  const triangles: number[] = [];
  const marks: number[] = [];
  const out: Assembled["pieces"] = [];
  const not_drawn: Assembled["not_drawn"] = [];
  for (const piece of project.instances) {
    stop.throwIfAborted();
    const name = visible(piece.name);
    const { place } = piece;
    let mesh: Mesh | undefined;
    try {
      mesh = await meshOf(piece.part_id);
    } catch (error) {
      not_drawn.push({ piece: name, why: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (!mesh) not_drawn.push({ piece: name, why: "Its part has no shape." });
    else if (place.state !== "known") not_drawn.push({ piece: name, why: "It has no place." });
    if (!mesh || place.state !== "known") continue;
    const first = positions.length / 3;
    const min: Point = [Infinity, Infinity, Infinity];
    const max: Point = [-Infinity, -Infinity, -Infinity];
    for (let n = 0; n + 2 < mesh.positions.length; n += 3) {
      const turned = turnBy(place.turn, [
        mesh.positions[n] as number,
        mesh.positions[n + 1] as number,
        mesh.positions[n + 2] as number,
      ]);
      const [x, y, z] = turned.map((v, axis) => v + (place.at_mm[axis] as number)) as Point;
      const point: Point = yUp ? [x, 0 - z, y] : [x, y, z];
      for (const axis of [0, 1, 2] as const) {
        min[axis] = Math.min(min[axis], point[axis]);
        max[axis] = Math.max(max[axis], point[axis]);
      }
      positions.push(...point);
    }
    for (const corner of mesh.triangles) triangles.push(first + corner);
    for (let t = 0; t < mesh.triangles.length / 3; t++) marks.push(out.length % 256);
    out.push({
      id: piece.id,
      name,
      box_mm: { min: min.map(round) as Point, max: max.map(round) as Point },
    });
  }
  return {
    positions: new Float32Array(positions),
    triangles: new Uint32Array(triangles),
    marks: new Uint8Array(marks),
    legend: out.map((p) => p.name),
    pieces: out,
    not_drawn,
  };
}

const gap = (a: Box, b: Box) =>
  Math.hypot(
    ...[0, 1, 2].map((n) => Math.max(0, (a.min[n] ?? 0) - (b.max[n] ?? 0), (b.min[n] ?? 0) - (a.max[n] ?? 0))),
  );

/** Pieces that hang in the air by their boxes. Boxes that meet say nothing about the shapes. */
export function apart(pieces: Assembled["pieces"]) {
  return pieces.flatMap((one) => {
    let nearest: { piece: string; gap_mm: number } | undefined;
    for (const other of pieces) {
      if (other === one) continue;
      const gap_mm = gap(one.box_mm, other.box_mm);
      if (!nearest || gap_mm < nearest.gap_mm) nearest = { piece: other.name, gap_mm };
    }
    return nearest && nearest.gap_mm > APART_MM
      ? [{ piece: one.name, nearest: nearest.piece, gap_mm: round(nearest.gap_mm) }]
      : [];
  });
}

/**
 * Pieces that no chain of touching boxes ties to one that stays put, so a group that floats
 * together is found too. With nothing held, only those apart from all others.
 */
export function adrift(pieces: Assembled["pieces"], held: ReadonlySet<string>) {
  const tied = pieces.filter((p) => held.has(p.id));
  if (!tied.length) return apart(pieces);
  const loose = new Set(pieces.filter((p) => !held.has(p.id)));
  for (const one of tied) {
    for (const other of loose) {
      if (gap(one.box_mm, other.box_mm) > APART_MM) continue;
      loose.delete(other);
      tied.push(other);
    }
  }
  return [...loose].map((one) => {
    const gaps = tied.map((other) => ({ nearest: other.name, gap_mm: gap(one.box_mm, other.box_mm) }));
    const { nearest, gap_mm } = gaps.reduce((a, b) => (b.gap_mm < a.gap_mm ? b : a));
    return { piece: one.name, nearest, gap_mm: round(gap_mm) };
  });
}
