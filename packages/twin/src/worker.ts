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

const take = serve({
  now: () => performance.now(),
  soon(work) {
    next = work;
    channel.port2.postMessage(0);
  },
  later: (work, ms) => setTimeout(work, ms),
  send: (message) => scope.postMessage(message),
});
scope.onmessage = ({ data }) => take(data);
