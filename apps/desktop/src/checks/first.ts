// The user's own run goes before an agent's question: both take a good part of the computer.

const running = new Set<object>();
const waiting = new Set<() => void>();

/** Longer than this an agent does not wait, as a run can go on for as long as the user likes. */
export const LONGEST_WAIT_MS = 60_000;

export function userRuns(who: object, runs: boolean) {
  if (runs) running.add(who);
  else running.delete(who);
  if (!running.size) for (const done of waiting) done();
}

export async function userIsDone(stop: AbortSignal) {
  if (!running.size || stop.aborted) return;
  await new Promise<void>((done) => {
    const end = () => {
      clearTimeout(timer);
      waiting.delete(end);
      stop.removeEventListener("abort", end);
      done();
    };
    const timer = setTimeout(end, LONGEST_WAIT_MS);
    waiting.add(end);
    stop.addEventListener("abort", end);
  });
}
