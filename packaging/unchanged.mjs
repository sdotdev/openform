// Says whether a push to a pull request needs a workflow's long jobs again. It does not when
// every file of the pull request that the workflow watches is as it was in the last run that
// did them, and that run passed or is still going. Anything unsure runs them.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The workflow's own `pull_request.paths`, as git pathspecs, so the list is written once. */
export function pathspecs(workflow) {
  const list = /^  pull_request:\n(?:    .*\n)*?    paths:\n((?:      .*\n)+)/m.exec(workflow)?.[1] ?? "";
  return [...list.matchAll(/^      - "?(!?)([^"\n]+?)"?$/gm)].map(
    ([, not, path]) => `:(${not ? "exclude," : ""}glob)${path}`,
  );
}

/** `runs` are the earlier ones, newest first. The answer is the run to compare with, or null. */
export async function covering(runs, jobsOf) {
  for (const run of runs) {
    const ran = (await jobsOf(run)).some(
      (job) => !["needed", "stop"].includes(job.name.split(" ")[0]) && job.conclusion !== "skipped",
    );
    if (ran) return run.status !== "completed" || run.conclusion === "success" ? run : null;
  }
  return null;
}

async function needed() {
  const { GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN, WORKFLOW } = process.env;
  const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, "utf8"));
  if (event.action !== "synchronize") return true;
  const get = async (path) => {
    const url = `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/${path}`;
    const response = await fetch(url, { headers: { authorization: `Bearer ${GITHUB_TOKEN}` } });
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    return response.json();
  };
  const branch = encodeURIComponent(event.pull_request.head.ref);
  const { workflow_runs } = await get(`workflows/${WORKFLOW}/runs?event=pull_request&branch=${branch}&per_page=30`);
  const earlier = workflow_runs.filter((run) => run.id < Number(GITHUB_RUN_ID));
  const last = await covering(earlier, async (run) => (await get(`runs/${run.id}/jobs`)).jobs);
  if (!last) return true;
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  const specs = pathspecs(readFileSync(`.github/workflows/${WORKFLOW}`, "utf8"));
  // The checkout is the pull request merged into its base: HEAD^1 is the base, HEAD^2 the branch.
  const files = git("diff", "--name-only", "--no-renames", "HEAD^1", "HEAD", "--", ...specs)
    .split("\n")
    .filter(Boolean);
  if (!specs.length || !files.length) return true;
  git("fetch", "--quiet", "--depth=1", "origin", last.head_sha);
  const changed = git("diff", "--name-only", "--no-renames", last.head_sha, "HEAD^2", "--", ...files);
  if (!changed) console.log(`Unchanged since run ${last.id}: ${last.html_url}`);
  return changed !== "";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const run = await needed().catch((error) => (console.log(error.message), true));
  console.log(`run=${run}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
}
