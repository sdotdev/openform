// Fails when a measured installer breaks a limit, unless the lead has written an
// exception in docs/decisions. A missing measure fails too: nothing passes unmeasured.
//
//   node packaging/check-limits.mjs results.json...
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..");
const measures = ["download_mb", "installed_mb", "idle_memory_mb", "idle_cpu_percent", "start_seconds"];

/** Lines of the form `Limit exception: idle_memory_mb on linux up to 380` */
export function exceptions(texts) {
  const found = {};
  for (const text of texts) {
    for (const [, measure, system, value] of text.matchAll(
      /^Limit exception: (\w+) on (windows|macos|linux) up to ([\d.]+)\b/gm,
    )) {
      found[`${measure}/${system}`] = Math.max(Number(value), found[`${measure}/${system}`] ?? 0);
    }
  }
  return found;
}

/** `result` is one system's measurements. Returns one line for each failure. */
export function failures(result, limits, allowed = {}) {
  const problems = [];
  for (const measure of result.expected ?? measures) {
    // Every installer is downloaded and installed on its own, so each is judged.
    const values = result[measure];
    const entries = values !== null && typeof values === "object" ? Object.entries(values) : [["", values]];
    if (entries.length === 0) problems.push(`${result.system}: ${measure} was not measured`);
    for (const [name, value] of entries) {
      const label = `${result.system}: ${measure}${name && ` (${name})`}`;
      const limit = allowed[`${measure}/${result.system}`] ?? limits[measure];
      if (typeof value !== "number" || !Number.isFinite(value)) problems.push(`${label} was not measured`);
      else if (value > limit) problems.push(`${label} is ${value}, over the limit of ${limit}`);
    }
  }
  return problems;
}

function main(paths) {
  if (paths.length === 0) throw new Error("name at least one results file");
  const limits = JSON.parse(readFileSync(join(root, "packaging/limits.json"), "utf8"));
  const folder = join(root, "docs/decisions");
  const allowed = exceptions(readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8")));
  let failed = false;
  for (const path of paths) {
    const result = JSON.parse(readFileSync(path, "utf8"));
    console.log(JSON.stringify(result, null, 2));
    for (const problem of failures(result, limits, allowed)) {
      console.error(`TOO BIG OR SLOW: ${problem}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log("Every measure is within its limit.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
