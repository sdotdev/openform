import type { View } from "./picture";

const LONGEST_MS = 10_000;

/** A PNG file in base64, from a worker that ends with it. */
export async function picture(view: View, stop: AbortSignal): Promise<string> {
  const worker = new Worker(new URL("./picture.worker.ts", import.meta.url), { type: "module" });
  const until = AbortSignal.any([stop, AbortSignal.timeout(LONGEST_MS)]);
  try {
    return await new Promise<string>((done, failed) => {
      until.throwIfAborted();
      until.addEventListener("abort", () => failed(new Error("drawing took too long.")));
      worker.onmessage = ({ data }: MessageEvent<{ png?: string; problem?: string }>) =>
        data.png ? done(data.png) : failed(new Error(data.problem));
      worker.onerror = () => failed(new Error("drawing stopped."));
      const { positions, triangles, marks, colours, cut, legend } = view;
      worker.postMessage({ positions, triangles, marks, colours, cut, legend });
    });
  } finally {
    worker.terminate();
  }
}
