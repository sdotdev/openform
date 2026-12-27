// Builds the app with its test-only WebDriver server, then drives it.
//
//   pnpm --filter @openform/app-tests e2e
//
// OPENFORM_E2E_NO_BUILD=1 reuses the last build. After a failure, results/ holds
// a screenshot, the page, what the app printed and WebdriverIO's logs.
import { readFileSync, rmSync } from "node:fs";
import { release } from "node:os";
import { fileURLToPath } from "node:url";
import { runAll } from "../../scripts/run.mjs";

// WKWebView ignores a test's own folders, and the tests clear web storage, where
// openform keeps unsaved text. So on macOS the test build gets a web profile of
// its own, which needs macOS 14 (Darwin 23).
let ownWebStorage = "";
if (process.platform === "darwin") {
  if (Number.parseInt(release(), 10) < 23) throw new Error("the app tests need macOS 14 or newer");
  const conf = new URL("../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url);
  const { app } = JSON.parse(readFileSync(conf, "utf8"));
  const profileIdentifier = [...Buffer.from("openform-e2e-web")];
  const windows = app.windows.map((window) => ({ ...window, profileIdentifier }));
  ownWebStorage = ` --config '${JSON.stringify({ app: { windows } })}'`;
}

if (!process.env.OPENFORM_E2E_NO_BUILD) {
  runAll([
    `pnpm --filter @openform/desktop exec tauri build --debug --no-bundle --features e2e${ownWebStorage}`,
    "cargo build --locked -p openform-fake-agent",
  ]);
}
rmSync(fileURLToPath(new URL("./results/", import.meta.url)), { recursive: true, force: true });
const headless = process.platform === "linux" && !process.env.DISPLAY;
const wdio = "pnpm --filter @openform/app-tests exec wdio run wdio.conf.mjs";
runAll([headless ? `xvfb-run -a ${wdio}` : wdio]);
