import type { OpenCascadeInstance } from "replicad-opencascadejs";
import { Keep } from "./keep.ts";
import { withoutEval } from "./without-eval.ts";

export type Replicad = typeof import("replicad");

export interface Engine {
  oc: OpenCascadeInstance;
  cad: Replicad;
  keep: Keep;
  most_mb: number;
  /** What it holds. It never gives any back, so this is also the most that it has needed. */
  mb(): number;
  /** Whether it asked for more than it may have. After that it cannot be trusted. */
  full(): boolean;
}

const MB = 2 ** 20;

/** `wasm` is the engine's file, where it cannot be fetched. */
export async function loadEngine(most_mb: number, wasm?: Uint8Array): Promise<Engine> {
  globalThis.Function = withoutEval(globalThis.Function);
  const keep = new Keep();
  const [{ default: init }, cad] = await Promise.all([
    import("replicad-opencascadejs"),
    keep.instead(() => import("replicad")),
  ]);
  const quiet = () => {};
  const oc = await init({ print: quiet, printErr: quiet, ...(wasm && { wasmBinary: wasm }) });
  cad.setOC(oc);
  const memory = (oc as unknown as { wasmMemory: WebAssembly.Memory }).wasmMemory;
  let full = false;
  const grow = memory.grow.bind(memory);
  memory.grow = (pages) => {
    if (memory.buffer.byteLength + pages * 65536 > most_mb * MB) {
      full = true;
      throw new RangeError("The CAD engine may not have more memory.");
    }
    return grow(pages);
  };
  return { oc, cad, keep, most_mb, mb: () => Math.round(memory.buffer.byteLength / MB), full: () => full };
}
