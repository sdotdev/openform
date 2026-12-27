import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The browser tests run under the app's real content policy, and put their own
// firmware and shapes where the app has none.
const { csp } = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security;
const testSupply = fileURLToPath(new URL("./tests/e2e/twin-supply.ts", import.meta.url));

export default defineConfig(({ mode }) => ({
  resolve: mode === "e2e" ? { alias: [{ find: /^(\.\/twin|\.)\/supply$/, replacement: testSupply }] } : {},
  preview: { headers: { "Content-Security-Policy": csp } },
  plugins: [react(), tailwindcss()],
  // Tauri waits for this address, so a different port would hang it.
  server: { port: 1420, strictPort: true },
  clearScreen: false,
  build: { target: "es2022", emptyOutDir: true },
}));
