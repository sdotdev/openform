import type { PlanStep } from "@openform/contracts";
import { ProgressTracker } from "@/components/affectui/progress-tracker";
import { visible } from "../../sessions/visible";

/** The agent's steps with where each stands. */
export function PlanList({ steps, live }: { steps: readonly PlanStep[]; live: boolean }) {
  return (
    <ProgressTracker
      title="Plan"
      live={live}
      steps={steps.map((step) => ({ label: visible(step.text), state: step.state }))}
    />
  );
}
