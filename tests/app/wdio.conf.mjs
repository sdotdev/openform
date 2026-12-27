// Run through `pnpm --filter @openform/app-tests e2e`, which builds the app first.
//
// WebdriverIO talks to the WebDriver server built into the test build of the app
// (tauri-plugin-wdio-webdriver), the same way on all three systems.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, startApp } from "./app.mjs";

const results = fileURLToPath(new URL("./results/", import.meta.url));
let app;

/** Keeps what a person would need to see why a test failed. */
async function keepEvidence(title) {
  const name = title.replace(/[^a-z0-9]+/gi, "-").slice(0, 80);
  mkdirSync(results, { recursive: true });
  await browser.saveScreenshot(join(results, `${name}.png`));
  writeFileSync(join(results, `${name}.html`), await browser.getPageSource());
}

export const config = {
  runner: "local",
  specs: ["./specs/**/*.spec.mjs"],
  maxInstances: 1,
  hostname: "127.0.0.1",
  capabilities: [{ browserName: "tauri" }],
  outputDir: join(results, "logs"),
  logLevel: "info",
  framework: "mocha",
  mochaOpts: { timeout: 60_000 },
  reporters: ["spec"],
  // A test that passes on a second try is a bug, so nothing is retried.
  specFileRetries: 0,
  waitforTimeout: 30_000,
  // Each spec file gets an app and a data folder of its own.
  async beforeSession(config, _capabilities, specs) {
    mkdirSync(results, { recursive: true });
    const port = await freePort();
    app = await startApp(port, join(results, `${basename(specs[0])}.app.log`));
    config.port = port;
  },
  async afterSession() {
    await app?.stop();
  },
  async afterTest(test, _context, { passed }) {
    if (!passed) await keepEvidence(`${test.parent} ${test.title}`);
  },
  async afterHook(test, _context, { passed }) {
    if (!passed) await keepEvidence(`${test.parent} hook`);
  },
};
