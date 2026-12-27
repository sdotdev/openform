// The same worker as in the app, but in Node: a thread instead of a web worker.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";
import { loadEngine, loadManifold, loadQuick } from "../src/engine.ts";
import { MOST_MB, serve } from "../src/serve.ts";

const wasm = createRequire(import.meta.url).resolve("replicad-opencascadejs/wasm");
const port = parentPort;
if (!port) throw new Error("Start this as a worker.");
const most = Number(process.env.CAD_MOST_MB ?? MOST_MB);
const take = serve({
  load: () => loadEngine(most, readFileSync(wasm)),
  manifold: () => loadManifold(),
  quick: loadQuick,
  send: (message) => port.postMessage(message),
});
port.on("message", take);
