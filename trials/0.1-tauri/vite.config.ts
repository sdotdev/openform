import { defineConfig } from "vite";

export default defineConfig({
  root: "ui",
  // Relative paths let Electron open the same build from disk.
  base: "./",
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 900 },
});
