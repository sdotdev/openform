// The entry of the web worker. Timers in a worker keep their pace when macOS slows a page down (decision 0001).
import { serve } from "./serve.ts";
import type { FromTwin, ToTwin } from "./wire.ts";

const scope = self as unknown as {
  postMessage(message: FromTwin): void;
  onmessage: ((event: { data: ToTwin }) => void) | null;
};

const channel = new MessageChannel();
let next: (() => void) | undefined;
channel.port1.onmessage = () => {
  const work = next;
  next = undefined;
  work?.();
};

async function file(url: URL) {
  const answer = await fetch(url).catch(() => undefined);
  if (!answer?.ok) throw new Error("A simulated chip could not be read from the app. Install openform again.");
  return new Uint8Array(await answer.arrayBuffer());
}

const take = serve({
  now: () => performance.now(),
  soon(work) {
    next = work;
    channel.port2.postMessage(0);
  },
  later: (work, ms) => setTimeout(work, ms),
  send: (message) => scope.postMessage(message),
  async esp32(model) {
    // Each address is written out, so that the app's build takes the files along.
    const [chip, rom] = await Promise.all(
      model === "esp32-s3"
        ? [
            file(new URL("../esp32-s3/dist/esp32-s3.wasm", import.meta.url)),
            file(new URL("../esp32-s3/dist/rom.elf", import.meta.url)),
          ]
        : [
            file(new URL("../esp32-s3/dist/esp32-c3.wasm", import.meta.url)),
            file(new URL("../esp32-s3/dist/rom-c3.elf", import.meta.url)),
          ],
    );
    return { chip, rom };
  },
  pico: () => file(new URL("../esp32-s3/dist/rp2040-rom.bin", import.meta.url)),
});
scope.onmessage = ({ data }) => take(data);
