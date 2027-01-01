// What a test print measured, and the size to give the code so that the next one
// comes out right. A printer that makes 40 into 39.7 is given 40.3.

export interface TestPrint {
  date: string;
  size: string;
  label: string;
  /** What the person wants to measure on the printed part. */
  target: number;
  /** What the code had when this one was printed, and what it measured. */
  drawn: number;
  measured: number;
  set: number;
}

export function corrected(
  before: TestPrint[],
  size: { id: string; label: string; value: number; min: number; max: number },
  measured: number,
  date: string,
): TestPrint | { problem: string } {
  const { id, label, value: drawn, min, max } = size;
  if (!Number.isFinite(measured) || measured <= 0) return { problem: "Give what you measured, in mm." };
  if (Math.abs(measured - drawn) > Math.max(3, drawn * 0.15))
    return { problem: `That is far from the ${drawn} mm it was drawn at. Check that you measured ${label}.` };
  const last = before.findLast((t) => t.size === id);
  // A size that was not touched since keeps its target, so that two prints do not add up.
  const target = last?.set === drawn ? last.target : drawn;
  const wanted = Math.round((drawn + target - measured) * 100) / 100;
  return { date, size: id, label, target, drawn, measured, set: Math.min(max, Math.max(min, wanted)) };
}
