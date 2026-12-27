import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: { port: 5186 },
  preview: { port: 5186 },
  test: { include: ["tests/*.test.ts", "tests/*.test.tsx"], env: { TZ: "America/New_York" } },
});
