// Decides what a change can affect, so that checks run only what they need.
// Anything not listed counts as code that can affect everything.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Changes that no check reads. Tests do read Markdown further down, in project fixtures. */
const nothing = [/^docs\//, /^trials\//, /^[^/]+\.md$/, /^LICENSE$/, /^\.github\/workflows\/trial-[^/]*\.yml$/];
/** Changes that only the screen's side reads, so the Rust tests cannot change. */
const screen = [
  /^apps\/desktop\/(src|tests)\//,
  /^apps\/desktop\/(index\.html|playwright\.config\.ts|vite\.config\.ts)$/,
  /^packages\//,
  /^\.github\/workflows\/cad-browser\.yml$/,
];

/** What the desktop's browser tests load: the screen, the packages and the contracts. */
const browser = [
  /^apps\/desktop\/(src|tests)\//,
  /^apps\/desktop\/(index\.html|package\.json|playwright\.config\.ts|vite\.config\.ts|tsconfig\.json)$/,
  /^packages\//,
  /^crates\/contracts\//,
  // Read from outside: the content policy the tests are served with, and the firmware they run.
  /^apps\/desktop\/src-tauri\/tauri\.conf\.json$/,
  /^tests\/fixtures\/projects\/v4\/firmware\//,
  /^(pnpm-lock\.yaml|tsconfig\.base\.json)$/,
  /^\.github\/workflows\/check\.yml$/,
];

/** What a package's tests read that pnpm does not know they depend on. */
const reads = [
  [/^apps\/desktop\/src\/guide\/briefing\.ts$/, ["cad"]],
  [/^apps\/desktop\/src-tauri\/src\/main\.rs$/, ["script"]],
  [/^crates\/tools\//, ["cad", "library", "script", "twin"]],
  [/^crates\/core\/src\/units\.rs$/, ["materials"]],
  [/^crates\/core\/src\/preview\/serve\.mjs$/, ["desktop"]],
];
/** Changes that reach no TypeScript test but through `reads`. */
const apart = [/^crates\/(?!contracts\/)/, /^packaging\//, /^\.github\/workflows\/(?!check\.yml$)/];

/** What `pnpm` is told to test: `-r` for everything, or nothing at all. */
function tests(files) {
  const names = new Set();
  for (const file of files) {
    const own = /^(?:packages\/([^/]+)|apps\/(desktop))\//.exec(file);
    const read = reads.filter(([pattern]) => pattern.test(file)).flatMap(([, packages]) => packages);
    if (own) names.add(own[1] ?? own[2]);
    for (const name of read) names.add(name);
    if (!own && !read.length && !apart.some((pattern) => pattern.test(file))) return "-r";
  }
  // The dots take in every package that depends on the one named.
  return [...names]
    .sort()
    .map((name) => `--filter ...@openform/${name}`)
    .join(" ");
}

export function affected(files) {
  const code = files.filter((file) => !nothing.some((pattern) => pattern.test(file)));
  return {
    // The crew package has browser tests, which are only worth their minutes here.
    crew: files.some((file) =>
      /^(packages\/(crew|ui|brand)\/|crates\/contracts\/|pnpm-lock\.yaml$|\.github\/workflows\/check\.yml$)/.test(file),
    ),
    tests: tests(code),
    screen: files.some((file) => browser.some((pattern) => pattern.test(file))),
    code: code.length > 0,
    rust: code.some((file) => !screen.some((pattern) => pattern.test(file))),
  };
}

function main() {
  // A pull request is checked out as a merge of it into its base, so the first
  // parent is the base. Anything else (main, a manual run) checks everything.
  const result =
    process.env.GITHUB_EVENT_NAME === "pull_request"
      ? affected(
          execFileSync("git", ["diff", "--name-only", "--no-renames", "HEAD^1", "HEAD"], { encoding: "utf8" })
            .split("\n")
            .filter(Boolean),
        )
      : { crew: true, tests: "-r", screen: true, code: true, rust: true };
  const lines = Object.entries(result).map(([key, value]) => `${key}=${value}`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
