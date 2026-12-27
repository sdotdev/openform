// Loads replicad's OpenCascade engine and Manifold in Node.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import initOC from "replicad-opencascadejs";
import initManifold from "manifold-3d";
import * as replicad from "replicad";

const resolve = createRequire(import.meta.url).resolve;
let ready;

export function loadKernel() {
  ready ??= (async () => {
    // CAD_ENGINE=full swaps in libcascade, the same engine with every function included.
    const oc = process.env.CAD_ENGINE === "full"
      ? await (await import("libcascade/single/init")).createInstance()
      : await initOC({ wasmBinary: readFileSync(resolve("replicad-opencascadejs/wasm")) });
    replicad.setOC(oc);
    const manifold = await initManifold();
    manifold.setup();
    replicad.setManifold(manifold);
    return { oc, manifold, replicad };
  })();
  return ready;
}
