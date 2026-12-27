// Compares the print estimate with the figures in tests/prusaslicer.json.
//
//   node tools/compare.mjs known|judged|thin|hanging|held|grid|edge|plain
import { readFileSync } from "node:fs";
import initManifold from "manifold-3d";
import { printVolume } from "../src/print-volume.ts";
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

const set = process.argv[2];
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
const { rows } = JSON.parse(readFileSync(new URL("../tests/prusaslicer.json", import.meta.url), "utf8"));
const table = {};
let slowest = 0;
for (const row of rows.filter((r) => r.set === set)) {
  const { vertProperties, triVerts } = shapes[row.shape].getMesh();
  const began = performance.now();
  const ours = printVolume(
    wasm,
    { positions: vertProperties, triangles: triVerts },
    {
      ...{ ...settings, ...knownSettings, ...gridSettings, ...edgeSettings, ...plainSettings }[row.settings],
      supports: true,
    },
  );
  slowest = Math.max(slowest, performance.now() - began);
  table[row.shape] ??= {};
  const error = (volume, grams) => `${(100 * (volume / 1000 / grams - 1)).toFixed(1)}%`;
  if (row.support_grams) table[row.shape][`${row.settings} supports`] = error(ours.supports, row.support_grams);
  table[row.shape][row.settings] = error(ours.part, row.grams);
}
console.table(table);
console.log(`slowest: ${Math.round(slowest)} ms`);
