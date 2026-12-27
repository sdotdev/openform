// Compares the print estimate with the figures in tests/prusaslicer.json.
//
//   node tools/compare.mjs known|judged
import { readFileSync } from "node:fs";
import initManifold from "manifold-3d";
import { printVolume } from "../src/print.ts";
import { knownSettings, knownShapes, printShapes, settings, thinShapes } from "../tests/print-shapes.mjs";

const set = process.argv[2];
const wasm = await initManifold();
wasm.setup();
const shapes = { known: knownShapes, judged: printShapes, thin: thinShapes }[set](wasm);
const { rows } = JSON.parse(readFileSync(new URL("../tests/prusaslicer.json", import.meta.url), "utf8"));
const table = {};
let slowest = 0;
for (const row of rows.filter((r) => r.set === set)) {
  const { vertProperties, triVerts } = shapes[row.shape].getMesh();
  const began = performance.now();
  const ours = printVolume(wasm, { positions: vertProperties, triangles: triVerts }, { ...settings, ...knownSettings }[row.settings]);
  slowest = Math.max(slowest, performance.now() - began);
  table[row.shape] ??= {};
  table[row.shape][row.settings] = `${(100 * (ours.part / 1000 / row.grams - 1)).toFixed(1)}%`;
}
console.table(table);
console.log(`slowest: ${Math.round(slowest)} ms`);
