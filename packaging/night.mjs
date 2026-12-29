// Says whether a run of a nightly workflow should do its long jobs now. GitHub starts scheduled
// runs hours late (8 to 9 on 28 December 2026), so one time of day cannot be asked for. The
// timer rings every hour instead, and one run a night is let through. A run by hand always is.
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** UTC hours in which this repository's Mac jobs waited least for a machine. */
const [from, to] = [2, 7];

/** `last` is when the long jobs last ran on main, or null. */
export function due(now, last) {
  const hours = last ? (now - last) / 3_600_000 : Number.POSITIVE_INFINITY;
  const quiet = now.getUTCHours() >= from && now.getUTCHours() < to;
  // A night with no run in the quiet hours is made up for at any time.
  return hours > 36 || (quiet && hours > 12);
}

async function needed() {
  const { GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN, WORKFLOW } = process.env;
  if (GITHUB_EVENT_NAME !== "schedule") return true;
  const get = async (path) => {
    const url = `https://api.github.com/repos/${GITHUB_REPOSITORY}/actions/${path}`;
    const response = await fetch(url, { headers: { authorization: `Bearer ${GITHUB_TOKEN}` } });
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    return response.json();
  };
  const now = new Date();
  const { workflow_runs } = await get(`workflows/${WORKFLOW}/runs?branch=main&per_page=50`);
  for (const run of workflow_runs) {
    const at = new Date(run.created_at);
    if (run.id === Number(GITHUB_RUN_ID)) continue;
    if (now - at > 36 * 3_600_000) break;
    const { jobs } = await get(`runs/${run.id}/jobs`);
    if (jobs.some((job) => job.name !== "night" && job.conclusion !== "skipped")) return due(now, at);
  }
  return due(now, null);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const run = await needed().catch((error) => (console.log(error.message), true));
  console.log(`run=${run}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
}
