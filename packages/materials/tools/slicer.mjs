// Records what PrusaSlicer says each test shape needs, in tests/prusaslicer.json.
// PrusaSlicer is a test tool only and is not shipped. It must be on the PATH.
//
//   node tools/slicer.mjs known     the shapes used while writing the estimator
//   node tools/slicer.mjs judged    the shapes that judge it
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import initManifold from "manifold-3d";
import {
  edgeSettings,
  gridSettings,
  gridShapes,
  hangingShapes,
  heldShapes,
  knownSettings,
  knownShapes,
  plainSettings,
  plainShapes,
  printShapes,
  settings,
  thinShapes,
} from "../tests/print-shapes.mjs";

const [set, only] = process.argv.slice(2);
const wasm = await initManifold();
wasm.setup();
const shapes = {
  known: knownShapes,
  judged: printShapes,
  thin: thinShapes,
  hanging: hangingShapes,
  held: heldShapes,
  grid: gridShapes,
  edge: gridShapes,
  plain: plainShapes,
}[set](wasm);
const file = new URL("../tests/prusaslicer.json", import.meta.url);
const folder = mkdtempSync(join(tmpdir(), "slice-"));

/** Grams for each cubic centimetre, so the figures are easy to turn into any plastic. */
const DENSITY = 1;

export function stl(shape) {
  const { vertProperties: v, triVerts: t, numProp: n } = shape.getMesh();
  const out = Buffer.alloc(84 + (t.length / 3) * 50);
  out.writeUInt32LE(t.length / 3, 80);
  for (let k = 0, at = 84; k < t.length; k += 3, at += 50) {
    // PrusaSlicer takes a file with no byte above 127 for text, so the unused direction says -0.
    out.writeFloatLE(-0, at);
    for (let c = 0; c < 3; c++)
      for (let i = 0; i < 3; i++) out.writeFloatLE(v[t[k + c] * n + i], at + 12 + c * 12 + i * 4);
  }
  return out;
}

const run = promisify(execFile);
let made = 0;
async function slice(path, s) {
  const out = join(folder, `${made++}.gcode`);
  const widths = [
    "extrusion",
    "first-layer-extrusion",
    "perimeter-extrusion",
    "external-perimeter-extrusion",
    "infill-extrusion",
    "solid-infill-extrusion",
    "top-infill-extrusion",
  ];
  await run(
    "prusa-slicer",
    [
      "--export-gcode",
      path,
      "-o",
      out,
      "--nozzle-diameter",
      "0.4",
      "--filament-diameter",
      "1.75",
      "--filament-density",
      `${DENSITY}`,
      "--layer-height",
      `${s.layer_mm}`,
      "--first-layer-height",
      `${s.layer_mm}`,
      ...widths.flatMap((w) => [`--${w}-width`, `${s.line_mm}`]),
      "--perimeters",
      `${s.walls}`,
      "--top-solid-layers",
      `${s.top_layers}`,
      "--bottom-solid-layers",
      `${s.bottom_layers}`,
      "--skirts",
      "0",
      "--brim-width",
      "0",
      "--fill-density",
      `${s.infill * 100}%`,
      "--fill-pattern",
      s.infill === 1 ? "rectilinear" : "grid",
      ...(s.supports ? ["--support-material"] : []),
    ],
    { maxBuffer: 1e8 },
  );
  const text = readFileSync(out, "utf8");
  rmSync(out);
  return Number(text.match(/filament used \[g\] = ([\d.]+)/)[1]);
}

const about =
  "Grams of filament at 1 g/cm3, as PrusaSlicer 2.7.2 reports them, with a 0.4 mm nozzle, grid infill and its other settings left alone. " +
  "A slicer's figures, not weighed prints. Made by tools/slicer.mjs.";
let saved = { about, rows: [] };
try {
  saved = JSON.parse(readFileSync(file, "utf8"));
} catch {}
const chosenFor =
  { known: { ...settings, ...knownSettings }, grid: gridSettings, edge: edgeSettings, plain: plainSettings }[set] ??
  settings;
const jobs = Object.entries(shapes)
  .filter(([shape]) => !only || only === shape)
  .flatMap(([shape, solid], at) => {
    const bytes = stl(solid);
    const path = join(folder, `${at}.stl`);
    writeFileSync(path, bytes);
    const stl_sha256 = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    const about = { set, shape, volume_mm3: Math.round(solid.volume()), stl_sha256 };
    return Object.entries(chosenFor).map(([name, chosen]) => ({ about, path, name, chosen }));
  });
const rows = [];
let next = 0;
const worker = async () => {
  while (next < jobs.length) {
    const at = next++;
    const { about, path, name, chosen } = jobs[at];
    const { stl_sha256, ...rest } = about;
    const row = { ...rest, settings: name, grams: await slice(path, chosen) };
    if (set === "hanging" || set === "held")
      row.support_grams = +((await slice(path, { ...chosen, supports: true })) - row.grams).toFixed(2);
    rows[at] = { ...row, stl_sha256 };
    console.log(row);
  }
};
await Promise.all([1, 2, 3, 4].map(worker));
const kept = saved.rows.filter((r) => !rows.some((n) => n.shape === r.shape && n.settings === r.settings));
writeFileSync(file, `${JSON.stringify({ about, rows: [...kept, ...rows] }, null, 1)}\n`);
