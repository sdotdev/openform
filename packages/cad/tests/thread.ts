import { Worker } from "node:worker_threads";
import type { CadWorker } from "../src/index.ts";

/** A real worker, as the client wants it. `most_mb` lowers the engine's memory limit. */
export function thread(most_mb?: number): CadWorker & { exited: Promise<number> } {
  const env = { ...process.env, ...(most_mb && { CAD_MOST_MB: String(most_mb) }) };
  const worker = new Worker(new URL("./in-node.ts", import.meta.url), { env, execArgv: [] });
  const made: CadWorker & { exited: Promise<number> } = {
    postMessage: (message) => worker.postMessage(message),
    onmessage: null,
    onerror: null,
    terminate: () => void worker.terminate(),
    exited: new Promise((done) => worker.on("exit", done)),
  };
  worker.on("message", (data) => made.onmessage?.({ data }));
  worker.on("error", (error) => made.onerror?.(error as Error));
  return made;
}
