// The worker in the sealed frame: Python in WebAssembly, with build123d for parts or SKiDL for circuits. The policy of the frame, and not this file,
// is what keeps a script from the network and the app. `tools/pack.mjs` makes one plain script of it.
import { loadPyodide, type PyodideInterface } from "pyodide";
// @ts-expect-error: it comes without types
import createPyodideModule from "pyodide/pyodide.asm.mjs";
import BOX from "../python/box.py?raw";
import CIRCUIT from "../python/circuit.py?raw";
import SHAPES from "../python/shapes.py?raw";
import type { BoxFiles, FromBox, Kind, ToBox } from "./wire.ts";

/** The most that Python and the CAD engine in it may hold, in bytes. */
const MOST = 768 * 2 ** 20;
const PAGE = 65536;

const scope = self as unknown as {
  postMessage?: (message: FromBox) => void;
  onmessage: ((event: { data: ToBox }) => void) | null;
  fetch: unknown;
  eval: unknown;
};
const post = (scope.postMessage as (message: FromBox) => void).bind(self);

/** Pyodide asks for its files by address. Here they are handed over, and anything else is refused. */
function handOver(files: Record<string, ArrayBuffer>) {
  scope.fetch = async (address: unknown) => {
    const name = String(address instanceof Request ? address.url : address)
      .split("/")
      .at(-1) as string;
    const file = files[name];
    if (!file) throw new Error(`There is no ${name} in here.`);
    const type = name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
    return new Response(file, { headers: { "content-type": type } });
  };
}

/** The libraries bring five tiny functions as text. These are the same, as the policy forbids turning text into code. */
function withoutEval(heap: () => number) {
  const known: Record<string, unknown> = { "() => { return Module.HEAP8.length; };": heap };
  for (const level of ["debug", "info", "warn", "error"]) {
    known[`(theStr) => { const aStr = Number(theStr); console.${level}(UTF8ToString(aStr)); };`] = () => {};
  }
  scope.eval = (text: string) => {
    if (text in known) return known[text];
    throw new Error(`This text may not become code: ${text.slice(0, 100)}`);
  };
}

/**
 * To see whether a number of a library can change, Pyodide sets it and catches the error, 78,000 times. Making that
 * many errors takes a browser 8 seconds. Only the numbers that Pyodide makes itself can change, so the rest are told
 * apart here, with one error for all.
 */
function quickGlobals() {
  const { prototype } = WebAssembly.Global;
  const { get, set } = Object.getOwnPropertyDescriptor(prototype, "value") as Required<PropertyDescriptor>;
  const changing = new WeakSet<object>();
  const fixed = new TypeError("This number cannot change.");
  Object.defineProperty(prototype, "value", {
    get,
    set(this: object, value) {
      if (!changing.has(this)) throw fixed;
      set.call(this, value);
    },
  });
  WebAssembly.Global = new Proxy(WebAssembly.Global, {
    construct(target, given) {
      const made = Reflect.construct(target, given) as object;
      changing.add(made);
      return made;
    },
  });
}

/** Past the limit Python gets no more, and says that it has no memory. */
function atMost(bytes: number) {
  const { grow } = WebAssembly.Memory.prototype;
  WebAssembly.Memory.prototype.grow = function (this: WebAssembly.Memory, pages: number) {
    if (this.buffer.byteLength + pages * PAGE > bytes) throw new RangeError("That is too much memory.");
    return grow.call(this, pages);
  };
}

async function start({ wasm, library, site }: BoxFiles, kind: Kind) {
  let python: PyodideInterface | undefined;
  handOver({ "pyodide.asm.wasm": wasm, "python_stdlib.zip": library });
  // biome-ignore lint/suspicious/noExplicitAny: Pyodide does not describe its inside
  withoutEval(() => (python as any)._module.HEAP8.length);
  quickGlobals();
  atMost(MOST);
  python = await loadPyodide({
    createPyodideModule,
    indexURL: "https://in-here.invalid/",
    // No packages to choose from: all that there is comes with `site`.
    lockFileContents: JSON.stringify({ info: LOCK, packages: {} }),
    env: { HOME: "/home/pyodide", PYTHONHASHSEED: "0" },
    stdout: () => {},
    stderr: () => {},
  } as Parameters<typeof loadPyodide>[0]);
  python.unpackArchive(new Uint8Array(site), "zip");
  python.runPython(`${BOX}\n${kind === "circuits" ? CIRCUIT : SHAPES}\nclose()`, { filename: "box.py" });
  forgetLibraries(python, "/home/pyodide");
  return python.globals.get("run") as (asked: string) => string;
}

/** The libraries are loaded, and their files would hold 72 MB more. */
function forgetLibraries({ FS }: PyodideInterface, folder: string) {
  for (const name of FS.readdir(folder) as string[]) {
    if (name === "." || name === "..") continue;
    const path = `${folder}/${name}`;
    if (FS.isDir(FS.stat(path).mode)) forgetLibraries({ FS } as PyodideInterface, path);
    else if (path.endsWith(".so")) FS.unlink(path);
  }
}

declare const LOCK: object;

let run: ((asked: string) => string) | undefined;
scope.onmessage = async ({ data }) => {
  try {
    if ("files" in data) {
      run = await start(data.files, data.kind);
      // A script reaches this place through Pyodide. It gets no way to send but its answer.
      for (let at: object | null = self; at; at = Object.getPrototypeOf(at)) delete (at as typeof scope).postMessage;
      post({ say: "ready" });
    } else if (run && "id" in data) {
      const { id, code, given } = data;
      post({ say: "done", id, answer: run(JSON.stringify({ code, given })) });
    }
  } catch (error) {
    post({ say: "ended", why: String((error as Error)?.message ?? error).slice(0, 2000) });
  }
};
