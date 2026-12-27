// Opens the real app in a real window, and passes only when the page shows what
// the core answered. The `smoke` feature reads the page. It is never shipped.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root, runAll } from "../../scripts/run.mjs";

const app = join(root, "target/debug", process.platform === "win32" ? "openform.exe" : "openform");
const data = mkdtempSync(join(tmpdir(), "openform-smoke-"));
// The page makes a project here, changes it, and shows the live event it gets.
const folder = { VITE_SMOKE_FOLDER: join(data, "arm") };
runAll(["pnpm --filter @openform/desktop exec tauri build --debug --no-bundle --features smoke"], folder);
const started = Date.now();
const headless = process.platform === "linux" && !process.env.DISPLAY;
const [program, ...args] = headless ? ["xvfb-run", "-a", app] : [app];
const done = spawnSync(program, args, {
  stdio: "inherit",
  timeout: 120_000,
  env: { ...process.env, OPENFORM_SMOKE_DATA: join(data, "data") },
});
rmSync(data, { recursive: true, force: true });
if (done.status !== 0) {
  console.error(`The app did not get as far as its first screen: ${done.error ?? `it ended with ${done.status}`}`);
  process.exit(1);
}
console.log(`The first screen was right after ${((Date.now() - started) / 1000).toFixed(1)} s, in a debug build.`);
