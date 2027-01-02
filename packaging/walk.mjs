// A first use of the installed app on a Windows that never had it: install, start,
// make a project, run the example, uninstall, and say what is left behind.
//
//   node packaging/walk.mjs <folder with the installer> <folder for the report>
//
// It drives the installed, unsigned release itself, through the debugging port of
// its web view. For a throwaway machine: it installs and removes the app.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { chromium } = createRequire(join(root, "apps/desktop/package.json"))("@playwright/test");

const [bundle, out] = process.argv.slice(2);
if (process.platform !== "win32" || !bundle || !out) throw new Error("On Windows: walk.mjs <bundle> <report>");
mkdirSync(out, { recursive: true });

const PORT = 9222;
/** A project's tab is closed by "Close <its name>". The window's own button is "Close". */
const CLOSE = /^Close ./;
const report = [];
const note = (step, found) => {
  report.push({ step, ...found });
  console.log(`## ${step}\n${JSON.stringify(found, null, 2)}`);
};
const save = () => writeFileSync(join(out, "walk.json"), JSON.stringify(report, null, 2));

const powershell = (script) =>
  execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, test, ms = 60_000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await sleep(500);
  }
}

function find(folder, ending) {
  for (const entry of readdirSync(folder, { recursive: true })) {
    if (String(entry).endsWith(ending)) return join(folder, String(entry));
  }
  throw new Error(`No ${ending} in ${folder}`);
}

/** Every folder, file and registry key whose name says it is openform's. */
function traces() {
  const found = [];
  const places = [
    process.env.LOCALAPPDATA,
    process.env.APPDATA,
    process.env.ProgramData,
    process.env.ProgramFiles,
    join(homedir(), "Desktop"),
    join(homedir(), "Documents"),
    join(process.env.PUBLIC, "Desktop"),
    process.env.TEMP,
  ];
  const look = (folder, depth) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (/openform/i.test(entry.name)) found.push(path);
      else if (entry.isDirectory() && depth > 0) look(path, depth - 1);
    }
  };
  for (const place of places) look(place, 5);
  for (const hive of ["HKCU\\Software", "HKLM\\Software"]) {
    try {
      const keys = execFileSync("reg", ["query", hive, "/s", "/f", "openform", "/k"], { encoding: "utf8" });
      found.push(...keys.split(/\r?\n/).filter((line) => line.startsWith("HKEY_")));
    } catch {
      // None found.
    }
  }
  return [...new Set(found)].sort();
}

const bytes = (path) =>
  statSync(path).isDirectory()
    ? readdirSync(path).reduce((sum, name) => sum + bytes(join(path, name)), 0)
    : statSync(path).size;

/**
 * MB (1,000,000 bytes) that openform and its web view hold: the private working set, as
 * the limit counts it on Windows. The median of three readings of a window left alone.
 * The walk's own debugging port is part of the figure.
 */
async function memory() {
  const script =
    `$all = Get-CimInstance Win32_Process; $ids = @(${app.pid}); ` +
    "do { $n = $ids.Count; $ids += @($all | Where-Object { $ids -contains $_.ParentProcessId -and " +
    "$ids -notcontains $_.ProcessId } | ForEach-Object ProcessId) } while ($ids.Count -gt $n); " +
    "$private = @{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | " +
    "ForEach-Object { $private[[int]$_.IDProcess] = $_.WorkingSetPrivate }; " +
    "ConvertTo-Json -Compress @($all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { " +
    "@{ name = $_.Name; kind = [regex]::Match([string]$_.CommandLine, '--type=([a-z-]+)').Groups[1].Value; " +
    "bytes = $private[[int]$_.ProcessId] } })";
  await sleep(30_000);
  const readings = [];
  for (let i = 0; i < 3; i++) {
    const processes = JSON.parse(powershell(script)).map(({ name, kind, bytes }) => ({
      name: kind ? `${name} (${kind})` : name,
      mb: Math.round(bytes / 1e6),
    }));
    readings.push({ mb: processes.reduce((sum, p) => sum + p.mb, 0), processes });
    await sleep(5000);
  }
  return readings.sort((a, b) => a.mb - b.mb)[1];
}

let app;
let browser;
let page;

// The web view's own way to add switches to an app that is already built. Its
// environment variable for this is not passed on by newer versions.
function openDebuggingPort() {
  const args = `--remote-debugging-port=${PORT}`;
  for (const hive of ["HKLM", "HKCU"]) {
    const key = `${hive}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments`;
    execFileSync("reg", ["add", key, "/v", "openform.exe", "/t", "REG_SZ", "/d", args, "/f"]);
  }
}

async function startInstalled(program) {
  openDebuggingPort();
  const began = Date.now();
  app = spawn(program, [], {
    stdio: "ignore",
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  });
  let why;
  await until("the window answers", async () => {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      return true;
    } catch (error) {
      why = String(error.message ?? error).split("\n")[0];
      return false;
    }
  }).catch((error) => {
    note("No debugging port", {
      why,
      appExit: app.exitCode,
      listening: powershell(`(netstat -ano | Select-String LISTENING | Select-String ':${PORT}') -join [char]10`),
      processes: powershell(
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'openform|webview2' } | " +
          "ForEach-Object { $_.Name + ' ' + $_.CommandLine } | Out-String -Width 2000",
      ),
    });
    throw error;
  });
  await until("there is a page", () => browser.contexts()[0]?.pages().length > 0);
  page = browser.contexts()[0].pages()[0];
  // On a computer that never had openform, a box comes first. Its way past has two names, by how far it is.
  const skip = page.locator("#look-around");
  const start = page.getByRole("heading", { name: "What do you want to make?" });
  await skip.or(start).waitFor({ timeout: 60_000 });
  if (await skip.isVisible()) await skip.click();
  await start.waitFor({ timeout: 60_000 });
  return (Date.now() - began) / 1000;
}

