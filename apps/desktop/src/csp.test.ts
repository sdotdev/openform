import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));

it("allows the app's own files, the worker and WebAssembly, and nothing broader", () => {
  expect(config.app.security.csp).toBe(
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; img-src 'self' data: blob:; connect-src 'self' ipc: http://ipc.localhost",
  );
});
