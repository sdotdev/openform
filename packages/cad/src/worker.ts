// The entry of the web worker. It is the only file of this package that loads the CAD engine.
import { loadEngine, loadManifold, loadQuick } from "./engine.ts";
import { MOST_MB, serve } from "./serve.ts";
import type { FromCad, ToCad } from "./wire.ts";

const scope = self as unknown as {
  postMessage(message: FromCad): void;
  onmessage: ((event: { data: ToCad }) => void) | null;
};

const take = serve({
  load: () => loadEngine(MOST_MB),
  manifold: () => loadManifold(),
  quick: loadQuick,
  send: (message) => scope.postMessage(message),
});
scope.onmessage = ({ data }) => take(data);
