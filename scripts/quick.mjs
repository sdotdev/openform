// The fast check before a push: format, lint and types for what this branch
// changed, and the tests that reach it. Minutes, not a half hour.
//
//   pnpm quick
//
// It does not replace Check on GitHub, which runs every test on Linux and Windows.
// A change to a contract or a lockfile reaches further than the files show, so
// then run `pnpm check` and `pnpm test`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { root, runAll } from "./run.mjs";

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);

/** The nearest folder above a file that has `manifest`, or nothing for the top. */
function owner(file, manifest) {
  for (let folder = dirname(file); folder !== "."; folder = dirname(folder)) {
    if (existsSync(join(root, folder, manifest))) return folder;
  }
}

export function plan(files, base) {
  const here = files.filter((file) => existsSync(join(root, file)));
  const owners = (manifest, pattern) =>
    [...new Set(files.filter((file) => pattern.test(file)).map((file) => owner(file, manifest)))].filter(Boolean);
  const commands = [];

  const styled = here.filter((file) => /\.(ts|tsx|mjs|js|json|css)$/.test(file));
  if (styled.length > 0) {
    commands.push(`pnpm exec biome ci --no-errors-on-unmatched ${styled.map((file) => `"${file}"`).join(" ")}`);
  }

  const packages = owners("package.json", /\.(ts|tsx|mjs|js|json|css)$/);
  if (packages.length > 0) {
    // With everything that depends on them, since a changed type breaks its users.
    const changed = packages.map((folder) => `--filter "...{./${folder}}"`).join(" ");
    commands.push(`pnpm ${changed} run typecheck`);
    for (const folder of packages) {
      const { scripts = {} } = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8"));
      // Only the test files that import something that changed.
      // The package's own command, so that it keeps its folder and its limits.
      if (scripts.test?.includes("vitest")) {
        commands.push(`pnpm --dir ${folder} run test --changed ${base} --passWithNoTests`);
      }
    }
  }

  const crates = owners("Cargo.toml", /(\.rs|Cargo\.toml)$/)
    // The emulator is built for the browser on its own, outside the workspace.
    .filter((folder) => !folder.startsWith("packages/") && !folder.startsWith("trials/"))
    .map((folder) => /^name\s*=\s*"(.+)"/m.exec(readFileSync(join(root, folder, "Cargo.toml"), "utf8"))?.[1])
    .filter(Boolean);
  if (crates.length > 0) {
    const chosen = crates.map((name) => `-p ${name}`).join(" ");
    // The desktop crate takes the built page in, so the page comes first.
    if (crates.includes("openform-desktop")) commands.push("pnpm --filter @openform/desktop run build");
    commands.push("cargo fmt --all --check");
    commands.push(`cargo clippy ${chosen} --all-targets --all-features --locked -- -D warnings`);
    const tested = crates.filter((name) => name !== "openform-desktop").map((name) => `-p ${name}`);
    if (tested.length > 0) commands.push(`cargo test ${tested.join(" ")} --all-features --locked`);
  }
  return commands;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [base] = git("merge-base", "HEAD", "origin/main");
  // Committed, staged and not yet added.
  const files = [
    ...git("diff", "--name-only", "--no-renames", base),
    ...git("ls-files", "--others", "--exclude-standard"),
  ];
  const commands = plan(files, base);
  if (commands.length === 0) console.log("Nothing here that a quick check reads.");
  const started = Date.now();
  runAll(commands);
  console.log(`\nQuick check passed in ${Math.round((Date.now() - started) / 1000)} s.`);
}
