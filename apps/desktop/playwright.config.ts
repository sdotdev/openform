import { defineConfig } from "@playwright/test";

const port = Number(process.env.PORT ?? 5188);

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: 4,
  timeout: 40_000,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1280, height: 800 },
    // As a programmer who was asked what applies to them. modes.spec.ts starts from nothing.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: `http://localhost:${port}`,
          localStorage: [
            { name: "openform.roles", value: "code" },
            { name: "openform.roles-asked", value: "1" },
          ],
        },
      ],
    },
  },
  webServer: {
    command: `npx vite preview --outDir dist-e2e --strictPort --port ${port}`,
    port,
    reuseExistingServer: false,
  },
});
