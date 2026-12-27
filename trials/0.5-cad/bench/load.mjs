// load.mjs <stock|full|manifold|import FILE>: one cold measurement in a fresh process. Prints JSON to stderr.
import { readFileSync } from "node:fs";
const [mode, file] = process.argv.slice(2), mb = (n) => +(n / 1048576).toFixed(1);
if (mode === "full") process.env.CAD_ENGINE = "full";
// The engines do not expose their memory, so keep a reference to it as each one starts.
const memories = [], real = WebAssembly.instantiate;
WebAssembly.instantiate = async (...a) => {
  const r = await real(...a), i = r.instance ?? r;
  for (const x of Object.values(i.exports)) if (x instanceof WebAssembly.Memory) memories.push(x);
  return r;
};
const heap = () => mb(Math.max(0, ...memories.map((m) => m.buffer.byteLength)));
const rss0 = process.memoryUsage().rss, t0 = performance.now(), out = { mode };
const since = (t) => +(performance.now() - t).toFixed(0);
if (mode === "manifold") {
  const m = await (await import("manifold-3d")).default(); m.setup(); m.Manifold.cube(1);
  out.loadMs = since(t0);
} else {
  await (await import("../src/kernel.mjs")).loadKernel();
  out.loadMs = since(t0); out.engineHeapMB = heap(); out.rssAfterLoadMB = mb(process.memoryUsage().rss - rss0);
  let t = performance.now();
  if (file) {
    const { importPart, toSTEP, toSTL } = await import("../src/import-export.mjs");
    const p = await importPart(readFileSync(file)); out.importMs = since(t); out.heapImportMB = heap(); out.rssImportMB = mb(process.memoryUsage().rss - rss0);
    t = performance.now(); p.shape.mesh({ tolerance: 0.1, angularTolerance: 0.3 }); out.previewMeshMs = since(t); out.heapMeshMB = heap();
    t = performance.now(); out.stepKB = Math.round((await toSTEP(p.shape)).length / 1024); out.stepMs = since(t); out.heapStepMB = heap();
    t = performance.now(); out.stlKB = Math.round((await toSTL(p.shape)).length / 1024); out.stlMs = since(t); out.heapStlMB = heap();
  } else if (mode === "stock") {
    const d = await import("../src/desk-arm.mjs");
    d.makeBase(); out.firstBaseMs = since(t); t = performance.now();
    for (let i = 0; i < 10; i++) d.makeBase({ width: 90 + i }); out.rebuildMs = Math.round(since(t) / 10);
    out.rss10MB = mb(process.memoryUsage().rss - rss0); out.heap10MB = heap();
    for (let i = 0; i < 90; i++) { d.makeBase({ width: 90 + i % 10 }); if (i % 10 === 9) { globalThis.gc?.(); await new Promise((r) => setTimeout(r)); } }
    out.rss100MB = mb(process.memoryUsage().rss - rss0); out.heap100MB = heap();
  }
}
out.rssEndMB = mb(process.memoryUsage().rss - rss0); out.peakRssMB = mb(process.resourceUsage().maxRSS * 1024);
console.error(JSON.stringify(out));
