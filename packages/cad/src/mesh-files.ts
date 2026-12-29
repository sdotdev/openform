/*
 * Triangles as files: STL, 3MF and GLB, each with a reader that shares nothing with
 * its writer but the format, so that a file can be measured after it was written.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { join } from "./open-stl.ts";
import type { Point, View } from "./wire.ts";

export interface Mesh {
  positions: Float32Array;
  triangles: Uint32Array;
}

/** A part once, with its colour, and each place where it stands. */
export interface Drawn {
  name: string;
  mesh: Mesh;
  /** Of the whole part, such as `#b4bcc6`. */
  colour: string | null;
}

export interface Standing {
  name: string;
  /** Which of the parts it is. */
  part: number;
  at_mm: Point;
  /** A quaternion: x, y, z, w. */
  turn: number[];
}

/** What a point becomes when it is turned and then moved. */
export function placer({ at_mm, turn }: Pick<Standing, "at_mm" | "turn">): (p: Point) => Point {
  const rows = turned(turn);
  return (p) => rows.map((row, i) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2] + (at_mm[i] as number)) as Point;
}

/** The three rows of the matrix of a quaternion, whatever its length. */
export function turned(turn: number[]): [Point, Point, Point] {
  const size = Math.hypot(...turn);
  const [x, y, z, w] = turn.map((v) => v / size) as [number, number, number, number];
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

const corner = (list: ArrayLike<number>, at: number): Point => [
  list[3 * at] as number,
  list[3 * at + 1] as number,
  list[3 * at + 2] as number,
];

/** Calls `see` with the three corners of each triangle. */
export type Triangles = (see: (a: Point, b: Point, c: Point) => void) => void;

export const trianglesOf =
  ({ positions, triangles }: Mesh, place: (p: Point) => Point = (p) => p): Triangles =>
  (see) => {
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => place(corner(positions, triangles[t + k] as number)));
      // A slicer reads a triangle with two corners in one place as a hole in the part.
      if (!inOne(a as Point, b as Point) && !inOne(b as Point, c as Point) && !inOne(c as Point, a as Point))
        see(a as Point, b as Point, c as Point);
    }
  };

/** To a tenth of a micrometre, as `plain` writes a corner. */
const inOne = (a: Point, b: Point) => a.every((x, k) => Math.round(x * 1e4) === Math.round((b[k] as number) * 1e4));

export interface Measured {
  min: Point;
  max: Point;
  volume: number;
  area: number;
  count: number;
}

