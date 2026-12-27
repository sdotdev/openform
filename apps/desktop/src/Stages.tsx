import type { DockviewApi } from "dockview-react";
import { useCallback, useSyncExternalStore } from "react";
import { hasOf, onStage, setStage, stageOf, stagesFor } from "./dock";

/** Where the user is in the work: the few stages, in order. */
export function Stages({ dock }: { dock: DockviewApi }) {
  const subscribe = useCallback((listener: () => void) => onStage(dock, listener), [dock]);
  const current = useSyncExternalStore(subscribe, () => stageOf(dock));
  const stages = stagesFor(hasOf(dock));
  return (
    <div className="ml-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      <nav aria-label="Stages" className="stages flex gap-px">
        {stages.map((stage, at) => (
          <button
            key={stage.id}
            type="button"
            aria-current={stage.id === current ? "step" : undefined}
            onClick={() => setStage(dock, stage.id)}
          >
            <span aria-hidden="true">{at + 1}</span>
            {stage.title}
          </button>
        ))}
      </nav>
      <p className="hidden text-muted-foreground xl:block">{stages.find((s) => s.id === current)?.says}</p>
    </div>
  );
}
