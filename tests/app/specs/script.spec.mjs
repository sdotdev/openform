// Scripts for parts in the app's own web view: that they work there, and that they reach nothing of the app.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
  const kb = run("ps", "-axo", "rss=,comm=")
    .split("\n")
    .filter((line) => /WebKitWebProc|WebKit\.WebContent/.test(line))
    .reduce((sum, line) => sum + Number.parseInt(line, 10), 0);
  return Math.round(kb / 1024);
}

async function make(code) {
  await $("#panel-parts textarea").setValue(code);
  await button("Make the part from this code").click();
}

// Each way out that a script might try. One that works is named, and then there is no part.
const WAYS = `import js
from build123d import *
found = []
def way(name, go):
    try:
        if go() is not False:
            found.append(name)
    except Exception:
        pass
def ask(address):
    request = js.XMLHttpRequest.new()
    request.open("GET", address, False)
    request.send()
for name in ("__TAURI_INTERNALS__", "__TAURI__", "ipc", "webkit", "chrome", "document", "parent", "postMessage", "localStorage"):
    way(name, lambda: hasattr(js, name))
for address in ("ADDRESS", "http://ipc.localhost/request", "ipc://localhost/request", "http://127.0.0.1:9/"):
    way(address, lambda: ask(address))
way("storage", lambda: js.indexedDB.open("x"))
way("code", lambda: js.Function.new("return 1"))
way("script", lambda: js.importScripts("ADDRESS"))
if found:
    raise Exception("Got out by " + ", ".join(found))
part = Box(33, 22, 11)
`;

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
    await $("summary=Its code").click();
    const address = await browser.execute(() => new URL("/index.html", document.baseURI).href);
    await make(WAYS.replaceAll("ADDRESS", address));
    await browser.waitUntil(async () => /33 × 22 × 11 mm|could not be made/.test(await parts().getText()), {
      timeout: 60_000,
    });
    await shows("33 × 22 × 11 mm", 1);
  });

  it("is refused when it wants memory without end, and the app goes on", async () => {
    await make("held = []\nwhile True:\n    held.append(bytes(50_000_000))\n");
    await shows("more memory than a part may have");
    await shows("33 × 22 × 11 mm");
    expect(readFileSync(join(folder, "cad/Plate/Plate.py"), "utf8")).toContain("Box(33, 22, 11)");
  });

  it("can be stopped when it never ends, and the next one works", async () => {
    await make("while True:\n    pass\n");
    await button("Stop").click();
    await make("from build123d import *\npart = Box(12, 13, 14)\n");
    await shows("12 × 13 × 14 mm");
  });

  it("holds nothing some seconds after the last one", async () => {
    await browser.waitUntil(() => browser.execute(() => !document.querySelector("iframe")), { timeout: 30_000 });
    await browser.pause(3000);
    console.log(`Script: web view ${memory()} MB when the box is gone.`);
  });
});
