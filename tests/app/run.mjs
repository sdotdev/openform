// Builds the app with its test-only WebDriver server, then drives it.
//
//   pnpm --filter @openform/app-tests e2e
//
// OPENFORM_E2E_NO_BUILD=1 reuses the last build. After a failure, results/ holds
// a screenshot, the page, what the app printed and WebdriverIO's logs.
import { rmSync } from "node:fs";
import { release } from "node:os";
import { fileURLToPath } from "node:url";
import { runAll } from "../../scripts/run.mjs";

// The test build keeps its web storage apart on macOS (main.rs), which macOS
// ignores before version 14 (Darwin 23). The tests clear that storage.
if (process.platform === "darwin" && Number.parseInt(release(), 10) < 23) {
  throw new Error("the app tests need macOS 14 or newer");
}

if (!process.env.OPENFORM_E2E_NO_BUILD) {
  runAll([
    "pnpm --filter @openform/desktop exec tauri build --debug --no-bundle --features e2e",
    "cargo build --locked -p openform-fake-agent",
    // The app looks for it beside itself. The installers bring it along.
    "cargo build --locked -p openform-processes --bin openform-supervisor",
  ]);
}
rmSync(fileURLToPath(new URL("./results/", import.meta.url)), { recursive: true, force: true });
const headless = process.platform === "linux" && !process.env.DISPLAY;
const wdio = "pnpm --filter @openform/app-tests exec wdio run wdio.conf.mjs";
// With no desktop, GTK can wait half a minute at every start of the app for a
// desktop service that never answers. With no session bus there is none to ask.
runAll(
  [headless ? `xvfb-run -a ${wdio}` : wdio],
  headless ? { DBUS_SESSION_BUS_ADDRESS: "disabled:", NO_AT_BRIDGE: "1" } : {},
);
