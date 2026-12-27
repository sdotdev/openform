import { importSTEP, exportSTEP, measureVolume, compoundShapes } from "replicad";
import { isValid } from "./edit-imported.mjs";

/**
 * Reads a STEP file and measures its solid bodies only. Real files also carry loose
 * wireframe and annotation geometry, which makes the raw import look bigger than the part.
 */
export async function importPart(bytes, name = "file") {
  let raw;
  try { raw = await importSTEP(new Blob([bytes])); }
  catch { throw new Error(`${name} is not a readable STEP file, or is incomplete`); }
  const solids = raw.solids;
  if (!solids.length) throw new Error(`${name} has no solid body`);
  const solidFaces = solids.reduce((n, s) => n + s.faces.length, 0);
  const shape = solids.length === 1 ? solids[0] : compoundShapes(solids);
  let sizes;
  try { sizes = measure(shape); }
  catch { throw new Error(`${name} opened, but its body cannot be measured; it may be made of flat facets instead of exact surfaces`); }
  if (!sizes.valid || !(sizes.volume > 0)) throw new Error(`${name} opened, but its body is damaged`);
  return { raw, solids, shape, looseFaces: raw.faces.length - solidFaces, ...sizes };
}

export function measure(shape) {
  const [min, max] = shape.boundingBox.bounds;
  return { size: max.map((v, i) => v - min[i]), min, max, volume: measureVolume(shape), valid: isValid(shape) };
}

export const toSTEP = async (shape, name = "part") =>
  new Uint8Array(await exportSTEP([{ shape, name }], { unit: "MM" }).arrayBuffer());
export const toSTL = async (shape, tolerance = 0.01, angularTolerance = 0.1) =>
  new Uint8Array(await shape.blobSTL({ tolerance, angularTolerance, binary: true }).arrayBuffer());

/** Measures a binary STL with plain arithmetic, so the check does not rely on the CAD engine. */
export function measureSTL(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), n = v.getUint32(80, true);
  if (bytes.byteLength !== 84 + 50 * n) throw new Error("not a binary STL");
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], edges = new Map();
  let six = 0;
  for (let t = 0; t < n; t++) {
    const p = [0, 1, 2].map((k) => [0, 1, 2].map((c) => v.getFloat32(84 + t * 50 + 12 + k * 12 + c * 4, true)));
    for (const q of p) q.forEach((x, i) => { min[i] = Math.min(min[i], x); max[i] = Math.max(max[i], x); });
    const [a, b, c] = p;
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    for (const [q, r] of [[a, b], [b, c], [c, a]]) {
      const e = `${q}|${r}`, back = `${r}|${q}`;
      if (edges.get(back)) edges.set(back, edges.get(back) - 1); else edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  const openEdges = [...edges.values()].reduce((s, x) => s + x, 0);
  return { triangles: n, volume: six / 6, size: max.map((x, i) => x - min[i]), openEdges };
}
