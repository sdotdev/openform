// Draws away from the page, so that a shape with much detail never holds it up.
import { paint, type View } from "./picture";

addEventListener("message", async ({ data }: MessageEvent<View>) => {
  try {
    postMessage({ png: await paint(data) });
  } catch (error) {
    postMessage({ problem: error instanceof Error ? error.message : String(error) });
  }
});
