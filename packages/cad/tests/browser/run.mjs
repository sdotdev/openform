// Runs the worker in real browsers under the app's own content policy, and measures it:
//   node tests/browser/run.mjs [chromium] [webkit] [another STEP file]
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { chromium, webkit } from "@playwright/test";
import { build } from "vite";

const browsers = { chromium, webkit };
const here = fileURLToPath(new URL(".", import.meta.url));
const args = process.argv.slice(2);
const names = args.filter((a) => a in browsers);
const extra = args.find((a) => !(a in browsers));
const out = join(tmpdir(), `openform-cad-${process.pid}`);
await build({
  root: here,
  logLevel: "error",
  build: { outDir: out, target: "es2022", emptyOutDir: true },
  worker: { format: "es" },
});

const files = readdirSync(join(out, "assets")).map((name) => {
  const bytes = readFileSync(join(out, "assets", name));
  return { name, kb: Math.round(bytes.length / 1024), brotli_kb: Math.round(brotliCompressSync(bytes).length / 1024) };
});
console.table(files);
const page = files.find((f) => f.name.startsWith("index-") && f.name.endsWith(".js"));
assert.ok(page && page.kb < 20, "The page must not carry the engine.");

const config = JSON.parse(
  readFileSync(new URL("../../../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"),
);
const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
/** A pyramid. */
const stl = `solid pyramid ${[
  ["0 0 0", "0 9 0", "9 0 0"],
  ["0 0 0", "9 0 0", "0 0 9"],
  ["0 0 0", "0 0 9", "0 9 0"],
  ["9 0 0", "0 9 0", "0 0 9"],
]
  .map(
    (corners) => `\nfacet normal 0 0 0\nouter loop\n${corners.map((c) => `vertex ${c}`).join("\n")}\nendloop\nendfacet`,
  )
  .join("")}\nendsolid pyramid\n`;
const server = createServer((ask, answer) => {
  if (ask.url === "/favicon.ico") return answer.writeHead(204).end();
  if (ask.url === "/part.stl") return answer.end(stl);
  const steps = { "/part.stp": join(here, "../files/nist_ctc_03_asme1_rc.stp"), "/extra.stp": extra };
  const path = steps[ask.url] ?? join(out, ask.url === "/" ? "index.html" : ask.url);
  if (!path || !existsSync(path) || !statSync(path).isFile()) return answer.writeHead(404).end();
  answer.writeHead(200, {
    "content-type": types[extname(path)] ?? "application/octet-stream",
    "content-security-policy": config.app.security.csp,
  });
  answer.end(readFileSync(path));
}).listen(0);

/** What the pages of this browser hold in MB, on Linux with Chromium. Shared memory counts once. */
const memory = (name) => {
  if (process.platform !== "linux" || name !== "chromium") return undefined;
  let kb = 0;
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      if (!readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("--type=renderer")) continue;
      kb += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))?.[1]);
    } catch {
      // It ended meanwhile.
    }
  }
  return Math.round(kb / 1024);
};
const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));

try {
  for (const name of names.length ? names : ["chromium"]) {
    const local = "/opt/pw-browsers/chromium";
    const browser = await browsers[name].launch(
      name === "chromium" && existsSync(local) ? { executablePath: local } : {},
    );
    try {
      const tab = await browser.newPage();
      const blocked = [];
      tab.on("console", (line) => line.type() === "error" && blocked.push(line.text()));
      await tab.goto(`http://localhost:${server.address().port}/`);
      await wait(1);
      const report = { browser: name, empty_mb: memory(name) };
      const part = await tab.evaluate(() => window.open("/part.stp"));
      assert.equal(Math.round(part.first.volume_mm3), 331_938);
      Object.assign(report, { first_ms: part.ms, part_mb: memory(name) });
      report.again_ms = (await tab.evaluate(() => window.open("/part.stp"))).ms;
      if (extra) {
        report.extra = await tab.evaluate(() => window.open("/extra.stp"));
        report.extra_mb = memory(name);
      }
      const made = await tab.evaluate(() => window.make("/part.stp"));
      assert.ok(made.pieces > 1 && made.corners > 1000, JSON.stringify(made));
      const code = "function main(cad) { return cad.makeBaseBox(2, 3, 4).translate([1, 2, 3]); }";
      assert.equal(Math.round(await tab.evaluate((text) => window.build(text), code)), 24);
      report.made_mb = memory(name);
      await wait(6);
      assert.equal(await tab.evaluate(() => window.held()), 0, "It must stop when it is idle.");
      report.stopped_mb = memory(name);
      const stl = await tab.evaluate(() => window.open("/part.stl"));
      assert.deepEqual([stl.bodies, stl.first.closed, stl.engine_mb], [1, true, 0]);
      assert.deepEqual(blocked, []);
      console.log(report);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
