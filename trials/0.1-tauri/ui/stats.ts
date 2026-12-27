/** Nearest-rank percentile. `p` runs from 0 to 1. */
export function percentile(values: ArrayLike<number>, p: number): number | null {
  if (values.length === 0) return null;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

export const mean = (values: number[]) =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

export const round = (n: number | null, places = 2) =>
  n === null ? null : Math.round(n * 10 ** places) / 10 ** places;

export function frameStats(gaps: number[]) {
  const total = gaps.reduce((a, b) => a + b, 0);
  return {
    frames: gaps.length,
    fps: total === 0 ? null : round((gaps.length / total) * 1000, 1),
    medianMs: round(percentile(gaps, 0.5)),
    p95Ms: round(percentile(gaps, 0.95)),
    p99Ms: round(percentile(gaps, 0.99)),
    maxMs: round(percentile(gaps, 1)),
    /** Frames that missed a 60 Hz refresh. */
    over25Ms: gaps.filter((g) => g > 25).length,
  };
}

/** Counts what arrived in one run, so nothing lost or shuffled goes unseen. */
export class Ledger {
  readonly delays: number[] = [];
  received = 0;
  reordered = 0;
  duplicates = 0;
  #seen = new Set<number>();
  #highest = -1;

  add(seq: number, delayMs: number) {
    if (this.#seen.has(seq)) {
      this.duplicates++;
      return;
    }
    this.#seen.add(seq);
    this.received++;
    if (seq < this.#highest) this.reordered++;
    else this.#highest = seq;
    this.delays.push(delayMs);
  }

  /** Events that were sent and never arrived. */
  missing(sent: number) {
    return sent - this.received;
  }
}

export interface Run {
  targetRate: number;
  sent: number;
  elapsedMs: number;
  missing: number;
  reordered: number;
  duplicates: number;
  delays: number[];
}

/** Steady means the sender kept pace, all arrived in order, and no queue built up. */
export function judge(run: Run) {
  const quarter = Math.max(1, Math.floor(run.delays.length / 4));
  const early = percentile(run.delays.slice(0, quarter), 0.5) ?? 0;
  const late = percentile(run.delays.slice(-quarter), 0.5) ?? 0;
  const actualRate = (run.sent / run.elapsedMs) * 1000;
  const reasons: string[] = [];
  if (actualRate < run.targetRate * 0.98) reasons.push("sender fell behind");
  if (run.missing > 0) reasons.push("events missing");
  if (run.reordered > 0 || run.duplicates > 0) reasons.push("events out of order or repeated");
  if ((percentile(run.delays, 0.95) ?? Infinity) > 50) reasons.push("95th percentile delay over 50 ms");
  if (late - early > 20) reasons.push("delay kept growing");
  return { steady: reasons.length === 0, reasons, actualRate: Math.round(actualRate) };
}
