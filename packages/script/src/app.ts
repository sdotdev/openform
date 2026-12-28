// Where the app has the files of the box. `ensurePack` of `tools/pack.mjs` makes them before the app is built.

import circuits from "../pack/circuits.zip?url&no-inline";
import wasm from "../pack/pyodide.asm.wasm?url&no-inline";
import library from "../pack/python_stdlib.zip?url&no-inline";
import shapes from "../pack/shapes.zip?url&no-inline";
import worker from "../pack/worker.js?url&no-inline";
import type { Loaded } from "./box.ts";
import frame from "./frame.html?url&no-inline";
import type { Kind } from "./wire.ts";

async function get(address: string): Promise<Response> {
  const answer = await fetch(address);
  if (!answer.ok) throw new Error(`a file of openform is missing: ${address.split("/").at(-1)}`);
  return answer;
}

export async function load(kind: Kind): Promise<Loaded> {
  const bytes = async (address: string) => (await get(address)).arrayBuffer();
  const [text, ...files] = await Promise.all([
    get(worker).then((answer) => answer.text()),
    bytes(wasm),
    bytes(library),
    bytes(kind === "circuits" ? circuits : shapes),
  ]);
  return {
    frame,
    kind,
    worker: text,
    files: { wasm: files[0], library: files[1], site: files[2] },
  };
}
