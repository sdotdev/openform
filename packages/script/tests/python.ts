// The Python of the box without the box, for tests in Node: the same files, and no browser.
import { readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";
import type { Kind } from "../src/wire.ts";
import { ensurePack } from "../tools/pack.mjs";

/** Gives what `run` of box.py answers. */
export async function python(kind: Kind): Promise<(code: string, given: object) => string> {
  await ensurePack();
  const python = await loadPyodide({ env: { HOME: "/home/pyodide", PYTHONHASHSEED: "0" } });
  python.unpackArchive(new Uint8Array(readFileSync(new URL(`../pack/${kind}.zip`, import.meta.url))), "zip");
  const own = (name: string) => readFileSync(new URL(`../python/${name}.py`, import.meta.url), "utf8");
  python.runPython(`${own("box")}\n${own(kind === "circuits" ? "circuit" : "shapes")}\nclose()`);
  const run = python.globals.get("run") as (asked: string) => string;
  return (code, given) => run(JSON.stringify({ code, given }));
}
