// Builds the app with its test-only WebDriver server, then drives it.
//
//   pnpm --filter @openform/app-tests e2e
//
// More words are for WebdriverIO, such as --spec first-launch.
// OPENFORM_E2E_NO_BUILD=1 reuses the last build. After a failure, results/ holds
// a screenshot, the page, what the app printed and WebdriverIO's logs.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { root, runAll } from "../../scripts/run.mjs";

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
const linux = process.platform === "linux";

/**
 * The command in a network that only has this computer in it, so that whatever works
 * in these tests works offline. It takes an administrator to make one, so without the
 * right to be one the tests run as they are. macOS has no such switch.
 */
function offline(command) {
  const [user, group] = [process.getuid(), process.getgid()];
  if (user === 0) return `unshare --net sh -c 'ip link set lo up && exec ${command}'`;
  if (spawnSync("sudo", ["-n", "true"]).status !== 0) {
    if (process.env.CI) throw new Error("the app tests cannot switch the network off here");
    console.log("The network stays on, because that takes sudo without a password.");
    return undefined;
  }
  const again = `setpriv --reuid=${user} --regid=${group} --init-groups ${command}`;
  return `sudo -n -E env "PATH=$PATH" "HOME=$HOME" unshare --net sh -c 'ip link set lo up && exec ${again}'`;
}

/**
 * The same on Windows: its firewall stops the app, its web view, what the app starts
 * and this Node from reaching any other computer. Only on GitHub's machines, because
 * nobody's own firewall is a test's to change. Gives back what undoes it.
 */
function blockOnWindows() {
  const name = "openform app tests";
  const powershell = (script) =>
    spawnSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = "Stop"; ${script}`],
      {
        stdio: "inherit",
      },
    ).status === 0;
  const built = (program) => join(root, "target", "debug", program);
  const programs = [process.execPath, built("openform.exe"), built("openform-supervisor.exe")];
  const quoted = programs.map((program) => `"${program}"`).join(", ");
  const webView = '"${env:ProgramFiles(x86)}\\Microsoft\\EdgeWebView\\Application\\*\\msedgewebview2.exe"';
  const block = `New-NetFirewallRule -DisplayName "${name}" -Direction Outbound -Action Block -Program $_ | Out-Null`;
  const done = powershell(
    `$view = @(Get-ChildItem ${webView} | ForEach-Object FullName); if (!$view) { throw "no web view found" }; ` +
      `@(${quoted}) + $view | ForEach-Object { ${block} }`,
  );
  const undo = () => powershell(`Remove-NetFirewallRule -DisplayName "${name}"`);
  if (!done) throw new Error("the app tests cannot switch the network off here");
  return undo;
}

const headless = linux && !process.env.DISPLAY;
const wdio = ["pnpm --filter @openform/app-tests exec wdio run wdio.conf.mjs", ...process.argv.slice(2)].join(" ");
const command = headless ? `xvfb-run -a ${wdio}` : wdio;
const alone = linux ? offline(command) : undefined;
const undo = process.platform === "win32" && process.env.CI ? blockOnWindows() : undefined;
if (undo) process.once("exit", undo);
runAll([alone ?? command], {
  ...((alone || undo) && { OPENFORM_E2E_OFFLINE: "1" }),
  // With no desktop, GTK can wait half a minute at every start of the app for a
  // desktop service that never answers. With no session bus there is none to ask.
  ...(headless && { DBUS_SESSION_BUS_ADDRESS: "disabled:", NO_AT_BRIDGE: "1" }),
});
