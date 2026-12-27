import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Runs each command in turn, and stops at the first that fails. */
export function runAll(commands, env = {}) {
  for (const command of commands) {
    console.log(`\n> ${command}`);
    const done = spawnSync(command, { cwd: root, stdio: "inherit", shell: true, env: { ...process.env, ...env } });
    if (done.status !== 0) process.exit(done.status ?? 1);
  }
}
