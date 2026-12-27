// Builds the app with its test-only WebDriver server, then drives it.
//
//   pnpm --filter @openform/app-tests e2e
//
// OPENFORM_E2E_NO_BUILD=1 reuses the last build. After a failure, results/ holds
// a screenshot, the page, what the app printed and WebdriverIO's logs.
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runAll } from "../../scripts/run.mjs";

if (!process.env.OPENFORM_E2E_NO_BUILD) {
  runAll([
    "pnpm --filter @openform/desktop exec tauri build --debug --no-bundle --features e2e",
    "cargo build --locked -p openform-fake-agent",
  ]);
}
rmSync(fileURLToPath(new URL("./results/", import.meta.url)), { recursive: true, force: true });
const headless = process.platform === "linux" && !process.env.DISPLAY;
const wdio = "pnpm --filter @openform/app-tests exec wdio run wdio.conf.mjs";
runAll([headless ? `xvfb-run -a ${wdio}` : wdio]);