export function measure(all: Triangles): Measured {
  const min: Point = [Infinity, Infinity, Infinity];
  const max: Point = [-Infinity, -Infinity, -Infinity];
  let [volume, area, count] = [0, 0, 0];
  let from: Point | undefined;
  all((a, b, c) => {
    // From a corner of the part, because far from zero the digits run out.
    from ??= a;
    for (const p of [a, b, c]) {
      for (const k of [0, 1, 2] as const) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
    const n = across(minus(b, a), minus(c, a));
    volume += dot(minus(a, from), n) / 6;
    area += Math.hypot(...n) / 2;
    count += 1;
  });
  return { min, max, volume, area, count };
}

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const across = (e: Point, f: Point): Point => [
  e[1] * f[2] - e[2] * f[1],
  e[2] * f[0] - e[0] * f[2],
  e[0] * f[1] - e[1] * f[0],
];

// STL: triangles and nothing else. It cannot say its unit, so the first line does.

export function writeStl(count: number, all: Triangles): Uint8Array {
  const stl = new Uint8Array(84 + 50 * count);
  const view = new DataView(stl.buffer);
  new TextEncoder().encodeInto("Made by openform, in mm", stl);
  view.setUint32(80, count, true);
  let at = 84;
  all((a, b, c) => {
    const n = across(minus(b, a), minus(c, a));
    const size = Math.hypot(...n) || 1;
    for (const [k, x] of [...n.map((v) => v / size), ...a, ...b, ...c].entries()) view.setFloat32(at + 4 * k, x, true);
    at += 50;
  });
  return stl;
}

export const stlTriangles =
  (stl: Uint8Array): Triangles =>
  (see) => {
    const view = new DataView(stl.buffer, stl.byteOffset, stl.length);
    const count = view.getUint32(80, true);
    if (stl.length !== 84 + 50 * count) throw new Error("The STL file has another length than it says.");
    const point = (at: number): Point => [0, 4, 8].map((k) => view.getFloat32(at + k, true)) as Point;
    for (let at = 84; at < stl.length; at += 50) see(point(at + 12), point(at + 24), point(at + 36));
  };

// 3MF: a zip with an XML list of the parts, each once, and where they stand.

const CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02";
const MODEL = "3D/3dmodel.model";

const TYPES = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>
`;
const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/${MODEL}" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>
`;

/** For an attribute. Characters that XML does not allow at all are left out. */
const xml = (text: string) =>
  [...text]
    .filter((c) => c >= " " && !/[\uFFFE\uFFFF]|^[\uD800-\uDFFF]$/.test(c))
    .join("")
    .replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A corner to a tenth of a micrometre. XML has no 1e-7. */
const plain = (x: number) => String(Number(x.toFixed(4)) + 0);
const exact = (x: number) => (x.toFixed(9).replace(/\.?0+$/, "") || "0").replace(/^-0$/, "0");

export function write3mf(parts: Drawn[], pieces: Standing[]): Uint8Array {
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en" xmlns="${CORE}">`,
    `<metadata name="Application">openform</metadata>\n<resources>`,
  ];
  const coloured = parts.flatMap(({ colour }, part) => (colour ? [{ colour, part }] : []));
  if (coloured.length) {
    const bases = coloured.map(
      ({ colour, part }) => `<base name="${xml((parts[part] as Drawn).name)}" displaycolor="${colour.toUpperCase()}"/>`,
    );
    lines.push(`<basematerials id="${parts.length + 1}">${bases.join("")}</basematerials>`);
  }
  for (const [at, { name, mesh }] of parts.entries()) {
    const material = coloured.findIndex((c) => c.part === at);
    const look = material < 0 ? "" : ` pid="${parts.length + 1}" pindex="${material}"`;
    lines.push(`<object id="${at + 1}" type="model" name="${xml(name)}"${look}><mesh><vertices>`);
    // Corners that two faces share have to be one here, or the part has gaps for a slicer.
    const { corners, triangles } = joined(mesh);
    for (let k = 0; k < corners.length; k += 3) {
      const [x, y, z] = corner(corners, k / 3).map(plain);
      lines.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
    }
    lines.push("</vertices><triangles>");
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = triangles.subarray(t, t + 3) as unknown as Point;
      if (a !== b && b !== c && c !== a) lines.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
    lines.push("</triangles></mesh></object>");
  }
  lines.push("</resources>\n<build>");
  for (const { name, part, at_mm, turn } of pieces) {
    const [r, s, t] = turned(turn);
    const how = [r[0], s[0], t[0], r[1], s[1], t[1], r[2], s[2], t[2], ...at_mm].map(exact).join(" ");
    lines.push(`<item objectid="${part + 1}" transform="${how}" partnumber="${xml(name)}"/>`);
  }
  lines.push("</build>\n</model>\n");
  // Without a date, so that the same parts give the same file.
  const mtime = new Date(1980, 0, 1);
  return zipSync(
    { "[Content_Types].xml": strToU8(TYPES), "_rels/.rels": strToU8(RELS), [MODEL]: strToU8(lines.join("\n")) },
    { mtime },
  );
}

/** Rounded as the file has them, and then one for each place. */
function joined({ positions, triangles }: Mesh) {
  const raw = new Float32Array(3 * triangles.length);
  for (let i = 0; i < triangles.length; i++) {
    for (let k = 0; k < 3; k++) raw[3 * i + k] = Number(plain(positions[3 * (triangles[i] as number) + k] as number));
  }
  return join(raw);
}

