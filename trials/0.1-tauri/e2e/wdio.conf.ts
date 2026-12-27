import { join } from "node:path";

const exe = process.platform === "win32" ? ".exe" : "";
// "embedded" is a WebDriver server inside the test build and works everywhere.
// "external" is tauri-driver with the system's own driver: Windows and Linux only.
const driverProvider = (process.env.TRIAL_DRIVER ?? "embedded") as "embedded" | "external";

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./*.e2e.ts"],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "tauri",
      "tauri:options": { application: join(import.meta.dirname, `../target/debug/openform-trial${exe}`) },
    } as WebdriverIO.Capabilities,
  ],
  services: [["@wdio/tauri-service", { driverProvider, autoInstallTauriDriver: driverProvider === "external" }]],
  framework: "mocha",
  mochaOpts: { ui: "bdd", timeout: 60_000 },
  reporters: ["spec"],
  logLevel: "warn",
  waitforTimeout: 10_000,
};
