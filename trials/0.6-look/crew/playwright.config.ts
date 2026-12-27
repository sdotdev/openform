import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: 4,
  timeout: 40_000,
  reporter: "list",
  use: { baseURL: "http://localhost:5186", viewport: { width: 1280, height: 720 } },
  webServer: { command: "npx vite preview --port 5186", port: 5186, reuseExistingServer: true },
});
