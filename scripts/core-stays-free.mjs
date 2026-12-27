// Decision 0001: only apps/ may depend on the desktop shell, so that it can be replaced.
import { execFileSync } from "node:child_process";
import { root } from "./run.mjs";

const shell = /^(tauri|wry|tao)\b/;
const metadata = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--locked"], {
    cwd: root,
    maxBuffer: 2 ** 28,
  }),
);
const crates = metadata.packages.filter((p) => /[\\/]crates[\\/]/.test(p.manifest_path)).map((p) => p.name);
for (const name of crates) {
  const args = ["tree", "-p", name, "-e", "all", "--prefix", "none", "-f", "{p}", "--target", "all", "--locked"];
  const found = execFileSync("cargo", args, { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28 })
    .split("\n")
    .find((line) => shell.test(line));
  if (found) {
    console.error(`${name} depends on the desktop shell through ${found}. See docs/decisions/0001-desktop-shell.md.`);
    process.exit(1);
  }
}
console.log(`${crates.length} crates, none of which depends on the desktop shell.`);