export const threeMfTriangles =
  (file: Uint8Array): Triangles =>
  (see) => {
    const model = unzipSync(file)[MODEL];
    if (!model) throw new Error("The 3MF file has no model in it.");
    const text = strFromU8(model);
    if (!/<model [^>]*unit="millimeter"/.test(text)) throw new Error("The 3MF file is not in mm.");
    const looks = new Map<string, RegExp>();
    const look = (name: string) => {
      const made = looks.get(name) ?? new RegExp(` ${name}="([^"]*)"`);
      looks.set(name, made);
      return made;
    };
    const numbers = (tag: string, ...names: string[]) => names.map((n) => Number(look(n).exec(tag)?.[1]));
    const objects = new Map<number, Mesh>();
    for (const [, head = "", body = ""] of text.matchAll(/<object ([^>]*)>([\s\S]*?)<\/object>/g)) {
      // One at a time, because a list of all these lines would take hundreds of MB.
      const [corners, triangles]: [number[], number[]] = [[], []];
      for (const [tag, kind] of body.matchAll(/<(vertex|triangle) [^>]*>/g)) {
        if (kind === "vertex") corners.push(...numbers(tag, "x", "y", "z"));
        else triangles.push(...numbers(tag, "v1", "v2", "v3"));
      }
      objects.set(numbers(` ${head}`, "id")[0] as number, {
        positions: Float32Array.from(corners),
        triangles: Uint32Array.from(triangles),
      });
    }
    for (const [tag] of text.matchAll(/<item [^>]*>/g)) {
      const mesh = objects.get(numbers(tag, "objectid")[0] as number);
      const m = (/ transform="([^"]*)"/.exec(tag)?.[1] ?? "").split(" ").map(Number);
      if (!mesh || m.length !== 12) throw new Error("The 3MF file places a part that it does not have.");
      const at = (p: Point, k: number) =>
        p[0] * (m[k] as number) + p[1] * (m[3 + k] as number) + p[2] * (m[6 + k] as number) + (m[9 + k] as number);
      trianglesOf(mesh, (p) => [at(p, 0), at(p, 1), at(p, 2)])(see);
    }
  };

// GLB: for showing. It is in metres and has y up, so one node above all does both.

const [GLTF, JSON_PART, BIN_PART] = [0x46546c67, 0x4e4f534a, 0x004e4942];
const [FLOAT, UINT] = [5126, 5125];

export interface Shown {
  name: string;
  view: View;
  /** For triangles that the file gave no colour. */
  colour: string;
}

/** The shortest turn that brings `up` to y. */
export function upright(up: Point): number[] {
  const size = Math.hypot(...up);
  const [x, y, z] = up.map((v) => v / size) as Point;
  // Upside down, any half turn about a level line will do.
  if (y < -0.999999) return [1, 0, 0, 0];
  const turn = [-z, 0, x, 1 + y];
  const length = Math.hypot(...turn);
  return turn.map((v) => v / length);
}

/** How bright a screen's colour is as light, which is what glTF wants. */
export const light = (hex: string) =>
  [1, 3, 5].map((k) => {
    const c = Number.parseInt(hex.slice(k, k + 2), 16) / 255;
    return Number((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).toFixed(6));
  }) as Point;

