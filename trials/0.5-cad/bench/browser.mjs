// browser.mjs [chromium|webkit|firefox]: runs bench/worker.mjs in a real browser. Needs Playwright.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url), pw = require("playwright"), name = process.argv[2] ?? "chromium";
const { outputFiles: [js] } = await build({ entryPoints: [fileURLToPath(new URL("worker.mjs", import.meta.url))],
  bundle: true, format: "esm", write: false, external: ["module", "node:*", "fs", "path", "url"], logLevel: "error" });
const file = (p) => () => readFileSync(new URL(`../${p}`, import.meta.url));
const routes = {
  "/": ["text/html", () => "<!doctype html><title>CAD trial</title>"],
  "/worker.js": ["text/javascript", () => js.contents],
  "/replicad_single.wasm": ["application/wasm", file("node_modules/replicad-opencascadejs/dist/replicad_single.wasm")],
  "/manifold.wasm": ["application/wasm", file("node_modules/manifold-3d/manifold.wasm")],
  "/part.stp": ["text/plain", file("fixtures/nist/nist_ctc_01_asme1_rd.stp")],
};
const server = createServer((q, s) => {
  const r = routes[q.url]; if (!r) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { "content-type": r[0] }); s.end(r[1]());
}).listen(0);
const browser = await pw[name].launch();
// Linux only: memory of this browser's page processes, counting shared pages once.
const pageMemory = () => {
  if (process.platform !== "linux" || name !== "chromium") return null;
  let kb = 0;
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) try {
    if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=renderer"))
      kb += +readFileSync(`/proc/${pid}/smaps_rollup`, "utf8").match(/^Pss:\s+(\d+)/m)[1];
  } catch { /* process ended */ }
  return Math.round(kb / 1024);
};
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
try {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${server.address().port}/`);
  const memory = { emptyMB: pageMemory() };
  const r = await page.evaluate(() => new Promise((ok) => {
    window.w = new Worker("/worker.js", { type: "module" });
    w.onmessage = (e) => ok(e.data); w.onerror = (e) => ok({ error: e.message || "worker failed to start" }); w.postMessage(0);
  }));
  memory.afterWorkMB = pageMemory(); await wait(5); memory.idle5sMB = pageMemory();
  await page.evaluate(() => w.terminate()); await wait(3); memory.workerStoppedMB = pageMemory();
  console.log(JSON.stringify({ browser: name, version: browser.version(), os: process.platform, ...r, memory }));
  assert.equal(r.error, undefined);
  assert.ok(Math.abs(r.off.base) < 0.06 && Math.abs(r.off.widened) < 0.06 && Math.abs(r.off.hole) < 15 && r.off.closedLidOverlap < 0.01, "sizes are off");
} finally { await browser.close(); server.close(); }
