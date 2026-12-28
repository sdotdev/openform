// Makes what the box needs, in `pack/`: Pyodide, build123d and the CAD engine that it uses, SKiDL for circuits, each
// trimmed to what a script needs, and the worker as one plain script. The app's build calls this. It downloads each file once, from the
// addresses in wheels.json, and takes none whose checksum differs. Nothing of it goes into Git.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(here, "pack");
const kept = join(here, "node_modules/.cache/wheels");
const pyodide = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const wheels = JSON.parse(readFileSync(join(here, "tools/wheels.json"), "utf8"));

async function wheel({ name, url, bytes, sha256: known }) {
  const path = join(kept, url.split("/").at(-1));
  if (existsSync(path) && sha256(readFileSync(path)) === known) return readFileSync(path);
  let got;
  for (let left = 3; !got; left--) {
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!answer.ok) throw new Error(`it answered ${answer.status}`);
      got = Buffer.from(await answer.arrayBuffer());
    } catch (error) {
      if (left <= 1) throw new Error(`${name} could not be fetched from ${url}: ${error.message}. Try again later.`);
      await new Promise((done) => setTimeout(done, 3000));
    }
  }
  if (got.length !== bytes || sha256(got) !== known) {
    throw new Error(`${url} is not the file that openform was built with. Do not use it, and find out why it changed.`);
  }
  mkdirSync(kept, { recursive: true });
  writeFileSync(`${path}.part`, got);
  renameSync(`${path}.part`, path);
  return got;
}

/** The checksum of all that `pack/` is made from. */
function origin() {
  const own = ["tools", "python", "src"].flatMap((folder) =>
    readdirSync(join(here, folder))
      .sort()
      .map((name) => readFileSync(join(here, folder, name), "utf8").replaceAll("\r\n", "\n")),
  );
  return sha256([readFileSync(join(pyodide, "package.json"), "utf8"), ...own].join("\0"));
}

async function site() {
  const { loadPyodide } = await import(pathToFileURL(join(pyodide, "pyodide.mjs")).href);
  const python = await loadPyodide({ env: { PYTHONHASHSEED: "0" } });
  for (const one of wheels) {
    const extractDir = one.for === "circuits" ? "/circuits" : "/home/pyodide";
    const format = one.url.endsWith(".tar.gz") ? "gztar" : "wheel";
    python.unpackArchive(new Uint8Array(await wheel(one)), format, { extractDir });
  }
  python.runPython(readFileSync(join(here, "tools/trim.py"), "utf8"));
  const names = ["shapes.zip", "circuits.zip", "licences.json"];
  return Object.fromEntries(names.map((name) => [name, python.FS.readFile(`/${name}`)]));
}

/** Vite would put all of this file into the script as text. */
const OWN_WASM = 'new URL("pyodide.asm.wasm",import.meta.url).href';

async function worker(folder) {
  const { build } = await import("vite");
  const { info } = JSON.parse(readFileSync(join(pyodide, "pyodide-lock.json"), "utf8"));
  await build({
    root: here,
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "wasm-is-handed-over",
        transform: (code, id) => (id.endsWith("pyodide.asm.mjs") ? code.replace(OWN_WASM, '"pyodide.asm.wasm"') : null),
      },
    ],
    define: { LOCK: JSON.stringify(info) },
    build: {
      outDir: folder,
      emptyOutDir: false,
      target: "es2022",
      lib: { entry: join(here, "src/worker.ts"), formats: ["iife"], name: "box", fileName: () => "worker.js" },
      rolldownOptions: { external: /^node:|^ws$/ },
    },
  });
}

/** Makes `pack/` if it is not there or was made from something else. */
export async function ensurePack() {
  const now = origin();
  const stamp = join(out, "origin.txt");
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === now) return;
  const fresh = join(here, `pack.${process.pid}`);
  mkdirSync(fresh, { recursive: true });
  try {
    for (const [name, bytes] of Object.entries(await site())) writeFileSync(join(fresh, name), bytes);
    for (const name of ["pyodide.asm.wasm", "python_stdlib.zip"]) {
      writeFileSync(join(fresh, name), readFileSync(join(pyodide, name)));
    }
    await worker(fresh);
    writeFileSync(join(fresh, "origin.txt"), now);
    rmSync(out, { recursive: true, force: true });
    renameSync(fresh, out);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

/** For the tests, whose files run beside each other. */
export const setup = ensurePack;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const start = performance.now();
  await ensurePack();
  for (const name of readdirSync(out)) console.log(name, readFileSync(join(out, name)).length);
  console.log(`${Math.round((performance.now() - start) / 1000)} s`);
}
