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

export function affected(files) {
  const code = files.filter((file) => !nothing.some((pattern) => pattern.test(file)));
  return {
    // The crew package has browser tests, which are only worth their minutes here.
    packages: files.some((file) => file.startsWith("packages/") || file === "pnpm-lock.yaml"),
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
      : { packages: true, screen: true, code: true, rust: true };
  const lines = Object.entries(result).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
