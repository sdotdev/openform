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
const LIGHTS = `from skidl import *
uno = Part("project", "Uno")
for n in range(3):
    r = Part("Device", "R", value="330", ref=f"R{n}")
    uno["2"] += r[1]
`;
/** What a script may not reach by name, though Pyodide has it. */
const doors = [
  "import js; js.Array.new(5)",
  "import pyodide_js; pyodide_js.runPython('1')",
  "from pyodide.code import run_js; run_js('1')",
  "import ctypes; ctypes.CDLL(None)",
];
/** Answers that could hurt the page if it took them as they come. `data.id` is what it waits for. */
const answers = {
  "a text of nothing but brackets":
    'postMessage({ say: "done", id: data.id, answer: `{"bodies":[],"sizes":` + "[".repeat(24e6) + "]".repeat(24e6) + "}" })',
  "a text that is too long": 'postMessage({ say: "done", id: data.id, answer: "x".repeat(400e6) })',
  "something that is no text": 'postMessage({ say: "done", id: data.id, answer: new ArrayBuffer(8) })',
  "an answer to another question": 'postMessage({ say: "done", id: data.id + 1, answer: "{}" })',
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
        /error in line 2\. Python says: “NameError: name 'Bax'/,
      );
      assert.deepEqual(errors, [], "The policy must block nothing that a script needs.");
      assert.equal(await tab.evaluate(() => window.hostile()), "in");
      for (const door of doors) {
        assert.match(
          (await script(`${door}\nfrom build123d import *\npart = Box(1, 1, 1)`)).problem,
          /not in openform/,
          door,
        );
      }
      for (const [what, text] of Object.entries(answers)) {
        assert.match(
          await tab.evaluate((given) => window.answers(given), text),
          /Python stopped|too much detail/,
          what,
        );
      }
      for (const text of [
        'postMessage({ say: "done", id: undefined, answer: "x" })',
        "postMessage({ say: 'done', id: data.id, answer: 'x' })",
        'postMessage({ say: "ready" })',
        'postMessage({ say: "ended", why: "x" })',
      ]) {
        const { still, ...left } = await tab.evaluate((given) => window.flood(given), text);
        assert.deepEqual(left, { shapes: 0, running: false, frames: 0 }, text);
        assert.ok(still < 1000, `${text}: the page stood still for ${still} ms.`);
      }
      assert.deepEqual(await tab.evaluate(() => window.waiting()), ["The script was stopped.", false, 0]);
      // Each project gets a box that no script of another has touched, and closing one leaves the other's scripts.
      assert.deepEqual(await tab.evaluate(() => window.owners()), {
        runs: ["1", "2", "1", "1"],
        left: ["1", "The script was stopped.", "2"],
        running: false,
      });
      const between = await tab.evaluate(() => window.betweenTwo());
      assert.ok(between >= 900 && between < 5000, `The next box came ${between} ms after the last one was taken away.`);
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
      // Circuits are the same box with other files.
      // What the hostile script was refused is in the list by now: WebKit reports that on the page.
      errors.length = 0;
      const lights = await tab.evaluate((code) => window.circuit(code), LIGHTS);
      assert.equal(lights.said.nets?.length, 1, JSON.stringify(lights));
      assert.equal(lights.said.nets[0].pins.length, 4);
      Object.assign(report, { circuit_ms: lights.ms, circuit_mb: memory(name) });
      report.circuit_again_ms = (await tab.evaluate((code) => window.circuit(code), LIGHTS)).ms;
      for (const door of doors) {
        const { said } = await tab.evaluate((code) => window.circuit(code), `${door}\n${LIGHTS}`);
        assert.match(String(said), /not in openform/, door);
      }
      const forever = await tab.evaluate((code) => window.circuit(code, 2), "while True:\n    pass");
      assert.match(forever.said, /took longer than 2 seconds/);
      assert.equal(await tab.evaluate(() => window.circuitGone()), true);
      assert.deepEqual(errors, [], "The policy must block nothing that a circuit needs.");
      console.log(report);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
