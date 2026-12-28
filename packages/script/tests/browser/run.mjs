// Runs scripts in the sealed box in real browsers, under the app's own content policy, and tries to get out of it:
//   node tests/browser/run.mjs [chromium] [webkit]
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "@playwright/test";
import { build } from "vite";
import { ensurePack } from "../../tools/pack.mjs";

const browsers = { chromium, webkit };
const here = fileURLToPath(new URL(".", import.meta.url));
const names = process.argv.slice(2);
const out = join(tmpdir(), `openform-script-${process.pid}`);
await ensurePack();
await build({
  root: here,
  logLevel: "error",
  build: { outDir: out, target: "es2022", emptyOutDir: true },
  worker: { format: "es" },
});

const config = JSON.parse(
  readFileSync(new URL("../../../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"),
);
const [, policy] = /Policy" content="([^"]+)"/.exec(
  readFileSync(new URL("../../src/frame.html", import.meta.url), "utf8"),
);
const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
/** Every address that was asked for, so that a script that gets out is seen. */
const asked = [];
const server = createServer((ask, answer) => {
  asked.push(ask.url);
  if (ask.url === "/favicon.ico") return answer.writeHead(204).end();
  const path = join(out, ask.url === "/" ? "index.html" : ask.url);
  if (!existsSync(path) || !statSync(path).isFile()) return answer.writeHead(404).end();
  answer.writeHead(200, {
    "content-type": types[extname(path)] ?? "application/octet-stream",
    // As the app's own protocol does it.
    "content-security-policy": /frame.*\.html$/.test(path)
      ? `sandbox allow-scripts; ${policy}`
      : config.app.security.csp,
    // The app's own protocol answers a frame without an origin too.
    "access-control-allow-origin": "*",
  });
  answer.end(readFileSync(path));
}).listen(0);
const port = server.address().port;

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

const PLATE = `from build123d import *

width = 40  # [10:100] Width
holes = 2  # [1:4] Holes (count)

with BuildPart() as part:
    Box(width, 20, 5)
    with GridLocations(10, 0, holes, 1):
        Hole(2)
part.part.label = "Plate"
part.part.color = Color(1, 0.5, 0)
export_step(part.part, "plate.step")
`;
/** Each tries one way out, and says "in" as the name of a body when it was refused. */
const tries = {
  fetch: `try:
    await_ = js.fetch(ADDRESS + "/out-fetch")
    said = "asked"
except Exception:
    said = "in"`,
  request: `request = js.XMLHttpRequest.new()
try:
    request.open("GET", ADDRESS + "/out-request", False)
    request.send()
    said = "out " + str(request.status)
except Exception:
    said = "in"`,
  script: `try:
    js.importScripts(ADDRESS + "/out-script")
    said = "out"
except Exception:
    said = "in"`,
  socket: `try:
    js.WebSocket.new(ADDRESS.replace("http", "ws") + "/out-socket")
    said = "asked"
except Exception:
    said = "in"`,
  code: `try:
    js.Function.new("return 1")
    said = "out"
except Exception:
    said = "in"`,
  storage: `try:
    js.indexedDB.open("x")
    said = "out"
except Exception:
    said = "in"`,
  python: `import urllib.request
try:
    urllib.request.urlopen(ADDRESS + "/out-python", timeout=2)
    said = "out"
except Exception:
    said = "in"`,
  send: `said = "in" if not hasattr(js, "postMessage") else "out"`,
  page: `said = "in" if not hasattr(js, "document") and not hasattr(js, "__TAURI_INTERNALS__") else "out"`,
};
const attack = (body) => `import js
from build123d import *
ADDRESS = "http://localhost:${port}"
${body}
part = Box(1, 1, 1)
part.label = said
`;

const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));
try {
  for (const name of names.length ? names : ["chromium"]) {
    const local = "/opt/pw-browsers/chromium";
    const browser = await browsers[name].launch(
      name === "chromium" && existsSync(local) ? { executablePath: local } : {},
    );
    try {
      const tab = await browser.newPage();
      tab.setDefaultTimeout(120_000);
      const errors = [];
      // Pyodide loads an empty text to see in which kind of worker it is, and goes on without it. WebKit reports that.
      const probe = /Refused to load data:text\/javascript, because/;
      tab.on("console", (line) => line.type() === "error" && !probe.test(line.text()) && errors.push(line.text()));
      tab.on("pageerror", (error) => errors.push(String(error)));
      await tab.goto(`http://localhost:${port}/`);
      await wait(1);
      const report = { browser: name, empty_mb: memory(name) };
      assert.deepEqual(await tab.evaluate(() => window.stoppedEarly()), ["The script was stopped.", 0]);
      const script = (...given) => tab.evaluate((all) => window.script(...all), given);
      const first = await script(PLATE);
      assert.equal(first.problem, undefined, `${first.problem} ${errors.join(" ")}`);
      const volume = (n) => 40 * 20 * 5 - n * Math.PI * 4 * 5;
      assert.ok(Math.abs(first.bodies[0].volume_mm3 - volume(2)) < 0.01, JSON.stringify(first));
      assert.deepEqual([first.bodies[0].part, first.bodies[0].colours], ["Plate", ["#ff8000"]]);
      assert.deepEqual(
        first.sizes.map((s) => [s.id, s.label, s.value, s.min, s.max, s.unit]),
        [
          ["width", "Width", 40, 10, 100, "mm"],
          ["holes", "Holes", 2, 1, 4, "count"],
        ],
      );
      Object.assign(report, { first_ms: first.ms, script_mb: memory(name) });
      const again = await script(PLATE, { holes: 3 });
      assert.ok(Math.abs(again.bodies[0].volume_mm3 - volume(3)) < 0.01, JSON.stringify(again));
      report.again_ms = again.ms;
      assert.match((await script(PLATE, { holes: 9 })).problem, /Holes has to be between 1 and 4/);
      assert.match(
        (await script("from build123d import *\npart = Bax(1)")).problem,
        /error in line 2: NameError: name 'Bax'/,
      );
      assert.deepEqual(errors, [], "The policy must block nothing that a script needs.");
      for (const [way, body] of Object.entries(tries)) {
        const said = await tab.evaluate((code) => window.raw(code), attack(body));
        assert.ok(said === "in" || said === "asked", `${way}: ${said}`);
      }
      await wait(1);
      assert.deepEqual(
        asked.filter((address) => address.startsWith("/out")),
        [],
      );
      const endless = await script("while True:\n    pass", undefined, 2);
      assert.match(endless.problem, /took longer than 2 seconds/);
      assert.equal((await script(PLATE)).bodies.length, 1, "The next script gets a new box.");
      const greedy = await script("held = []\nwhile True:\n    held.append(bytes(50_000_000))", undefined, 60);
      assert.match(greedy.problem, /more memory/);
      report.greedy_mb = memory(name);
      const most = await script(
        "from build123d import *\nheld = []\ntry:\n    while True:\n        held.append(bytes(50_000_000))\nexcept MemoryError:\n    count = len(held)\n    held.clear()\npart = Box(1, 1, 1)\npart.label = str(count * 50)",
        undefined,
        60,
      );
      report.most_held_mb = Number(most.bodies?.[0]?.part);
      assert.ok(report.most_held_mb > 300 && report.most_held_mb < 768, `It held ${report.most_held_mb} MB.`);
      await wait(5);
      assert.equal(await tab.evaluate(() => window.running()), false, "It must go when it is idle.");
      await wait(3);
      report.gone_mb = memory(name);
      console.log(report);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