export function writeGlb(parts: Shown[], pieces: Standing[], up: Point): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const add = (data: Float32Array | Uint32Array, target: number) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    chunks.push(bytes);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target });
    length += bytes.length;
    return bufferViews.length - 1;
  };
  const colours: string[] = [];
  const material = (colour: string) => {
    if (!colours.includes(colour)) colours.push(colour);
    return colours.indexOf(colour);
  };
  const meshes = parts.map(({ name, view, colour }) => {
    const { positions, normals, triangles } = view;
    const { min, max } = measure(trianglesOf(view));
    const attributes: Record<string, number> = {};
    const points = (data: Float32Array, box?: object) => {
      const bufferView = add(data, 34962);
      accessors.push({ bufferView, componentType: FLOAT, count: data.length / 3, type: "VEC3", ...box });
      return accessors.length - 1;
    };
    attributes.POSITION = points(positions, { min: min.map(Math.fround), max: max.map(Math.fround) });
    if (normals) attributes.NORMAL = points(normals);
    const bufferView = add(triangles, 34963);
    let first = 0;
    const primitives = view.colours
      .filter((c) => c.triangles > 0)
      .map((group) => {
        const count = 3 * group.triangles;
        accessors.push({ bufferView, byteOffset: 4 * first, componentType: UINT, count, type: "SCALAR" });
        first += count;
        return { attributes, indices: accessors.length - 1, material: material(group.colour ?? colour) };
      });
    return { name, primitives };
  });
  const all = {
    name: "In mm, as designed",
    scale: [0.001, 0.001, 0.001],
    rotation: upright(up),
    children: pieces.map((_, i) => i + 1),
  };
  const nodes = pieces.map(({ name, part, at_mm, turn }) => {
    const size = Math.hypot(...turn);
    return { name, mesh: part, translation: at_mm, rotation: turn.map((v) => v / size) };
  });
  const said = {
    asset: { version: "2.0", generator: "openform" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [all, ...nodes],
    meshes,
    materials: colours.map((hex) => ({
      pbrMetallicRoughness: { baseColorFactor: [...light(hex), 1], metallicFactor: 0, roughnessFactor: 0.6 },
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  const words = strToU8(JSON.stringify(said));
  const text = new Uint8Array(4 * Math.ceil(words.length / 4)).fill(32);
  text.set(words);
  const out = new Uint8Array(12 + 8 + text.length + 8 + length);
  const view = new DataView(out.buffer);
  for (const [at, n] of [GLTF, 2, out.length, text.length, JSON_PART].entries()) view.setUint32(4 * at, n, true);
  out.set(text, 20);
  let at = 20 + text.length;
  view.setUint32(at, length, true);
  view.setUint32(at + 4, BIN_PART, true);
  at += 8;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

interface Node {
  mesh?: number;
  children?: number[];
  translation?: Point;
  rotation?: number[];
  scale?: Point;
}

/** In metres and with y up, as the file has them. */
export const glbTriangles =
  (glb: Uint8Array): Triangles =>
  (see) => {
    const view = new DataView(glb.buffer, glb.byteOffset, glb.length);
    if (view.getUint32(0, true) !== GLTF || view.getUint32(8, true) !== glb.length)
      throw new Error("The GLB file has another length than it says.");
    const words = view.getUint32(12, true);
    const said = JSON.parse(strFromU8(glb.subarray(20, 20 + words)));
    const data = 20 + words + 8;
    const numbers = (accessor: number): number[] => {
      const { bufferView, byteOffset = 0, componentType, count, type } = said.accessors[accessor];
      const from = data + said.bufferViews[bufferView].byteOffset + byteOffset;
      return Array.from({ length: count * (type === "VEC3" ? 3 : 1) }, (_, k) =>
        componentType === FLOAT ? view.getFloat32(from + 4 * k, true) : view.getUint32(from + 4 * k, true),
      );
    };
    const visit = (at: number, outer: (p: Point) => Point) => {
      const {
        mesh,
        children = [],
        translation = [0, 0, 0],
        rotation = [0, 0, 0, 1],
        scale = [1, 1, 1],
      } = said.nodes[at] as Node;
      const put = placer({ at_mm: translation, turn: rotation });
      const place = (p: Point) => outer(put([p[0] * scale[0], p[1] * scale[1], p[2] * scale[2]]));
      if (mesh !== undefined) {
        for (const { attributes, indices } of said.meshes[mesh].primitives) {
          const positions = Float32Array.from(numbers(attributes.POSITION));
          trianglesOf({ positions, triangles: Uint32Array.from(numbers(indices)) }, place)(see);
        }
      }
      for (const child of children) visit(child, place);
    };
    for (const root of said.scenes[said.scene].nodes) visit(root, (p) => p);
  };
