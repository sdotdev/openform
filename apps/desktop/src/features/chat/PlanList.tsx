import type { PlanStep } from "@openform/contracts";
import { visible } from "../../sessions/visible";

const MARK = { done: "✓", now: "›", later: "○" } as const;

/** A short list of steps with where each stands. */
export function PlanList({ steps, live }: { steps: readonly PlanStep[]; live: boolean }) {
  return (
    <ul aria-label="Plan" className="grid justify-self-start gap-0.5 text-sm">
      {steps.map((step) => (
        <li
          key={step.text}
          className={live && step.state === "now" ? "working" : step.state === "done" ? "text-muted-foreground" : ""}
        >
          <span aria-hidden>{MARK[step.state]} </span>
          {visible(step.text)}
          <span className="sr-only">{step.state === "done" ? ", done" : step.state === "now" ? ", now" : ""}</span>
        </li>
      ))}
    </ul>
  );
}
