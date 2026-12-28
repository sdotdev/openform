/** What the page hands into the box once. The box can load nothing by itself. */
export interface BoxFiles {
  /** Pyodide's WebAssembly file. */
  wasm: ArrayBuffer;
  /** Python's own library. */
  library: ArrayBuffer;
  /** build123d and what it needs. */
  site: ArrayBuffer;
}

/** `end` is for the frame, which ends the worker at once. A web view may take its time with a frame that is gone. */
export type ToBox = { files: BoxFiles } | { end: true } | { id: number; code: string; sizes: Record<string, number> };

/** The box holds an agent's code, so nothing that comes out of it is believed. */
export type FromBox =
  | { say: "ready" }
  | { say: "done"; id: number; answer: string }
  /** Python itself failed, and the box cannot be used again. */
  | { say: "ended"; why: string };
