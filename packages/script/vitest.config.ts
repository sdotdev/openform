import { defineConfig } from "vitest/config";

export default defineConfig({ test: { globalSetup: "tools/pack.mjs", testTimeout: 60_000 } });
