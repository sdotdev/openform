// The smallest honest Electron shell around the same page. It has no Rust core,
// so it is compared on start, memory, frames and size, not on events.
const { app, BrowserWindow, ipcMain } = require("electron");
const { appendFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const dir = process.env.OPENFORM_BENCH_DIR;
const mark = (name) => {
  if (dir) appendFileSync(join(dir, "marks.jsonl"), JSON.stringify({ name, epochMs: Date.now() }) + "\n");
};

ipcMain.handle("config", () =>
  dir
    ? {
        scenario: process.env.OPENFORM_BENCH_SCENARIO,
        quick: "OPENFORM_BENCH_QUICK" in process.env,
        shellVersion: `Electron ${process.versions.electron}`,
        webviewVersion: `Chromium ${process.versions.chrome}`,
      }
    : null,
);
ipcMain.handle("mark", (_e, name) => mark(name));
ipcMain.handle("finish", (_e, result) => {
  if (!dir) return;
  writeFileSync(join(dir, "result.json"), JSON.stringify(result));
  mark("done");
  app.quit();
});

// Set on GitHub's machines, which have no graphics driver Chromium accepts.
for (const flag of (process.env.TRIAL_CHROMIUM_FLAGS ?? "").split(" ").filter(Boolean)) {
  app.commandLine.appendSwitch(flag.replace(/^--/, ""));
}

mark("process-running");
app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    useContentSize: true,
    backgroundColor: "#111316",
    alwaysOnTop: Boolean(dir),
    webPreferences: { preload: join(__dirname, "preload.cjs"), backgroundThrottling: false },
  });
  mark("window-created");
  window.removeMenu();
  window.loadFile(join(__dirname, "../dist/index.html"));
});
app.on("window-all-closed", () => app.quit());
