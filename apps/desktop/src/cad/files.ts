// What the app keeps for a part with a CAD shape, as docs/part-files.md says:
// the user's own file with what they said about it, and what was made from it.

import type { Made, Size, View } from "@openform/cad";
import type { Artifact, ArtifactRef, Geometry, NewFile, Part, Project, StoredFile } from "@openform/contracts";
import { safeName } from "../names";
import { LANGUAGES, type Language } from "./build";

export type Point = [number, number, number];

/** What the user said about the file, kept beside it. */
export interface SourceFile {
  format: 1;
  unit_mm?: number;
  bodies?: number[];
  /** For a part made by code: the sizes that were changed. */
  sizes?: Record<string, number>;
}

/** What only a part made by code has: the STEP file that its code gave, and its sizes with the values that were used. */
export interface FromCode {
  step: Uint8Array;
  sizes: Size[];
  /** Named points that other pieces are fixed to. */
  mates?: Record<string, Point>;
}

export interface ShapeFile {
  format: 1;
  from: Made["from"];
  view: {
    corners: number;
    triangles: number;
    normals: boolean;
    colours: View["colours"];
    mesh_mm: number | null;
  };
  /** The box around it, along the axes of the file. */
  box_mm: { min: Point; max: Point };
  mates?: Record<string, Point>;
  geometry: Geometry;
  /** How close the shape for contact is, or why there is none. */
  contact: { past_mm: number; mesh_mm: number } | { why_none: string };
  notes: string[];
  /** For a part made by code, in the order of the code. */
  sizes?: Size[];
}

export interface Mesh {
  positions: Float32Array;
  normals: Float32Array | null;
  triangles: Uint32Array;
  colours: View["colours"];
}

export const SOURCE = "source.json";
const SOLIDS = "part.solids.json";
const SHAPE = "shape.json";
const VIEW = "view.bin";
const STEP = "part.step";

const last = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const file = (artifact: Artifact, name: string) => artifact.latest.files.find((f) => last(f.path) === name);

export interface PartFiles {
  /** The user's own file. */
  source?: { artifact: Artifact; cad: StoredFile; said: StoredFile };
  /** What was made from it. Only a part made by code has `step`. */
  made?: { artifact: Artifact; shape: StoredFile; view: StoredFile; step?: StoredFile };
}

export const refOf = (artifact: Artifact): ArtifactRef => ({
  artifact_id: artifact.id,
  version: artifact.latest.version,
});

/** The current files of one part, among the results of the project. */
export function filesOf(project: Project, partId: string): PartFiles {
  const found: PartFiles = {};
  for (const artifact of project.artifacts) {
    if (artifact.kind !== "shape" || artifact.about?.record !== "part" || artifact.about.id !== partId) continue;
    const [said, shape, view] = [file(artifact, SOURCE), file(artifact, SHAPE), file(artifact, VIEW)];
    const cad = artifact.latest.files.find((f) => last(f.path) !== SOURCE);
    if (said && cad) found.source = { artifact, cad, said };
    else if (shape && view) {
      const step = file(artifact, STEP);
      found.made = { artifact, shape, view, ...(step && { step }) };
    }
  }
  return found;
}

/**
 * Whether the part's weight was worked out from this shape. The two are saved one
 * after the other, so the second can fail. Who vouches for the figures is not compared.
 */
export function weighsThis(mass: Part["mass"], { geometry }: ShapeFile): boolean {
  if (mass.from !== "calculated") return true;
  // Each in groups that share a unit.
  const figures = ({ volume, centre, volume_inertia: turns }: Geometry) => [
    volume.state === "known" ? [volume.number] : [],
    centre.state === "known" ? centre.at_mm : [],
    turns.state === "known" ? [...turns.moments, ...turns.products] : [],
  ];
  const now = figures(geometry);
  return figures(mass.geometry).every((was, i) => {
    const is = now[i] as number[];
    // The same shape made in another way differs in the last digits.
    const room = 1e-9 * Math.max(1, ...was.map(Math.abs));
    return was.length === is.length && was.every((n, k) => Math.abs(n - (is[k] as number)) <= room);
  });
}

/**
 * Whether anything else in the project speaks of the part: a joint, a wire, a
 * run. The core would refuse to take it away, as they would then hang in the air.
 */
