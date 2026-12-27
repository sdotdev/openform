import { defineConfig } from "vite";

export default defineConfig({
  // Tauri waits for this address, so a different port would hang it.
  server: { port: 1420, strictPort: true },
  clearScreen: false,
  build: { target: "es2022", emptyOutDir: true },
});
