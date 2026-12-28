import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { ensurePack } from "../../packages/script/tools/pack.mjs";
import { collect } from "../../packaging/notices.mjs";

// The browser tests run under the app's real content policy, and put their own
// stand-ins where the app has nothing yet.
const { csp } = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security;
const testFile = (name: string) => fileURLToPath(new URL(`./tests/e2e/${name}.ts`, import.meta.url));
const standIns = [
  // Only the sessions folder and the screens above it have a file of this name.
  { find: /^(\.\/sessions|\.)\/link$/, replacement: testFile("session-link") },
  { find: /^(\.\/engines|\.)\/manager$/, replacement: testFile("engines") },
];

// Every shipped package's licence text goes into the app. The build fails when
// one has none.
const licences: Plugin = {
  name: "licences",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "licences.txt", source: collect() });
  },
};

// Python and build123d, for parts that a script makes. They are made here from pinned downloads, not kept in Git.
const scripts: Plugin = {
  name: "scripts",
  async config() {
    if (!process.env.VITEST) await ensurePack();
  },
};

export default defineConfig(({ mode }) => ({
  resolve: mode === "e2e" ? { alias: standIns } : {},
  preview: { headers: { "Content-Security-Policy": csp } },
  plugins: [react(), tailwindcss(), scripts, licences],
  // Tauri waits for this address, so a different port would hang it.
  server: { port: 1420, strictPort: true },
  clearScreen: false,
  build: {
    // A font put into the page as text is refused by the content policy.
    assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? false : undefined),
    target: "es2022",
    emptyOutDir: true,
  },
}));