export function isNeeded(project: Project, partId: string): boolean {
  const { parts, instances, artifacts: _, ...rest } = project;
  const own = instances.filter((i) => i.part_id === partId);
  const others = JSON.stringify([
    rest,
    parts.filter((p) => p.id !== partId),
    instances.filter((i) => !own.includes(i)),
  ]);
  return [partId, ...own.map((i) => i.id)].some((id) => others.includes(JSON.stringify(id)));
}

const ENDINGS = { STEP: /\.(step|stp)$/i, STL: /\.stl$/i };

/** The name of a file without its ending. */
export const stem = (name: string) => name.replace(/\.(step|stp|stl|js|py)$/i, "");

export function fileName(name: string, format: "STEP" | "STL"): string {
  const ending = ENDINGS[format].exec(name)?.[0] ?? `.${format.toLowerCase()}`;
  return `${safeName(stem(name), "part")}${ending}`;
}

const CODE: Record<Language, string> = { "part code": ".js", build123d: ".py" };

/** The language of a part's source, or undefined for a CAD file. */
export const languageOf = (path: string) => LANGUAGES.find((language) => path.endsWith(CODE[language]));

/** Whether a part's source is code and not a CAD file. */
export const isCode = (path: string) => languageOf(path) !== undefined;

export const codeName = (name: string, language: Language) => `${safeName(name, "part")}${CODE[language]}`;

/** A folder that no other result has. */
export function freeFolder(project: Project, name: string): string {
  const taken = new Set(project.artifacts.flatMap((a) => a.latest.files.map((f) => f.path.toLowerCase())));
  const free = (folder: string) => ![...taken].some((path) => path.startsWith(`${folder.toLowerCase()}/`));
  const first = `cad/${safeName(name, "part")}`;
  for (let n = 1; ; n++) {
    const folder = n === 1 ? first : `${first} ${n}`;
    if (free(folder)) return folder;
  }
}

/** The folder that a part's files are in already. */
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));

export function toBase64(bytes: Uint8Array): string {
  const some: string[] = [];
  // A call takes only so many arguments. A multiple of 3 needs no filling at the joins.
  const step = 3 * 8192;
  for (let at = 0; at < bytes.length; at += step) {
    some.push(btoa(String.fromCharCode(...bytes.subarray(at, at + step))));
  }
  return some.join("");
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const plain = atob(text);
  const bytes = new Uint8Array(plain.length);
  for (let at = 0; at < plain.length; at++) bytes[at] = plain.charCodeAt(at);
  return bytes;
}

const json = (path: string, value: unknown): NewFile => ({
  path,
  content: { as: "text", content: `${JSON.stringify(value)}\n` },
});

export function sourceFiles(folder: string, name: string, bytes: Uint8Array, said: SourceFile): NewFile[] {
  return [
    { path: `${folder}/${name}`, content: { as: "base64", content: toBase64(bytes) } },
    json(`${folder}/${SOURCE}`, said),
  ];
}

export function madeFiles(folder: string, made: Made, code?: FromCode): NewFile[] {
  return [
    { path: `${folder}/${VIEW}`, content: { as: "base64", content: toBase64(packView(made.view)) } },
    json(`${folder}/${SOLIDS}`, made.contact),
    json(`${folder}/${SHAPE}`, {
      ...shapeFile(made),
      ...(code && { sizes: code.sizes, ...(code.mates && { mates: code.mates }) }),
    }),
    ...(code ? [{ path: `${folder}/${STEP}`, content: { as: "base64" as const, content: toBase64(code.step) } }] : []),
  ];
}

export function shapeFile({ from, view, geometry, contact, notes }: Made): ShapeFile {
  const { positions, normals, triangles, colours, mesh_mm } = view;
  return {
    format: 1,
    from,
    view: {
      corners: positions.length / 3,
      triangles: triangles.length / 3,
      normals: normals !== null,
      colours,
      mesh_mm,
    },
    box_mm: boxOf(positions),
    geometry,
    contact:
      "why_none" in contact ? { why_none: contact.why_none } : { past_mm: contact.past_mm, mesh_mm: contact.mesh_mm },
    notes,
  };
}

function boxOf(positions: Float32Array): ShapeFile["box_mm"] {
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < positions.length; at++) {
    const k = at % 3;
    const x = positions[at] as number;
    if (x < (min[k] as number)) min[k] = x;
    if (x > (max[k] as number)) max[k] = x;
  }
  return { min, max };
}