/** Closes the window as a person does, with its cross. */
async function close() {
  const gone = new Promise((resolve) => app.once("exit", resolve));
  powershell(`(Get-Process -Id ${app.pid}).CloseMainWindow() | Out-Null`);
  const code = await Promise.race([gone, sleep(20_000).then(() => "stayed open")]);
  await browser.close().catch(() => {});
  if (code === "stayed open") app.kill();
  return code;
}

/** Picks a row of the search that the title bar opens. */
async function palette(row) {
  await page.locator('button[aria-keyshortcuts="Control+K Meta+K"]').click();
  await page.getByRole("option", { name: row, exact: true }).click();
}

const picture = (name) => page.screenshot({ path: join(out, `${name}.png`) });
const words = async () => (await page.locator("body").innerText()).replace(/\n{2,}/g, "\n");

try {
  const before = traces();
  note("Before installing", { traces: before });

  const installer = find(bundle, "-setup.exe");
  note("The installer", {
    file: installer,
    megabytes: Math.round(statSync(installer).size / 1e6),
    signature: powershell(`(Get-AuthenticodeSignature -LiteralPath '${installer}').Status.ToString()`),
    webview2Before: powershell(
      "(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue).pv",
    ),
  });

  execFileSync(installer, ["/S"]);
  const home = join(process.env.LOCALAPPDATA, "openform");
  const program = join(home, "openform.exe");
  await until("the program is installed", () => existsSync(program));
  await sleep(3000);
  note("Installed", {
    folder: home,
    files: readdirSync(home),
    megabytes: Math.round(bytes(home) / 1e6),
    added: traces().filter((path) => !before.includes(path)),
    entry: powershell(
      "Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\openform | " +
        "Select-Object DisplayName,DisplayVersion,Publisher,InstallLocation,EstimatedSize | ConvertTo-Json -Compress",
    ),
  });

  note("First start", { seconds: await startInstalled(program) });
  await picture("1-first-screen");
  note("Memory, first screen", await memory());

  // Measured early, so that a later step that fails still leaves the figure.
  await palette("Example projects");
  await page.getByRole("button", { name: "Load Robot arm" }).click();
  await page.getByRole("tab", { name: "3D model", exact: true }).click();
  const model = await memory();
  await picture("1b-the-example-with-its-model");
  note("Memory, one project with the 3D model on screen", { ...model, limit: 350 });
  await page.getByRole("button", { name: CLOSE }).click();

  await page
    .getByRole("textbox", { name: "What do you want to make?" })
    .fill("A desk arm that lifts a flag when I press a button");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: CLOSE }).waitFor({ timeout: 30_000 });
  await sleep(2000);
  await picture("2-new-project");
  note("A new project", { screen: await words(), added: traces().filter((path) => !before.includes(path)) });

  // The send was the request for a session, so this is what a person without an AI is told.
  await sleep(6000);
  await picture("3-no-agent");
  note("Asking for an agent with none installed", { screen: await words() });

  await page.getByRole("button", { name: CLOSE }).click();
  // The examples in the app have no saved result to wait for, so the walk brings the one the tests use.
  const example = join(homedir(), "Documents", "example-arm");
  cpSync(join(root, "tests/fixtures/projects/v2"), example, { recursive: true });
  // "Open a folder" shows Windows' own chooser, which this cannot drive. So the folder is
  // put on the list of recent projects, and opened from there with the palette.
  await page.evaluate((folder) => {
    const kept = JSON.parse(localStorage.getItem("openform.recent") ?? "[]");
    localStorage.setItem("openform.recent", JSON.stringify([{ folder, name: "example-arm" }, ...kept]));
  }, example);
  await palette("Open example-arm");
  await page.getByRole("tab", { name: "3D model", exact: true }).click();
  await sleep(2000);
  await picture("4-example-before");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  // The saved result stands in the run's panel, which is closed until it is asked for. An error opens it by itself.
  const findings = page.locator("#run-bar").getByRole("button", { name: /Results|problem/ });
  if ((await findings.getAttribute("aria-expanded")) !== "true") await findings.click();
  let ran = "the result was saved";
  await page
    .getByRole("region", { name: "Saved result" })
    .getByText("Result saved as version")
    .waitFor({ timeout: 120_000 })
    .catch(() => {
      ran = "no result was saved within two minutes";
    });
  await picture("5-example-after");
  note("The example run", { ran, screen: await words() });

  note("Closing the window", { exit: await close() });
  note("Second start", { seconds: await startInstalled(program) });
  await picture("6-second-start");
  note("Second start, the screen", { screen: await words() });
  note("Closing again", { exit: await close() });

  const used = traces().filter((path) => !before.includes(path));
  execFileSync(join(home, "uninstall.exe"), ["/S"]);
  // The uninstaller copies itself elsewhere and returns at once.
  await until("the program is removed", () => !existsSync(program));
  await sleep(10_000);
  note("Uninstalled", {
    whileInUse: used,
    left: traces().filter((path) => !before.includes(path)),
    processes: powershell("@(Get-Process openform* -ErrorAction SilentlyContinue).Name -join ','"),
  });
} catch (error) {
  note("The walk stopped", { error: String(error.stack ?? error), screen: page ? await words().catch(String) : "" });
  if (page) await picture("stopped").catch(() => {});
  process.exitCode = 1;
} finally {
  save();
  app?.kill();
  await browser?.close().catch(() => {});
}
