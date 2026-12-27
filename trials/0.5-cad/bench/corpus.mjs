// corpus.mjs <dir>: imports every STEP file in a folder and tries hole and stretch edits on each.
// NIST's full set is not committed; get it from https://www.nist.gov/document/nist-pmi-step-files
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { loadKernel } from "../src/kernel.mjs";
import { findCylinders, findStretchPlane, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP } from "../src/import-export.mjs";

const { replicad } = await loadKernel();
const files = process.argv.slice(2).flatMap((d) => statSync(d).isDirectory()
  ? readdirSync(d).filter((f) => /\.ste?p$/i.test(f)).map((f) => join(d, f)) : [d]);
for (const f of files) {
  const t = performance.now(), row = { file: basename(f) };
  try {
    const p = await importPart(readFileSync(f), row.file);
    Object.assign(row, { importMs: Math.round(performance.now() - t), bodies: p.solids.length, faces: p.shape.faces.length,
      loose: p.looseFaces, valid: p.valid, size: p.size.map((v) => +v.toFixed(3)), volume: +p.volume.toFixed(3) });
    const back = await importPart(await toSTEP(p.shape));
    row.roundTrip = Math.abs(back.volume / p.volume - 1).toExponential(1);
    if (p.solids.length === 1) {
      const holes = findCylinders(p.shape).filter((c) => c.hollow), full = holes.filter((c) => c.complete), seen = new Map();
      for (const h of full) seen.set(`${h.radius.toFixed(3)}|${h.length.toFixed(3)}`, h);
      let ok = 0; const why = {};
      for (const h of [...seen.values()].slice(0, 6)) for (const k of [1.05, 0.9])
        try { resizeHole(p.shape, h, h.radius * k); ok++; } catch (e) { const m = e.message.slice(0, 45); why[m] = (why[m] ?? 0) + 1; }
      row.holes = { walls: holes.length, plain: full.length, sizesTried: Math.min(6, seen.size), editsOk: ok, refused: why };
      row.stretch = {};
      for (const a of "XYZ") {
        const plane = findStretchPlane(p.shape, a);
        try { row.stretch[a] = plane ? +(measure(stretch(p.shape, a, plane.at, 5)).size["XYZ".indexOf(a)] - p.size["XYZ".indexOf(a)]).toFixed(3) : "no safe place"; }
        catch (e) { row.stretch[a] = e.message.slice(0, 60); }
      }
    }
  } catch (e) { row.error = e.message; }
  row.totalMs = Math.round(performance.now() - t);
  console.error(JSON.stringify(row));
}
