// From affectUI's Progress Tracker (MIT, LICENSE.txt), https://www.affectui.com/r/progress-tracker.json.
// Edited: it only shows where the agent says it is, so nothing can be ticked and nothing plays by
// itself; theme colours; the bar and the ticks are characters; no <style> (CSP).

const MARK = { done: "✓", now: "›", later: "○" } as const;
const CELLS = 16;

export function ProgressTracker({
  title,
  steps,
  live,
}: {
  title: string;
  steps: readonly { label: string; state: keyof typeof MARK }[];
  /** The agent is still at work. */
  live: boolean;
}) {
  const done = steps.filter((step) => step.state === "done").length;
  const full = Math.round((done / Math.max(steps.length, 1)) * CELLS);
  return (
    <div className="grid justify-self-start gap-0.5 text-sm">
      <p className="flex items-center gap-2 font-mono text-xs">
        <span aria-hidden className="tracking-tighter">
          <span className="text-primary">{"#".repeat(full)}</span>
          <span className="text-muted-foreground">{"·".repeat(CELLS - full)}</span>
        </span>
        <span className="text-muted-foreground tabular-nums">
          {done} of {steps.length}
        </span>
      </p>
      <ul aria-label={title} className="grid gap-0.5">
        {steps.map((step) => (
          <li
            key={step.label}
            className={live && step.state === "now" ? "working" : step.state === "done" ? "text-muted-foreground" : ""}
          >
            <span aria-hidden>{MARK[step.state]} </span>
            {step.label}
            <span className="sr-only">{step.state === "done" ? ", done" : step.state === "now" ? ", now" : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
