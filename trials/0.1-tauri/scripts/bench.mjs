// One command for a person's own computer: npm install && npm run bench
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, shell = false) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell });
  if (r.error) throw r.error;
  return r.status ?? 1;
};

const built = run("npx", ["tauri", "build", "--no-bundle"], process.platform === "win32");
if (built !== 0) process.exit(built);
mkdirSync(join(root, "results"), { recursive: true });
const app = join(root, "target/release/openform-trial" + (process.platform === "win32" ? ".exe" : ""));
console.log("\nMeasuring for about three minutes. Leave the windows alone, and close Safari on a Mac.\n");
process.exit(run(app, ["--bench", "--out", `results/bench-${process.platform}-${process.arch}.json`, ...process.argv.slice(2)]));
