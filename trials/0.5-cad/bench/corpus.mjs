// corpus.mjs <dir>: imports every STEP file in a folder and tries hole and stretch edits on each.
// Set OUT to a folder to save every accepted edit, and the unedited part, for verify/check_edits.py.
// NIST's full set is not committed; get it from https://www.nist.gov/document/nist-pmi-step-files
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadKernel } from "../src/kernel.mjs";
import { EditRefused, findCylinders, findStretchPlane, resizeHole, stretch } from "../src/edit-imported.mjs";
import { importPart, measure, toSTEP } from "../src/import-export.mjs";

await loadKernel();
const OUT = process.env.OUT;
if (OUT) mkdirSync(OUT, { recursive: true });
async function keep(source, name, shape, facts) {
  if (!OUT) return;
  const file = `${source.replace(/\W+/g, "_")}--${name}`;
  writeFileSync(join(OUT, `${file}.step`), Buffer.from(await toSTEP(shape)));
  writeFileSync(join(OUT, `${file}.json`), JSON.stringify({ source, ...facts }));
}
const files = process.argv.slice(2).flatMap((d) => statSync(d).isDirectory()
  ? readdirSync(d).filter((f) => /\.ste?p$/i.test(f)).map((f) => join(d, f)) : [d]);
for (const f of files) {
  const t = performance.now(), row = { file: basename(f) };
  try {
    const p = await importPart(readFileSync(f), row.file);
    Object.assign(row, { importMs: Math.round(performance.now() - t), bodies: p.solids.length, faces: p.shape.faces.length,
      loose: p.looseFaces, valid: p.valid, size: p.size.map((v) => +v.toFixed(3)), volume: +p.volume.toFixed(3) });
    const plain = await toSTEP(p.shape), back = await importPart(plain);
    if (OUT) writeFileSync(join(OUT, `${row.file.replace(/\W+/g, "_")}--original.step`), Buffer.from(plain));
    row.roundTrip = Math.abs(back.volume / p.volume - 1).toExponential(1);
    if (p.solids.length === 1) {
      const holes = findCylinders(p.shape).filter((c) => c.hollow), full = holes.filter((c) => c.complete), seen = new Map();
      for (const h of full) seen.set(`${h.radius.toFixed(3)}|${h.length.toFixed(3)}`, h);
      let ok = 0, okAlone = 0; const why = {};
      for (const h of [...seen.values()].slice(0, 6)) for (const k of [1.05, 0.9])
{
          const radius = h.radius * k;
          const run = async (options) => { const part = resizeHole(p.shape, h, radius, options); await keep(row.file, `hole-${ok + okAlone}`, part, { from: h.radius, radius, length: h.length, start: h.start, dir: h.dir }); };
          try { await run(); ok++; } catch (e) {
            if (!(e instanceof EditRefused)) throw e;
            const m = e.message.replace(/\d+(\.\d+)?/g, "N").slice(0, 60); why[m] = (why[m] ?? 0) + 1;
            if (e.related) try { await run({ allowRelated: true }); okAlone++; } catch (e2) { if (!(e2 instanceof EditRefused)) throw e2; }
          }
        }
      row.holes = { walls: holes.length, plain: full.length, sizesTried: Math.min(6, seen.size), editsOk: ok, okIfChangedAlone: okAlone, refused: why };
      row.stretch = {};
      for (const a of "XYZ") {
        const plane = findStretchPlane(p.shape, a);
        if (!plane) { row.stretch[a] = "no safe place"; continue; }
        try {
          const part = stretch(p.shape, a, plane.at, 5, { allowPockets: true }), i = "XYZ".indexOf(a);
          await keep(row.file, `stretch-${a}`, part, { axis: a, at: plane.at, amount: 5 });
          row.stretch[a] = +(measure(part).size[i] - p.size[i]).toFixed(3);
          if (plane.walls.length) row.stretch[a] += " after asking about a pocket, slot or step";
        }
        catch (e) { row.stretch[a] = e.message.slice(0, 60); }
      }
    }
  } catch (e) { row.error = e.message; }
  row.totalMs = Math.round(performance.now() - t);
  console.error(JSON.stringify(row));
}
