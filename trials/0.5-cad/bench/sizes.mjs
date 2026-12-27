// Size on disk and compressed size of each engine file.
import { readFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
const mb = (n) => (n / 1e6).toFixed(2).padStart(7);
console.log("     MB     gzip  brotli9  file");
for (const f of ["replicad-opencascadejs/dist/replicad_single.wasm", "replicad-opencascadejs/dist/replicad_single.js", "replicad/dist/replicad.js",
  "manifold-3d/manifold.wasm", "manifold-3d/manifold.js", "libcascade/dist/opencascade_single.wasm"]) {
  const b = readFileSync(new URL(`../node_modules/${f}`, import.meta.url));
  const br = brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  console.log(mb(b.length), mb(gzipSync(b).length).padStart(8), mb(br.length).padStart(8), "", f);
}
