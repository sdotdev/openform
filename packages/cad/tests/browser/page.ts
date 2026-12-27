// A page like the app's: it knows the client, and only the worker knows the engine.
import { CadClient } from "../../src/index.ts";

const client = new CadClient(() => new Worker(new URL("../../src/worker.ts", import.meta.url), { type: "module" }), {
  idle_s: 3,
});

Object.assign(window, {
  async open(address: string) {
    const bytes = new Uint8Array(await (await fetch(address)).arrayBuffer());
    const start = performance.now();
    const { bodies } = await client.run({ job: "open", bytes });
    return {
      bodies: bodies.length,
      first: bodies[0],
      ms: Math.round(performance.now() - start),
      engine_mb: client.engine_mb,
    };
  },
  async make(address: string) {
    const bytes = new Uint8Array(await (await fetch(address)).arrayBuffer());
    const { contact, view } = await client.run({ job: "make", bytes, date: "2026-12-31" });
    return {
      pieces: contact.state === "known" ? contact.pieces.length : contact.reason,
      corners: view.positions.length,
    };
  },
  held: () => client.engine_mb,
});
