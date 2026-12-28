// Scripts for parts in the app's own web view: that they work there, and that they reach nothing of the app.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "../../../scripts/run.mjs";
import { button, createProject, onDisk } from "../page.mjs";

const parts = () => $("#panel-parts");
const shows = (text, seconds = 90) =>
  expect(parts()).toHaveText(expect.stringContaining(text), { wait: seconds * 1000 });

/** What all pages of web views on this computer hold, in MB. On a test machine that is this app's. */
function memory() {
  const run = (...command) => execFileSync(command[0], command.slice(1), { encoding: "utf8" });
  if (process.platform === "win32") {
    const sum = "(Get-Process msedgewebview2 | Measure-Object PrivateMemorySize64 -Sum).Sum";
    return Math.round(Number(run("powershell", "-NoProfile", "-Command", sum)) / 2 ** 20);
  }
  if (process.platform === "darwin") {
    // ps goes on counting what WebKit has given back. This is the footprint, as Activity Monitor shows it.
    const pages = run("ps", "-axo", "pid=,comm=")
      .split("\n")
      .filter((line) => line.includes("WebKit.WebContent"))
      .map((line) => String(Number.parseInt(line, 10)));
    return Math.round(
      run("top", "-l", "1", "-stats", "pid,mem")
        .split("\n")
        .map((line) => /^(\d+)\S*\s+([\d.]+)([KMG])/.exec(line.trim()))
        .filter((found) => found && pages.includes(found[1]))
        .reduce((sum, [, , number, unit]) => sum + Number(number) * { K: 1 / 1024, M: 1, G: 1024 }[unit], 0),
    );
  }
  const kb = run("ps", "-axo", "rss=,comm=")
    .split("\n")
    .filter((line) => /WebKitWebProc/.test(line))
    .reduce((sum, line) => sum + Number.parseInt(line, 10), 0);
  return Math.round(kb / 1024);
}

async function make(code) {
  await $("#panel-parts textarea").setValue(code);
  await button("Make the part from this code").click();
}

/** Runs code in the app's own sealed frame, in Python's place, and gives what it answers. */
async function inTheBox(worker) {
  await browser.execute((text) => {
    window.boxed = undefined;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      if (data.say === "ready") return port1.postMessage({ id: 1, code: new URL("/", document.baseURI).href });
      frame.remove();
      window.boxed = data.answer ?? data.why;
    };
    addEventListener(
      "message",
      () => {
        frame.contentWindow.postMessage(text, "*", [port2]);
        port1.postMessage({ files: {} });
      },
      { once: true },
    );
    frame.src = document.querySelector("iframe").src;
    document.body.append(frame);
  }, worker);
  await browser.waitUntil(() => browser.execute(() => window.boxed !== undefined), { timeout: 60_000 });
  return browser.execute(() => window.boxed);
}

describe("a part from a build123d script", () => {
  let folder;

  it("is made in the web view that the app has, and follows its sizes", async () => {
    folder = await createProject("Bracket");
    await $('[role="tab"][aria-label="Parts"]').click();
    const before = memory();
    const start = Date.now();
    await button("Make a part from a Python script").click();
    await shows("60 × 40 × 5 mm");
    const first = Date.now() - start;
    console.log(`Script: first part ${first} ms, web view ${before} MB before and ${memory()} MB after.`);
    expect(existsSync(join(folder, "cad/Plate/Plate.py"))).toBe(true);
    const again = Date.now();
    await $('//label[text()="Width"]/following::input[1]').setValue("125");
    await shows("125 × 40 × 5 mm");
    console.log(`Script: another size ${Date.now() - again} ms.`);
    expect(JSON.parse(onDisk(folder, "cad/Plate/source.json"))).toEqual({ format: 1, sizes: { width: 125 } });
  });

  it("reaches neither the app, nor its commands, files and storage, nor the network", async () => {
    const hostile = readFileSync(join(root, "packages/script/tests/hostile.js"), "utf8");
    // The box is still there for some seconds after the last script, and shows where its frame is.
    const answer = await inTheBox(hostile);
    expect(JSON.parse(answer.split("\n")[0]).bodies).toEqual([{ letters: 0, name: "in" }]);
  });

  it("does not get the browser from Python", async () => {
    await $("summary=Its code").click();
    await make("import js\nfrom build123d import *\npart = Box(33, 22, 11)\njs.Array.new(5)\n");
    await shows("js.Array.new is not in openform");
    await make("from build123d import *\npart = Box(33, 22, 11)\n");
    await shows("33 × 22 × 11 mm");
  });

  it("is refused when it wants memory without end, and the app goes on", async () => {
    await make("held = []\nwhile True:\n    held.append(bytes(50_000_000))\n");
    await shows("more memory than a script may have");
    await shows("33 × 22 × 11 mm");
    expect(readFileSync(join(folder, "cad/Plate/Plate.py"), "utf8")).toContain("Box(33, 22, 11)");
  });

  it("can be stopped when it never ends, and the next one works", async () => {
    await make("while True:\n    pass\n");
    await button("Stop").click();
    await make("from build123d import *\npart = Box(12, 13, 14)\n");
    await shows("12 × 13 × 14 mm");
  });

  it("END", async function () {
    this.timeout(200_000);
    const sh = (c) => {
      try {
        return execFileSync("sh", ["-c", `${c} 2>&1`], { encoding: "utf8", timeout: 40_000 }).trim();
      } catch (e) {
        return `FAILED ${String(e.stdout ?? e).slice(0, 300)}`;
      }
    };
    if (process.platform !== "darwin") return;
    await browser.waitUntil(() => browser.execute(() => !document.querySelector("iframe")), { timeout: 60_000 });
    for (const s of [3, 20, 20]) {
      await browser.pause(s * 1000);
      console.log(`MEM 1-exact ${memory()}`);
    }
    const pid = sh("ps -axo pid=,rss=,comm= | grep WebContent | grep -v grep | sort -k2 -n | tail -1").split(/\s+/)[0];
    console.log(`ALL 1-exact\n${sh("ps -axo pid=,rss=,time=,comm= | grep WebContent | grep -v grep | cut -c1-60")}`);
    console.log(
      `SAMPLE 1-exact\n${sh(`sudo -n sample ${pid} 1 -mayDie | grep -E 'Thread_|Wasm|terminate' | cut -c1-170 | head -60`)}`,
    );
    console.log(
      `VMMAP 1-exact\n${sh(`sudo -n vmmap --summary ${pid} | grep -E 'Gigacage|WebKit Malloc|JIT|Writable|WebAssembly'`)}`,
    );
  });
});