/** Little-endian on every computer, so that a project can move between them. */
export function packView({ positions, normals, triangles }: Pick<View, "positions" | "normals" | "triangles">) {
  const floats = normals ? [positions, normals] : [positions];
  const out = new DataView(new ArrayBuffer(4 * (floats.reduce((n, f) => n + f.length, 0) + triangles.length)));
  let at = 0;
  for (const list of floats) for (const x of list) out.setFloat32(at++ * 4, x, true);
  for (const n of triangles) out.setUint32(at++ * 4, n, true);
  return new Uint8Array(out.buffer);
}

const DAMAGED = "The file with its triangles is damaged. Make its shape again.";

/** Reads `view.bin`. It comes from a folder that anything may have written to, so nothing in it is believed. */
export function unpackView(bytes: Uint8Array, { corners, triangles, normals, colours }: ShapeFile["view"]): Mesh {
  const [points, ways, ends] = [3 * corners, normals ? 3 * corners : 0, 3 * triangles];
  if (bytes.length !== 4 * (points + ways + ends) || points === 0 || ends === 0) throw new Error(DAMAGED);
  const from = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const floats = (at: number, n: number) =>
    Float32Array.from({ length: n }, (_, k) => from.getFloat32(4 * (at + k), true));
  const mesh: Mesh = {
    positions: floats(0, points),
    normals: normals ? floats(points, ways) : null,
    triangles: Uint32Array.from({ length: ends }, (_, k) => from.getUint32(4 * (points + ways + k), true)),
    colours,
  };
  const known = mesh.positions.every((x) => Number.isFinite(x)) && mesh.triangles.every((n) => n < corners);
  if (!known || colours.reduce((n, c) => n + c.triangles, 0) !== triangles) throw new Error(DAMAGED);
  return mesh;
}

const isSize = (size: Partial<Size> | null) =>
  typeof size?.id === "string" &&
  typeof size.label === "string" &&
  [size.value, size.min, size.max].every((n) => Number.isFinite(n)) &&
  (size.unit === "mm" || size.unit === "deg" || size.unit === "count");

/** Reads `shape.json`, or says why it cannot. */
export function readShape(text: string): ShapeFile {
  let read: Partial<ShapeFile> | null;
  try {
    read = JSON.parse(text) as Partial<ShapeFile> | null;
  } catch {
    throw new Error("The file about its shape is damaged. Make its shape again.");
  }
  if (read?.format !== 1) {
    throw new Error("A newer openform made its shape. Update openform, or make its shape again.");
  }
  const { from, view, box_mm, geometry, contact, notes, sizes } = read;
  const point = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x));
  const colours = view?.colours;
  const whole =
    typeof from?.sha256 === "string" &&
    Number.isInteger(view?.corners) &&
    Number.isInteger(view?.triangles) &&
    typeof view?.normals === "boolean" &&
    Array.isArray(colours) &&
    colours.every(
      (c) =>
        Number.isInteger(c?.triangles) && c.triangles >= 0 && (c.colour === null || /^#[0-9a-f]{6}$/i.test(c.colour)),
    ) &&
    point(box_mm?.min) &&
    point(box_mm?.max) &&
    typeof geometry === "object" &&
    typeof contact === "object" &&
    contact !== null &&
    Array.isArray(notes) &&
    notes.every((n) => typeof n === "string") &&
    (sizes === undefined || (Array.isArray(sizes) && sizes.every(isSize)));
  if (!whole) throw new Error("The file about its shape is damaged. Make its shape again.");
  return read as ShapeFile;
}

/** Reads `source.json`. An unknown format is refused, because a guess would give another part. */
export function readSource(text: string): SourceFile {
  let read: Partial<SourceFile> | null = null;
  try {
    read = JSON.parse(text) as Partial<SourceFile> | null;
  } catch {
    // Said below.
  }
  const { format, unit_mm, bodies, sizes } = read ?? {};
  const good =
    format === 1 &&
    (unit_mm === undefined || (Number.isFinite(unit_mm) && unit_mm > 0)) &&
    (bodies === undefined || (Array.isArray(bodies) && bodies.every((b) => Number.isInteger(b) && b >= 0))) &&
    (sizes === undefined ||
      (typeof sizes === "object" && sizes !== null && Object.values(sizes).every((n) => Number.isFinite(n))));
  if (!good) throw new Error("What is known about this file cannot be read. Open the file again.");
  return { format: 1, ...(unit_mm !== undefined && { unit_mm }), ...(bodies && { bodies }), ...(sizes && { sizes }) };
}
